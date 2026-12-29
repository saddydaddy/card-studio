// Помощник для сайта: работает на компьютере пользователя и рисует по его подпискам.
// Слушает только этот компьютер и отвечает только одному сайту. Данные входа отсюда не уходят.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createVendors, how, sniff } from './vendors.mjs';
import { log, logAs, secs } from './log.mjs';

const PORT = Number(process.env.PORT || 4174), site = new URL(process.argv[2]).origin;
if (!/^https:|^http:\/\/localhost(:|$)/.test(site)) throw new Error('Нужен адрес https://');
const vendors = createVendors({ secretsDir: path.resolve(process.env.SECRETS_DIR || path.join(os.homedir(), '.card-studio-helper', '.secrets')), redirectUri: `http://localhost:${PORT}/oauth/callback` });
const jobs = new Map();
const TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
const fail = (status, text) => Object.assign(new Error(text), { status });

async function read(req, max = 120e6) {
  const parts = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw fail(413, 'Слишком много данных'); parts.push(c); }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8') || '{}'); } catch { throw fail(400, 'Не понял запрос'); }
}
const send = (res, status, body, type = 'application/json; charset=utf-8') => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body)); };
const vendorOf = id => vendors.get(id) || (() => { throw fail(400, 'Неизвестный сервис'); })();
const options = (b, v) => ({ prompt: String(b.prompt || '').slice(0, 9000), model: String(b.model || v.defaults[0].id), refs: [], count: Math.min(4, Math.max(1, b.count | 0)), aspect: /^\d+:\d+$/.test(b.aspect) ? b.aspect : '2:3', resolution: ['1k', '2k', '4k'].includes(b.resolution) ? b.resolution : '1k' });

const known = new Map();
const statuses = () => Promise.all([...vendors.values()].map(async v => {
  const s = await v.status(), now = s.ok ? `подключён: ${how(v)}` : s.pending || (s.error ? `ошибка входа: ${s.error}` : 'не подключён');
  if (known.get(v.id) !== now) { known.set(v.id, now); log(v.name, now); }
  return { id: v.id, name: v.name, kind: v.kind, models: v.defaults, ...s };
}));

async function generate(b) {
  const v = vendorOf(b.vendor), o = options(b, v);
  if (!o.prompt.trim()) throw fail(400, 'Нет описания картинки');
  if (!(await v.status()).ok) throw fail(409, `${v.name} не подключён`);
  const refs = (Array.isArray(b.refs) ? b.refs : []).slice(0, 4).map(r => Buffer.from(String(r), 'base64'));
  if (!refs.every(sniff)) throw fail(400, 'Плохая картинка-основа');
  const id = crypto.randomUUID(), job = { status: 'running', images: [] }, from = Date.now();
  jobs.set(id, job);
  logAs(`карта ${String(b.label || '').slice(0, 40)}`, async () => {
    let dir;
    try {
      log(v.name, `начинаю. Соединение: ${how(v)}`);
      log(v.name, `описание: ${o.prompt.slice(0, 400)}`);
      dir = await fs.mkdtemp(path.join(os.tmpdir(), 'card-studio-refs-'));
      for (const [n, data] of refs.entries()) { const f = path.join(dir, `ref${n}${sniff(data)}`); await fs.writeFile(f, data); o.refs.push(f); }
      job.images = await v.generate(o);
      job.status = 'done'; log(v.name, `ГОТОВО за ${secs(from)}`);
    } catch (e) { job.status = 'failed'; job.error = e.message; log(v.name, `НЕ ПОЛУЧИЛОСЬ за ${secs(from)}. ${e.message}`); }
    if (dir) await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    setTimeout(() => jobs.delete(id), 3600_000).unref();
  });
  return { id };
}

const page = text => `<!doctype html><meta charset="utf-8"><title>Card Studio</title><body style="font:18px system-ui;display:grid;place-items:center;height:90vh"><p>${text.replace(/[&<>]/g, x => `&#${x.charCodeAt(0)};`)}</p>`;
const server = http.createServer(async (req, res) => {
  try {
    if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(req.headers.host)) throw fail(403, 'Нет доступа');
    const url = new URL(req.url, `http://localhost:${PORT}`), [a, id, n] = url.pathname.split('/').filter(Boolean), post = req.method === 'POST';
    if (url.pathname === '/oauth/callback' && req.method === 'GET') {
      const state = url.searchParams.get('state') || '', v = vendors.get(state.split('.')[0]); let text;
      try {
        if (!v?.mcp || !url.searchParams.get('code')) throw new Error(url.searchParams.get('error_description') || 'Вход отменён');
        await v.mcp.finishLogin({ code: url.searchParams.get('code'), state });
        text = `${v.name} подключён. Эту вкладку можно закрыть.`;
      } catch (e) { text = e.message; }
      return send(res, 200, page(text), 'text/html; charset=utf-8');
    }
    // Чужой сайт не получит ничего: ни ответа, ни разрешения прочитать его.
    if (req.headers.origin !== site) throw fail(403, 'Нет доступа');
    res.setHeader('access-control-allow-origin', site); res.setHeader('vary', 'origin');
    if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'x-card-studio', 'access-control-max-age': '600' }); return res.end(); }
    if (req.headers['x-card-studio'] !== '1') throw fail(403, 'Нет доступа');
    if (a === 'vendors') return send(res, 200, await statuses());
    if (a === 'models') return send(res, 200, await vendorOf(id).models());
    if (a === 'connect' && post) { const v = vendorOf(id); if (v.mcp) return send(res, 200, { url: await v.mcp.startLogin() }); await v.connect(); return send(res, 200, {}); }
    if (a === 'disconnect' && post) { const v = vendorOf(id); await (v.mcp || v).logout?.(); return send(res, 200, {}); }
    if (a === 'cost' && post) { const b = await read(req), v = vendorOf(b.vendor); return send(res, 200, { text: (await v.status()).ok ? await v.cost(options(b, v)) : null }); }
    if (a === 'generate' && post) return send(res, 200, await generate(await read(req)));
    if (a === 'job' && jobs.has(id)) {
      const j = jobs.get(id);
      if (n === undefined) return send(res, 200, { status: j.status, error: j.error, count: j.images.length });
      if (j.images[n]) return send(res, 200, j.images[n].data, TYPES[sniff(j.images[n].data)]);
    }
    throw fail(404, 'Не найдено');
  } catch (e) { if (!res.headersSent) send(res, e.status || 500, { error: e.message }); else res.end(); }
});
server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? 'Помощник уже запущен в другом окне.' : e.message); process.exit(1); });
server.listen(PORT, '127.0.0.1', () => { log('Помощник', `запущен для сайта ${site}. Не закрывайте это окно, пока рисуете`); statuses().catch(e => log('Помощник', e.message)); });
