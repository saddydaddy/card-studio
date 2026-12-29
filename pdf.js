// PDF без сторонних библиотек. Карту рисует тот же draw.js, но вместо canvas ему дают Ctx:
// он пишет линии, заливки и буквы контурами, поэтому при печати они остаются векторными.
// Растровыми остаются картинки в окне карты и мягкое свечение.
export const MM = 72 / 25.4;
const n = v => String(+v.toFixed(4)), mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

// ---------------------------------------------------------------- шрифты
const FILES = { Oswald: 'oswald-600', 'Saira Stencil One': 'saira-stencil', 'Russo One': 'russo', 'Playfair Display': 'playfair-700', 'Golos Text': 'golos-400' };
/** Контуры букв из TrueType. */
class Font {
  constructor(buf) {
    const d = this.d = new DataView(buf), t = this.t = {};
    for (let i = 0; i < d.getUint16(4); i++) { const p = 12 + 16 * i; t[String.fromCharCode(...new Uint8Array(buf, p, 4))] = d.getUint32(p + 8); }
    this.em = d.getUint16(t.head + 18); this.long = d.getInt16(t.head + 50); this.count = d.getUint16(t.hhea + 34); this.glyphs = new Map(); this.map = new Map();
    for (let i = 0; i < d.getUint16(t.cmap + 2); i++) {
      const s = t.cmap + d.getUint32(t.cmap + 8 + 8 * i);
      if (d.getUint16(s) !== 4) continue;
      const seg = d.getUint16(s + 6);
      for (let k = 0; k < seg; k += 2) {
        const end = d.getUint16(s + 14 + k), start = d.getUint16(s + 16 + seg + k), delta = d.getUint16(s + 16 + 2 * seg + k), at = s + 16 + 3 * seg + k, off = d.getUint16(at);
        for (let c = start; c <= end && c < 0xffff; c++) { let g = off ? d.getUint16(at + off + 2 * (c - start)) : c; if (g) g = (g + delta) & 0xffff; if (g) this.map.set(c, g); }
      }
      break;
    }
  }
  advance(g) { return this.d.getUint16(this.t.hmtx + 4 * Math.min(g, this.count - 1)); }
  at(g) { const { d, t } = this, f = i => (this.long ? d.getUint32(t.loca + 4 * i) : 2 * d.getUint16(t.loca + 2 * i)); return [t.glyf + f(g), f(g + 1) - f(g)]; }
  /** Список контуров; точка = [x, y, на линии ли она]. */
  outline(g, deep = 0) {
    if (this.glyphs.has(g)) return this.glyphs.get(g);
    const { d } = this, out = []; let [p, len] = this.at(g);
    if (len && deep < 6) {
      const k = d.getInt16(p); p += 10;
      if (k >= 0) {
        const ends = Array.from({ length: k }, (_, i) => d.getUint16(p + 2 * i)); p += 2 * k; p += 2 + d.getUint16(p);
        const total = k ? ends[k - 1] + 1 : 0, flags = [];
        while (flags.length < total) { const f = d.getUint8(p++); flags.push(f); if (f & 8) for (let r = d.getUint8(p++); r > 0; r--) flags.push(f); }
        const axis = (short, same) => { let v = 0; return flags.map(f => { if (f & short) { const x = d.getUint8(p++); v += f & same ? x : -x; } else if (!(f & same)) { v += d.getInt16(p); p += 2; } return v; }); };
        const xs = axis(2, 16), ys = axis(4, 32); let a = 0;
        for (const e of ends) { out.push(xs.slice(a, e + 1).map((x, i) => [x, ys[a + i], flags[a + i] & 1])); a = e + 1; }
      } else for (let f = 32; f & 32;) {
        f = d.getUint16(p); const id = d.getUint16(p + 2); p += 4; let x, y, a = 1, b = 0, c = 0, e = 1; const q = () => { p += 2; return d.getInt16(p - 2) / 16384; };
        if (f & 1) { x = d.getInt16(p); y = d.getInt16(p + 2); p += 4; } else { x = d.getInt8(p); y = d.getInt8(p + 1); p += 2; }
        if (f & 8) a = e = q(); else if (f & 64) { a = q(); e = q(); } else if (f & 128) { a = q(); b = q(); c = q(); e = q(); }
        if (!(f & 2)) x = y = 0;
        for (const l of this.outline(id, deep + 1)) out.push(l.map(([u, v, on]) => [a * u + c * v + x, b * u + e * v + y, on]));
      }
    }
    this.glyphs.set(g, out); return out;
  }
}
/** Контур буквы в команды пути: квадратичные кривые TrueType становятся кубическими. */
function trace(lines, X, Y) {
  const out = [];
  for (const l of lines) {
    if (l.length < 2) continue;
    const pts = [];
    l.forEach((a, i) => { const b = l[(i + 1) % l.length]; pts.push(a); if (!a[2] && !b[2]) pts.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 1]); });
    while (!pts[0][2]) pts.push(pts.shift());
    pts.push(pts[0]);
    let [px, py] = pts[0]; out.push(['m', X(px), Y(py)]);
    for (let i = 1; i < pts.length; i++) {
      const [x, y, on] = pts[i];
      if (on) { out.push(['l', X(x), Y(y)]); px = x; py = y; continue; }
      const [ex, ey] = pts[++i];
      out.push(['c', X(px + (x - px) * 2 / 3), Y(py + (y - py) * 2 / 3), X(ex + (x - ex) * 2 / 3), Y(ey + (y - ey) * 2 / 3), X(ex), Y(ey)]); px = ex; py = ey;
    }
    out.push(['h']);
  }
  return out;
}

// ---------------------------------------------------------------- цвета
const probe = canvasOf(1, 1).getContext('2d', { willReadFrequently: true });
const colors = new Map();
/** Любой цвет CSS в [r, g, b, a] от 0 до 1. */
function color(c) {
  if (!colors.has(c)) {
    probe.fillStyle = '#000'; probe.fillStyle = c; const s = probe.fillStyle;
    const m = s.match(/[\d.]+/g);
    colors.set(c, s[0] === '#' ? [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16) / 255).concat(1) : [m[0] / 255, m[1] / 255, m[2] / 255, +(m[3] ?? 1)]);
  }
  return colors.get(c);
}
class Gradient {
  constructor(type, coords) { Object.assign(this, { type, coords, stops: [] }); }
  addColorStop(p, c) { this.stops.push([p, color(c)]); }
  fn() {
    const s = [...this.stops].sort((a, b) => a[0] - b[0]);
    if (s[0][0] > 0) s.unshift([0, s[0][1]]); if (s.at(-1)[0] < 1) s.push([1, s.at(-1)[1]]);
    const one = (a, b) => `<</FunctionType 2/Domain[0 1]/N 1/C0[${a.slice(0, 3).map(n).join(' ')}]/C1[${b.slice(0, 3).map(n).join(' ')}]>>`, parts = s.slice(1).map((x, i) => one(s[i][1], x[1]));
    return parts.length === 1 ? parts[0] : `<</FunctionType 3/Domain[0 1]/Functions[${parts.join('')}]/Bounds[${s.slice(1, -1).map(x => n(x[0])).join(' ')}]/Encode[${parts.map(() => '0 1').join(' ')}]>>`;
  }
}

// ---------------------------------------------------------------- «canvas», который пишет PDF
const DPI = 300;
class Ctx {
  constructor(pdf, w, h) {
    Object.assign(this, { pdf, w, h, out: [], path: [], stack: [], res: { XObject: new Map(), ExtGState: new Map(), Pattern: new Map() }, base: [1, 0, 0, -1, 0, h] });
    Object.assign(this, { m: this.base, fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineJoin: 'miter', globalAlpha: 1, font: '10px sans-serif', textAlign: 'start', textBaseline: 'alphabetic', shadowColor: '#000', shadowBlur: 0, now: {} });
    this.ruler = canvasOf(1, 1).getContext('2d');
    this.cm(this.base, true);
  }
  static KEEP = ['m', 'fillStyle', 'strokeStyle', 'lineWidth', 'lineJoin', 'globalAlpha', 'font', 'textAlign', 'textBaseline', 'shadowColor', 'shadowBlur', 'now'];
  cm(a, raw) { this.out.push(`${a.map(n).join(' ')} cm`); if (!raw) this.m = mul(this.m, a); }
  save() { this.stack.push(Object.fromEntries(Ctx.KEEP.map(k => [k, this[k]]))); this.now = { ...this.now }; this.out.push('q'); }
  restore() { if (!this.stack.length) return; Object.assign(this, this.stack.pop()); this.out.push('Q'); }
  setTransform(...a) { this.cm(a); } // draw.js зовёт его один раз, в самом начале
  translate(x, y) { this.cm([1, 0, 0, 1, x, y]); }
  scale(x, y) { this.cm([x, 0, 0, y, 0, 0]); }
  rotate(a) { const c = Math.cos(a), s = Math.sin(a); this.cm([c, s, -s, c, 0, 0]); }
  // путь
  beginPath() { this.path = []; }
  moveTo(x, y) { this.path.push(['m', x, y]); this.p = [x, y]; }
  lineTo(x, y) { this.path.push([this.path.length ? 'l' : 'm', x, y]); this.p = [x, y]; }
  bezierCurveTo(...a) { this.path.push(['c', ...a]); this.p = a.slice(4); }
  quadraticCurveTo(x, y, ex, ey) { const [px, py] = this.p; this.bezierCurveTo(px + (x - px) * 2 / 3, py + (y - py) * 2 / 3, ex + (x - ex) * 2 / 3, ey + (y - ey) * 2 / 3, ex, ey); }
  closePath() { this.path.push(['h']); }
  rect(x, y, w, h) { this.path.push(['m', x, y], ['l', x + w, y], ['l', x + w, y + h], ['l', x, y + h], ['h']); }
  arc(x, y, r, a, b) {
    const full = b - a >= Math.PI * 2, sweep = full ? Math.PI * 2 : b - a, k = Math.ceil(sweep / (Math.PI / 2)), s = sweep / k, q = 4 / 3 * Math.tan(s / 4) * r, at = t => [x + r * Math.cos(t), y + r * Math.sin(t)];
    this.path.push([this.path.length && !full ? 'l' : 'm', ...at(a)]);
    for (let i = 0; i < k; i++) { const u = a + i * s, v = u + s, [ux, uy] = at(u), [vx, vy] = at(v); this.path.push(['c', ux - q * Math.sin(u), uy + q * Math.cos(u), vx + q * Math.sin(v), vy - q * Math.cos(v), vx, vy]); }
    if (full) this.path.push(['h']);
    this.p = at(a + sweep);
  }
  roundRect(x, y, w, h, r) {
    if (!r) return this.rect(x, y, w, h);
    const q = r * .44772, R = x + w, B = y + h;
    this.path.push(['m', x + r, y], ['l', R - r, y], ['c', R - q, y, R, y + q, R, y + r], ['l', R, B - r], ['c', R, B - q, R - q, B, R - r, B], ['l', x + r, B], ['c', x + q, B, x, B - q, x, B - r], ['l', x, y + r], ['c', x, y + q, x + q, y, x + r, y], ['h']);
  }
  draw(path, op) { if (path.length) this.out.push(path.map(([c, ...a]) => (a.length ? `${a.map(n).join(' ')} ${c}` : c)).join('\n'), op); }
  // краска
  name(kind, key, make) { const id = this.pdf.shared(`${kind}${key}`, make); this.res[kind].set(`${kind[0]}${id}`, id); return `/${kind[0]}${id}`; }
  paint(style, stroke) {
    const set = (k, v, op) => { if (this.now[k] !== v) { this.now[k] = v; this.out.push(op); } };
    let a = this.globalAlpha;
    if (style instanceof Gradient) {
      const g = style, d = `<</PatternType 2/Matrix[${this.m.map(n).join(' ')}]/Shading<</ShadingType ${g.type}/ColorSpace/DeviceRGB/Coords[${g.coords.map(n).join(' ')}]/Extend[true true]/Function ${g.fn()}>>>>`, p = this.name('Pattern', d, () => d);
      set(stroke ? 'S' : 'F', p, `/Pattern ${stroke ? 'CS' : 'cs'} ${p} ${stroke ? 'SCN' : 'scn'}`);
    } else {
      const c = color(style); a *= c[3]; const v = c.slice(0, 3).map(n).join(' ');
      set(stroke ? 'S' : 'F', v, `${v} ${stroke ? 'RG' : 'rg'}`);
    }
    const k = stroke ? 'CA' : 'ca', v = n(a);
    if ((this.now[k] ?? '1') !== v) { const e = `<</${k} ${v}>>`; set(k, v, `${this.name('ExtGState', e, () => e)} gs`); }
    if (stroke) { set('w', this.lineWidth, `${n(this.lineWidth)} w`); set('j', this.lineJoin, `${this.lineJoin === 'round' ? 1 : 0} j`); set('M', 10, '10 M'); }
  }
  fill(rule) { this.paint(this.fillStyle); this.draw(this.path, rule === 'evenodd' ? 'f*' : 'f'); }
  stroke() { this.paint(this.strokeStyle, true); this.draw(this.path, 'S'); }
  clip(rule) { this.draw(this.path, rule === 'evenodd' ? 'W* n' : 'W n'); }
  fillRect(x, y, w, h) { const old = this.path; this.path = []; this.rect(x, y, w, h); this.fill(); this.path = old; }
  createLinearGradient(...a) { return new Gradient(2, a); }
  createRadialGradient(...a) { return new Gradient(3, a); }
  // картинки
  image(id, x, y, w, h) {
    this.save(); if (this.globalAlpha !== 1 || (this.now.ca ?? '1') !== '1') { const e = `<</ca ${n(this.globalAlpha)}>>`; this.out.push(`${this.name('ExtGState', e, () => e)} gs`); }
    this.res.XObject.set(`X${id}`, id); this.out.push(`${[w, 0, 0, -h, x, y + h].map(n).join(' ')} cm /X${id} Do`); this.restore();
  }
  drawImage(img, x, y, w, h) { this.image(this.pdf.picture(img), x, y, w, h); }
  /** Кусок карты, который и должен быть картинкой: рисуем обычным canvas с точностью 300 dpi. */
  raster(x, y, w, h, draw) {
    const s = Math.hypot(this.m[0], this.m[1]) / 72 * DPI, cv = canvasOf(Math.ceil(w * s), Math.ceil(h * s)), g = cv.getContext('2d');
    g.setTransform(cv.width / w, 0, 0, cv.height / h, -x * cv.width / w, -y * cv.height / h); draw(g);
    this.image(this.pdf.bitmap(cv, false), x, y, w, h);
  }
  // текст
  measureText(t) { this.ruler.font = this.font; return this.ruler.measureText(t); }
  text(t, x, y, stroke) {
    t = String(t); if (!t) return;
    const [, size, family] = this.font.match(/([\d.e-]+)px "?([^",]+)/), S = +size, font = this.pdf.fonts[family], big = this.ruler, wide = this.measureText(t).width;
    x -= { center: .5, right: 1, end: 1 }[this.textAlign] * wide || 0;
    if (this.textBaseline === 'middle') { const a = this.ruler; a.textBaseline = 'alphabetic'; const p = a.measureText('H').actualBoundingBoxAscent; a.textBaseline = 'middle'; y += p - a.measureText('H').actualBoundingBoxAscent; a.textBaseline = 'alphabetic'; }
    if (this.shadowBlur) this.patch(t, x, y, S, wide, stroke, true);
    big.font = `1000px "${family}", sans-serif`;
    const path = [], chars = [...t], k = wide / (big.measureText(t).width || 1); let before = '';
    for (const c of chars) {
      const g = font?.map.get(c.codePointAt(0)), end = big.measureText(before + c).width * k; before += c;
      if (g) { const s = S / font.em, left = end - font.advance(g) * s; path.push(...trace(font.outline(g), v => left + x + v * s, v => y - v * s)); continue; }
      const m = big.measureText(c), left = x + end - m.width * k;
      if (!c.trim()) continue;
      if (c === '★') { // её нет в шрифтах, рисуем сами по размеру системной
        const l = left - m.actualBoundingBoxLeft * k, r = left + m.actualBoundingBoxRight * k, top = y - m.actualBoundingBoxAscent * k, low = y + m.actualBoundingBoxDescent * k, R = (r - l) / 1.902, cx = (l + r) / 2, cy = top + (low - top) / 1.809;
        for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, q = R * (i % 2 ? .382 : 1); path.push([i ? 'l' : 'm', cx + q * Math.cos(a), cy + q * Math.sin(a) * ((low - top) / 1.809) / R]); }
        path.push(['h']);
      } else this.patch(c, left, y, S, m.width * k, stroke, false);
    }
    this.paint(stroke ? this.strokeStyle : this.fillStyle, stroke); this.draw(path, stroke ? 'S' : 'f');
  }
  fillText(t, x, y) { this.text(t, x, y, false); }
  strokeText(t, x, y) { this.text(t, x, y, true); }
  /** Свечение или знак, которого нет в наших шрифтах: маленькая прозрачная картинка. */
  patch(t, x, y, size, wide, stroke, glow) {
    const u = Math.hypot(this.m[0], this.m[1]), s = u / 72 * (glow ? DPI : 1200), pad = (glow ? this.shadowBlur / u * 1.5 : 0) + this.lineWidth, w = wide + 2 * pad, h = size * 1.6 + 2 * pad, cv = canvasOf(Math.ceil(w * s), Math.ceil(h * s)), g = cv.getContext('2d');
    g.setTransform(s, 0, 0, s, 0, 0); g.font = this.font; g.lineJoin = this.lineJoin; g.lineWidth = this.lineWidth;
    const c = stroke ? this.strokeStyle : this.fillStyle, solid = c instanceof Gradient ? `rgb(${c.stops[0][1].slice(0, 3).map(v => v * 255).join(',')})` : c, far = glow ? 1e4 : 0;
    g.fillStyle = g.strokeStyle = solid;
    if (glow) { g.shadowColor = this.shadowColor; g.shadowBlur = this.shadowBlur / u * s; g.shadowOffsetX = far * s; }
    g[stroke ? 'strokeText' : 'fillText'](t, pad - far, pad + size * 1.15);
    this.image(this.pdf.bitmap(cv, true), x - pad, y - pad - size * 1.15, w, h);
  }
}

// ---------------------------------------------------------------- файл
const zip = async bytes => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
export async function createPdf() {
  const enc = new TextEncoder(), objs = [null], keys = new Map(), pics = new Map(), pages = [], wait = [];
  const reserve = () => objs.push(null) - 1;
  const stream = async (id, dict, data, packed) => { const d = packed ? data : await zip(data); objs[id] = [`<<${dict}${packed ? '' : '/Filter/FlateDecode'}/Length ${d.length}>>\nstream\n`, d, '\nendstream']; };
  const later = p => { p.catch(() => {}); wait.push(p); };
  const dict = res => Object.entries(res).filter(([, m]) => m.size).map(([k, m]) => `/${k}<<${[...m].map(([a, id]) => `/${a} ${id} 0 R`).join('')}>>`).join('');
  const pdf = {
    fonts: Object.fromEntries(await Promise.all(Object.entries(FILES).map(async ([k, f]) => { const r = await fetch(`fonts/${f}.ttf`); if (!r.ok) throw new Error(`Не открылся шрифт ${k}`); return [k, new Font(await r.arrayBuffer())]; }))),
    shared(key, make) { if (!keys.has(key)) keys.set(key, objs.push([make()]) - 1); return keys.get(key); },
    bitmap(cv, alpha) {
      const id = reserve(), base = `/Type/XObject/Subtype/Image/Width ${cv.width}/Height ${cv.height}/BitsPerComponent 8`;
      if (!alpha) { later((async () => { const b = await new Promise(r => cv.toBlob(r, 'image/jpeg', .94)); await stream(id, `${base}/ColorSpace/DeviceRGB/Filter/DCTDecode`, new Uint8Array(await b.arrayBuffer()), true); })()); return id; }
      const px = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data, rgb = new Uint8Array(px.length / 4 * 3), a = new Uint8Array(px.length / 4), mask = reserve();
      for (let i = 0, j = 0; i < px.length; i += 4) { rgb[j++] = px[i]; rgb[j++] = px[i + 1]; rgb[j++] = px[i + 2]; a[i / 4] = px[i + 3]; }
      later(stream(mask, `${base}/ColorSpace/DeviceGray`, a)); later(stream(id, `${base}/ColorSpace/DeviceRGB/SMask ${mask} 0 R`, rgb));
      return id;
    },
    /** Картинка целиком, в своём размере; одна и та же хранится один раз. */
    picture(img) {
      if (!pics.has(img)) {
        const s = Math.min(1, 2400 / Math.max(img.width, img.height)), cv = canvasOf(Math.round(img.width * s), Math.round(img.height * s)), g = cv.getContext('2d'); g.drawImage(img, 0, 0, cv.width, cv.height);
        const px = g.getImageData(0, 0, cv.width, cv.height).data; let alpha = false; for (let i = 3; i < px.length; i += 4) if (px[i] < 255) { alpha = true; break; }
        pics.set(img, pdf.bitmap(cv, alpha));
      }
      return pics.get(img);
    },
    /** Рисунок, который можно поставить на страницы много раз. draw получает «canvas». Размер в пунктах. */
    form(w, h, draw) {
      const g = new Ctx(pdf, w, h), id = reserve();
      draw({ width: 0, height: 0, getContext: () => g });
      while (g.stack.length) g.restore();
      later(stream(id, `/Type/XObject/Subtype/Form/BBox[0 0 ${n(w)} ${n(h)}]/Group<</S/Transparency/CS/DeviceRGB>>/Resources<<${dict(g.res)}>>`, enc.encode(g.out.join('\n'))));
      return id;
    },
    page(w, h, text, forms = [], extra = '') {
      const id = reserve(), body = reserve(); pages.push(id);
      objs[id] = [`<</Type/Page/Parent PAGES/MediaBox[0 0 ${n(w)} ${n(h)}]${extra}/Group<</S/Transparency/CS/DeviceRGB>>/Contents ${body} 0 R/Resources<</Font<</F <</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>/XObject<<${[...new Set(forms)].map(f => `/X${f} ${f} 0 R`).join('')}>>>>>>`];
      later(stream(body, '', enc.encode(text)));
    },
    async blob(duplex) {
      await Promise.all(wait);
      const tree = reserve(); objs[tree] = [`<</Type/Pages/Count ${pages.length}/Kids[${pages.map(p => `${p} 0 R`).join(' ')}]>>`];
      for (const p of pages) objs[p][0] = objs[p][0].replace('PAGES', `${tree} 0 R`);
      const root = objs.push([`<</Type/Catalog/Pages ${tree} 0 R/ViewerPreferences<</PrintScaling/None${duplex ? '/Duplex/DuplexFlipLongEdge' : ''}>>>>`]) - 1;
      const parts = [], at = []; let size = 0; const put = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); size += b.length; };
      put('%PDF-1.7\n'); put(new Uint8Array([37, 226, 227, 207, 211, 10]));
      objs.forEach((o, i) => { if (!i) return; at[i] = size; put(`${i} 0 obj\n`); o.forEach(put); put('\nendobj\n'); });
      const x = size;
      put(`xref\n0 ${objs.length}\n0000000000 65535 f \n${at.slice(1).map(v => `${String(v).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${objs.length}/Root ${root} 0 R>>\nstartxref\n${x}\n%%EOF\n`);
      return new Blob(parts, { type: 'application/pdf' });
    },
  };
  return pdf;
}

// ---------------------------------------------------------------- раскладка на А4
const A4 = [210, 297], EDGE = 8; // мм; ближе к краю обычный принтер не печатает
/** Сколько карт в натуральный размер помещается на лист. Если повёрнутых влезает больше, поворачиваем. */
export function grid([w, h]) {
  const fit = (a, b) => [Math.floor((A4[0] - 2 * EDGE) / a + 1e-6), Math.floor((A4[1] - 2 * EDGE) / b + 1e-6)], [c, r] = fit(w, h), [tc, tr] = fit(h, w), turn = tc * tr > c * r;
  return turn ? { cols: tc, rows: tr, per: tc * tr, turn } : { cols: c, rows: r, per: c * r, turn };
}
/** cards: рисунки по порядку, каждый с вылетом bleed мм. back ставит после каждого листа зеркальный лист с задниками. */
export function sheets(pdf, { size, cards, back, bleed, lines }) {
  const { cols, rows, per, turn } = grid(size), [w, h] = turn ? [size[1], size[0]] : size, mx = (A4[0] - cols * w) / 2, my = (A4[1] - rows * h) / 2, all = Math.ceil(cards.length / per);
  const N = (...v) => v.map(x => n(x * MM)).join(' ');
  const sheet = (list, no, mirror) => {
    const has = (c, r) => list[r * cols + (mirror ? cols - 1 - c : c)], out = [];
    const ex = Math.min(bleed, mx - 5), ey = Math.min(bleed, my - 5), used = Math.ceil(list.length / cols);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const f = has(c, r); if (!f) continue;
      // наружу картинка выходит на вылет, к соседней карте обрезана ровно по линии реза
      const l = c && has(c - 1, r) ? 0 : ex, R = has(c + 1, r) && c + 1 < cols ? 0 : ex, t = r ? 0 : ey, b = has(c, r + 1) && r + 1 < rows ? 0 : ey, x = mx + c * w, y = A4[1] - my - (r + 1) * h;
      const W = size[0] + 2 * bleed, H = size[1] + 2 * bleed, s = 1; // рисунок в пунктах 1:1
      const m = !turn ? [s, 0, 0, s, x - bleed, y - bleed] : mirror ? [0, -s, s, 0, x - bleed, y - bleed + W] : [0, s, -s, 0, x - bleed + H, y - bleed];
      out.push(`q ${N(x - l, y - b, w + l + R, h + t + b)} re W n ${m.slice(0, 4).join(' ')} ${N(m[4], m[5])} cm /X${f} Do Q`);
    }
    const top = A4[1] - my, low = top - used * h, wide = Math.min(cols, list.length), from = mirror ? cols - wide : 0, L = mx + from * w, Rr = L + wide * w;
    if (lines) {
      out.push(`q ${n(.15 * MM)} w .55 G`);
      for (let r = 0; r < used; r++) for (let c = 0; c < cols; c++) if (has(c, r)) { const x = mx + c * w, y = top - (r + 1) * h; if (c + 1 < cols && has(c + 1, r)) out.push(`${N(x + w, y)} m ${N(x + w, y + h)} l S`); if (r + 1 < rows && has(c, r + 1)) out.push(`${N(x, y)} m ${N(x + w, y)} l S`); }
      out.push('Q');
    }
    // метки реза на полях
    const a = ex + .5, a2 = Math.max(a + 1, Math.min(a + 5, mx - 3.5)), v = ey + .5, v2 = Math.max(v + 1, Math.min(v + 5, my - 3.5));
    out.push(`q ${n(.2 * MM)} w 0 G`);
    for (let c = 0; c <= wide; c++) { const x = L + c * w; out.push(`${N(x, top + v)} m ${N(x, top + v2)} l S ${N(x, low - v)} m ${N(x, low - v2)} l S`); }
    for (let r = 0; r <= used; r++) { const y = top - r * h; out.push(`${N(L - a, y)} m ${N(L - a2, y)} l S ${N(Rr + a, y)} m ${N(Rr + a2, y)} l S`); }
    out.push('Q', `BT /F 7 Tf .4 g ${N(A4[0] - 14, 4.5)} Td (${no}/${all}${mirror ? ' back' : ''}) Tj ET`);
    pdf.page(A4[0] * MM, A4[1] * MM, out.join('\n'), list);
  };
  for (let i = 0; i < all; i++) { const list = cards.slice(i * per, (i + 1) * per); sheet(list, i + 1, false); if (back) sheet(list.map(() => back), i + 1, true); }
  return all;
}
