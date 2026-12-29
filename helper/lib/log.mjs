// Журнал в окне запуска: видно, какой сервис, какое соединение и чем закончилось.
// Последний запуск лежит ещё и в файле log.txt. Ключи, коды входа и почта сюда не попадают.
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';

const about = new AsyncLocalStorage();
let file = null;

export const clean = t => String(t)
  .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]+/gi, '$1 ***')
  .replace(/\beyJ[\w-]+(\.[\w-]+)*/g, '***')
  .replace(/\b(sk|pk|rk|sess|ghp|gho|AIza)[-_]?[\w-]{12,}/g, '***')
  .replace(/([?&#"']?\b(?:access_token|refresh_token|id_token|token|code|state|client_secret|api_?key|signature|sig|x-amz-[\w-]+|x-goog-[\w-]+)\b["']?\s*[=:]\s*["']?)[^\s&"',}]+/gi, '$1***')
  .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '***')
  .replace(/[\x00-\x08\x0b-\x1f\x7f\x1b]/g, '');

/** Файл начинается заново при каждом запуске. */
export function logTo(f) { file = f; try { fs.writeFileSync(f, ''); } catch { file = null; } }
export function log(who, text) {
  const job = about.getStore();
  const line = `${new Date().toLocaleTimeString('ru', { hour12: false })}  ${[job, who, clean(text).replace(/\s+/g, ' ').trim().slice(0, 700)].filter(Boolean).join(' | ')}`;
  console.log(line);
  if (file) try { fs.appendFileSync(file, `${line}\n`); } catch { /* журнал не важнее работы */ }
}
/** Все строки внутри fn помечаются именем карты. */
export const logAs = (name, fn) => about.run(clean(name).slice(0, 60), fn);
export const secs = from => `${((Date.now() - from) / 1000).toFixed(1).replace('.', ',')} с`;
