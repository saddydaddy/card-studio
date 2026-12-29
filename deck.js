// Страница «Колода»: из чего состоит игра. Масти, карты, количество, размер. Ничего не привязано к конкретной игре.
const SIZES = [['63x88', 'Покер, 63×88 мм'], ['57x89', 'Бридж, 57×89 мм'], ['44x68', 'Мини, 44×68 мм'], ['70x120', 'Таро, 70×120 мм'], ['70x70', 'Квадрат, 70×70 мм']];
const COLORS = ['#d0384a', '#4a78c2', '#3c8f63', '#e0a52a', '#8a5cc2', '#e07b2c', '#c3c7cf', '#2fa3a0'];
export const rank = (label, ru, en, more = {}) => ({ id: '', label: String(label), title: { ru: ru || '', en: en || '' }, count: 1, badge: '', info: '', note: '', art: null, original: null, scene: '', ideas: [], ...more });
const FOUR = [['Пики', '♠', '#5b6f9a'], ['Червы', '♥', '#d0384a'], ['Бубны', '♦', '#e07b2c'], ['Трефы', '♣', '#3c8f63']];
const COLOR4 = [['Красные', '●', '#d0384a'], ['Синие', '▲', '#4a78c2'], ['Зелёные', '■', '#3c8f63'], ['Жёлтые', '★', '#e0a52a']];
const num = (a, b, more) => Array.from({ length: b - a + 1 }, (_, i) => rank(a + i, '', '', more));
export const TEMPLATES = [
  ['classic', 'Классическая: 52 карты и 2 джокера', () => [FOUR, [rank('A', 'Туз', 'Ace'), ...num(2, 10), rank('J', 'Валет', 'Jack'), rank('Q', 'Дама', 'Queen'), rank('K', 'Король', 'King'), rank('★', 'Джокер', 'Joker', { count: 2, suits: [] })]]],
  ['numbers', 'Четыре цвета, числа 0–9', () => [COLOR4, num(0, 9)]],
  ['single', 'Без мастей, каждая карта отдельная', () => [[], [rank(1, 'Первая карта', 'First card', { suits: [] })]]],
];
export function fromTemplate(id) {
  const [suits, ranks] = TEMPLATES.find(t => t[0] === id)[2]();
  return { suits: suits.map(([name, symbol, color], i) => ({ id: `s${i + 1}`, name, symbol, color })), ranks: ranks.map((r, i) => ({ ...r, id: `r${i + 1}` })) };
}

export function createDeckPage({ S, $, h, edit, suitsOf, isSolo, total, cards_, ask, idOf, open }) {
  const fresh = p => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  const redo = fn => { edit(fn, null, false); build(); };
  const cell = (value, label, set, more = {}) => h('input', { type: 'text', class: 'wide', value: value ?? '', 'aria-label': label, placeholder: label, oninput: e => set(e.target.value), ...more });
  const count = v => Math.min(99, Math.max(0, parseInt(v, 10) || 0));
  const sum = r => (r.count || 0) * suitsOf(r).length;
  /** Личные правки удалённых карт больше не нужны. */
  const clean = d => { const ok = new Set(d.ranks.flatMap(r => suitsOf(r).map(s => idOf(r, s)))); for (const id of Object.keys(d.cards)) if (!ok.has(id)) delete d.cards[id]; };
  const totals = () => {
    $('dk-total').textContent = `${cards_(total())} в колоде`;
    $('dk-math').textContent = S.deck.ranks.filter(r => !isSolo(r)).length && S.deck.suits.length
      ? `Масти × номиналы × копии: ${S.deck.suits.length} × ${S.deck.ranks.filter(r => !isSolo(r)).reduce((n, r) => n + (r.count || 0), 0)}${S.deck.ranks.some(isSolo) ? ` + ${S.deck.ranks.filter(isSolo).reduce((n, r) => n + (r.count || 0), 0)} без масти` : ''}` : '';
    for (const r of S.deck.ranks) { const o = $(`dk-sum-${r.id}`); if (o) o.textContent = sum(r); }
  };
  const swap = (list, i, j) => { [list[i], list[j]] = [list[j], list[i]]; };

  function build() {
    const d = S.deck, [w, hh] = d.size, size = `${w}x${hh}`, known = SIZES.some(x => x[0] === size) && !S.ownSize;
    const mm = i => h('input', { type: 'number', class: 'wide', min: 30, max: 200, value: d.size[i], 'aria-label': i ? 'Высота, мм' : 'Ширина, мм', onchange: e => redo(x => { x.size = x.size.map((v, k) => (k === i ? Math.min(200, Math.max(30, Number(e.target.value) || v)) : v)); }) });
    $('dk').replaceChildren(
      h('div', { class: 'dk-head' }, h('h2', { id: 'dk-total' }), h('p', { class: 'soft', id: 'dk-math' })),
      h('div', { class: 'dk-row3' },
        h('label', { class: 'field' }, 'Название игры', cell(d.name, 'Название игры', v => { edit(x => { x.name = v; }, 'dk-name', false); $('deck').selectedOptions[0].textContent = v; })),
        h('label', { class: 'field' }, 'Размер карты', h('select', { class: 'wide', id: 'dk-size', onchange: e => { S.ownSize = e.target.value === 'own'; S.ownSize ? build() : redo(x => { x.size = e.target.value.split('x').map(Number); }); } }, [...SIZES, ['own', 'Свой размер']].map(([v, t]) => h('option', { value: v, selected: known ? v === size : v === 'own' }, t)))),
        !known && h('div', { class: 'field' }, 'Ширина и высота, мм', h('div', { class: 'grid2' }, mm(0), mm(1)))),
      h('h3', {}, 'Масти'),
      d.suits.length ? h('div', { class: 'dk-suits' }, d.suits.map((s, i) => h('div', { class: 'dk-suit' },
        h('input', { type: 'color', value: s.color, 'aria-label': `Цвет: ${s.name}`, oninput: e => edit(x => { x.suits[i].color = e.target.value; }, `dk-c-${s.id}`, false) }),
        cell(s.name, 'Название', v => edit(x => { x.suits[i].name = v; }, `dk-n-${s.id}`, false)),
        cell(s.symbol, 'Знак', v => edit(x => { x.suits[i].symbol = v; }, `dk-s-${s.id}`, false), { maxLength: 3 }),
        h('button', { title: 'Убрать масть', 'aria-label': `Убрать масть ${s.name}`, onclick: () => ask(`Убрать масть «${s.name}»?`, 'Её карты исчезнут из колоды. Вернуть можно кнопкой «Отменить».', 'Убрать', () => { redo(x => { x.suits.splice(i, 1); clean(x); }); }) }, '✕'))))
        : h('p', { class: 'soft' }, 'Мастей нет, каждая карта одна такая.'),
      h('div', { class: 'row' }, h('button', { id: 'dk-add-suit', onclick: () => redo(x => { const n = x.suits.length; x.suits.push({ id: fresh('s'), name: `Масть ${n + 1}`, symbol: '●', color: COLORS[n % COLORS.length] }); }) }, 'Добавить масть')),
      h('h3', {}, 'Карты'),
      h('div', { class: 'dk-table', role: 'table' },
        h('div', { class: 'dk-r dk-th', role: 'row' }, ['Знак', 'Название', 'По-английски', 'Масти', 'Копий', 'Всего', ''].map(t => h('span', { role: 'columnheader' }, t))),
        d.ranks.map((r, i) => {
          const set = (f, key) => edit(x => f(x.ranks[i]), `${key}-${r.id}`, false);
          return h('div', { class: 'dk-r', role: 'row' },
            cell(r.label, 'Знак', v => set(x => { x.label = v; }, 'dk-l'), { maxLength: 6 }),
            cell(r.title?.ru, 'Название', v => set(x => { x.title = { ...x.title, ru: v }; }, 'dk-ru')),
            cell(r.title?.en, 'English', v => set(x => { x.title = { ...x.title, en: v }; }, 'dk-en')),
            h('select', { class: 'wide', 'aria-label': 'Масти', disabled: !d.suits.length, onchange: e => redo(x => { if (e.target.value) x.ranks[i].suits = []; else delete x.ranks[i].suits; clean(x); }) }, h('option', { value: '', selected: !isSolo(r) }, 'В каждой масти'), h('option', { value: '1', selected: isSolo(r) }, 'Без масти')),
            h('input', { type: 'number', class: 'wide', min: 0, max: 99, value: r.count || 0, 'aria-label': 'Копий', oninput: e => { set(x => { x.count = count(e.target.value); }, 'dk-count'); } }),
            h('output', { id: `dk-sum-${r.id}` }),
            h('span', { class: 'dk-act' },
              h('button', { title: 'Выше', 'aria-label': 'Выше', disabled: !i, onclick: () => redo(x => swap(x.ranks, i, i - 1)) }, '↑'),
              h('button', { title: 'Ниже', 'aria-label': 'Ниже', disabled: i === d.ranks.length - 1, onclick: () => redo(x => swap(x.ranks, i, i + 1)) }, '↓'),
              h('button', { title: 'Открыть карту', 'aria-label': 'Открыть карту', onclick: () => open(suitsOf(r).map(s => idOf(r, s))[0]) }, '✎'),
              h('button', { title: 'Убрать карту', 'aria-label': `Убрать карту ${r.label}`, disabled: d.ranks.length < 2, onclick: () => redo(x => { x.ranks.splice(i, 1); clean(x); }) }, '✕')));
        })),
      h('div', { class: 'row' }, h('button', { id: 'dk-add', onclick: () => { redo(x => { x.ranks.push(rank('?', 'Новая карта', 'New card', { id: fresh('r'), ...(x.suits.length ? {} : { suits: [] }) })); }); $('dk').querySelector('.dk-table').lastChild.querySelector('input').select(); } }, 'Добавить карту'),
        h('span', { class: 'dk-range' }, 'или числа от', h('input', { type: 'number', id: 'dk-from', class: 'wide', value: 1, min: 0, max: 99, 'aria-label': 'От' }), 'до', h('input', { type: 'number', id: 'dk-to', class: 'wide', value: 9, min: 0, max: 99, 'aria-label': 'До' }), 'копий', h('input', { type: 'number', id: 'dk-n', class: 'wide', value: 1, min: 1, max: 99, 'aria-label': 'Копий каждого числа' }),
          h('button', { id: 'dk-add-range', onclick: () => { const a = count($('dk-from').value), b = count($('dk-to').value), n = count($('dk-n').value) || 1; redo(x => { for (let k = Math.min(a, b); k <= Math.max(a, b); k++) x.ranks.push(rank(k, '', '', { id: fresh('r'), count: n, ...(x.suits.length ? {} : { suits: [] }) })); }); } }, 'Добавить'))),
      h('p', { class: 'hint' }, 'Карандаш открывает карту: там её описание, инфографика и картинка.'));
    totals();
  }
  return { build, paint: totals };
}
