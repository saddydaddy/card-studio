// Сайт без сервера. Колоды, картинки и версии лежат в этом браузере (IndexedDB), рисует помощник на этом же компьютере.
// Отвечает на те же запросы, что и server.mjs, поэтому остальной программе всё равно, где она запущена.
const HELPER = 'http://localhost:4174/';
const SITE = new URL('./', location.href).href;
const fail = (status, text) => Object.assign(new Error(text), { status });
const DECK = /^[a-z0-9][a-z0-9-]{0,40}$/, FILE = /^[\w-]{1,80}\.(png|jpe?g|webp)$/i;
const id8 = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), x => x.toString(16).padStart(2, '0')).join('');
const isDeck = d => Array.isArray(d?.ranks) && Array.isArray(d.suits);

// Пока помощник не запущен, показываем только названия.
const VENDORS = [['magnific', 'Magnific', 'oauth'], ['krea', 'Krea', 'oauth'], ['chatgpt', 'ChatGPT', 'cli'], ['gemini', 'Gemini', 'cli']]
  .map(([id, name, kind]) => ({ id, name, kind, ok: false, local: true, helper: false, models: [{ id: '', name: 'Модель' }] }));

const open = () => new Promise((ok, no) => {
  const r = indexedDB.open('card-studio', 1);
  r.onupgradeneeded = () => { for (const s of ['decks', 'files', 'versions']) r.result.createObjectStore(s); };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(new Error('Браузер не даёт сохранять данные. Откройте сайт в обычном окне Chrome, не в режиме инкогнито.'));
});
/** Одна транзакция: либо записалось всё, либо ничего. */
const work = (db, stores, mode, fn) => new Promise((ok, no) => {
  const t = db.transaction(stores, mode); let out, bad;
  const wait = r => new Promise((a, b) => { r.onsuccess = () => a(r.result); r.onerror = () => b(r.error); });
  t.oncomplete = () => ok(out);
  t.onabort = () => no(bad || (t.error?.name === 'QuotaExceededError' ? new Error('В браузере кончилось место. Сохраните колоду файлом и освободите диск.') : t.error || new Error('Не сохранилось')));
  Promise.resolve(fn(Object.fromEntries(stores.map(s => [s, t.objectStore(s)])), wait)).then(x => { out = x; }, e => { bad = e; try { t.abort(); } catch { no(e); } });
});

async function sniff(blob) {
  const b = new Uint8Array(await blob.slice(0, 12).arrayBuffer()), s = String.fromCharCode(...b);
  return b[0] === 0x89 && s.slice(1, 4) === 'PNG' ? ['png', 'image/png'] : b[0] === 0xff && b[1] === 0xd8 ? ['jpg', 'image/jpeg'] : s.slice(0, 4) === 'RIFF' && s.slice(8) === 'WEBP' ? ['webp', 'image/webp'] : null;
}
const base64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => no(r.error); r.readAsDataURL(blob); });

async function helper(path, body) {
  const o = { method: body === undefined ? 'GET' : 'POST', headers: { 'x-card-studio': '1' }, body: body && JSON.stringify(body), targetAddressSpace: 'loopback' };
  const r = await fetch(HELPER + path, o).catch(async () => {
    const p = await navigator.permissions?.query({ name: 'loopback-network' }).catch(() => null);
    throw new Error(p?.state === 'denied' ? 'Chrome запретил сайту обращаться к этому компьютеру. Нажмите на значок слева от адреса сайта и разрешите доступ.' : 'Помощник не отвечает. Проверьте, что он запущен и окно не закрыто.');
  });
  if ((r.headers.get('content-type') || '').startsWith('image/')) return r.blob();
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw fail(r.status, j.error || `Ошибка ${r.status}`);
  return j;
}

export async function createStore() {
  const db = await open();
  // Картинки отдаёт sw.js. После Ctrl+Shift+R он не подключён, тогда открываем страницу ещё раз.
  if (!navigator.serviceWorker) throw new Error('Этот браузер не подходит. Откройте сайт в обычном окне Chrome.');
  await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) await Promise.race([new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true })), new Promise(r => setTimeout(r, 2000))]);
  if (!navigator.serviceWorker.controller) { location.reload(); await new Promise(() => {}); }

  // К компьютеру не обращаемся, пока человек сам не нажал «Подключить»: Chrome при этом задаёт вопрос.
  let use = localStorage.getItem('cs.helper') === '1';
  const getDeck = id => work(db, ['decks'], 'readonly', async (s, w) => { const d = await w(s.decks.get(id)); if (!d) throw fail(404, 'Колода не найдена'); return d; });
  const versionId = () => `${new Date().toISOString().replace(/\D/g, '').slice(0, 17)}-${id8().slice(0, 4)}`;
  const version = (deck, note) => { const id = versionId(); return [{ id, time: new Date().toISOString(), note, deck }, id]; };
  async function saveImage(id, blob) {
    const kind = await sniff(blob);
    if (!kind) throw fail(415, 'Подходят картинки PNG, JPG и WebP');
    const f = `art/${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${id8().slice(0, 8)}.${kind[0]}`;
    await work(db, ['files'], 'readwrite', s => { s.files.put(new Blob([blob], { type: kind[1] }), `${id}/${f}`); });
    return f;
  }

  const decks = {
    list: () => work(db, ['decks'], 'readonly', async (s, w) => (await w(s.decks.getAll())).map(d => ({ id: d.deck.id, name: d.deck.name }))),
    async create({ deck, from }) {
      if (!isDeck(deck) || !DECK.test(deck.id)) throw fail(400, 'Это не колода');
      navigator.storage?.persist?.().catch(() => {}); // просим браузер не чистить эти данные самому
      const rev = id8();
      await work(db, ['decks', 'files'], 'readwrite', async (s, w) => {
        if (await w(s.decks.get(deck.id))) throw fail(409, 'Такая колода уже есть');
        if (from) { const r = IDBKeyRange.bound(`${from}/`, `${from}/\uffff`), [k, v] = await Promise.all([w(s.files.getAllKeys(r)), w(s.files.getAll(r))]); k.forEach((x, i) => s.files.put(v[i], deck.id + x.slice(from.length))); }
        s.decks.put({ deck, rev }, deck.id);
      });
      return { rev };
    },
    async put(id, { deck, rev }) {
      if (deck?.id !== id || !isDeck(deck)) throw fail(400, 'Это не колода');
      const next = id8();
      await work(db, ['decks', 'versions'], 'readwrite', async (s, w) => {
        const old = await w(s.decks.get(id));
        if (!old) throw fail(404, 'Колода не найдена');
        if (old.rev !== rev) throw fail(409, 'Колоду изменили в другом окне');
        // Не чаще раза в 5 минут оставляем копию того, что было до правки.
        if (!(Date.now() - (old.copied || 0) < 300_000)) { const [v, k] = version(old.deck, ''); s.versions.put(v, k); old.copied = Date.now(); }
        s.decks.put({ deck, rev: next, copied: old.copied }, id);
      });
      return { rev: next };
    },
  };
  const versions = {
    list: () => work(db, ['versions'], 'readonly', async (s, w) => (await w(s.versions.getAll())).reverse().map(v => ({ id: v.id, time: v.time, note: v.note, program: '', app: false, menu: true, changed: [v.deck.id], decks: [v.deck.id] }))),
    save: note => work(db, ['decks', 'versions'], 'readwrite', async (s, w) => { for (const d of await w(s.decks.getAll())) { const [v, k] = version(d.deck, note); s.versions.put(v, k); } return {}; }),
    restore: (id, deckId) => work(db, ['decks', 'versions'], 'readwrite', async (s, w) => {
      const v = await w(s.versions.get(id)), now = await w(s.decks.get(deckId));
      if (!v || v.deck.id !== deckId || !now) throw fail(404, 'Нет такой версии');
      const [copy, k] = version(now.deck, 'Перед возвратом');
      s.versions.put(copy, k); s.decks.put({ deck: v.deck, rev: id8(), copied: Date.now() }, deckId);
      return { saved: k };
    }),
  };
  const generate = async ({ refs = [], ...b }) => {
    const pics = await Promise.all(refs.slice(0, 4).map(async f => { const x = await work(db, ['files'], 'readonly', (s, w) => w(s.files.get(`${b.deck}/${f}`))); if (!x) throw new Error('Нет картинки-основы'); return base64(x); }));
    return helper('generate', { ...b, refs: pics });
  };
  const job = async (id, deck) => {
    const j = await helper(`job/${id}`), files = [];
    if (j.status === 'running') return j;
    for (let n = 0; n < j.count; n++) files.push(await saveImage(deck, await helper(`job/${id}/${n}`)));
    return { ...j, files };
  };

  async function api(path, { method = 'GET', body } = {}) {
    const u = new URL(path, 'http://x/'), [a, id, c, d] = u.pathname.split('/').filter(Boolean).map(decodeURIComponent), get = method === 'GET';
    if (a === 'decks') {
      if (!id) return get ? decks.list() : decks.create(body);
      if (!c && get) { const { deck, rev } = await getDeck(id); return u.searchParams.get('rev') === rev ? { rev } : { deck, rev }; }
      if (!c) return decks.put(id, body);
      if (c === 'images') return { file: await saveImage(id, body) };
      if (['art', 'orig'].includes(c) && DECK.test(id) && FILE.test(d || '')) {
        const kind = await sniff(body); if (!kind) throw fail(415, 'Подходят картинки PNG, JPG и WebP');
        return work(db, ['decks', 'files'], 'readwrite', async (s, w) => { if (await w(s.decks.get(id))) throw fail(409, 'Такая колода уже есть'); s.files.put(new Blob([body], { type: kind[1] }), `${id}/${c}/${d}`); return {}; });
      }
    }
    if (a === 'versions') return get ? versions.list() : c === 'restore' ? versions.restore(id, body.deck) : versions.save(String(body.note || '').trim().slice(0, 80) || 'Сохранено вручную');
    if (a === 'vendors' && !id) { if (!use) return VENDORS; try { return (await helper('vendors')).map(v => ({ ...v, local: true, helper: true })); } catch { return VENDORS; } }
    if (a === 'vendors') return helper(`${c}/${id}`, get ? undefined : {});
    if (a === 'cost') return helper('cost', { ...body, refs: [] });
    if (a === 'generate') return generate(body);
    if (a === 'jobs') return job(id, u.searchParams.get('deck'));
    throw fail(404, 'Не найдено');
  }
  api.connect = async () => { await helper('vendors'); use = true; localStorage.setItem('cs.helper', '1'); };
  api.launcher = `@echo off
chcp 65001 >nul
title Card Studio helper
set "SITE=${SITE}"
set "BASE=%LOCALAPPDATA%\\CardStudioHelper"
if not exist "%BASE%\\lib" mkdir "%BASE%\\lib"
if not exist "%BASE%\\tools" mkdir "%BASE%\\tools"
echo Checking for updates...
for %%f in (lib/bridge.mjs lib/vendors.mjs lib/mcp.mjs lib/log.mjs tools/get-node.ps1) do curl.exe -fsSL -o "%BASE%\\%%f.new" "%SITE%helper/%%f" || goto old
for %%f in (lib\\bridge.mjs lib\\vendors.mjs lib\\mcp.mjs lib\\log.mjs tools\\get-node.ps1) do move /y "%BASE%\\%%f.new" "%BASE%\\%%f" >nul
goto node
:old
if not exist "%BASE%\\lib\\bridge.mjs" goto bad
echo No connection to the site, starting the saved copy.
:node
if exist "%BASE%\\.node\\node.exe" goto run
echo First start: downloading Node.js, about a minute...
powershell -NoProfile -ExecutionPolicy Bypass -File "%BASE%\\tools\\get-node.ps1"
if not exist "%BASE%\\.node\\node.exe" goto bad
:run
set "PATH=%BASE%\\.node;%PATH%"
set "SECRETS_DIR=%BASE%\\.secrets"
node "%BASE%\\lib\\bridge.mjs" "%SITE%"
pause
exit /b
:bad
echo.
echo Download failed. Check the internet connection and start this file again.
pause
`.replace(/\n/g, '\r\n');
  api.macLine = `curl -fsSL ${SITE}helper/tools/helper.sh | bash -s -- ${SITE}`;
  return api;
}
