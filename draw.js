// Отрисовка карты на canvas. Одна и та же функция рисует экран и файл для печати.
export const FRAMES = [
  ['metal', 'Металл'], ['banknote', 'Банкнота'], ['deco', 'Ар-деко'], ['stamp', 'Марка'], ['thin', 'Тонкая линия'], ['none', 'Без рамки'], ['image', 'Своя картинка'],
];
/** Элементы, которые стоят в углах и повторяются. */
export const PAIRED = ['corner', 'coin'];
const SPOTS = { diag: ['tl', 'br'], anti: ['tr', 'bl'], all: ['tl', 'tr', 'bl', 'br'], top: ['tl', 'tr'], right: ['tr', 'br'], tl: ['tl'], tr: ['tr'], bl: ['bl'], br: ['br'] };
export const BACKS = [['rosette', 'Розетка'], ['waves', 'Волны'], ['grid', 'Ромбы'], ['plain', 'Гладкий']];

const hex = c => { const n = parseInt(String(c).replace('#', ''), 16) || 0; return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
/** Смешать цвет с белым (t>0) или чёрным (t<0). */
export const mix = (c, t) => { const k = t > 0 ? 255 : 0; return `rgb(${hex(c).map(v => Math.round(v + (k - v) * Math.abs(t))).join(',')})`; };
const rgba = (c, a) => `rgba(${hex(c).join(',')},${a})`;

function rr(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2))); }
function metal(g, W, H, c) {
  const l = g.createLinearGradient(0, 0, W, H);
  [[0, -.25], [.18, .3], [.34, -.12], [.55, .42], [.72, -.18], [.88, .22], [1, -.35]].forEach(([p, t]) => l.addColorStop(p, mix(c, t)));
  return l;
}
export function cover(g, img, x, y, w, h, { zoom = 1, dx = 0, dy = 0 } = {}) {
  const s = Math.max(w / img.width, h / img.height) * zoom, iw = img.width * s, ih = img.height * s;
  g.drawImage(img, x + (w - iw) / 2 + dx * (iw - w) / 2, y + (h - ih) / 2 + dy * (ih - h) / 2, iw, ih);
}
function fit(g, text, font, size, max) {
  g.font = `${size}px "${font}", sans-serif`;
  const w = g.measureText(text).width;
  if (w > max) g.font = `${size * max / w}px "${font}", sans-serif`;
}
/** Гильош: линии, как на банкноте. */
function rosette(g, cx, cy, R, color, k = 9, lines = 14, lw = .25) {
  g.strokeStyle = color; g.lineWidth = lw;
  for (let i = 0; i < lines; i++) {
    const r0 = R * (.32 + .68 * i / lines), a = R * .16, ph = i * .35;
    g.beginPath();
    for (let t = 0; t <= 240; t++) {
      const f = t / 240 * Math.PI * 2, r = r0 + a * Math.sin(f * k + ph);
      g.lineTo(cx + r * Math.cos(f), cy + r * Math.sin(f));
    }
    g.closePath(); g.stroke();
  }
}
function coin(g, x, y, r, suit, fill) {
  const c = suit.color;
  g.fillStyle = mix(c, -.72); g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
  g.strokeStyle = fill; g.lineWidth = r * .13; g.stroke();
  g.lineWidth = r * .06; g.beginPath(); g.arc(x, y, r * .8, 0, 7); g.stroke();
  g.fillStyle = fill; g.textAlign = 'center'; g.textBaseline = 'middle';
  fit(g, suit.symbol, 'Oswald', r * 1.02, r * 1.3);
  g.fillText(suit.symbol, x, y + r * .06);
}

/** Значки инфографики. Каждый рисуется в квадрате высотой 1, число рядом с именем — ширина. */
const box = (g, x, y, w, h, bg, lw = .07) => { rr(g, x, y, w, h, .1); g.fillStyle = bg; g.fill(); g.lineWidth = lw; g.stroke(); };
const path = (g, pts) => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); };
const dark = '#0b0c10', bright = '#ffd23e';
export const ICONS = {
  bolt: ['Действие', .62, g => { path(g, [[.4, 0], [.02, .56], [.28, .56], [.18, 1], [.6, .4], [.33, .4]]); g.closePath(); g.fillStyle = bright; g.fill(); }],
  card: ['Карта', .7, g => { g.strokeStyle = dark; box(g, .04, .04, .62, .92, '#fff'); g.lineWidth = .05; rr(g, .13, .13, .44, .74, .06); g.stroke(); }],
  hand: ['Рука', 1.15, g => { for (const a of [-.32, 0, .32]) { g.save(); g.translate(.575, 1.05); g.rotate(a); g.strokeStyle = dark; box(g, -.24, -.98, .48, .76, '#fff'); g.restore(); } }],
  deck: ['Колода', .95, g => { g.strokeStyle = dark; for (const o of [.24, .12, 0]) box(g, .05 + o, .02 + o * .5, .6, .84, o ? '#b9bcc4' : '#fff'); }],
  player: ['Соперник', .8, g => { g.fillStyle = '#fff'; g.beginPath(); g.arc(.4, .25, .23, 0, 7); g.fill(); g.beginPath(); g.moveTo(.02, .98); g.bezierCurveTo(.02, .42, .78, .42, .78, .98); g.closePath(); g.fill(); }],
  shield: ['Защита', .84, g => { g.beginPath(); g.moveTo(.42, .02); g.lineTo(.82, .16); g.bezierCurveTo(.82, .62, .68, .85, .42, .99); g.bezierCurveTo(.16, .85, .02, .62, .02, .16); g.closePath(); g.fillStyle = '#7fd0a0'; g.fill(); g.strokeStyle = dark; g.lineWidth = .11; path(g, [[.22, .48], [.37, .64], [.63, .32]]); g.stroke(); }],
  swap: ['Обмен', 1, g => { g.strokeStyle = g.fillStyle = bright; g.lineWidth = .13; for (const d of [1, -1]) { g.save(); g.translate(.5, .5); g.scale(d, d); path(g, [[-.46, -.2], [.2, -.2]]); g.stroke(); path(g, [[.14, -.44], [.48, -.2], [.14, .04]]); g.fill(); g.restore(); } }],
  arrow: ['Стрелка', .85, g => { g.strokeStyle = g.fillStyle = bright; g.lineWidth = .14; path(g, [[.04, .5], [.5, .5]]); g.stroke(); path(g, [[.44, .22], [.82, .5], [.44, .78]]); g.fill(); }],
  eye: ['Вскрыть', 1.2, g => { g.beginPath(); g.moveTo(.03, .5); g.quadraticCurveTo(.6, -.12, 1.17, .5); g.quadraticCurveTo(.6, 1.12, .03, .5); g.fillStyle = '#fff'; g.fill(); g.fillStyle = dark; g.beginPath(); g.arc(.6, .5, .23, 0, 7); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.arc(.67, .42, .07, 0, 7); g.fill(); }],
};
export function drawIcon(canvas, id, px) {
  const [, w, f] = ICONS[id]; canvas.width = Math.ceil(w * px); canvas.height = px;
  const g = canvas.getContext('2d'); g.scale(px, px); f(g);
}
/** Строка инфографики: {bolt} значок, [7] маленькая карта с номером, {suits} все масти, остальное текст. */
function rowOf(g, line, m, font) {
  const parts = line.match(/\{[^}]*\}|\[[^\]]*\]|[^{}[\]\s]+/g) || [], out = [];
  let x = 0;
  for (const q of parts) {
    const id = q.slice(1, -1);
    let w, f;
    if (q[0] === '{' && ICONS[id]) { w = ICONS[id][1]; f = () => ICONS[id][2](g); }
    else if (q === '{suits}') { const l = (m.suits || []).filter(s => s.symbol); w = l.length * .98; f = () => l.forEach((s, i) => coin(g, .47 + i * .98, .5, .42, s, mix(s.color, .5))); }
    else if (q[0] === '[') { w = .72; f = () => { g.strokeStyle = dark; box(g, .04, .02, .64, .96, '#fff'); g.fillStyle = dark; g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.save(); g.translate(.36, .5); g.scale(.01, .01); fit(g, id, font, 62, 50); g.fillText(id, 0, 23); g.restore(); }; }
    else if (q[0] === '{') continue;
    else { g.font = `100px "${font}", sans-serif`; w = g.measureText(q).width / 100 * .92; f = color => { g.save(); g.scale(.0092, .0092); g.font = `100px "${font}", sans-serif`; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillStyle = color; g.fillText(q, 0, 95); g.restore(); }; }
    out.push([x, f]); x += w + .2;
  }
  return { w: Math.max(0, x - .2), out };
}
/** Инфографика отдельно от карты, для схемы правил. u — высота строки в пикселях. */
export function drawRows(canvas, text, { suits, u }) {
  const g = canvas.getContext('2d'), rows = text.split('\n').filter(Boolean).map(x => rowOf(g, x, { suits }, 'Oswald'));
  canvas.width = Math.ceil((Math.max(...rows.map(x => x.w)) + .1) * u); canvas.height = Math.ceil((rows.length * 1.3 - .24) * u);
  rows.forEach((row, i) => { for (const [x, f] of row.out) { g.save(); g.scale(u, u); g.translate(x + .05, .03 + i * 1.3); f('#fff'); g.restore(); } });
}
/** Выделенная карта: светлая рамка в цвет масти и лучи от центра. */
function accent(g, W, H, t, c) {
  g.save(); g.beginPath(); g.rect(t, t, W - 2 * t, H - 2 * t); g.clip(); g.translate(W / 2, H * .5);
  const l = g.createRadialGradient(0, 0, 20, 0, 0, H * .62); l.addColorStop(0, rgba(c, 0)); l.addColorStop(1, rgba(c, .75)); g.fillStyle = l;
  for (let i = 0; i < 24; i++) { const a = i * Math.PI / 12; g.beginPath(); g.moveTo(0, 0); g.lineTo(H * Math.cos(a - .055), H * Math.sin(a - .055)); g.lineTo(H * Math.cos(a + .055), H * Math.sin(a + .055)); g.fill(); }
  g.restore();
}

function frame(g, H, t, st, c, imgs) {
  const W = 100, R = st.radius;
  if (st.frame === 'image' && imgs.frame) { cover(g, imgs.frame, 0, 0, W, H); return; }
  if (st.frame === 'none') return;
  if (st.frame === 'metal' || st.accent) { g.fillStyle = metal(g, W, H, c); g.fillRect(0, 0, W, H); return; }
  g.fillStyle = mix(c, st.frame === 'stamp' ? .82 : -.82); g.fillRect(0, 0, W, H);
  if (st.frame === 'banknote') {
    g.save(); g.beginPath(); g.rect(0, 0, W, H); g.rect(t, t, W - 2 * t, H - 2 * t); g.clip('evenodd');
    g.strokeStyle = rgba(c, .9); g.lineWidth = .28;
    for (let k = 0; k < 6; k++) for (const s of [1, -1]) {
      const o = t * (.12 + .15 * k), a = t * .13;
      g.beginPath();
      for (let y = 0; y <= H; y += .8) { const w = s * a * Math.sin(y * .75 + k); g.lineTo(o + w, y); }
      for (let y = 0; y <= H; y += .8) { const w = s * a * Math.sin(y * .75 + k); y ? g.lineTo(W - o + w, y) : g.moveTo(W - o + w, y); }
      for (let x = 0; x <= W; x += .8) { const w = s * a * Math.sin(x * .75 + k); x ? g.lineTo(x, o + w) : g.moveTo(x, o + w); }
      for (let x = 0; x <= W; x += .8) { const w = s * a * Math.sin(x * .75 + k); x ? g.lineTo(x, H - o + w) : g.moveTo(x, H - o + w); }
      g.stroke();
    }
    for (const [x, y] of [[t, t], [W - t, t], [t, H - t], [W - t, H - t]]) rosette(g, x, y, t * 1.25, mix(c, .25), 7, 6, .3);
    g.restore();
  }
  if (st.frame === 'stamp') {
    g.fillStyle = mix(c, -.8);
    const r = 1.35, nx = 18, ny = Math.round(H / (W / nx));
    for (let i = 0; i <= nx; i++) for (const y of [0, H]) { g.beginPath(); g.arc(i * W / nx, y, r, 0, 7); g.fill(); }
    for (let i = 0; i <= ny; i++) for (const x of [0, W]) { g.beginPath(); g.arc(x, i * H / ny, r, 0, 7); g.fill(); }
  }
}

function decoLines(g, H, t, c) {
  g.strokeStyle = metal(g, 100, H, c); g.lineWidth = .7;
  for (const [o, n] of [[t * .55, 9], [t * .55 + 1.6, 7]]) {
    const a = o, b = 100 - o, d = H - o;
    g.beginPath();
    g.moveTo(a + n, a); g.lineTo(b - n, a); g.lineTo(b - n, a + n / 2); g.lineTo(b - n / 2, a + n / 2); g.lineTo(b - n / 2, a + n); g.lineTo(b, a + n);
    g.lineTo(b, H / 2 - 5); g.lineTo(b - 3, H / 2); g.lineTo(b, H / 2 + 5);
    g.lineTo(b, d - n); g.lineTo(b - n / 2, d - n); g.lineTo(b - n / 2, d - n / 2); g.lineTo(b - n, d - n / 2); g.lineTo(b - n, d);
    g.lineTo(a + n, d); g.lineTo(a + n, d - n / 2); g.lineTo(a + n / 2, d - n / 2); g.lineTo(a + n / 2, d - n); g.lineTo(a, d - n);
    g.lineTo(a, H / 2 + 5); g.lineTo(a + 3, H / 2); g.lineTo(a, H / 2 - 5);
    g.lineTo(a, a + n); g.lineTo(a + n / 2, a + n); g.lineTo(a + n / 2, a + n / 2); g.lineTo(a + n, a + n / 2); g.closePath(); g.stroke();
  }
}

/** m = { rank, suit, style, art, view, full }; imgs = { art, frame }. bleed в мм — вылет под обрез. */
export function drawCard(canvas, m, imgs, { px, size, bleed = 0 }) {
  const [mw, mh] = size, W = 100, H = 100 * mh / mw, b = bleed * 100 / mw;
  const k = px / (W + 2 * b);
  canvas.width = Math.round(px); canvas.height = Math.round((H + 2 * b) * k);
  const g = canvas.getContext('2d');
  g.setTransform(k, 0, 0, k, 0, 0);
  const st = m.rank.accent ? { ...m.style, accent: true } : m.style, c = m.suit.color, t = st.frame === 'none' ? 0 : st.frame === 'image' ? st.window : st.width, R = st.radius;
  g.save();
  if (!b) { rr(g, 0, 0, W, H, R); g.clip(); }
  g.fillStyle = st.bg; g.fillRect(0, 0, W + 2 * b, H + 2 * b);
  if (b) { // фон рамки продолжаем в вылет
    g.save(); g.scale((W + 2 * b) / W, (H + 2 * b) / H);
    if (m.full && imgs.art) cover(g, imgs.art, 0, 0, W, H, m.view); else frame(g, H, t, st, c, imgs);
    g.restore(); g.translate(b, b);
  }
  if (m.full) {
    if (imgs.art) cover(g, imgs.art, 0, 0, W, H, m.view); else empty(g, H, c);
    g.restore(); return;
  }
  frame(g, H, t, st, c, imgs);
  // окно с картинкой
  const deco = st.frame === 'deco', ww = W - 2 * t, hh = H - 2 * t, ir = st.frame === 'stamp' || deco ? 1 : Math.max(1, R - t * .6);
  g.save(); rr(g, t, t, ww, hh, ir); g.clip();
  let l;
  const picture = g => {
    if (imgs.art) {
      g.fillStyle = st.bg; g.fillRect(t, t, ww, hh);
      cover(g, imgs.art, t, t, ww, hh, m.view);
      const a = m.tint / 100;
      if (a > 0) {
        g.globalAlpha = a; g.globalCompositeOperation = 'color'; g.fillStyle = c; g.fillRect(t, t, ww, hh);
        g.globalAlpha = a * .45; g.globalCompositeOperation = 'multiply'; g.fillRect(t, t, ww, hh);
        g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
      }
    } else empty(g, H, c);
    const s = st.shade / 100;
    l = g.createLinearGradient(0, H - t, 0, H * .52);
    l.addColorStop(0, rgba(st.bg, s)); l.addColorStop(.45, rgba(st.bg, s * .8)); l.addColorStop(1, rgba(st.bg, 0));
    g.fillStyle = l; g.fillRect(t, H * .5, ww, H * .5);
    if (st.title || st.corners || st.coins) {
      l = g.createLinearGradient(0, t, 0, H * .3);
      l.addColorStop(0, rgba(st.bg, Math.min(1, s * 1.2))); l.addColorStop(.55, rgba(st.bg, s * .8)); l.addColorStop(1, rgba(st.bg, 0));
      g.fillStyle = l; g.fillRect(t, t, ww, H * .3);
    }
    if (m.rank.accent) accent(g, W, H, t, c);
  };
  if (g.raster) g.raster(t, t, ww, hh, picture); else picture(g); // в PDF картинка остаётся картинкой, остальное векторное
  g.restore();
  if (st.line && !deco && st.frame !== 'none') { g.strokeStyle = rgba(st.bg, .85); g.lineWidth = .9; rr(g, t, t, ww, hh, ir); g.stroke(); g.strokeStyle = mix(c, .3); g.lineWidth = .3; rr(g, t + 1, t + 1, ww - 2, hh - 2, ir - .6); g.stroke(); }
  if (st.accent && st.frame !== 'none') { g.strokeStyle = '#fff'; g.lineWidth = .8; rr(g, t, t, ww, hh, ir); g.stroke(); }
  if (deco) decoLines(g, H, t + 3, c);
  // надписи. Место по умолчанию зависит от рамки, st.layout хранит сдвиг и размер относительно него.
  const p = t + (deco ? 5.5 : 2.4), num = m.rank.label, boxes = m.boxes = [];
  const put = (id, x, y, draw) => {
    const e = { dx: 0, dy: 0, s: 1, ...st.layout?.[id] };
    for (const spot of PAIRED.includes(id) ? SPOTS[e.where] || SPOTS.diag : ['tl']) {
      const right = spot[1] === 'r', low = spot[0] === 'b', turn = low && e.flip !== false;
      const ax = right ? W - x - e.dx : x + e.dx, ay = low ? H - y - e.dy : y + e.dy;
      g.save(); g.translate(ax, ay); if (turn) g.rotate(Math.PI); g.scale(e.s, e.s);
      const [bx, by, bw, bh] = draw(e).map(v => v * e.s);
      g.restore();
      boxes.push({ id, ax, ay, x: ax + (turn ? -bx - bw : bx), y: ay + (turn ? -by - bh : by), w: bw, h: bh, sx: right ? -1 : 1, sy: low ? -1 : 1 });
    }
  };
  const side = { left: -.5, right: .5 }, room = (e, def) => Math.min(e.w ?? def, (W - 2 * t - 2) / e.s);
  if (st.corners) put('corner', p + 5, p + 6.5, e => {
    g.textBaseline = 'alphabetic'; g.fillStyle = e.color || mix(c, .5); g.textAlign = 'center'; fit(g, num, st.titleFont, 11, 10); g.fillText(num, 0, 4);
    const w = g.measureText(num).width; return [-w / 2, -5, w, 9.5];
  });
  if (st.coins && m.suit.symbol) put('coin', p + 5, p + (st.corners ? 17.5 : 5), e => { coin(g, 0, 0, 4.2, m.suit, e.color || mix(c, .5)); return [-4.5, -4.5, 9, 9]; });
  let ty = p + 2;
  if (st.title) {
    const e = { s: 1, ...st.layout?.title }, text = (m.rank.title?.[st.lang] || m.rank.title?.ru || '').toUpperCase();
    const max = room(e, W - 2 * (p + 12.5));
    g.font = `10.5px "${st.titleFont}", sans-serif`;
    let lines = [text];
    if (g.measureText(text).width > max * 1.15 && text.includes(' ')) {
      const w = text.split(' '); let best = 1, d = 1e9;
      for (let i = 1; i < w.length; i++) { const v = Math.abs(g.measureText(w.slice(0, i).join(' ')).width - g.measureText(w.slice(i).join(' ')).width); if (v < d) { d = v; best = i; } }
      lines = [w.slice(0, best).join(' '), w.slice(best).join(' ')];
    }
    const lh = lines.length > 1 ? 9 : 10.5, o = side[e.align] || 0;
    ty = p + 9.6 + (lines.length - 1) * lh;
    if (text) put('title', W / 2 + o * max * e.s, p, () => {
      g.textAlign = e.align || 'center'; g.textBaseline = 'alphabetic'; g.fillStyle = e.color || mix(c, .35);
      let w = 0;
      lines.forEach((x, i) => { fit(g, x, st.titleFont, lh, max); g.fillText(x, 0, 9.6 + i * lh); w = Math.max(w, g.measureText(x).width); });
      return [-w * (.5 + o), .6, w, 10 + (lines.length - 1) * lh];
    });
  }
  const badge = (st.lang === 'en' && m.rank.badge_en) || m.rank.badge;
  if (st.badge && badge) {
    const e = { s: 1, ...st.layout?.badge }, max = room(e, W - 2 * (p + 13)), o = side[e.align] || 0;
    put('badge', W / 2 + o * max * e.s, ty + 7, () => {
      g.textAlign = 'center'; g.textBaseline = 'middle'; fit(g, badge, 'Oswald', 6.4, max);
      const w = g.measureText(badge).width, mid = -o * w;
      if (e.plate !== false) { g.fillStyle = rgba(st.bg, .78); rr(g, mid - w / 2 - 2.4, -4, w + 4.8, 8, 4); g.fill(); }
      g.fillStyle = e.color || '#fff'; g.fillText(badge, mid, .5);
      return [mid - w / 2 - 2.4, -4, w + 4.8, 8];
    });
  }
  const lines = String((st.lang === 'en' && m.rank.graphic_en) || m.rank.graphic || '').split('\n').map(x => x.trim()).filter(Boolean);
  if (st.graphic !== false && lines.length) put('graphic', W / 2, H * .47, e => {
    const font = 'Oswald', rows = lines.map(x => rowOf(g, x, m, font)), wide = Math.max(...rows.map(x => x.w));
    const u = Math.min([20, 17, 13.5, 11][Math.min(lines.length, 4) - 1], (Math.min(e.w ?? 74, (W - 2 * t - 2) / e.s) - 6) / (wide || 1));
    const w = wide * u + 6, step = u * 1.22, h = step * rows.length - u * .22 + 6;
    if (e.plate !== false) { g.fillStyle = rgba(st.bg, .8); rr(g, -w / 2, -h / 2, w, h, 3); g.fill(); g.strokeStyle = mix(c, .2); g.lineWidth = .5; g.stroke(); }
    rows.forEach((row, i) => { for (const [x, f] of row.out) { g.save(); g.translate(-row.w * u / 2 + x * u, -h / 2 + 3 + i * step); g.scale(u, u); f(e.color || '#fff'); g.restore(); } });
    return [-w / 2, -h / 2, w, h];
  });
  if (st.number) put('number', W / 2, H - t - 19, e => {
    if (st.accent) { g.shadowColor = mix(c, .1); g.shadowBlur = 5 * k; }
    fit(g, num, st.digitFont, 40, 44); g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    g.lineJoin = 'round'; g.lineWidth = 3.2; g.strokeStyle = st.bg; g.strokeText(num, 0, 14);
    l = g.createLinearGradient(0, -16, 0, 14); l.addColorStop(0, mix(c, .62)); l.addColorStop(1, mix(c, .02));
    g.fillStyle = e.color || l; g.fillText(num, 0, 14);
    const w = g.measureText(num).width; return [-w / 2 - 1, -17, w + 2, 33];
  });
  g.restore();
}
function empty(g, H, c) {
  g.fillStyle = mix(c, -.75); g.fillRect(0, 0, 100, H); rosette(g, 50, H / 2, 34, rgba(c, .55), 9, 12, .3);
  g.fillStyle = mix(c, .6); g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '6.5px "Oswald", sans-serif'; g.fillText('нет картинки', 50, H / 2);
}

export function drawBack(canvas, back, imgs, { px, size, bleed = 0, radius = 6 }) {
  const [mw, mh] = size, W = 100, H = 100 * mh / mw, b = bleed * 100 / mw, k = px / (W + 2 * b), c = back.color;
  canvas.width = Math.round(px); canvas.height = Math.round((H + 2 * b) * k);
  const g = canvas.getContext('2d');
  g.setTransform(k, 0, 0, k, 0, 0);
  if (!b) { rr(g, 0, 0, W, H, radius); g.clip(); }
  g.fillStyle = back.bg; g.fillRect(0, 0, W + 2 * b, H + 2 * b);
  if (back.art && imgs.art) { cover(g, imgs.art, 0, 0, W + 2 * b, H + 2 * b); if (!back.frame) return; g.translate(b, b); return line(); }
  g.translate(b, b);
  g.save(); rr(g, 5, 5, 90, H - 10, 3); g.clip();
  if (back.pattern === 'rosette') {
    rosette(g, 50, H / 2, 46, rgba(c, .75), 12, 26, .28); rosette(g, 50, H / 2, 24, mix(c, .3), 7, 14, .28);
    for (const [x, y] of [[5, 5], [95, 5], [5, H - 5], [95, H - 5]]) rosette(g, x, y, 26, rgba(c, .7), 9, 14, .28);
  } else if (back.pattern === 'waves') {
    g.lineWidth = .35; g.strokeStyle = rgba(c, .8);
    for (let i = -6; i < H / 2.2 + 6; i++) { g.beginPath(); for (let x = 4; x <= 96; x += 1) g.lineTo(x, i * 2.2 + 5 * Math.sin(x * .13 + i * .22) * Math.cos((x - 50) * .045)); g.stroke(); }
  } else if (back.pattern === 'grid') {
    g.lineWidth = .45; g.strokeStyle = rgba(c, .75); g.beginPath();
    for (let i = -H; i < 100 + H; i += 6) { g.moveTo(i, 0); g.lineTo(i + H, H); g.moveTo(i, 0); g.lineTo(i - H, H); } g.stroke();
  }
  g.restore();
  g.fillStyle = back.bg; g.beginPath(); g.arc(50, H / 2, 15, 0, 7); g.fill(); g.strokeStyle = c; g.lineWidth = .9; g.stroke(); g.lineWidth = .3; g.beginPath(); g.arc(50, H / 2, 13.3, 0, 7); g.stroke();
  g.fillStyle = mix(c, .25); g.textAlign = 'center'; g.textBaseline = 'middle'; fit(g, back.symbol || '', 'Saira Stencil One', 19, 21); g.fillText(back.symbol || '', 50, H / 2 + 1);
  if (back.text) for (const r of [0, 1]) {
    g.save(); g.translate(50, H / 2); g.rotate(r * Math.PI); fit(g, back.text, 'Oswald', 8, 62);
    const w = g.measureText(back.text).width; g.fillStyle = back.bg; g.fillRect(-w / 2 - 3, H / 2 - 30, w + 6, 11);
    g.fillStyle = mix(c, .35); g.fillText(back.text, 0, H / 2 - 24); g.restore();
  }
  if (back.frame) line();
  function line() { g.strokeStyle = metal(g, W, H, c); g.lineWidth = 1.4; rr(g, 5, 5, 90, H - 10, 3); g.stroke(); g.lineWidth = .35; rr(g, 7, 7, 86, H - 14, 2); g.stroke(); }
}
