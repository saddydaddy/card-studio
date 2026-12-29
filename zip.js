// Архив ZIP без сжатия: картинки уже сжаты. Нужен, чтобы отдать много файлов одним скачиванием.
const T = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc = d => { let c = ~0; for (let i = 0; i < d.length; i++) c = T[(c ^ d[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
const nums = list => { const b = new Uint8Array(list.reduce((n, [s]) => n + s, 0)), v = new DataView(b.buffer); let p = 0; for (const [s, x] of list) { s === 2 ? v.setUint16(p, x, true) : v.setUint32(p, x, true); p += s; } return b; };

/** files: [имя, Blob]. Возвращает Blob. */
export async function zip(files) {
  const parts = [], dir = []; let at = 0;
  for (const [name, blob] of files) {
    const n = new TextEncoder().encode(name), sum = crc(new Uint8Array(await blob.arrayBuffer()));
    const common = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, 0x21], [4, sum], [4, blob.size], [4, blob.size], [2, n.length], [2, 0]];
    parts.push(nums([[4, 0x04034b50], ...common]), n, blob);
    dir.push(nums([[4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]]), n);
    at += 30 + n.length + blob.size;
    if (at > 2e9) throw new Error('Слишком много данных для одного файла');
  }
  const size = dir.reduce((s, x) => s + x.length, 0);
  return new Blob([...parts, ...dir, nums([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, at], [2, 0]])], { type: 'application/zip' });
}

/** Читает архив из zip(). Другие архивы (со сжатием) не нужны. */
export async function unzip(blob) {
  const bad = () => new Error('Это не файл колоды Card Studio');
  const read = async (a, b) => new DataView(await blob.slice(a, b).arrayBuffer());
  if (blob.size < 22) throw bad();
  const end = await read(blob.size - 22, blob.size);
  if (end.getUint32(0, true) !== 0x06054b50) throw bad();
  const from = end.getUint32(16, true), d = await read(from, from + end.getUint32(12, true)), out = new Map();
  try {
    for (let p = 0, n = end.getUint16(10, true); n--;) {
      if (d.getUint32(p, true) !== 0x02014b50 || d.getUint16(p + 10, true) !== 0) throw bad();
      const size = d.getUint32(p + 24, true), len = d.getUint16(p + 28, true), at = d.getUint32(p + 42, true) + 30 + len;
      out.set(new TextDecoder().decode(new Uint8Array(d.buffer, p + 46, len)), blob.slice(at, at + size));
      p += 46 + len + d.getUint16(p + 30, true) + d.getUint16(p + 32, true);
    }
  } catch { throw bad(); }
  return out;
}
