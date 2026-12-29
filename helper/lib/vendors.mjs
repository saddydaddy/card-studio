// Поставщики картинок. Каждый умеет: status(), models(), cost(), generate() -> [{data, ext}]
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { McpClient } from './mcp.mjs';
import { clean, log } from './log.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

export function sniff(b) {
  if (b.length > 12) {
    if (b.readUInt32BE(0) === 0x89504e47) return '.png';
    if (b[0] === 0xff && b[1] === 0xd8) return '.jpg';
    if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return '.webp';
  }
  return null;
}

async function download(url) {
  if (!/^https:\/\//.test(url) && !process.env.CARD_STUDIO_TEST) throw new Error('Неожиданный адрес картинки');
  const r = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!r.ok) throw new Error(`Картинка не скачалась (${r.status})`);
  const data = Buffer.from(await r.arrayBuffer());
  const ext = sniff(data);
  if (!ext) throw new Error('Сервис вернул не картинку');
  return { data, ext };
}

const ratio = s => { const [a, b] = s.split(':').map(Number); return a / b; };
const nearest = (list, want) => list.filter(x => /^\d+:\d+$/.test(x)).sort((a, b) => Math.abs(Math.log(ratio(a) / ratio(want))) - Math.abs(Math.log(ratio(b) / ratio(want))))[0];

// ---------------------------------------------------------------- Magnific
function magnific(mcp) {
  const uploaded = new Map();
  const ref = async file => {
    const key = `${file}:${(await fs.stat(file)).mtimeMs}`;
    if (!uploaded.has(key)) {
      const mimeType = MIME[path.extname(file)];
      const up = await mcp.call('creations_request_upload', { mimeType });
      const u = up.uploads?.[0] || up;
      const r = await fetch(u.proxyUploadUrl, { method: 'PUT', headers: { 'content-type': mimeType }, body: await fs.readFile(file) });
      if (!r.ok) throw new Error(`Magnific: не принял картинку-основу (${r.status})`);
      const f = await mcp.call('creations_finalize_upload', { path: u.path, fileName: path.basename(file), visible: false });
      const id = f.results?.[0]?.identifier || f.identifier;
      if (!id) throw new Error('Magnific: не принял картинку-основу');
      uploaded.set(key, id);
    }
    return uploaded.get(key);
  };
  const args = ({ model, prompt, aspect, count, resolution }) => ({ mode: model || 'imagen-nano-banana-3', prompt, aspectRatio: aspect, count, resolution: resolution || '1k' });
  return {
    id: 'magnific', name: 'Magnific', kind: 'oauth', mcp,
    defaults: [
      { id: 'imagen-nano-banana-3', name: 'Nano Banana 3 (Gemini)' },
      { id: 'gpt-2-6', name: 'GPT Image 2.6 (OpenAI)' },
      { id: 'magnific-one', name: 'Magnific One' },
    ],
    async models() {
      const r = await mcp.call('images_models_list', {});
      return (r.models || []).filter(m => m.available !== false && m.slug !== 'auto' && m.supportsReferences).map(m => ({ id: m.slug, name: m.name }));
    },
    async cost(o) {
      const r = await mcp.call('simulate_cost', { tool: 'images_generate', arguments: args(o) });
      return r.credits == null ? null : `${r.credits} кредитов Magnific`;
    },
    async generate(o) {
      const references = [];
      for (const f of o.refs) references.push({ type: 'image', identifier: await ref(f) });
      const r = await mcp.call('images_generate', { ...args(o), ...(references.length ? { references } : {}) });
      const ids = (r.creations || []).map(c => c.identifier);
      if (!ids.length) throw new Error('Magnific: задача не создана');
      const end = Date.now() + 10 * 60_000;
      for (;;) {
        const w = await mcp.call('creations_wait', { creationIdentifiers: ids, timeoutSeconds: 50 });
        const all = w.results || [];
        if (w.allTerminal) {
          const urls = all.map(x => x.results?.url).filter(Boolean);
          if (!urls.length) throw new Error('Magnific: генерация не удалась, возможно, сработал фильтр');
          return Promise.all(urls.map(download));
        }
        if (Date.now() > end) throw new Error('Magnific: слишком долго, посмотрите результат в самом Magnific');
        await sleep(1500);
      }
    },
  };
}

// ---------------------------------------------------------------- Krea
function krea(mcp) {
  const schemas = new Map();
  const schema = async model => {
    if (!schemas.has(model)) schemas.set(model, (await mcp.call('get_model_schema', { model })).inputSchema?.properties || {});
    return schemas.get(model);
  };
  const input = async ({ model, prompt, aspect, resolution }, urls = []) => {
    const p = await schema(model);
    const i = { prompt };
    if (p.aspect_ratio?.enum) i.aspect_ratio = nearest(p.aspect_ratio.enum, aspect);
    else if (p.width && p.height) { i.width = 832; i.height = Math.round(832 / ratio(aspect) / 16) * 16; }
    const want = (resolution || '1k').toUpperCase();
    if (p.resolution?.enum) i.resolution = p.resolution.enum.includes(want) ? want : p.resolution.enum[0];
    if (urls.length) {
      if (p.image_urls) i.image_urls = urls;
      else if (p.image_url) i.image_url = urls[0];
      else throw new Error('Krea: эта модель не умеет брать картинку за основу, выберите другую');
    }
    return i;
  };
  const upload = async file => {
    const g = await mcp.call('get_upload_url', {});
    const target = typeof g === 'string' ? g.trim() : g.url || g.uploadUrl || g.upload_url;
    const form = new FormData();
    form.append('file', new Blob([await fs.readFile(file)], { type: MIME[path.extname(file)] }), path.basename(file));
    const r = await fetch(target, { method: 'POST', body: form });
    const t = await r.text();
    let u; try { const j = JSON.parse(t); u = j.image_url || j.url || j.asset_url || j.data?.url; } catch { /* текст */ }
    u ||= t.match(/https:\/\/[^\s"\\]+/)?.[0];
    if (!r.ok || !u) throw new Error(`Krea: не приняла картинку-основу (${r.status})`);
    return u;
  };
  return {
    id: 'krea', name: 'Krea', kind: 'oauth', mcp,
    defaults: [
      { id: 'google/nano-banana-3', name: 'Nano Banana 3 (Gemini)' },
      { id: 'openai/gpt-image-2.6-flare', name: 'GPT Image 2.6 (OpenAI)' },
      { id: 'krea/krea-3', name: 'Krea 3' },
    ],
    async models() {
      const r = await mcp.call('list_models', { category: 'image' });
      return (r.models || []).filter(m => !/layer/i.test(m.id)).map(m => ({ id: m.id, name: m.name }));
    },
    async cost(o) {
      const r = await mcp.call('generate_image', { model: o.model, input: await input(o), preflight: true });
      return r.compute_units == null ? null
        : `${Math.ceil(r.compute_units * o.count)} единиц Krea` + (r.available_compute_units != null ? `, осталось ${Math.floor(r.available_compute_units)}` : '');
    },
    async generate(o) {
      const urls = [];
      for (const f of o.refs) urls.push(await upload(f));
      const inp = await input(o, urls);
      const one = async () => {
        const s = await mcp.call('generate_image', { model: o.model, input: inp });
        const jobId = s.job_id || s.job?.job_id;
        if (!jobId) throw new Error('Krea: задача не создана');
        const end = Date.now() + 10 * 60_000;
        for (let wait = 2000; ; wait = Math.min(wait * 1.3, 8000)) {
          await sleep(wait);
          const j = await mcp.call('get_job', { jobId });
          if (j.status === 'completed') return Promise.all((j.result?.urls || []).slice(0, 1).map(download));
          if (j.status === 'failed' || j.status === 'cancelled') throw new Error(`Krea: ${j.error?.message || j.error?.code || 'генерация не удалась'}`);
          if (Date.now() > end) throw new Error('Krea: слишком долго, посмотрите результат в самой Krea');
        }
      };
      return settle(Array.from({ length: o.count }, one));
    },
  };
}

// Если из нескольких вариантов часть не удалась, отдаём те, что получились.
async function settle(list) {
  const r = await Promise.allSettled(list);
  const ok = r.filter(x => x.status === 'fulfilled').flatMap(x => x.value);
  if (!ok.length) throw r[0].reason;
  return ok;
}

// ---------------------------------------------------------------- ChatGPT через Codex
// Codex CLI входит по подписке ChatGPT и умеет рисовать встроенным инструментом.
function run(args, { input, cwd, timeout, bin = process.env.CODEX_BIN || 'codex', name = 'ChatGPT', exe = false, extra, line }) {
  return new Promise((resolve, reject) => {
    // Чужие ключи и настройки API не передаём: списываться должно только с подписки. На Windows регистр имён бывает любым.
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(OPENAI|CODEX|GEMINI|GOOGLE_API|GOOGLE_GENAI)_/i.test(k))), ...extra };
    const win = process.platform === 'win32', viaShell = win && !exe;
    // На Windows codex — это .cmd, его запускает только оболочка. Сюда не попадает текст пользователя: он идёт через stdin.
    const p = viaShell ? spawn([bin, ...args].map(a => `"${a}"`).join(' '), { cwd, env, shell: true, windowsHide: true }) : spawn(bin, args, { cwd, env, windowsHide: true });
    let out = '', err = '';
    const t = setTimeout(() => {
      if (win) spawn('taskkill', ['/pid', String(p.pid), '/t', '/f']); else p.kill();
      reject(new Error(`${name}: слишком долго, попробуйте ещё раз`));
    }, timeout);
    const dec = new StringDecoder('utf8'); let rest = '';
    p.stdout.on('data', d => { const t = dec.write(d); out += t; if (!line) return; rest += t; const l = rest.split('\n'); rest = l.pop(); l.forEach(line); });
    p.stderr.setEncoding('utf8'); p.stderr.on('data', d => { err += d; });
    p.on('error', e => { clearTimeout(t); reject(e); });
    p.on('close', code => { clearTimeout(t); resolve({ code, out, err }); });
    p.stdin.on('error', () => {});
    p.stdin.end(input || '');
  });
}

async function walk(dir, since, acc = []) {
  for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) await walk(f, since, acc);
    else if (MIME[path.extname(f).toLowerCase()] && (await fs.stat(f)).mtimeMs >= since) acc.push(f);
  }
  return acc;
}

/** События Codex по-русски. Незнакомые показываем как есть, чтобы ничего не пропало. */
function codexEvent(text) {
  let e; try { e = JSON.parse(text); } catch { return; }
  const i = e.item || {}, end = e.type === 'item.completed';
  if (e.type === 'error' || e.type === 'turn.failed') return void log('Codex', `ошибка: ${e.message || e.error?.message || ''}`);
  if (e.type === 'turn.started') return void log('Codex', 'соединился с ChatGPT, запрос принят');
  if (e.type === 'turn.completed') return void log('Codex', 'ChatGPT закончил ответ');
  if (!e.type?.startsWith('item.') || e.type === 'item.updated' || i.type === 'reasoning') return;
  if (i.type === 'agent_message') return void (end && log('Codex', `ответ: ${i.text}`));
  if (i.type === 'error') return void log('Codex', `сообщение: ${i.message}`);
  if (i.type === 'command_execution') return void log('Codex', end ? `команда закончена, код ${i.exit_code}` : 'выполняет команду, чтобы сохранить файл');
  log('Codex', `${/image/i.test(i.type) ? 'рисование' : i.type}: ${end ? i.status || 'готово' : 'начато'}`);
}

function chatgpt(secretsDir) {
  // У Card Studio свой вход в Codex, только по подписке. Общие настройки Codex на этом компьютере
  // (там может быть API-ключ или другой поставщик) не читаем и не меняем.
  const home = path.join(secretsDir, 'codex');
  const codex = async (args, o) => {
    await fs.mkdir(home, { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(home, 'config.toml'), 'forced_login_method = "chatgpt"\ncli_auth_credentials_store = "file"\n\n[features]\nimage_generation = true\nplugins = false\napps = false\n');
    return run(args, { ...o, extra: { CODEX_HOME: home } });
  };
  let queue = Promise.resolve(); // по одной: так готовую картинку не спутать с соседней
  return {
    id: 'chatgpt', name: 'ChatGPT', kind: 'cli',
    defaults: [{ id: 'codex', name: 'GPT Image через Codex' }],
    async status() {
      if (this.busy) return { ok: false, pending: this.busy };
      const error = this.error;
      try {
        const r = await codex(['login', 'status'], { timeout: 20_000 });
        const t = (r.out + r.err).trim();
        if (r.code === 0 && /chatgpt/i.test(t)) return { ok: true };
        if (r.code === 0 || /logged in|api key/i.test(t)) return { ok: false, error };
      } catch { /* нет программы */ }
      return { ok: false, install: true, error };
    },
    /** Ставит Codex, если его нет, и открывает вход ChatGPT в браузере. Ждать не нужно: ход виден в status(). */
    async connect() {
      if (this.busy) return;
      const { install } = await this.status();
      this.error = null;
      this.busy = install ? 'Устанавливаю Codex, это около минуты…' : 'Подтвердите вход во вкладке ChatGPT, она уже открылась…';
      (async () => {
        try {
          if (install) {
            const r = await run(['install', '-g', '@openai/codex'], { bin: 'npm', timeout: 5 * 60_000 });
            if (r.code !== 0) throw new Error(`Codex не установился: ${(r.err || r.out).trim().slice(-250)}`);
            this.busy = 'Подтвердите вход во вкладке ChatGPT, она уже открылась…';
          }
          log('ChatGPT', 'открываю вход в браузере');
          const r = await codex(['login'], { timeout: 5 * 60_000 });
          if (r.code !== 0) throw new Error(`Вход не завершён: ${(r.err || r.out).trim().slice(-250)}`);
        } catch (e) { this.error = e.message; } finally { this.busy = null; }
      })();
    },
    async models() { return this.defaults; },
    async cost() { return 'Из лимита подписки ChatGPT'; },
    async generate(o) {
      const attempt = async () => {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'card-studio-'));
        try {
          const imgs = [];
          for (const [n, f] of o.refs.entries()) {
            const name = `ref${n}${path.extname(f)}`;
            await fs.copyFile(f, path.join(dir, name));
            imgs.push('-i', name);
          }
          const input = [
            'Use your built-in image generation tool to create exactly one image. Do not draw it with code, do not use an API key or a script.',
            `Aspect ratio: ${o.aspect} (portrait).`,
            o.refs.length ? 'The attached image is the reference to work from.' : '',
            'Save or copy the final image into the current directory as result.png, then stop.',
            'If no image was made, answer with one short sentence in Russian: the exact reason the tool gave.',
            '', 'Image description:', o.prompt,
          ].join('\n');
          log('ChatGPT', 'отправляю запрос через Codex. Соединение: подписка ChatGPT, API-ключ не используется');
          const made = path.join(home, 'generated_images'), old = new Set(await walk(made, 0));
          const r = await codex(['exec', ...imgs, '--skip-git-repo-check', '--ephemeral', '--sandbox', 'workspace-write', '--color', 'never', '--json', '-o', 'answer.txt', '-'], { input, cwd: dir, timeout: 10 * 60_000, line: codexEvent });
          // Codex кладёт рисунок в свою папку, а копия в рабочей папке на Windows получается не всегда.
          const files = [...(await walk(dir, 0)).filter(f => /^result/.test(path.basename(f))), ...(await walk(made, 0)).filter(f => !old.has(f)).reverse()];
          if (!files.length) {
            // Причину берём из ответа Codex. Весь журнал для этого не годится: в нём есть наш запрос и его внутренние инструкции.
            const said = (await fs.readFile(path.join(dir, 'answer.txt'), 'utf8').catch(() => '')).trim(), broke = r.out.split('\n').map(l => { try { const e = JSON.parse(l); return e.type === 'error' || e.type === 'turn.failed' ? e.message || e.error?.message || '' : ''; } catch { return ''; } }).filter(Boolean).pop() || '', why = `${broke} ${said}`.trim() || r.err.slice(-1500);
            await fs.writeFile(path.join(home, 'last-error.txt'), clean(`${new Date().toISOString()} code ${r.code}\n${broke}\n${said}\n\n${r.err.slice(-20_000)}`)).catch(() => {});
            if (/usage limit|rate.?limit|\b429\b|лимит/i.test(why)) throw final('ChatGPT: лимит подписки закончился. Подождите, пока он обновится, или продолжите в другом сервисе.');
            if (/not logged in|\b401\b|sign in again|log in again/i.test(why)) throw final('ChatGPT: вход закончился, войдите снова в подключениях');
            if (!old.size && /OPENAI_API_KEY|image_gen/i.test(why)) throw Object.assign(new Error('ChatGPT: в этой версии Codex нет рисования по подписке. Попробуйте позже или возьмите другой сервис. Платный API не использовался.'), { update: true });
            throw new Error(`ChatGPT не нарисовал картинку. ${said || broke ? `Его ответ: «${(said || broke).slice(0, 300)}»` : 'Причину он не назвал.'} Можно повторить или поменять описание картинки.`);
          }
          const data = await fs.readFile(files[0]);
          const ext = sniff(data);
          if (!ext) throw new Error('ChatGPT: вернул не картинку');
          return [{ data, ext }];
        } finally { await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); }
      };
      const final = t => Object.assign(new Error(t), { final: true });
      /** Случайный сбой повторяем один раз сами. Старый Codex сначала обновляем. */
      const one = async () => {
        try { return await attempt(); } catch (e) {
          if (e.final) throw e;
          log('ChatGPT', `не получилось: ${e.message}`);
          log('ChatGPT', e.update ? 'обновляю Codex и пробую ещё раз' : 'пробую ещё раз');
          if (e.update && !process.env.CODEX_BIN) await run(['install', '-g', '@openai/codex@latest'], { bin: 'npm', timeout: 5 * 60_000 }).catch(() => {});
          return attempt();
        }
      };
      // По одной за раз, чтобы не упереться в лимит подписки.
      const out = [];
      let err;
      for (let i = 0; i < o.count; i++) { try { out.push(...await (queue = queue.catch(() => {}).then(one))); } catch (e) { err = e; break; } }
      if (!out.length) throw err;
      return out;
    },
  };
}

// ---------------------------------------------------------------- Gemini через Antigravity CLI
// Официальная программа Google (agy) входит по подписке Google AI. Запускать её из других программ Google разрешает,
// а брать её токены нельзя, поэтому их здесь никто не читает.
function gemini() {
  const win = process.platform === 'win32', home = os.homedir();
  const brain = path.join(process.env.AGY_DATA || path.join(home, '.gemini', 'antigravity-cli'), 'brain');
  const find = async () => {
    if (process.env.AGY_BIN) return process.env.AGY_BIN;
    const f = win ? path.join(process.env.LOCALAPPDATA || '', 'agy', 'bin', 'agy.exe') : path.join(home, '.local', 'bin', 'agy');
    return fs.access(f).then(() => f, () => 'agy');
  };
  const agy = async (args, o) => run(args, { bin: await find(), exe: true, name: 'Gemini', ...o });
  const signedIn = async () => (await agy(['login', '--status'], { timeout: 30_000 })).code === 0;
  const install = () => (win
    ? run(['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://antigravity.google/cli/install.ps1 | iex'], { bin: 'powershell.exe', exe: true, name: 'Gemini', timeout: 10 * 60_000 })
    : run(['-c', 'set -o pipefail; curl -fsSL https://antigravity.google/cli/install.sh | bash'], { bin: 'bash', name: 'Gemini', timeout: 10 * 60_000 }));
  /** Вход идёт в отдельном окне: программа Google может попросить вставить туда код из браузера. */
  const login = async () => {
    const bin = await find();
    if (process.env.AGY_BIN || !['win32', 'darwin'].includes(process.platform)) return void await agy(['login'], { timeout: 5 * 60_000 });
    let closed = false, tmp;
    if (win) {
      const p = spawn('cmd.exe', ['/d', '/s', '/c', `"start "Google" /wait "${bin}" login"`], { windowsVerbatimArguments: true });
      p.on('error', () => { closed = true; }); p.on('close', () => { closed = true; });
    } else {
      tmp = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'card-studio-')), 'google.command');
      await fs.writeFile(tmp, `#!/bin/bash\n"${bin}" login\n`, { mode: 0o700 });
      spawn('open', [tmp]).on('error', () => { closed = true; });
    }
    try {
      for (const end = Date.now() + 5 * 60_000; Date.now() < end && !closed;) { await sleep(3000); if (await signedIn()) return; }
    } finally { if (tmp) await fs.rm(path.dirname(tmp), { recursive: true, force: true }).catch(() => {}); }
  };
  const SHAPES = ['1:1', '16:9', '9:16', '3:2', '2:3'];
  const LIMIT = 'Gemini: лимит подписки закончился. Он обновляется каждые несколько часов. Продолжить можно в другом сервисе.';
  return {
    id: 'gemini', name: 'Gemini', kind: 'cli',
    defaults: [{ id: 'agy', name: 'Nano Banana по подписке Google' }],
    async status() {
      if (this.busy) return { ok: false, pending: this.busy };
      try { return await signedIn() ? { ok: true } : { ok: false, error: this.error }; } catch { return { ok: false, install: true, error: this.error }; }
    },
    async connect() {
      if (this.busy) return;
      const need = (await this.status()).install;
      const wait = 'Открылось окно входа Google. Выберите в браузере аккаунт с подпиской. Если окно попросит код, скопируйте его из браузера туда…';
      this.error = null;
      this.busy = need ? 'Устанавливаю программу Google, это может занять пару минут…' : wait;
      (async () => {
        try {
          if (need) {
            const r = await install();
            if (r.code !== 0) throw new Error(`Программа Google не установилась: ${(r.err || r.out).trim().slice(-250)}`);
            this.busy = wait;
          }
          await login();
          if (!await signedIn()) throw new Error('Вход в Google не завершён, попробуйте ещё раз');
        } catch (e) { this.error = e.code === 'ENOENT' ? 'Программа Google не найдена после установки. Перезапустите Card Studio.' : e.message; } finally { this.busy = null; }
      })();
    },
    async models() { return this.defaults; },
    async cost() { return 'Из лимита подписки Google, он небольшой'; },
    async generate(o) {
      const one = async () => {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'card-studio-'));
        try {
          const refs = [];
          for (const [n, f] of o.refs.entries()) { const t = path.join(dir, `ref${n}${path.extname(f)}`); await fs.copyFile(f, t); refs.push(t); }
          const prompt = [
            'Invoke the image-generator subagent exactly once to create exactly one image with generate_image. Do not retry after success, do not write code, do not run commands, do not search the web.',
            `AspectRatio: ${nearest(SHAPES, o.aspect)}.`,
            refs.length ? `ImagePaths (reference to work from): ${JSON.stringify(refs)}` : '',
            'Wait until the subagent has finished and the image file exists. Do not answer or end your turn before that. Then stop.', '', 'Image description:', o.prompt,
          ].join('\n');
          // Программе оставлено только рисование: ни команд, ни сети, ни чужих файлов.
          const settings = JSON.stringify({ permissions: { deny: ['command(*)', 'read_url(*)', 'execute_url(*)', 'mcp(*)', 'write_file(*)', 'read_file(*)'] } });
          log('Gemini', 'отправляю запрос через программу Google Antigravity. Соединение: подписка Google, API-ключ не используется');
          const r = await agy(['-p', prompt, '--output-format', 'json', '--sandbox', '--settings', settings], { cwd: dir, timeout: 6 * 60_000 });
          let j = {};
          try { j = JSON.parse(r.out.trim().split('\n').pop()); } catch { /* разберём текст ниже */ }
          const id = /^[\w-]+$/.test(j.conversation_id || '') ? j.conversation_id : null;
          const files = id ? (await walk(path.join(brain, id), 0)).filter(f => !/^ref\d/.test(path.basename(f))) : [];
          if (!files.length) {
            const why = `${j.error || ''} ${j.response || ''} ${r.err}`.trim() || r.out.trim();
            if (/quota|\b429\b|RESOURCE_EXHAUSTED|rate.?limit/i.test(why)) throw new Error(LIMIT);
            if (/authentication required|not (logged|signed) in/i.test(why)) throw new Error('Gemini: вход закончился, войдите снова в подключениях');
            throw Object.assign(new Error(`Gemini: картинки нет. ${why.slice(0, 300)}`), { again: true });
          }
          const times = await Promise.all(files.map(async f => (await fs.stat(f)).mtimeMs));
          const data = await fs.readFile(files[times.indexOf(Math.max(...times))]), ext = sniff(data);
          if (!ext) throw new Error('Gemini: вернул не картинку');
          return [{ data, ext }];
        } finally { await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); }
      };
      const out = [];
      let err;
      // Программа Google иногда заканчивает раньше, чем готова картинка. Такой сбой повторяем один раз.
      const sure = () => one().catch(e => { if (!e.again) throw e; log('Gemini', `не получилось: ${e.message}`); log('Gemini', 'пробую ещё раз'); return one(); });
      for (let i = 0; i < o.count; i++) { try { out.push(...await sure()); } catch (e) { err = e; break; } }
      if (!out.length) throw err;
      return out;
    },
  };
}

/** Одной строкой: чем и через что подключены. Для журнала. */
const HOW = { magnific: 'вход через браузер, кредиты подписки Magnific, API-ключа нет', krea: 'вход через браузер, единицы подписки Krea, API-ключа нет', chatgpt: 'программа Codex, вход по подписке ChatGPT, API-ключ отключён', gemini: 'программа Google Antigravity, вход по подписке Google, API-ключ отключён' };
export const how = v => HOW[v.id];
export const codexVersion = async () => { try { return (await run(['--version'], { timeout: 20_000 })).out.trim().replace(/^codex-cli\s*/, '').slice(0, 30); } catch { return ''; } };

export function createVendors({ secretsDir, redirectUri }) {
  const m = new McpClient({ id: 'magnific', name: 'Magnific', url: process.env.MAGNIFIC_MCP_URL || 'https://mcp.magnific.com', secretsDir, redirectUri });
  const k = new McpClient({ id: 'krea', name: 'Krea', url: process.env.KREA_MCP_URL || 'https://api.krea.ai/mcp', secretsDir, redirectUri });
  const list = [magnific(m), krea(k), chatgpt(secretsDir), gemini()];
  for (const v of list) v.status ||= async () => ({ ok: await v.mcp.connected() });
  return new Map(list.map(v => [v.id, v]));
}
