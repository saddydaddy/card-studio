// Google Диск. Сайту доступны только файлы, которые человек сам выбрал в окне Google или сохранил отсюда (право drive.file).
// Пропуск Google живёт около часа и только в памяти страницы.
const [CLIENT, KEY] = (document.querySelector('meta[name=card-studio-google]')?.content || '').split('|');
export const hasDrive = Boolean(CLIENT);
const API = 'https://www.googleapis.com/', SCOPE = 'https://www.googleapis.com/auth/drive.file', FIELDS = 'id,name,headRevisionId';
const mb = n => (n / 1e6).toFixed(1).replace('.', ',');

const script = (src, ready) => new Promise((ok, no) => {
  if (ready()) return ok();
  const s = document.createElement('script');
  s.src = src; s.onload = ok; s.onerror = () => { s.remove(); no(new Error('Google не открылся. Проверьте интернет и блокировщик рекламы.')); };
  document.head.append(s);
});
let loading;
/** Готовим окна Google заранее, чтобы Chrome не заблокировал их после нажатия. */
export const prepare = () => loading ||= Promise.all([
  script('https://accounts.google.com/gsi/client', () => globalThis.google?.accounts?.oauth2),
  script('https://apis.google.com/js/api.js', () => globalThis.gapi?.load).then(() => new Promise((ok, no) => gapi.load('picker', { callback: ok, onerror: () => no(new Error('Окно выбора Google не загрузилось, повторите')) }))),
]).catch(e => { loading = null; throw e; });

let token = '', until = 0;
async function signIn() {
  await prepare();
  if (token && Date.now() < until) return token;
  return new Promise((ok, no) => {
    google.accounts.oauth2.initTokenClient({
      client_id: CLIENT, scope: SCOPE, prompt: '',
      callback: r => {
        if (r.error || !google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) return no(new Error('Google не дал доступ к файлам. Нажмите ещё раз и поставьте галочку доступа к Диску.'));
        token = r.access_token; until = Date.now() + (r.expires_in - 60) * 1000; ok(token);
      },
      error_callback: e => no(new Error(e.type === 'popup_failed_to_open' ? 'Chrome заблокировал окно Google. Разрешите всплывающие окна для этого сайта.' : 'Окно входа в Google закрыто')),
    }).requestAccessToken();
  });
}
async function call(url, o = {}) {
  const r = await fetch(url, { ...o, headers: { ...o.headers, authorization: `Bearer ${token}` } }).catch(() => { throw new Error('Нет связи с Google Диском, повторите'); });
  if (r.ok) return r;
  if (r.status === 401) token = '';
  const e = (await r.json().catch(() => ({}))).error;
  const text = r.status === 401 ? 'Вход в Google устарел, нажмите ещё раз' : e?.errors?.[0]?.reason === 'storageQuotaExceeded' ? 'На Google Диске кончилось место' : r.status === 404 ? 'Файл на Google Диске не найден' : `Google Диск ответил: ${e?.message || r.status}`;
  throw Object.assign(new Error(text), { status: r.status });
}
const pick = () => new Promise(ok => {
  const P = google.picker, view = new P.DocsView(P.ViewId.DOCS).setMode(P.DocsViewMode.LIST).setQuery('.cards');
  const b = new P.PickerBuilder().setAppId(CLIENT.split('-')[0]).setOAuthToken(token).setOrigin(location.origin).setLocale('ru').setTitle('Выберите файл игры').addView(view)
    .setCallback(d => { if (d.action === P.Action.PICKED) ok(d.docs[0].id); else if (d.action === P.Action.CANCEL) ok(null); });
  if (KEY) b.setDeveloperKey(KEY);
  b.build().setVisible(true);
});

/** Человек выбирает файл на своём Диске. Возвращает { file, link } или null, если передумал. */
export async function openFromDrive(say) {
  say('Жду вход в Google…'); await signIn();
  say('Выберите файл игры в окне Google'); const id = await pick();
  if (!id) return null;
  say('Открываю файл с Google Диска…');
  const info = await (await call(`${API}drive/v3/files/${id}?supportsAllDrives=true&fields=${FIELDS}`)).json();
  const r = await call(`${API}drive/v3/files/${id}?supportsAllDrives=true&alt=media`), from = r.body.getReader(), parts = []; let size = 0;
  for (let x; !(x = await from.read().catch(() => { throw new Error('Связь прервалась, повторите'); })).done;) { parts.push(x.value); size += x.value.length; say(`Скачано с Google Диска: ${mb(size)} МБ`); }
  return { file: new Blob(parts), link: { id, name: info.name, rev: info.headRevisionId } };
}
/** Сохраняет колоду в её файл на Диске. Если файла нет или его там уже изменили, создаёт новый, чтобы ничего не затереть. */
export async function saveToDrive(make, name, link, say) {
  say('Жду вход в Google…'); await signIn();
  const blob = await make(); let same = false;
  if (link) {
    say('Проверяю файл на Диске…');
    try { const f = await (await call(`${API}drive/v3/files/${link.id}?supportsAllDrives=true&fields=${FIELDS},trashed,capabilities/canEdit`)).json(); same = !f.trashed && f.capabilities?.canEdit && f.headRevisionId === link.rev; }
    catch (e) { if (e.status !== 404) throw e; }
  }
  say(`Записываю на Google Диск: ${mb(blob.size)} МБ`);
  const file = link && !same ? `${name} ${new Date().toLocaleString('ru').replace(/[/:]/g, '-').replace(',', '').slice(0, 16)}.cards` : `${name}.cards`;
  const start = await call(`${API}upload/drive/v3/files${same ? `/${link.id}` : ''}?uploadType=resumable&supportsAllDrives=true&fields=${FIELDS}`, {
    method: same ? 'PATCH' : 'POST', headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': 'application/octet-stream' }, body: JSON.stringify(same ? {} : { name: file, mimeType: 'application/octet-stream' }),
  });
  const f = await (await call(start.headers.get('location'), { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: blob })).json();
  return { link: { id: f.id, name: f.name, rev: f.headRevisionId }, copy: Boolean(link && !same) };
}
