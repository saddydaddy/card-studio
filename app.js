import { FRAMES, BACKS, ICONS, drawCard, drawBack, drawIcon } from './draw.js';
import { MM, createPdf, grid, sheets } from './pdf.js';
import { createLayout } from './layout.js';
import { createRules } from './rules.js';
import { merge } from './merge.js';
import { hasDrive, openFromDrive, prepare, saveToDrive } from './gdrive.js';
import { unzip, zip } from './zip.js';
import { TEMPLATES, fromTemplate, createDeckPage } from './deck.js';

const $ = id => document.getElementById(id);
const clone = structuredClone;
const plural = (n, a, b, c) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? a : n % 10 > 1 && n % 10 < 5 && (n % 100 < 10 || n % 100 > 20) ? b : c}`;
const cards_ = n => plural(n, 'карта', 'карты', 'карт');
const pics_ = n => plural(n, 'картинка', 'картинки', 'картинок');

/** Создать элемент. Все тексты идут как текст, не как разметка. */
function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k in e && k !== 'list') e[k] = v;
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  e.append(...kids.flat().filter(x => x != null && x !== false));
  return e;
}

const STYLES = [
  ['noir', 'Нуар-комикс', 'ink-and-shading noir comic, heavy blacks, hand-inked lines, neutral grayscale'],
  ['engraving', 'Гравюра с банкноты', 'fine steel engraving like on a banknote, cross-hatching, guilloche details, single ink'],
  ['poster', 'Плакат 1930-х', '1930s art deco crime poster, flat bold shapes, grain, limited palette'],
  ['photo', 'Кинокадр', 'cinematic photorealistic film still, dramatic low-key light, shallow depth of field'],
  ['oil', 'Живопись', 'painterly oil illustration, visible brush strokes, dramatic chiaroscuro'],
  ['flat', 'Плоская графика', 'clean flat vector illustration, simple silhouettes, two or three tones, strong contrast'],
  ['pop', 'Поп-арт', 'loud pop art, halftone dots, acid colours, thick outlines'],
  ['pixel', 'Пиксель-арт', 'detailed 32-bit pixel art, limited palette'],
];
const FONTS = [['Oswald', 'Oswald, узкий'], ['Russo One', 'Russo One, плотный'], ['Playfair Display', 'Playfair, с засечками'], ['Golos Text', 'Golos, простой']];
const DIGITS = [['Saira Stencil One', 'Трафарет'], ...FONTS];
const NOSUIT = { id: 'x', name: 'Без масти', symbol: '' };
const DEFSTYLE = { frame: 'metal', width: 5, radius: 6, line: true, shade: 70, tint: 85, bg: '#07080c', titleFont: 'Oswald', digitFont: 'Saira Stencil One', lang: 'ru', title: true, badge: true, graphic: true, number: true, corners: true, coins: true, frameArt: null, window: 9 };

const S = {
  site: false, deck: null, rev: null, base: null, // base: колода, какой её знает сервер sel: new Set(), focus: null, tab: 'card', page: 'desk', view: 'new', undo: [], redo: [], dirty: false,
  vendors: [], models: {}, busy: [], scope: 'deck',
  gen: { vendor: 'magnific', model: {}, count: 1, useRef: false, perSuit: false, wish: {}, resolution: '1k' },
};
try { Object.assign(S.gen, JSON.parse(localStorage.getItem('cs.gen2') || '{}')); } catch { /* пусто */ }
const saveGen = () => { try { localStorage.setItem('cs.gen2', JSON.stringify({ ...S.gen, wish: {} })); } catch { /* пусто */ } };

// ---------------------------------------------------------------- сервер
let store = null; // на сайте вместо сервера: колоды и картинки лежат в этом браузере
async function api(path, opt = {}) {
  if (store) return store(path, opt);
  let r;
  try {
    r = await fetch(`/api/${path}`, { ...opt, headers: { 'x-card-studio': '1', ...opt.headers }, body: opt.body && !(opt.body instanceof Blob) ? JSON.stringify(opt.body) : opt.body });
  } catch { throw new Error('Card Studio не отвечает. Проверьте, что окно запуска не закрыто.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Ошибка ${r.status}`), { status: r.status });
  return j;
}
let toastT;
function toast(t) { $('toast').textContent = t; $('toast').hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { $('toast').hidden = true; }, 5000); }
const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message); } };

// ---------------------------------------------------------------- модель
const isSolo = r => (r.suits && !r.suits.length) || !S.deck.suits.length; // карта без масти
const suitsOf = r => isSolo(r) ? [{ ...NOSUIT, color: r.color || '#d9a531' }] : S.deck.suits;
const idOf = (r, s) => `${r.id}-${s.id}`;
const allCards = () => S.deck.ranks.flatMap(r => suitsOf(r).map(s => ({ id: idOf(r, s), rank: r, suit: s })));
const byId = id => allCards().find(c => c.id === id);
const chosen = () => allCards().filter(c => S.sel.has(c.id));
const chosenRanks = () => S.deck.ranks.filter(r => suitsOf(r).some(s => S.sel.has(idOf(r, s))));
const focusCard = () => byId(S.focus) || chosen()[0] || allCards()[0];
const total = () => S.deck.ranks.reduce((n, r) => n + (r.count || 0) * suitsOf(r).length, 0);
function model(c, styleOver) {
  const o = S.deck.cards[c.id] || {};
  const style = { ...DEFSTYLE, ...S.deck.style, ...o.style, ...styleOver };
  return { ...c, suits: S.deck.suits, style, art: 'art' in o ? o.art : c.rank.art, view: o.view || {}, tint: o.tint ?? c.rank.tint ?? style.tint, full: !!o.full };
}
const url = f => `decks/${S.deck.id}/${f}`;

/** Любая правка колоды. key склеивает движения одного ползунка в один шаг отмены. */
let lastKey = null, lastAt = 0;
function edit(fn, key, repaint = true) {
  const now = Date.now();
  if (!key || key !== lastKey || now - lastAt > 1200) { S.undo.push(clone(S.deck)); if (S.undo.length > 100) S.undo.shift(); S.redo = []; }
  lastKey = key || null; lastAt = now;
  fn(S.deck);
  paint(); if (repaint) pane(); save();
}
function step(from, to) {
  if (!from.length) return;
  to.push(clone(S.deck));
  const v = S.deck.variants; S.deck = from.pop(); S.deck.variants = v; lastKey = null; // готовые картинки отмена не теряет
  rebuild(); pane(); save();
}
function cardEdit(cards, patch, key, repaint) {
  edit(d => { for (const c of cards) { const o = d.cards[c.id] = { ...d.cards[c.id] }; for (const [k, v] of Object.entries(patch)) if (v === undefined) delete o[k]; else o[k] = v; if (!Object.keys(o).length) delete d.cards[c.id]; } }, key, repaint);
}

let saveT, saving = null;
function save() { S.dirty = true; $('saved').textContent = 'Сохраняю…'; clearTimeout(saveT); saveT = setTimeout(flush, 350); tools(); }
async function flush() {
  if (saving) { await saving; }
  if (!S.dirty) return;
  S.dirty = false;
  const id = S.deck.id, sent = clone(S.deck);
  saving = (async () => {
    try {
      const r = await api(`decks/${id}`, { method: 'PUT', body: { deck: sent, rev: S.rev } });
      if (S.deck.id === id) { S.rev = r.rev; S.base = sent; }
      if (!S.dirty) $('saved').textContent = 'Сохранено';
    } catch (e) {
      S.dirty = true; $('saved').textContent = 'Не сохранено';
      if (e.status !== 409) { toast(e.message); saveT = setTimeout(flush, 4000); return; }
      try { if (!held) adopt(await api(`decks/${id}`)); } catch (x) { toast(x.message); }
      clearTimeout(saveT); saveT = setTimeout(flush, 300 + Math.random() * 500);
    }
  })();
  await saving; saving = null;
}
/** Колоду поменял кто-то ещё: берём его правки, свои несохранённые и отмену оставляем. */
function adopt({ deck, rev }) {
  if (!deck || deck.id !== S.deck.id) return;
  const shape = d => JSON.stringify([d.ranks, d.suits, d.size]), was = shape(S.deck), join = d => merge(S.base, d, deck);
  S.undo = S.undo.map(join); S.redo = S.redo.map(join); S.deck = join(S.deck);
  S.base = clone(deck); S.rev = rev; lastKey = null;
  const ids = new Set(allCards().map(c => c.id));
  S.sel = new Set([...S.sel].filter(i => ids.has(i))); if (!ids.has(S.focus)) S.focus = [...S.sel][0] || null;
  if (S.page === 'desk' && shape(S.deck) === was) paint(); else rebuild();
  pane();
}
let held = false; // пока тянут мышью, чужие правки подождут
addEventListener('pointerdown', () => { held = true; }, true);
for (const e of ['pointerup', 'pointercancel', 'blur']) addEventListener(e, () => { held = false; }, true);
let syncing = false;
async function sync() {
  if (!S.deck || S.dirty || saving || held || syncing || document.hidden) return;
  syncing = true;
  try {
    const id = S.deck.id, r = await api(`decks/${id}?rev=${S.rev}`);
    if (r.deck && S.deck.id === id && r.rev !== S.rev && !saving && !held) adopt(r);
  } finally { syncing = false; }
}

// ---------------------------------------------------------------- картинки
const cache = new Map();
function image(src) {
  if (!src) return null;
  const u = url(src);
  if (!cache.has(u)) {
    const e = { img: null };
    cache.set(u, e);
    const i = new Image();
    i.onload = () => { e.img = i; paint(); paintPane(); };
    i.onerror = () => { e.bad = true; };
    i.src = u; e.wait = i.decode().catch(() => {});
  }
  return cache.get(u).img;
}
const imgsFor = m => ({ art: image(m.art), frame: m.style.frame === 'image' ? image(m.style.frameArt) : null });
const dpr = () => Math.min(2, devicePixelRatio || 1);
function render(canvas, c, width, over) {
  const m = model(c, over), imgs = imgsFor(m);
  const key = JSON.stringify([m, width, !!imgs.art, !!imgs.frame, S.deck.size, dpr()]);
  if (canvas._k === key) return; canvas._k = key;
  drawCard(canvas, m, imgs, { px: Math.round(width * dpr()), size: S.deck.size });
}
function renderBack(canvas, width, over) {
  const b = { ...S.deck.back, ...over }, img = image(b.art);
  const key = JSON.stringify([b, width, !!img, S.deck.size, S.deck.style.radius]);
  if (canvas._k === key) return; canvas._k = key;
  drawBack(canvas, b, { art: img }, { px: Math.round(width * dpr()), size: S.deck.size, radius: S.deck.style.radius });
}

// ---------------------------------------------------------------- стол
let cw = 90;
function layout() {
  if (S.page !== 'desk') return;
  const d = S.deck, suited = d.ranks.filter(r => !isSolo(r)), solo = d.ranks.filter(isSolo), plain = !suited.length;
  const sheet = $('sheet'), pad = innerWidth <= 600 ? 20 : 52, gap = innerWidth <= 600 ? 6 : 8, room = $('desk').clientWidth - 32 - pad;
  const wide = room > 640, n = plain ? Math.max(1, Math.min(solo.length + 1, Math.floor(room / 130))) : wide ? suited.length + 1 : Math.max(d.suits.length, 1), side = 24;
  cw = Math.floor(Math.max(wide ? 58 : 50, Math.min(190, (room - side - gap * n) / n)) * Number($('zoom').value));
  const ch = Math.round(cw * d.size[1] / d.size[0]);
  const grid = $('grid');
  grid.style.gridTemplateColumns = `${side}px repeat(${n}, ${cw}px)`;
  const pick = ids => ev => select(ids, ev.ctrlKey || ev.metaKey || ev.shiftKey);
  const rankHead = r => h('button', { class: 'head', title: `Выбрать все «${r.title?.ru || r.label}»`, onclick: pick(suitsOf(r).map(s => idOf(r, s))) }, r.label);
  const suitHead = (s, cls) => h('button', { class: `head ${cls}`, title: `Выбрать всю масть «${s.name}»`, onclick: pick(suited.map(r => idOf(r, s))) }, s.name);
  const box = (id, name) => {
    const b = h('button', { class: 'card', 'data-id': id, 'aria-label': name, onclick: ev => (id === 'back' ? openTab('back') : select([id], ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.target.closest('.tick'))) },
      h('canvas'), id !== 'back' && h('span', { class: 'tick', title: 'Добавить к выбору' }, '✓'));
    b.style.width = `${cw}px`; b.style.height = `${ch}px`;
    return b;
  };
  const card = (r, s) => box(idOf(r, s), `${r.label} ${r.title?.ru || ''}, ${s.name}`);
  const extras = [...solo.map(r => card(r, suitsOf(r)[0])), box('back', 'Задник')];
  const kids = [];
  if (plain) {
    for (let i = 0; i < extras.length; i += n) kids.push(h('span'), ...extras.slice(i, i + n), ...Array.from({ length: Math.max(0, i + n - extras.length) }, () => h('span')));
  } else if (wide) {
    kids.push(h('span'), ...suited.map(rankHead), h('span', { class: 'head' }, 'Особые'));
    d.suits.forEach((s, i) => kids.push(suitHead(s, 'side'), ...suited.map(r => card(r, s)), extras[i] || h('span')));
    const rest = extras.slice(d.suits.length); // много карт без масти: продолжаем обычными рядами
    for (let i = 0; i < rest.length; i += n) kids.push(h('span'), ...rest.slice(i, i + n), ...Array.from({ length: Math.max(0, i + n - rest.length) }, () => h('span')));
  } else {
    kids.push(h('span'), ...d.suits.map(s => suitHead(s, '')));
    suited.forEach(r => kids.push(rankHead(r), ...d.suits.map(s => card(r, s))));
    kids.push(h('span'), ...extras);
  }
  grid.replaceChildren(...kids);
  sheet.scrollLeft = 0;
  paint();
}
function paint() {
  if (!S.deck) return;
  if (S.page === 'layout') { lay.paint(); return tools(); }
  if (S.page === 'rules') return tools();
  if (S.page === 'deck') { deckPage.paint(); return tools(); }
  const list = new Map(allCards().map(c => [c.id, c]));
  $('grid').classList.toggle('multi', S.sel.size > 1);
  for (const b of document.querySelectorAll('.card')) {
    const id = b.dataset.id, cv = b.querySelector('canvas');
    b.classList.toggle('on', id === 'back' ? S.tab === 'back' : S.sel.has(id));
    b.querySelectorAll('.busy,.none,img').forEach(x => x.remove());
    cv.hidden = false;
    if (S.view === 'old') {
      const src = id === 'back' ? null : orig(list.get(id));
      cv.hidden = true;
      b.append(src ? h('img', { src: url(src), alt: '' }) : h('span', { class: 'none' }, 'нет фото'));
    } else if (id === 'back') renderBack(cv, cw); else if (list.has(id)) render(cv, list.get(id), cw);
    const job = S.busy.find(j => j.deck === S.deck.id && (j.status === 'running' || j.status === 'queued') && (id === 'back' ? j.target === 'back' : j.cards?.includes(id)));
    if (job) b.append(h('span', { class: `busy${job.status === 'queued' ? ' wait' : ''}` }, job.status === 'queued' ? 'ждёт' : 'рисую…'));
  }
  tools();
}
const orig = c => c.rank.original ? c.rank.original.replace('{suit}', c.suit.id) : null;
function tools() {
  $('undo').disabled = !S.undo.length; $('redo').disabled = !S.redo.length;
  const n = S.sel.size;
  $('count').textContent = n ? `Выбрано: ${cards_(n)}` : `${cards_(total())} в колоде`;
  $('none').disabled = !n;
  $('view').hidden = !S.deck.ranks.some(r => r.original);
}
function select(ids, add) {
  if (add) { const has = ids.every(i => S.sel.has(i)); ids.forEach(i => has ? S.sel.delete(i) : S.sel.add(i)); if (!has) S.focus = ids[0]; else if (!S.sel.has(S.focus)) S.focus = [...S.sel][0] || null; }
  else { S.sel = new Set(ids); S.focus = ids[0] || null; }
  if (S.tab === 'back') S.tab = 'card';
  paint(); pane(true);
}
function openTab(t) { S.tab = t; paint(); pane(true); }

// ---------------------------------------------------------------- панель
let paneCanvases = [];
const paintPane = () => paneCanvases.forEach(f => f());
/** Перерисовать панель, не потеряв фокус и прокрутку. */
function pane(top) {
  $('panel').hidden = S.page === 'deck' || (S.page === 'rules' && !(S.rulesEdit && S.deck?.rules));
  if ($('panel').hidden) return;
  const p = $('pane'), y = p.scrollTop, a = document.activeElement, id = p.contains(a) ? a.id : null, pos = id && a.selectionStart;
  paneCanvases = [];
  document.querySelectorAll('#tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.t === S.tab));
  $('tabs').hidden = S.page !== 'desk';
  p.replaceChildren(...(S.page === 'layout' ? lay.tab : S.page === 'rules' ? rules.tab : { card: cardTab, art: artTab, frame: frameTab, back: backTab }[S.tab])().flat().filter(Boolean));
  p.scrollTop = top === true ? 0 : y;
  bar();
  if (id && $(id)) { $(id).focus(); try { if (pos != null) $(id).setSelectionRange(pos, pos); } catch { /* не текст */ } }
}
const canvasOf = draw => { const c = h('canvas'); draw(c); paneCanvases.push(() => draw(c)); return c; };
const nothing = text => [h('p', { class: 'soft' }, text), h('button', { onclick: selectAll }, 'Выбрать все карты')];
function selectAll() { S.sel = new Set(allCards().map(c => c.id)); S.focus = [...S.sel][0]; if (S.tab === 'back') S.tab = 'art'; paint(); pane(); }

function slider(label, id, value, min, max, set, stepv = 1) {
  const out = h('output', {}, String(value));
  // Во время движения панель не пересобираем, иначе ползунок выскользнет из-под мыши.
  return h('label', { class: 'slide' }, label, h('input', { type: 'range', id, min, max, step: stepv, value, oninput: e => { out.textContent = e.target.value; set(Number(e.target.value), id, false); }, onchange: () => { lastKey = null; } }), out);
}
const check = (label, id, value, set) => h('label', { class: 'check' }, h('input', { type: 'checkbox', id, checked: value, onchange: e => set(e.target.checked) }), label);
const drop = (label, id, value, list, set) => h('label', { class: 'field' }, label, h('select', { class: 'wide', id, onchange: e => set(e.target.value) }, list.map(([v, t]) => h('option', { value: v, selected: v === value }, t))));
const textf = (label, id, value, set, area) => h('label', { class: 'field' }, label, h(area ? 'textarea' : 'input', { ...(area ? { rows: area } : { type: 'text' }), id, value: value || '', oninput: e => set(e.target.value, id, false) }));

function cardTab() {
  const sel = chosen();
  if (!sel.length) return [h('h2', {}, S.deck.name), h('p', {}, S.deck.about || ''), h('p', { class: 'soft' }, 'Нажмите на карту, чтобы увидеть, что она значит. Чтобы заменить картинки, выберите одну или несколько карт: внизу появится кнопка генерации.')];
  if (sel.length > 1) {
    return [h('h2', {}, `Выбрано: ${cards_(sel.length)}`), h('p', {}, chosenRanks().map(r => `${r.label} ${r.title?.ru || ''}`).join(', ')),
      h('div', { class: 'row' }, h('button', { onclick: () => openTab('art') }, 'Менять картинки'), h('button', { onclick: () => { S.scope = 'cards'; openTab('frame'); } }, 'Менять рамку')),
      h('button', { onclick: () => cardEdit(sel, { art: undefined, view: undefined, tint: undefined, full: undefined, style: undefined }) }, 'Вернуть выбранным исходный вид')];
  }
  const c = sel[0], r = c.rank, o = orig(c);
  const er = (k, sub) => (v, key, rep) => edit(d => { const x = d.ranks.find(q => q.id === r.id); if (sub) x[k] = { ...x[k], [sub]: v }; else x[k] = v; }, `${key}-${r.id}`, rep);
  return [
    h('h2', {}, `${r.label} · ${r.title?.ru || ''}`),
    h('p', { class: 'soft' }, [r.title?.en, c.suit.name, `${plural(r.count || 0, 'штука', 'штуки', 'штук')}${suitsOf(r).length > 1 ? ' на масть' : ' в колоде'}`].filter(Boolean).join(' · ')),
    h('div', { class: 'pair' },
      h('figure', {}, canvasOf(cv => render(cv, c, 170)), h('figcaption', {}, 'Сейчас')),
      h('figure', {}, o ? h('img', { src: url(o), alt: 'Старая карта' }) : h('p', { class: 'note' }, 'Старой карты нет'), o && h('figcaption', {}, 'Было'))),
    check('Выделить эту карту среди остальных', 'f-accent', !!r.accent, v => edit(d => { const x = d.ranks.find(q => q.id === r.id); if (v) x.accent = true; else delete x.accent; })),
    h('p', { class: 'info' }, r.info || 'Описание не заполнено.'),
    r.note && h('p', { class: 'note' }, r.note),
    h('div', { class: 'row' }, h('button', { onclick: () => openTab('art') }, 'Поменять картинку'), suitsOf(r).length > 1 && h('button', { onclick: () => select(suitsOf(r).map(s => idOf(r, s))) }, `Все «${r.label}»`)),
    h('details', { id: 'edit', open: S.editOpen, ontoggle: e => { S.editOpen = e.target.open; } }, h('summary', {}, 'Править текст карты'),
      h('div', { class: 'box', style: 'border:0' },
        h('p', { class: 'soft' }, suitsOf(r).length > 1 ? 'Текст общий для всех мастей этого номинала.' : ''),
        h('div', { class: 'grid2' }, textf('Название', 'f-ru', r.title?.ru, er('title', 'ru')), textf('По-английски', 'f-en', r.title?.en, er('title', 'en'))),
        h('div', { class: 'grid2' }, textf('Обозначение', 'f-label', r.label, er('label')), textf('Количество', 'f-count', String(r.count), (v, k, p) => er('count')(Math.max(0, parseInt(v, 10) || 0), k, p))),
        ...graphicEditor(r),
        h('div', { class: 'grid2' }, textf('Подсказка', 'f-badge', r.badge, er('badge')), textf('По-английски', 'f-badge-en', r.badge_en, er('badge_en'))),
        textf('Описание', 'f-info', r.info, er('info'), 5),
        textf('Заметка для команды', 'f-note', r.note, er('note'), 2))),
  ];
}

/** Инфографика карты на том языке, который сейчас включён. */
function graphicEditor(r) {
  const en = S.deck.style.lang === 'en', key = en ? 'graphic_en' : 'graphic';
  return [
    textf(en ? 'Инфографика, английская' : 'Инфографика, русская', 'f-graphic', en ? r.graphic_en ?? r.graphic : r.graphic, (v, k, rep) => edit(d => { d.ranks.find(q => q.id === r.id)[key] = v; }, `${k}-${r.id}`, rep), 3),
    h('div', { class: 'icons' }, [...Object.entries(ICONS).map(([id, [t]]) => [`{${id}}`, t, canvasOf(cv => { if (!cv._k) { cv._k = 1; drawIcon(cv, id, 44); } })]), ['{suits}', 'Все масти', 'масти'], ['[7]', 'Карта с номером', '[7]']].map(([code, t, face]) => h('button', { type: 'button', title: t, 'aria-label': `Вставить: ${t}`, onclick: () => insert('f-graphic', code) }, face))),
    h('p', { class: 'soft' }, 'Нажмите значок, чтобы вставить его. Остальное пишется текстом, новая строка начинает новый ряд.'),
  ];
}
function insert(id, code) {
  const f = $(id), a = f.selectionStart, pad = a && !/\s$/.test(f.value.slice(0, a)) ? ' ' : '';
  f.setRangeText(`${pad}${code} `, a, f.selectionEnd, 'end'); f.focus(); f.dispatchEvent(new Event('input'));
}

function artTab() {
  const sel = chosen();
  if (!sel.length) return nothing('Выберите карты, у которых хотите поменять картинку.');
  const m = model(focusCard()), v = m.view, ranks = chosenRanks();
  const setv = k => (x, key, rep) => cardEdit(sel, { view: { ...v, [k]: x / 100 } }, key, rep);
  const variants = ranks.length === 1 ? S.deck.variants.filter(x => x.target === ranks[0].id) : [];
  const fresh = S.deck.variants.filter(x => S.fresh?.includes(x.id) && ranks.some(r => r.id === x.target));
  return [
    h('h2', {}, sel.length === 1 ? `${ranks[0].label} · ${sel[0].suit.name}` : `Картинки: ${cards_(sel.length)}`),
    ranks.length === 1 && h('div', { class: 'thumbs' }, thumbs(variants, m, sel, ranks[0])),
    ranks.length > 1 && fresh.length > 0 && h('div', { class: 'box', style: 'border:0;padding:0' }, h('h3', {}, 'Новые варианты'), h('div', { class: 'thumbs' }, fresh.map(x => variantBtn(x, sel.filter(c => c.rank.id === x.target))))),
    h('div', { class: 'row' }, h('button', { onclick: () => pickFile(f => putArt(f, sel)) }, 'Загрузить свою'), h('span', { class: 'soft' }, 'или Ctrl+V, или перетащить')),
    ...generator('art'),
    h('div', { class: 'box' }, h('h3', {}, 'Положение и цвет'),
      slider('Крупность', 's-zoom', Math.round((v.zoom || 1) * 100), 100, 300, setv('zoom')),
      slider('Влево, вправо', 's-dx', Math.round((v.dx || 0) * 100), -100, 100, setv('dx')),
      slider('Вверх, вниз', 's-dy', Math.round((v.dy || 0) * 100), -100, 100, setv('dy')),
      slider('Цвет масти', 's-tint', m.tint, 0, 100, (x, key, rep) => cardEdit(sel, { tint: x }, key, rep)),
      check('Это готовая карта целиком, рамку и надписи не рисовать', 's-full', m.full, x => cardEdit(sel, { full: x || undefined })),
      h('button', { onclick: () => cardEdit(sel, { view: undefined, tint: undefined, full: undefined }) }, 'Сбросить положение и цвет')),
  ];
}
function thumbs(list, m, sel, r) {
  const base = r.art && h('button', { class: m.art === r.art ? 'on' : '', onclick: () => cardEdit(sel, { art: undefined }) }, h('img', { src: url(r.art), alt: '' }), 'исходная');
  return [base, ...list.map(x => variantBtn(x, sel, m.art === x.file))];
}
const variantBtn = (x, cards, on) => h('button', { class: on ? 'on' : '', title: x.prompt || '', onclick: () => edit(() => assign(cards, x)), oncontextmenu: e => { e.preventDefault(); dropVariant(x); } },
  h('img', { src: url(x.file), alt: '' }), S.fresh?.includes(x.id) ? 'новая' : x.vendor);
function assign(cards, x) { for (const c of cards) S.deck.cards[c.id] = { ...S.deck.cards[c.id], art: x.file }; }
function dropVariant(x) {
  ask('Убрать вариант?', 'Он пропадёт из списка. Файл останется в папке art.', 'Убрать', () => { S.deck.variants = S.deck.variants.filter(v => v.id !== x.id); pane(); save(); });
}

function frameTab() {
  const sel = chosen(), some = S.scope === 'cards' && sel.length > 0, c = focusCard();
  const st = some ? model(c).style : { ...DEFSTYLE, ...S.deck.style };
  const set = k => (v, key, rep) => some
    ? edit(d => { for (const x of sel) d.cards[x.id] = { ...d.cards[x.id], style: { ...d.cards[x.id]?.style, [k]: v } }; }, key && `${key}-sel`, rep)
    : edit(d => { d.style[k] = v; }, key, rep);
  const own = allCards().filter(x => S.deck.cards[x.id]?.style && Object.keys(S.deck.cards[x.id].style).length);
  return [
    h('h2', {}, some ? `Рамка: ${cards_(sel.length)}` : 'Общая рамка колоды'),
    h('div', { class: 'seg' }, h('button', { class: some ? '' : 'on', onclick: () => { S.scope = 'deck'; pane(); } }, 'Вся колода'), h('button', { class: some ? 'on' : '', disabled: !sel.length, onclick: () => { S.scope = 'cards'; pane(); } }, 'Только выбранные')),
    !some && own.length > 0 && h('div', { class: 'note' }, `Своя рамка у ${plural(own.length, 'карты', 'карт', 'карт')}. `, h('button', { class: 'link', onclick: () => edit(d => { for (const x of own) { delete d.cards[x.id].style; if (!Object.keys(d.cards[x.id]).length) delete d.cards[x.id]; } }) }, 'Сделать как у всех')),
    h('div', { class: 'thumbs' }, FRAMES.map(([id, name]) => h('button', { class: st.frame === id ? 'on' : '', onclick: () => (id === 'image' && !st.frameArt ? pickFile(f => putFrame(f)) : set('frame')(id)) }, canvasOf(cv => render(cv, c, 78, { ...st, frame: id })), name))),
    st.frame === 'image'
      ? [slider('Окно картинки', 'r-window', st.window, 3, 25, set('window'), .5), h('button', { onclick: () => pickFile(f => putFrame(f)) }, 'Загрузить другую рамку')]
      : slider('Толщина', 'r-width', st.width, 1, 14, set('width'), .5),
    slider('Скругление', 'r-radius', st.radius, 0, 14, set('radius'), .5),
    slider('Затемнение', 'r-shade', st.shade, 0, 100, set('shade')),
    !some && slider('Цвет масти', 'r-tint', st.tint, 0, 100, set('tint')),
    h('div', { class: 'grid2' }, drop('Шрифт названия', 'r-tf', st.titleFont, FONTS, set('titleFont')), drop('Шрифт цифры', 'r-df', st.digitFont, DIGITS, set('digitFont')),
      drop('Язык названий', 'r-lang', st.lang, [['ru', 'Русский'], ['en', 'English']], set('lang')),
      h('label', { class: 'field' }, 'Фон карты', h('input', { type: 'color', id: 'r-bg', value: st.bg, oninput: e => set('bg')(e.target.value, 'r-bg', false) }))),
    h('div', { class: 'grid2' }, [['title', 'Название'], ['graphic', 'Инфографика'], ['badge', 'Подсказка'], ['number', 'Большая цифра'], ['corners', 'Цифры в углах'], ['coins', 'Знаки масти'], ['line', 'Внутренняя линия']].map(([k, t]) => check(t, `r-${k}`, st[k], set(k)))),
    !some && S.deck.suits.length > 0 && h('div', { class: 'box' }, h('h3', {}, 'Цвета мастей'), h('div', { class: 'grid2' }, S.deck.suits.map((s, i) => h('label', { class: 'check' }, h('input', { type: 'color', id: `suit-${s.id}`, value: s.color, oninput: e => edit(d => { d.suits[i].color = e.target.value; }, `suit-${s.id}`, false) }), s.name)))),
    ...generator('frame'),
  ];
}

function backTab() {
  const b = S.deck.back, set = k => (v, key, rep) => edit(d => { d.back[k] = v; }, key, rep);
  const vars = S.deck.variants.filter(x => x.target === 'back');
  return [
    h('h2', {}, 'Задник'), h('p', { class: 'soft' }, 'Один на всю колоду.'),
    h('div', { class: 'thumbs' }, BACKS.map(([id, name]) => h('button', { class: !b.art && b.pattern === id ? 'on' : '', onclick: () => edit(d => { d.back.pattern = id; d.back.art = null; }) }, canvasOf(cv => renderBack(cv, 78, { pattern: id, art: null })), name)),
      vars.map(x => h('button', { class: b.art === x.file ? 'on' : '', title: x.prompt || '', onclick: () => set('art')(x.file), oncontextmenu: e => { e.preventDefault(); dropVariant(x); } }, h('img', { src: url(x.file), alt: '' }), S.fresh?.includes(x.id) ? 'новый' : x.vendor))),
    h('div', { class: 'row' }, h('button', { onclick: () => pickFile(f => putBack(f)) }, 'Загрузить свой'), h('span', { class: 'soft' }, 'или Ctrl+V')),
    h('div', { class: 'grid2' }, h('label', { class: 'check' }, h('input', { type: 'color', id: 'b-color', value: b.color, oninput: e => set('color')(e.target.value, 'b-color', false) }), 'Линии'), h('label', { class: 'check' }, h('input', { type: 'color', id: 'b-bg', value: b.bg, oninput: e => set('bg')(e.target.value, 'b-bg', false) }), 'Фон')),
    !b.art && h('div', { class: 'grid2' }, textf('Надпись', 'b-text', b.text, set('text')), textf('Знак в центре', 'b-symbol', b.symbol, set('symbol'))),
    check('Рамка по краю', 'b-frame', b.frame, set('frame')),
    ...generator('back'),
  ];
}

// ---------------------------------------------------------------- генерация
const styleText = () => (S.deck.artStyle === 'own' ? S.deck.artStyleText : STYLES.find(s => s[0] === S.deck.artStyle)?.[2]) || STYLES[0][2];
/** Что именно рисуем: список заданий {target, cards, prompt, refs, aspect}. */
function tasks(target) {
  const g = S.gen, wish = (g.wish[target] || '').trim(), style = styleText(), title = S.deck.name;
  if (target === 'back') return [{ target, aspect: '3:4', refs: g.useRef && S.deck.back.art ? [S.deck.back.art] : [], prompt: `Playing card back design for the card game "${title}", vertical, full-bleed, point-symmetric so it looks the same upside down. ${wish || 'Ornament that fits the theme of the game.'} Style: ${style}. No text, no letters, no numbers, no mockup, no table, only the flat card design edge to edge.` }];
  if (target === 'frame') return [{ target, aspect: '3:4', refs: [], prompt: `Ornamental frame for a playing card of the game "${title}", vertical, flat front view, decoration only along the edges and about 9% of the width, edge to edge. The whole centre is an empty flat black rectangle. ${wish || 'Ornament that fits the theme of the game.'} Style: ${style}. No text, no letters, no numbers, no mockup.` }];
  const out = [];
  for (const r of chosenRanks()) {
    const mine = chosen().filter(c => c.rank.id === r.id);
    for (const group of g.perSuit ? mine.map(c => [c]) : [mine]) {
      const art = model(group.find(c => c.id === S.focus) || group[0]).art, ref = g.useRef && art ? [art] : [];
      out.push({ target: r.id, cards: group.map(c => c.id), aspect: '2:3', refs: ref,
        prompt: `Illustration for a playing card, vertical full-bleed picture. Scene: ${r.scene || r.title?.ru || r.label}. ${wish ? `Also: ${wish}. ` : ''}${g.perSuit && group[0].suit.name && group[0].suit.symbol ? `This one is for the suit "${group[0].suit.name}". ` : ''}${ref.length ? 'Use the attached image as the base and keep what the description does not change. ' : ''}Style: ${style}. Main subject in the middle; keep the top and the bottom calm and dark, a title and a number are placed there later. No text, letters, numbers, border or card frame.` });
    }
  }
  return out;
}
/** Настройки генерации внутри вкладки. Сама кнопка живёт внизу панели, в bar(). */
function generator(target) {
  const g = S.gen, setg = (k, x) => { g[k] = x; saveGen(); pane(); };
  const rank = target === 'art' && chosenRanks().length === 1 ? chosenRanks()[0] : null;
  return [h('div', { class: 'box' },
    h('h3', {}, { art: 'Что нарисовать', frame: 'Новая рамка нейросетью', back: 'Новый задник нейросетью' }[target]),
    rank && textf('Что на картинке', 'g-scene', rank.scene, (x, key, rep) => edit(d => { d.ranks.find(q => q.id === rank.id).scene = x; }, `scene-${rank.id}`, rep), 2),
    rank?.ideas?.length > 0 && h('div', { class: 'chips' }, h('span', { class: 'soft' }, 'Идеи:'), rank.ideas.map(t => h('button', { onclick: () => edit(d => { d.ranks.find(q => q.id === rank.id).scene = t; }) }, t))),
    target === 'art' && !rank && h('p', { class: 'soft' }, 'Сюжет у каждой карты свой, стиль общий.'),
    textf(target === 'art' && !rank ? 'Пожелания ко всем картам' : 'Пожелания', `g-wish-${target}`, g.wish[target], x => { g.wish[target] = x; }, 2),
    drop('Стиль колоды', 'g-style', S.deck.artStyle, [...STYLES.map(s => [s[0], s[1]]), ['own', 'Свой, опишу словами']], x => edit(d => { d.artStyle = x; })),
    S.deck.artStyle === 'own' && textf('Опишите стиль', 'g-own', S.deck.artStyleText, (x, k, r) => edit(d => { d.artStyleText = x; }, k, r), 2),
    target !== 'frame' && check('Взять за основу текущую картинку', 'g-ref', g.useRef, x => setg('useRef', x)),
    target === 'art' && chosen().some(c => c.suit.symbol) && chosen().length > 1 && check('Разные картинки для каждой масти', 'g-suit', g.perSuit, x => setg('perSuit', x)),
    h('div', { class: 'grid2' },
      drop(target === 'art' ? 'Вариантов на карту' : 'Вариантов', 'g-count', String(g.count), [['1', '1'], ['2', '2'], ['3', '3'], ['4', '4']], x => setg('count', Number(x))),
      drop('Размер', 'g-res', g.resolution, [['1k', '1K, быстро'], ['2k', '2K, для печати'], ['4k', '4K']], x => setg('resolution', x))))];
}

/** «1–9, 5★»: подряд идущие номиналы сворачиваем в промежуток. */
function rankNames(ranks) {
  const all = S.deck.ranks, out = [];
  for (let i = 0; i < ranks.length;) {
    let j = i;
    while (j + 1 < ranks.length && all.indexOf(ranks[j + 1]) === all.indexOf(ranks[j]) + 1 && /^\d+$/.test(ranks[j + 1].label) && /^\d+$/.test(ranks[i].label)) j++;
    if (j - i >= 2) out.push(`${ranks[i].label}–${ranks[j].label}`); else for (let k = i; k <= j; k++) out.push(ranks[k].label);
    i = j + 1;
  }
  return out.join(', ');
}
const vendor = () => S.vendors.find(x => x.id === S.gen.vendor) || S.vendors[0];
const modelsOf = v => S.models[v.id] || v.models;
const modelOf = v => { const l = modelsOf(v); return (l.find(x => x.id === S.gen.model[v.id]) || l[0]).id; };
const active = () => S.busy.filter(j => j.deck === S.deck.id && (j.status === 'running' || j.status === 'queued'));

/** Нижняя полоса: сервис, модель и одна кнопка. */
let costT;
function bar() {
  const el = $('bar'), v = vendor(), target = S.tab === 'card' ? 'art' : S.tab;
  el.hidden = !v || S.page !== 'desk' || (target === 'art' && !S.sel.size);
  if (el.hidden) return;
  const list = tasks(target), run = active(), failed = S.busy.filter(j => j.deck === S.deck.id && j.status === 'failed');
  const kids = [];
  if (run.length) {
    const all = S.busy.filter(j => j.deck === S.deck.id && j.batch === run[0].batch), done = all.filter(j => j.status === 'done' || j.status === 'failed').length;
    kids.push(h('p', { role: 'status' }, `Готово ${done} из ${all.length}. ${run.find(j => j.status === 'running') ? `Рисую: ${run.filter(j => j.status === 'running').map(j => j.label).join(', ')}` : ''}`),
      h('div', { class: 'bar' }, h('i', { style: `width:${Math.max(3, done / all.length * 100)}%` })),
      run.some(j => j.status === 'queued') && h('button', { onclick: () => { S.busy = S.busy.filter(j => j.status !== 'queued'); paint(); bar(); } }, 'Остановить после текущих'));
  } else {
    const names = rankNames(chosenRanks()), n = list.length * S.gen.count, one = chosen().length === 1;
    const cost = h('p', { class: 'soft', id: 'cost' }, pics_(n));
    kids.push(h('div', { class: 'pick' },
      h('select', { class: 'wide', id: 'g-vendor', 'aria-label': 'Сервис', onchange: e => { S.gen.vendor = e.target.value; saveGen(); bar(); loadModels(); } }, S.vendors.map(x => h('option', { value: x.id, selected: x.id === v.id }, x.ok ? x.name : `${x.name}, не подключён`))),
      h('select', { class: 'wide', id: 'g-model', 'aria-label': 'Модель', disabled: !v.ok, onchange: e => { S.gen.model[v.id] = e.target.value; saveGen(); bar(); } }, modelsOf(v).map(x => h('option', { value: x.id, selected: x.id === modelOf(v) }, x.name)))),
    v.ok
      ? h('button', { class: 'hot', id: 'go', onclick: guard(() => start(target, v, modelOf(v))) }, { art: `Сгенерировать и заменить ${one ? 'карту' : 'карты'} ${names}${one && chosen()[0].suit.symbol ? `, ${chosen()[0].suit.name}` : ''}`, frame: 'Сгенерировать рамку', back: 'Сгенерировать задник' }[target])
      : h('button', { class: 'hot', id: 'go', onclick: links }, `Подключить ${v.name}`),
    v.ok && cost);
    if (S.before && Object.keys(S.before).length && S.tab !== 'frame' && S.tab !== 'back') kids.push(h('button', { onclick: () => { const b = S.before; S.before = null; edit(d => { for (const [id, old] of Object.entries(b)) { if (old) d.cards[id] = old; else delete d.cards[id]; } }); } }, 'Вернуть прежние картинки'));
    if (v.ok) {
      clearTimeout(costT);
      costT = setTimeout(async () => { try { const r = await api('cost', { method: 'POST', body: { ...list[0], refs: [], vendor: v.id, model: modelOf(v), count: S.gen.count, deck: S.deck.id, resolution: S.gen.resolution } }); if (r.text) cost.textContent = `${pics_(n)}. ${list.length > 1 && v.kind === 'oauth' ? 'За каждую карту: ' : ''}${r.text}`; } catch { /* цена не обязательна */ } }, 600);
    }
  }
  const part = failed.length && !run.length ? S.busy.filter(j => j.deck === S.deck.id && j.batch === failed[0].batch) : [];
  if (part.length > failed.length) kids.push(h('p', { role: 'status' }, `Готово ${part.length - failed.length} из ${part.length}. Не получилось: ${failed.map(j => j.label).join(', ')}`));
  if (failed.length) kids.push(...[...new Set(failed.map(j => j.error))].slice(-2).map(t => h('p', { class: 'err' }, `${failed.filter(j => j.error === t).map(j => j.label).join(', ')}: ${t}`)),
    h('div', { class: 'row' }, !run.length && h('button', { onclick: guard(() => launch(failed.map(j => ({ ...j, status: 'queued', error: null, job: null })))) }, 'Повторить неудачные'), h('button', { onclick: () => { S.busy = S.busy.filter(j => j.status !== 'failed'); bar(); } }, 'Скрыть')));
  const id = el.contains(document.activeElement) && document.activeElement.id;
  el.replaceChildren(...kids.filter(Boolean));
  if (id) $(id)?.focus();
}

const storeJobs = () => { try { localStorage.setItem('cs.jobs', JSON.stringify(S.busy.filter(j => j.status === 'running' && j.job))); } catch { /* пусто */ } };
function start(target, v, model) {
  const { count, resolution } = S.gen;
  S.fresh = [];
  if (target === 'art') S.before = {};
  return launch(tasks(target).map(t => ({ ...t, deck: S.deck.id, vendor: v.id, vendorName: v.name, model, count, resolution, status: 'queued', label: { back: 'Задник', frame: 'Рамка' }[t.target] || S.deck.ranks.find(r => r.id === t.target).label + (S.gen.perSuit && t.cards.length === 1 ? ` ${byId(t.cards[0]).suit.name}` : '') })));
}
async function launch(made) {
  const batch = Date.now();
  made.forEach(j => { j.batch = batch; });
  S.busy = S.busy.filter(j => j.status === 'running' || j.status === 'queued').concat(made);
  paint(); bar();
  await Promise.all(Array.from({ length: ['chatgpt', 'gemini'].includes(made[0]?.vendor) ? 1 : 3 }, async () => {
    for (let j; (j = made.find(x => x.status === 'queued' && S.busy.includes(x)));) {
      j.status = 'running'; paint(); bar();
      try {
        j.job = (await api('generate', { method: 'POST', body: { deck: j.deck, vendor: j.vendor, model: j.model, prompt: j.prompt, refs: j.refs, aspect: j.aspect, count: j.count, resolution: j.resolution, label: j.label } })).id;
        storeJobs();
      } catch (e) { j.status = 'failed'; j.error = e.message; if (e.status === 409) loadVendors().catch(() => {}); paint(); bar(); continue; }
      await follow(j);
      // Лимит кончился: остальные карты не мучаем, их можно повторить позже или в другом сервисе.
      if (/лимит подписки закончился/.test(j.error || '')) for (const x of made) if (x.status === 'queued') { x.status = 'failed'; x.error = j.error; }
      paint(); bar();
    }
  }));
}
const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) && $('pane').contains(document.activeElement);
async function follow(j) {
  for (;;) {
    await new Promise(r => setTimeout(r, 1500));
    let r;
    try { r = await api(`jobs/${j.job}?deck=${j.deck}`); } catch (e) { if (e.status !== 404) continue; r = { status: 'failed', error: 'Card Studio перезапускали. Если картинка успела дорисоваться, она лежит в папке art колоды.', files: [] }; }
    if (r.status === 'running') continue;
    j.status = r.status; j.error = r.error;
    if (S.deck.id === j.deck && r.files.length) place(j, r.files);
    else if (r.files.length) toast('Картинки для другой колоды готовы, они лежат в её папке art.');
    storeJobs(); paint(); typing() ? bar() : pane();
    return;
  }
}
/** Готовая картинка сразу встаёт на карту, остальные варианты остаются в списке. */
function place(j, files) {
  const add = files.map((file, i) => ({ id: `${j.job.slice(0, 8)}${i}`, target: j.target, file, prompt: j.prompt.slice(0, 500), vendor: j.vendorName, model: j.model }));
  S.deck.variants.push(...add); S.fresh = [...(S.fresh || []), ...add.map(x => x.id)];
  const file = add[0].file, cards = (j.cards || []).map(byId).filter(Boolean);
  lastKey = null;
  edit(d => {
    if (j.target === 'frame') { d.style.frame = 'image'; d.style.frameArt = file; }
    else if (j.target === 'back') d.back.art = file;
    else for (const c of cards) {
      if (S.before && !(c.id in S.before)) S.before[c.id] = d.cards[c.id] ? clone(d.cards[c.id]) : null;
      const { view, full, ...o } = d.cards[c.id] || {}; d.cards[c.id] = { ...o, art: file };
    }
  }, null, false);
  for (const c of cards) { const b = document.querySelector(`[data-id="${CSS.escape(c.id)}"]`); if (b) { b.classList.remove('fresh'); void b.offsetWidth; b.classList.add('fresh'); } }
}

// ---------------------------------------------------------------- подключения
const PAY = {
  magnific: 'Кредиты вашей подписки Magnific. Внутри есть Nano Banana 3 и GPT Image.',
  krea: 'Единицы вашей подписки Krea. Внутри есть Nano Banana 3 и GPT Image.',
  chatgpt: 'Лимит вашей подписки ChatGPT. Работает через программу Codex от OpenAI, она ставится на этот компьютер.',
  gemini: 'Лимит вашей подписки Google, без API-ключа. Работает через программу Antigravity от Google, она ставится на этот компьютер. Лимит на картинки небольшой, для всей колоды лучше Magnific.',
};
function links() {
  let shown = '', timer;
  const box = h('div');
  const err = h('p', { class: 'err', role: 'alert' }); // тост под окном не виден
  const act = fn => async () => { err.textContent = ''; try { await fn(); await loadVendors(); draw(); } catch (e) { err.textContent = e.message; } };
  const note = h('div', { class: 'note', hidden: true });
  const helper = () => {
    const on = S.vendors.some(v => v.helper), say = (...x) => { note.hidden = false; note.replaceChildren(...x); };
    const win = () => { download(new Blob([store.launcher]), 'Card-Studio-helper.bat'); say('Файл Card-Studio-helper.bat скачан. Откройте его двойным кликом. Если Windows покажет синее окно, нажмите «Подробнее», «Выполнить в любом случае». В следующий раз открывайте тот же файл.'); };
    const mac = () => say(h('p', { style: 'margin:0 0 8px' }, 'Откройте программу «Терминал», вставьте эту строку и нажмите Enter.'), h('input', { type: 'text', readOnly: true, id: 'mac-line', value: store.macLine, 'aria-label': 'Строка для Терминала', onfocus: e => e.target.select() }));
    return h('div', { class: 'link-row' }, h('h3', {}, 'Помощник', h('span', { class: on ? 'yes' : '' }, on ? 'запущен' : 'не запущен')),
      h('p', { class: 'soft' }, on ? 'Окно помощника не закрывайте, пока рисуете.' : 'Небольшая программа, через которую рисуют сервисы ниже. Скачайте её, запустите и нажмите «Подключить». Chrome спросит, можно ли сайту обращаться к этому компьютеру, разрешите.'),
      !on && h('div', { class: 'row' }, h('button', { type: 'button', id: 'get-helper', onclick: win }, 'Скачать для Windows'), h('button', { type: 'button', onclick: mac }, 'Для Mac'), h('button', { type: 'button', id: 'use-helper', class: 'strong', onclick: act(() => store.connect()) }, 'Подключить')), !on && note);
  };
  function draw() {
    const now = JSON.stringify(S.vendors.map(v => [v.ok, v.pending, v.error, v.install, v.helper]));
    if (now === shown) return; shown = now;
    const rows = S.vendors.map(v => h('div', { class: 'link-row' },
      h('h3', {}, v.name, h('span', { class: v.ok ? 'yes' : '' }, v.ok ? 'подключён' : 'не подключён')),
      h('p', { class: 'soft' }, PAY[v.id]),
      v.pending && h('p', { role: 'status' }, v.pending),
      v.error && h('p', { class: 'err' }, v.error),
      v.ok
        ? ((v.kind === 'oauth') && h('button', { type: 'button', style: 'justify-self:start', onclick: act(() => api(`vendors/${v.id}/disconnect`, { method: 'POST' })) }, 'Отключить'))
        : v.local && !v.helper ? h('p', { class: 'soft' }, 'Сначала запустите помощник.') : !v.pending && h('button', { type: 'button', style: 'justify-self:start', onclick: act(() => (v.kind === 'oauth' ? connect(v) : api(`vendors/${v.id}/connect`, { method: 'POST' }))) }, v.install ? { chatgpt: 'Установить Codex и войти в ChatGPT', gemini: 'Установить и войти в Google' }[v.id] : `Войти в ${v.id === 'gemini' ? 'Google' : v.name}`)));
    if (S.site) rows.unshift(helper());
    box.replaceChildren(...rows);
  }
  draw();
  $('dlg').replaceChildren(h('h2', {}, 'Подключения'), h('p', { class: 'soft', style: 'margin:6px 0 12px' }, S.site ? 'Рисует ваш компьютер, по вашим подпискам. Данные входа остаются на нём, на сайт они не попадают.' : 'Каждый сервис подключается один раз. Данные входа хранятся только на этом компьютере.'), box, err, h('div', { class: 'end' }, h('button', { type: 'button', class: 'strong', onclick: () => $('dlg').close() }, 'Готово')));
  $('dlg').showModal();
  const poll = async () => { if (!$('dlg').open || !box.isConnected) return; try { await loadVendors(); draw(); } catch { /* в следующий раз */ } timer = setTimeout(poll, 2500); };
  clearTimeout(timer); poll();
}
$('links').onclick = links;

// ---------------------------------------------------------------- версии
async function versions() {
  await flush();
  const box = h('div', { class: 'versions' }), err = h('p', { class: 'err', role: 'alert' });
  const act = fn => async e => { const b = e.currentTarget; err.textContent = ''; b.disabled = true; try { await fn(); } catch (x) { err.textContent = x.message; } b.disabled = false; };
  const when = t => new Date(t).toLocaleString('ru', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  const ver = v => v.program.replace(/(\.0)+$/, '');
  const names = Object.fromEntries([...$('deck').options].map(o => [o.value, o.text]));
  const note = h('input', { type: 'text', id: 'v-note', placeholder: 'Например: золотая рамка', 'aria-label': 'Название версии' });
  async function draw() {
    const l = await api('versions');
    box.replaceChildren(...l.map(v => {
      const what = [v.app && !S.site && `программа ${ver(v)}`, ...v.changed.map(d => `колода «${names[d] || d}»`)].filter(Boolean).join(', ');
      return h('div', { class: 'version', 'data-v': v.id },
        h('div', {}, h('strong', {}, v.note || when(v.time)), h('span', { class: 'soft' }, [v.note && when(v.time), what && `изменилось: ${what}`].filter(Boolean).join(', '))),
        S.deck && v.decks.includes(S.deck.id) && h('button', { type: 'button', onclick: () => back(v, true) }, 'Вернуть колоду'),
        !S.site && h('button', { type: 'button', onclick: () => back(v, false) }, 'Вернуть программу'));
    }));
  }
  const back = (v, deck) => ask(deck ? `Вернуть колоду «${S.deck.name}»?` : `Вернуть программу ${ver(v)}?`,
    `Версия: ${v.note ? `${v.note}, ` : ''}${when(v.time)}. ${deck ? 'Нынешняя колода сохранится отдельной версией, к ней можно вернуться.' : `Колоды не изменятся. Нынешняя программа сохранится отдельной версией.${v.menu ? '' : ' В той программе ещё нет кнопки «Версии», обратно возвращает файл versions.bat в папке программы (на Mac versions.command).'}`}`,
    'Вернуть', async () => {
      await flush();
      await api(`versions/${v.id}/restore`, { method: 'POST', body: { deck: deck ? S.deck.id : null } });
      if (deck) { await openDeck(S.deck.id); toast('Колода возвращена'); return; }
      for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 500)); try { await api('decks'); location.reload(); return false; } catch { /* ещё запускается */ } }
      throw new Error('Программа не запустилась. Закройте окно запуска и откройте versions.bat (на Mac versions.command), там можно вернуть другую версию.');
    });
  await draw();
  $('dlg').replaceChildren(h('h2', {}, 'Версии'), h('p', { class: 'soft', style: 'margin:6px 0 12px' }, (S.site ? 'Копии лежат в этом браузере. ' : '') + 'Копии сохраняются сами и не удаляются. Перед каждым возвратом сохраняется то, что есть сейчас.'),
    h('div', { class: 'v-new' }, note, h('button', { type: 'button', class: 'strong', id: 'v-save', onclick: act(async () => { await flush(); await api('versions', { method: 'POST', body: { note: note.value } }); note.value = ''; await draw(); }) }, 'Сохранить версию')),
    err, box, h('div', { class: 'end' }, h('button', { type: 'button', onclick: () => $('dlg').close() }, 'Закрыть')));
  $('dlg').showModal();
}
$('versions').onclick = guard(versions);

async function loadVendors() {
  const first = !S.vendors.length;
  S.vendors = await api('vendors');
  if (first && !vendor().ok) { const ok = S.vendors.find(v => v.ok); if (ok) S.gen.vendor = ok.id; }
  if (S.deck) bar();
  loadModels();
}
async function loadModels() {
  const v = S.vendors.find(x => x.id === S.gen.vendor);
  if (!v?.ok || v.kind === 'cli' || S.models[v.id]) return;
  try { const l = await api(`vendors/${v.id}/models`); if (l.length) { const top = v.models.map(m => m.id); S.models[v.id] = [...v.models.filter(m => l.some(x => x.id === m.id)), ...l.filter(m => !top.includes(m.id))]; bar(); } } catch { /* останется короткий список */ }
}
async function connect(v) {
  const w = window.open('', '_blank'); // открываем сразу, пока браузер считает это ответом на клик
  try { const r = await api(`vendors/${v.id}/connect`, { method: 'POST' }); if (!/^https?:\/\//.test(r.url)) throw new Error('Странный адрес входа'); if (w) { w.opener = null; w.location = r.url; } else location.href = r.url; } catch (e) { w?.close(); throw e; }
}

// ---------------------------------------------------------------- свои файлы
async function upload(f) {
  if (!/^image\/(png|jpeg|webp)$/.test(f.type)) throw new Error('Подходят картинки PNG, JPG и WebP');
  return (await api(`decks/${S.deck.id}/images`, { method: 'POST', body: f })).file;
}
const own = (target, file) => ({ id: `u${Date.now().toString(36)}`, target, file, vendor: 'своя' });
async function putArt(f, cards) {
  if (!cards.length) throw new Error('Сначала выберите карты');
  const file = await upload(f);
  edit(d => { for (const r of new Set(cards.map(c => c.rank.id))) d.variants.push({ ...own(r, file), id: `u${Date.now().toString(36)}${r}` }); assign(cards, { file }); });
}
async function putBack(f) { const file = await upload(f); edit(d => { d.variants.push(own('back', file)); d.back.art = file; }); }
async function putFrame(f) {
  const file = await upload(f), sel = S.scope === 'cards' ? chosen() : [];
  edit(d => { if (sel.length) for (const c of sel) d.cards[c.id] = { ...d.cards[c.id], style: { ...d.cards[c.id]?.style, frame: 'image', frameArt: file } }; else Object.assign(d.style, { frame: 'image', frameArt: file }); });
}
let onFile;
function pickFile(fn) { onFile = fn; $('file').value = ''; $('file').click(); }
$('file').addEventListener('change', guard(async e => { if (e.target.files[0]) await onFile(e.target.files[0]); }));
addEventListener('paste', guard(async e => {
  const f = [...(e.clipboardData?.files || [])].find(x => x.type.startsWith('image/'));
  if (!f) return; e.preventDefault(); noArtHere();
  await ({ back: putBack, frame: putFrame }[S.tab] || (x => putArt(x, chosen())))(f);
}));
const noArtHere = () => { if (S.page !== 'desk') throw new Error('Картинки меняются на странице «Стол»'); };
const cardAt = e => e.target.closest?.('.card');
addEventListener('dragover', e => { e.preventDefault(); document.querySelectorAll('.drop').forEach(x => x.classList.remove('drop')); cardAt(e)?.classList.add('drop'); });
addEventListener('drop', guard(async e => {
  e.preventDefault(); document.querySelectorAll('.drop').forEach(x => x.classList.remove('drop'));
  const f = e.dataTransfer.files[0], id = cardAt(e)?.dataset.id;
  if (!$('start').hidden) { if (f) startWith(f); return; }
  if (!f) return; noArtHere();
  if (id === 'back' || (!id && S.tab === 'back')) return putBack(f);
  if (!id && S.tab === 'frame') return putFrame(f);
  await putArt(f, id && !S.sel.has(id) ? [byId(id)] : chosen());
}));

// ---------------------------------------------------------------- окна
function dialog(title, kids, ok, go) {
  const err = h('p', { class: 'err' });
  const form = h('form', { onsubmit: async e => { e.preventDefault(); const b = form.querySelector('.strong'); b.disabled = true; try { if (await go(form, err) !== false) $('dlg').close(); } catch (x) { err.textContent = x.message; } b.disabled = false; } },
    h('h2', {}, title), kids, err, h('div', { class: 'end' }, h('button', { type: 'button', onclick: () => $('dlg').close() }, 'Закрыть'), h('button', { class: 'strong', type: 'submit' }, ok)));
  $('dlg').replaceChildren(form); $('dlg').showModal();
}
const ask = (t, text, ok, go) => dialog(t, h('p', {}, text), ok, go);

$('newDeck').onclick = () => dialog('Новая колода', [
  h('label', { class: 'field' }, 'Название игры', h('input', { type: 'text', id: 'n-name', required: true })),
  h('label', { class: 'field' }, 'С чего начать', h('select', { class: 'wide', id: 'n-from', onchange: e => { const f = e.target.value; $('n-file-row').hidden = f !== 'file'; $('n-name').required = f !== 'file' && f !== 'drive'; if (f === 'drive') prepare().catch(() => {}); } }, [...(S.deck ? [['copy', `Копия «${S.deck.name}» вместе с картинками`]] : []), ...TEMPLATES, ...(hasDrive ? [['drive', 'С Google Диска']] : []), ['file', 'Из файла колоды (.cards)']].map(([v, t]) => h('option', { value: v }, t)))),
  h('label', { class: 'field', id: 'n-file-row', hidden: true }, 'Файл колоды', h('input', { type: 'file', id: 'n-file', accept: '.cards' })),
  h('p', { class: 'soft' }, S.site ? 'Колоды и картинки хранятся в этом браузере, на этом компьютере. На сайт они не попадают. Копию сохраняйте файлом: «Экспорт», «Колода одним файлом».' : 'Дальше откроется страница «Колода», там можно поменять масти, карты и количество.'),
], 'Создать', async (form, msg) => {
  const name = $('n-name').value.trim(), from = $('n-from').value;
  if (from === 'drive') { if (S.deck) await flush(); startScreen(); startWith(null, name); return; } // окно Google не видно поверх этого окна
  if (from === 'file') return openFile($('n-file').files[0], name, msg);
  if (!name) throw new Error('Напишите название игры');
  const id = newId(name);
  if (S.deck) await flush();
  const deck = from === 'copy' ? { ...clone(S.deck), id, name }
    : { id, name, size: [63, 88], about: '', artStyle: 'noir', ...fromTemplate(from), style: DEFSTYLE, back: { pattern: 'rosette', color: '#c9a24a', bg: '#0b0c10', text: name.toUpperCase().slice(0, 24), symbol: name[0].toUpperCase(), art: null, frame: true }, cards: {}, variants: [] };
  await api('decks', { method: 'POST', body: { deck, from: from === 'copy' ? S.deck.id : null } });
  await listDecks(); await openDeck(id); location.hash = '#deck';
});

const newId = name => `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'deck'}-${Date.now().toString(36)}`;

// ---------------------------------------------------------------- колода одним файлом
/** Все картинки, на которые ссылается колода. */
function filesOf(deck) {
  const out = new Set(), look = v => { if (typeof v === 'string') { if (/^(art|orig)\/[\w{}-]+\.\w+$/.test(v)) for (const s of v.includes('{suit}') ? [...deck.suits, NOSUIT] : [{ id: '' }]) out.add(v.replace('{suit}', s.id)); } else if (v && typeof v === 'object') Object.values(v).forEach(look); };
  look(deck);
  return [...out];
}
async function deckFile(say) {
  const list = filesOf(S.deck), out = [['deck.json', new Blob([JSON.stringify(S.deck)])]];
  for (const [i, f] of list.entries()) {
    say(`Собираю картинки: ${i + 1} из ${list.length}`);
    const r = await fetch(url(f)).catch(() => { throw new Error('Связь прервалась, повторите'); });
    if (r.ok) out.push([f, await r.blob()]); else if (r.status !== 404) throw new Error(`Картинка ${f} не скачалась`);
  }
  return zip(out);
}
async function openFile(file, name, msg) {
  if (!file) throw new Error('Выберите файл колоды');
  const files = await unzip(file), json = files.get('deck.json');
  let deck; try { deck = JSON.parse(await json.text()); } catch { throw new Error('Это не файл колоды Card Studio'); }
  if (!Array.isArray(deck?.ranks) || !Array.isArray(deck.suits)) throw new Error('Это не файл колоды Card Studio');
  if (S.deck) await flush();
  deck.name = name || deck.name; deck.id = newId(deck.name || '');
  const pics = [...files].filter(([f]) => f !== 'deck.json');
  for (const [i, [f, b]] of pics.entries()) {
    msg.textContent = `Загружаю картинки: ${i + 1} из ${pics.length}`;
    const [dir, base] = f.split('/'), put = () => api(`decks/${deck.id}/${dir}/${encodeURIComponent(base)}`, { method: 'PUT', body: b });
    await put().catch(e => { if (e.status) throw e; return new Promise(r => setTimeout(r, 2000)).then(put); });
  }
  await api('decks', { method: 'POST', body: { deck, from: null } });
  await listDecks(); await openDeck(deck.id); toast(`Колода «${deck.name}» загружена`);
}
/** Какой файл на Google Диске принадлежит колоде. Хранится в этом браузере. */
const driveLink = (id, v) => { try { if (v) localStorage.setItem(`cs.drive.${id}`, JSON.stringify(v)); return JSON.parse(localStorage.getItem(`cs.drive.${id}`)); } catch { return null; } };
async function openDrive(name, msg) {
  const x = await openFromDrive(t => { msg.textContent = t; });
  if (!x) return false;
  await openFile(x.file, name, msg); driveLink(S.deck.id, x.link);
}
/** Пока колод нет: человек показывает, где лежит его игра. */
function startScreen() {
  $('start').hidden = false; loadVendors().catch(() => {});
  $('start-pick').onclick = () => $('start-file').click();
  $('start-file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) startWith(f); };
  $('start-back').hidden = !S.deck; $('start-back').onclick = () => { $('start').hidden = true; };
  $('start-drive').hidden = $('start-drive-yes').hidden = !hasDrive; $('start-drive-no').hidden = hasDrive; $('start-pick').classList.toggle('strong', !hasDrive);
  if (hasDrive) prepare().catch(() => {});
  $('start-drive').onclick = () => startWith(null);
  $('start-new').onclick = () => $('newDeck').click();
}
async function startWith(file, name = '') {
  const b = $('start-pick'), d = $('start-drive'), msg = $('start-msg'), say = t => { msg.textContent = t; };
  if (b.disabled) return;
  b.disabled = d.disabled = true; msg.className = 'soft'; say('Открываю файл…');
  try { if (file) await openFile(file, name, msg); else await openDrive(name, msg); say(''); } catch (e) { msg.className = 'err'; msg.textContent = e.message; }
  b.disabled = d.disabled = false;
}
/** Отдать файл браузеру. */
function download(blob, name) {
  const href = URL.createObjectURL(blob);
  h('a', { href, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(href), 600_000);
  return href;
}

const KINDS = [['a4', 'Листы А4: напечатать и разрезать (PDF)'], ['png', 'Каждая карта отдельным файлом (PNG, 300 dpi)'], ['pdf', 'Каждая карта на своей странице (PDF)'], ...(hasDrive ? [['drive', 'Колода на Google Диск']] : []), ['deck', 'Колода одним файлом: перенести на сайт или другой компьютер']];
$('export').onclick = () => {
  if (hasDrive) prepare().catch(() => {});
  const [cw, ch] = S.deck.size, g = grid(S.deck.size), sheetsOf = x => plural(x, 'лист', 'листа', 'листов');
  let kind = 'a4'; try { kind = localStorage.getItem('cs.export') || kind; } catch { /* пусто */ }
  const list = () => ($('x-sel')?.checked ? chosen() : allCards());
  const copiesOf = l => ($('x-copies').checked ? l.flatMap(c => Array.from({ length: c.rank.count || 0 }, () => c)) : l);
  const sync = () => {
    const k = $('x-kind').value, a4 = k === 'a4', whole = k === 'deck' || k === 'drive', count = copiesOf(list()).length, pages = Math.ceil(count / (g.per || 1));
    for (const i of ['x-sel', 'x-copies']) if ($(i)) $(i).parentElement.hidden = whole;
    $('x-bleed').parentElement.hidden = a4 || whole; $('x-lines').parentElement.hidden = $('x-backs').parentElement.hidden = !a4;
    $('x-info').textContent = k === 'drive' ? (driveLink(S.deck.id) ? `Обновит файл «${driveLink(S.deck.id).name}» на вашем Google Диске.` : 'Создаст файл на вашем Google Диске. Дальше эта колода будет сохраняться в него.') : whole ? 'Тексты, оформление и все картинки. Открывается через «Новая колода», «Из файла колоды».' : a4
      ? (g.per ? `${cards_(count)} в натуральный размер ${cw}×${ch} мм, по ${g.per} на листе: ${sheetsOf(pages)}${$('x-backs').checked ? ` и столько же листов с задником` : ''}. При печати выберите масштаб 100%, не «по размеру страницы».` : `Карта ${cw}×${ch} мм не помещается на А4.`)
      : `${cards_(count)}, ${cw}×${ch} мм, вместе с задником. ${k === 'pdf' ? 'Надписи и рамки векторные.' : S.site ? 'Все карты в одном архиве ZIP.' : 'Каждая карта отдельным файлом.'}`;
  };
  dialog('Экспорт в печать', [
    h('label', { class: 'field' }, 'Что сохранить', h('select', { class: 'wide', id: 'x-kind', onchange: e => { $('x-copies').checked = e.target.value === 'a4'; sync(); } }, KINDS.map(([v, t]) => h('option', { value: v, selected: v === kind }, t)))),
    h('p', { id: 'x-info' }),
    S.sel.size > 0 && h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'x-sel', onchange: sync }), `Только выбранные (${cards_(S.sel.size)})`),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'x-copies', checked: kind === 'a4', onchange: sync }), `Повторить по числу копий (вся колода: ${cards_(total())})`),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'x-bleed', checked: true }), 'Добавить 3 мм под обрез, как просят типографии'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'x-lines', checked: true }), 'Тонкие линии реза между картами'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'x-backs', onchange: sync }), 'Листы с задником для двусторонней печати'),
  ], 'Сохранить', async (form, msg) => {
    if ($('x-kind').value === 'drive') {
      await flush();
      const id = S.deck.id, say = t => { msg.textContent = t; }, r = await saveToDrive(() => deckFile(say), S.deck.name, driveLink(id), say);
      driveLink(id, r.link); toast(r.copy ? `Файл на Диске за это время изменился, поэтому сохранено рядом: «${r.link.name}»` : `Сохранено на Google Диск: «${r.link.name}»`);
      return;
    }
    if ($('x-kind').value === 'deck') {
      await flush();
      download(await deckFile(t => { msg.textContent = t; }), `${S.deck.id}.cards`);
      return;
    }
    const k = $('x-kind').value, only = $('x-sel')?.checked, all = copiesOf(list()), uniq = [...new Set(all)], bleed = k === 'a4' || $('x-bleed').checked ? 3 : 0, lines = $('x-lines').checked, backs = $('x-backs').checked, size = S.deck.size;
    if (!all.length) throw new Error('Нет карт для печати');
    if (k === 'a4' && !g.per) throw new Error('Такая карта не помещается на А4');
    try { localStorage.setItem('cs.export', k); } catch { /* пусто */ }
    const ready = async src => { if (!src) return null; image(src); await cache.get(url(src)).wait; const i = cache.get(url(src)); if (i.bad) throw new Error(`Нет файла ${src}`); if (!i.img) await new Promise(r => setTimeout(r, 50)); return cache.get(url(src)).img; };
    const paintCard = async c => { const m = model(c), imgs = { art: await ready(m.art), frame: m.style.frame === 'image' ? await ready(m.style.frameArt) : null }; return (cv, px) => drawCard(cv, m, imgs, { px, size, bleed }); };
    const paintBack = async () => { const art = await ready(S.deck.back.art); return (cv, px) => drawBack(cv, S.deck.back, { art }, { px, size, bleed, radius: S.deck.style.radius }); };
    const pack = [], put = async (name, body) => (S.site ? void pack.push([name, body]) : (await api(`decks/${S.deck.id}/export/${encodeURIComponent(name)}`, { method: 'PUT', body })).dir);
    const done = (text, dir, open) => { form.replaceChildren(...[h('h2', {}, 'Готово'), h('p', {}, text), dir && h('p', { class: 'note', style: 'overflow-wrap:anywhere;user-select:all' }, dir), h('div', { class: 'end' }, open && h('a', { class: 'btn', id: 'x-open', href: open, target: '_blank' }, 'Открыть PDF'), h('button', { type: 'button', class: 'strong', onclick: () => $('dlg').close() }, 'Закрыть'))].filter(Boolean)); return false; };
    let n_ = 0;
    if (k === 'png') {
      const px = Math.round((size[0] + 2 * bleed) / 25.4 * 300), cv = document.createElement('canvas'), seen = {}; let dir;
      const save_ = async name => { dir = await put(name, await new Promise(r => cv.toBlob(r, 'image/png'))); msg.textContent = `Сохраняю: ${++n_}`; };
      for (const c of all) { (await paintCard(c))(cv, px); seen[c.id] = (seen[c.id] || 0) + 1; await save_($('x-copies').checked ? `${c.id}-${seen[c.id]}.png` : `${c.id}.png`); }
      if (!only) { (await paintBack())(cv, px); await save_('back.png'); }
      if (S.site) { msg.textContent = 'Собираю архив'; download(await zip(pack), `${S.deck.id}-png.zip`); return done(`Файлов: ${n_}, все в архиве ${S.deck.id}-png.zip. Он в загрузках браузера.`); }
      return done(`Файлов: ${n_}. Они лежат в папке:`, dir);
    }
    const pdf = await createPdf(), W = (size[0] + 2 * bleed) * MM, H = (size[1] + 2 * bleed) * MM, made = new Map();
    for (const c of uniq) { const d = await paintCard(c); made.set(c, pdf.form(W, H, cv => d(cv, W))); msg.textContent = `Готовлю карты: ${++n_} из ${uniq.length}`; await new Promise(r => setTimeout(r)); }
    const back = (k === 'pdf' ? !only : backs) ? await paintBack().then(d => pdf.form(W, H, cv => d(cv, W))) : null;
    let pages;
    if (k === 'a4') pages = sheets(pdf, { size, cards: all.map(c => made.get(c)), back, bleed, lines });
    else for (const f of [...all.map(c => made.get(c)), ...(back ? [back] : [])]) pdf.page(W, H, `/X${f} Do`, [f], `/TrimBox[${[bleed, bleed, size[0] + bleed, size[1] + bleed].map(v => (v * MM).toFixed(3)).join(' ')}]`);
    msg.textContent = 'Сохраняю PDF';
    const name = `${S.deck.id}-${k === 'a4' ? 'A4' : 'cards'}.pdf`, file = await pdf.blob(backs && k === 'a4'), dir = await put(name, file);
    const where = S.site ? 'в загрузках браузера.' : 'лежит в папке:', open = S.site ? download(file, name) : `/decks/${S.deck.id}/export/${encodeURIComponent(name)}?${Date.now()}`;
    return done(k === 'a4' ? `${cards_(all.length)}, ${sheetsOf(pages)} А4${back ? ' и столько же с задником. Печатайте с двух сторон, переворот по длинному краю' : ''}. Масштаб печати 100%. Файл ${name} ${where}` : `Файл ${name} ${where}`, dir, open);
  });
  sync();
};

// ---------------------------------------------------------------- запуск
async function listDecks() { const l = await api('decks'); $('deck').replaceChildren(...l.map(d => h('option', { value: d.id }, d.name))); return l; }
async function openDeck(id) {
  const { deck, rev } = await api(`decks/${id}`);
  Object.assign(S, { deck, rev, base: clone(deck), sel: new Set(), focus: null, undo: [], redo: [], dirty: false, fresh: [], before: null, tab: 'card' });
  deck.cards ||= {}; deck.variants ||= []; deck.style ||= { ...DEFSTYLE }; deck.back ||= { pattern: 'rosette', color: '#c9a24a', bg: '#0b0c10', text: '', symbol: '', frame: true };
  $('deck').value = id; $('saved').textContent = ''; document.title = `${deck.name} · Card Studio`;
  try { localStorage.setItem('cs.deck', id); } catch { /* пусто */ }
  $('start').hidden = true; rebuild(); pane(true);
}
const lay = createLayout({ S, $, h, edit, endStep: () => { lastKey = null; }, model, imgsFor, render, allCards, byId, suitsOf, idOf, dpr, defaults: DEFSTYLE, fonts: FONTS, digits: DIGITS, controls: { slider, check, drop, graphicEditor }, pane });
const deckPage = createDeckPage({ S, $, h, edit, suitsOf, isSolo, total, cards_, ask, idOf, open: id => { S.sel = new Set([id]); S.focus = id; S.tab = 'card'; S.editOpen = true; location.hash = '#desk'; } });
const rules = createRules({ S, $, h, edit, isSolo, suitsOf, total, pane, ask, controls: { check, drop, plural } });
const rebuild = () => ({ rules: rules.build, layout: lay.build, deck: deckPage.build, desk: layout })[S.page]();
/** Две страницы: стол со всеми картами и макет одной карты. Адрес с #layout можно открыть сразу. */
function openPage() {
  S.page = { '#layout': 'layout', '#deck': 'deck', '#rules': 'rules' }[location.hash] || 'desk';
  $('desk').hidden = S.page !== 'desk'; $('lay').hidden = S.page !== 'layout'; $('dk').hidden = S.page !== 'deck'; $('ru').hidden = S.page !== 'rules';
  document.querySelector('main').classList.toggle('wide', S.page === 'deck' || (S.page === 'rules' && !S.rulesEdit));
  for (const a of document.querySelectorAll('#pages a')) a.toggleAttribute('aria-current', a.hash === `#${S.page}`);
  if (!S.deck) return;
  if (S.page === 'layout') lay.show((byId(S.focus) || chosen()[0] || allCards()[0]).id); else rebuild();
  pane(true);
}
addEventListener('hashchange', openPage);
$('deck').onchange = guard(async e => { await flush(); await openDeck(e.target.value); });
$('undo').onclick = () => step(S.undo, S.redo);
$('redo').onclick = () => step(S.redo, S.undo);
$('all').onclick = selectAll;
$('none').onclick = () => { S.sel.clear(); S.focus = null; S.scope = 'deck'; paint(); pane(); };
$('zoom').oninput = layout;
$('view').onclick = e => { const v = e.target.dataset.v; if (!v) return; S.view = v; document.querySelectorAll('#view button').forEach(b => b.classList.toggle('on', b.dataset.v === v)); paint(); };
$('tabs').onclick = e => { if (e.target.dataset.t) openTab(e.target.dataset.t); };
addEventListener('keydown', e => {
  const field = /^(TEXTAREA|SELECT)$/.test(e.target.tagName) || (e.target.tagName === 'INPUT' && e.target.type === 'text');
  if ($('dlg').open || field) return;
  const mod = e.ctrlKey || e.metaKey;
  if (S.page === 'layout' && lay.keydown(e)) return e.preventDefault();
  if (mod && e.code === 'KeyZ') { e.preventDefault(); e.shiftKey ? step(S.redo, S.undo) : step(S.undo, S.redo); }
  else if (S.page !== 'desk') return;
  else if (mod && e.code === 'KeyA') { e.preventDefault(); selectAll(); }
  else if (e.key === 'Escape') $('none').click();
});
let deskW = 0; new ResizeObserver(() => requestAnimationFrame(() => { const w = $("desk").clientWidth; if (S.deck && w && w !== deskW) { deskW = w; layout(); } })).observe($("desk"));
addEventListener('focus', guard(sync)); // подхватить git pull или правку из другого окна
addEventListener('beforeunload', e => { if (S.dirty) { flush(); e.preventDefault(); } });

openPage();
guard(async () => {
  S.site = Boolean(document.querySelector('meta[name=card-studio-site]'));
  if (S.site) store = await (await import('./store.js')).createStore();
  await Promise.all(['Oswald', 'Saira Stencil One', 'Russo One', 'Playfair Display', 'Golos Text'].map(f => document.fonts.load(`20px "${f}"`, 'Аб1').catch(() => {})));
  const l = await listDecks();
  if (!l.length) return startScreen();
  let last; try { last = localStorage.getItem('cs.deck'); } catch { /* пусто */ }
  await openDeck(l.some(d => d.id === last) ? last : l[0].id);
  loadVendors().catch(() => {});
  let old = []; try { old = JSON.parse(localStorage.getItem('cs.jobs') || '[]'); } catch { /* пусто */ }
  for (const j of old) { S.busy.push(j); follow(j); }
})();
