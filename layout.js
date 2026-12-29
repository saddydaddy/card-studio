// Страница «Макет»: одна большая карта, на которой двигают общие для колоды элементы.
// Сдвиг и размер хранятся в deck.style.layout в сотых долях ширины карты.
import { PAIRED, drawCard } from './draw.js';

const ITEMS = [
  ['graphic', 'Инфографика', 'graphic'], ['number', 'Большая цифра', 'number'], ['title', 'Название', 'title'], ['badge', 'Подсказка текстом', 'badge'], ['corner', 'Цифра в углу', 'corners'], ['coin', 'Знак масти', 'coins'],
];
const WHERE = [['anti', 'Справа вверху и слева внизу'], ['diag', 'Слева вверху и справа внизу'], ['all', 'Во всех четырёх углах'], ['top', 'Оба верхних угла'], ['right', 'Оба правых угла'], ['tl', 'Только слева вверху'], ['tr', 'Только справа вверху'], ['bl', 'Только слева внизу'], ['br', 'Только справа внизу']];
const ALIGN = [['center', 'По центру'], ['left', 'По левому краю'], ['right', 'По правому краю']];
// Готовые расстановки. Дальше всё двигается вручную.
const READY = [
  ['Название по центру', { graphic: false, badge: true, layout: undefined }],
  ['Крупная инфографика, масть справа', { graphic: true, badge: false, corners: true, coins: true, title: true, layout: { corner: { where: 'anti', s: 1.5, dx: 1, dy: 2 }, coin: { where: 'anti', s: 1.35, dx: 1, dy: 6.5 }, title: { align: 'left', w: 60, dx: -6 } } }],
  ['Масть во всех углах', { graphic: true, badge: false, corners: true, coins: true, title: true, layout: { corner: { where: 'all' }, coin: { where: 'all' }, number: { s: .8, dy: 3 } } }],
];
const round = v => Math.round(v * 10) / 10;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function createLayout({ S, $, h, edit, endStep, model, imgsFor, render, allCards, byId, suitsOf, idOf, dpr, defaults, fonts, digits, controls: { slider, check, drop, graphicEditor }, pane }) {
  let item = 'graphic', cardId = null, width = 300, boxes = [], frameId = 0;
  const name = id => ITEMS.find(x => x[0] === id)[1];
  const flag = id => ITEMS.find(x => x[0] === id)[2];
  const card = () => byId(cardId) || allCards()[0];
  const style = () => ({ ...defaults, ...S.deck.style });
  const get = id => ({ dx: 0, dy: 0, s: 1, ...S.deck.style.layout?.[id] });
  /** undefined в patch убирает настройку, тогда элемент стоит как в рамке по умолчанию. */
  function set(id, patch, key, repaint = true) {
    edit(d => {
      const all = { ...d.style.layout }, e = { ...all[id], ...patch };
      for (const k of Object.keys(e)) if (e[k] === undefined || (e[k] === 0 && (k === 'dx' || k === 'dy')) || (k === 's' && e[k] === 1)) delete e[k];
      if (Object.keys(e).length) all[id] = e; else delete all[id];
      if (Object.keys(all).length) d.style.layout = all; else delete d.style.layout;
    }, key, repaint);
  }

  // ------------------------------------------------------------ карта
  function draw() {
    const c = card(), m = model(c), cv = $('lay-canvas');
    drawCard(cv, m, imgsFor(m), { px: Math.round(width * dpr()), size: S.deck.size });
    boxes = m.boxes || [];
    const k = width / 100, H = 100 * S.deck.size[1] / S.deck.size[0];
    const over = $('lay-over'), list = m.full ? [] : boxes;
    while (over.children.length > list.length) over.lastChild.remove();
    while (over.children.length < list.length) over.append(h('div', { class: 'el' }, h('i', { title: 'Тянуть, чтобы изменить размер' })));
    list.forEach((b, i) => {
      const e = over.children[i], x = b.x + b.w / 2, y = b.y + b.h / 2, w = Math.max(b.w, 22 / k), t = Math.max(b.h, 22 / k);
      e.dataset.i = i; e.title = name(b.id); e.classList.toggle('on', b.id === item);
      e.classList.toggle('out', b.id === item && (b.x < 0 || b.y < 0 || b.x + b.w > 100 || b.y + b.h > H));
      Object.assign(e.style, { left: `${(x - w / 2) * k}px`, top: `${(y - t / 2) * k}px`, width: `${w * k}px`, height: `${t * k}px` });
    });
    const safe = 3 / S.deck.size[0] * 100 * k;
    $('lay-safe').style.inset = `${safe}px`;
    $('lay-name').textContent = `${c.rank.label} · ${c.rank.title?.ru || ''}${c.suit.symbol ? `, ${c.suit.name}` : ''}`;
    const o = S.deck.cards[c.id]?.style;
    $('lay-note').textContent = m.full ? 'Эта карта вставлена готовой картинкой целиком, макет на неё не действует.' : o && Object.keys(o).length ? 'У этой карты своя рамка, поэтому элементы могут стоять чуть иначе.' : '';
  }
  function strip() {
    for (const b of $('lay-strip').children) { const c = byId(b.dataset.id); b.classList.toggle('on', b.dataset.id === card().id); if (c) render(b.querySelector('canvas'), c, 64); }
    for (const b of $('lay-suits').children) b.classList.toggle('on', b.dataset.id === card().suit.id);
  }
  /** Большая карта сразу, лента один раз за кадр. */
  function paint() { draw(); cancelAnimationFrame(frameId); frameId = requestAnimationFrame(strip); }
  function show(id) { cardId = id; build(); pane(); }
  function move(n) { const l = allCards(), i = l.findIndex(c => c.id === card().id); show(l[(i + n + l.length) % l.length].id); }
  function build() {
    if (!byId(cardId)) cardId = null;
    const c = card(), suits = S.deck.suits, suit = suits.find(s => s.id === c.suit.id) || suits[0];
    cardId = c.id;
    $('lay-suits').hidden = suits.length < 2;
    $('lay-suits').replaceChildren(...suits.map(s => h('button', { 'data-id': s.id, onclick: () => { const r = card().rank; show(idOf(suitsOf(r).some(x => x.id === s.id) ? r : S.deck.ranks.find(q => suitsOf(q).some(x => x.id === s.id)), s)); } }, s.name)));
    $('lay-strip').replaceChildren(...S.deck.ranks.map(r => { const l = suitsOf(r), s = l.find(x => x.id === suit?.id) || l[0]; return h('button', { 'data-id': idOf(r, s), title: r.title?.ru || r.label, 'aria-label': `${r.label} ${r.title?.ru || ''}`, onclick: () => { cardId = idOf(r, s); paint(); pane(); } }, h('canvas')); }));
    size();
  }
  function size() {
    const st = $('lay-stage'), [mw, mh] = S.deck.size;
    if (!st.clientWidth) return;
    const room = innerWidth <= 940 ? innerHeight * .62 : st.clientHeight - 24;
    width = Math.floor(clamp(Math.min(st.clientWidth - 24, room * mw / mh), 180, 620));
    Object.assign($('lay-card').style, { width: `${width}px`, height: `${Math.round(width * mh / mw)}px` });
    paint();
  }

  // ------------------------------------------------------------ мышь и клавиши
  const over = $('lay-over');
  let drag = null;
  over.addEventListener('pointerdown', ev => {
    const el = ev.target.closest('.el');
    if (!el || ev.button) return;
    ev.preventDefault();
    // Клик по уже выбранному элементу под другим не должен перескакивать, поэтому берём то, что под мышью.
    const b = boxes[el.dataset.i], r = over.getBoundingClientRect(), k = width / 100;
    if (b.id !== item) { item = b.id; draw(); pane(); }
    drag = { b, start: get(b.id), x: ev.clientX, y: ev.clientY, k, key: `lay-${b.id}-${Date.now()}`,
      far: ev.target.tagName === 'I' ? Math.max(4, Math.hypot(ev.clientX - r.left - b.ax * k, ev.clientY - r.top - b.ay * k)) : 0, cx: r.left + b.ax * k, cy: r.top + b.ay * k };
    over.setPointerCapture(ev.pointerId); over.classList.add('drag');
  });
  over.addEventListener('pointermove', ev => {
    if (!drag) return;
    const { b, start, k } = drag;
    if (drag.far) return set(b.id, { s: Math.round(clamp(start.s * Math.hypot(ev.clientX - drag.cx, ev.clientY - drag.cy) / drag.far, .3, 4) * 100) / 100 }, drag.key, false);
    let mx = (ev.clientX - drag.x) / k, my = (ev.clientY - drag.y) / k;
    if (!drag.on && Math.hypot(mx, my) * k < 3) return; // просто клик
    drag.on = true;
    if (ev.shiftKey) { if (Math.abs(mx) > Math.abs(my)) my = 0; else mx = 0; }
    const mid = b.x + b.w / 2 + mx - 50, snap = Math.abs(mid) < 1.2; // липнет к середине карты
    if (snap) mx -= mid;
    $('lay-mid').hidden = !snap;
    const H = 100 * S.deck.size[1] / S.deck.size[0];
    mx = clamp(mx, -b.ax, 100 - b.ax); my = clamp(my, -b.ay, H - b.ay);
    set(b.id, { dx: round(start.dx + mx * b.sx), dy: round(start.dy + my * b.sy) }, drag.key, false);
  });
  const drop_ = () => { if (!drag) return; drag = null; over.classList.remove('drag'); $('lay-mid').hidden = true; endStep(); pane(); };
  over.addEventListener('pointerup', drop_); over.addEventListener('pointercancel', drop_);
  /** Возвращает true, если клавиша обработана. */
  function keydown(e) {
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey) return false;
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (e.key === 'PageDown' || e.key === 'PageUp') { move(e.key === 'PageDown' ? 1 : -1); return true; }
    const b = d && boxes.find(x => x.id === item);
    if (!b) return false;
    const n = e.shiftKey ? 2 : .4, v = get(item);
    set(item, { dx: round(v.dx + d[0] * n * b.sx), dy: round(v.dy + d[1] * n * b.sy) }, `lay-key-${item}`);
    return true;
  }
  $('lay-prev').onclick = () => move(-1);
  $('lay-next').onclick = () => move(1);
  new ResizeObserver(() => requestAnimationFrame(() => { if (S.deck && S.page === 'layout') size(); })).observe($('lay-stage'));

  // ------------------------------------------------------------ панель
  function tab() {
    const e = get(item), st = style(), on = st[flag(item)], text = item === 'title' || item === 'badge', plate = item === 'badge' || item === 'graphic';
    const s = (k, f = x => x) => (v, key, rep) => set(item, { [k]: f(v) }, `${key}-${item}`, rep);
    const styleSet = k => v => edit(d => { d.style[k] = v; });
    return [
      h('h2', {}, 'Макет колоды'),
      h('p', { class: 'soft' }, 'Общий для всех карт. Тяните элемент на карте мышью, за уголок меняйте размер. Стрелки двигают точнее.'),
      h('label', { class: 'field' }, 'Язык на картах', h('div', { class: 'seg' }, [['ru', 'Русский'], ['en', 'English']].map(([v, t]) => h('button', { id: `l-${v}`, class: st.lang === v ? 'on' : '', onclick: () => styleSet('lang')(v) }, t)))),
      h('div', { class: 'field' }, 'Готовые макеты', h('div', { class: 'chips' }, READY.map(([t, v], i) => h('button', { id: `l-ready-${i}`, onclick: () => edit(d => { Object.assign(d.style, structuredClone(v)); if (!v.layout) delete d.style.layout; }) }, t)))),
      h('div', { class: 'parts' }, ITEMS.map(([id, t, f]) => h('div', { class: id === item ? 'on' : '' },
        h('input', { type: 'checkbox', id: `l-on-${id}`, checked: st[f], 'aria-label': `Показывать: ${t}`, onchange: ev => edit(d => { d.style[f] = ev.target.checked; }) }),
        h('button', { id: `l-${id}`, 'aria-pressed': String(id === item), onclick: () => { item = id; draw(); pane(); } }, t)))),
      h('div', { class: 'box' }, h('h3', {}, name(item)),
        item === 'graphic' && [h('p', { class: 'soft' }, `Место и размер общие, а рисунок у каждой карты свой. Сейчас карта «${card().rank.label}».`), ...graphicEditor(card().rank)],
        !on && h('p', { class: 'note' }, 'Сейчас скрыто на всех картах. Включите галочку выше.'),
        slider('Размер, %', 'l-s', Math.round(e.s * 100), 30, 400, s('s', v => v / 100)),
        slider('По ширине', 'l-dx', e.dx, -90, 90, s('dx'), .2),
        slider('По высоте', 'l-dy', e.dy, -130, 130, s('dy'), .2),
        (text || item === 'graphic') && slider(text ? 'Ширина строки' : 'Ширина, не больше', 'l-w', e.w ?? (text ? 60 : 74), 20, 96, s('w')),
        text && drop('Выравнивание', 'l-align', e.align || 'center', ALIGN, v => set(item, { align: v === 'center' ? undefined : v })),
        PAIRED.includes(item) && drop('Где стоит', 'l-where', e.where || 'diag', WHERE, v => set(item, { where: v === 'diag' ? undefined : v })),
        PAIRED.includes(item) && check('Нижние перевёрнуты', 'l-flip', e.flip !== false, v => set(item, { flip: v ? undefined : false })),
        plate && check('Тёмная подложка', 'l-plate', e.plate !== false, v => set(item, { plate: v ? undefined : false })),
        item === 'number' && drop('Шрифт', 'l-font', st.digitFont, digits, styleSet('digitFont')),
        (item === 'title' || item === 'corner') && drop('Шрифт названия и цифры в углу', 'l-font', st.titleFont, fonts, styleSet('titleFont')),
        h('div', { class: 'row' }, h('label', { class: 'check' }, h('input', { type: 'color', id: 'l-color', value: e.color || '#ffffff', oninput: ev => set(item, { color: ev.target.value }, `l-color-${item}`, false), onchange: endStep }), e.color ? 'Свой цвет' : plate ? 'Цвет текста: белый' : 'Цвет: по масти'), e.color && h('button', { onclick: () => set(item, { color: undefined }) }, 'Вернуть')),
        h('button', { disabled: !S.deck.style.layout?.[item], onclick: () => edit(d => { const l = { ...d.style.layout }; delete l[item]; if (Object.keys(l).length) d.style.layout = l; else delete d.style.layout; }) }, 'Поставить на исходное место')),
      h('button', { disabled: !S.deck.style.layout, onclick: () => edit(d => { delete d.style.layout; }) }, 'Сбросить весь макет'),
    ];
  }
  return { paint, build, size, tab, keydown, show };
}
