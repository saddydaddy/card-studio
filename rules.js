// Страница «Правила»: игра в виде данных. По ним строятся схема, расчёты и инфографика на картах.
// deck.rules = { game: числа и переключатели, modes: режимы, cards: { id номинала: [эффекты] } }
import { drawRows } from './draw.js';

const WHO = { self: 'себе', one: 'одному сопернику', others: 'всем, кроме себя', all: 'всем', least: 'у кого меньше всего карт' };
/** Из каких полей состоит эффект. Новый вид эффекта добавляется здесь и в line(). */
const EFFECTS = {
  draw: { name: 'Взять карты', who: ['self', 'one', 'others', 'all', 'least'], n: 1, fixed: true },
  action: { name: 'Дополнительное действие', n: 1 },
  tax: { name: 'Штраф за карты на руке', who: ['others', 'all'], items: true },
  block: { name: 'Защита от карты', rank: true },
  flip: { name: 'Вскрыть верхнюю карту колоды', optional: true, self: true },
  swap: { name: 'Поменяться руками' },
  toDeck: { name: 'Положить с руки на колоду', n: 1 },
  give: { name: 'Отдать карты сопернику', n: 1 },
  discard: { name: 'Сбросить с руки', n: 1 },
  skip: { name: 'Соперник пропускает ход', n: 1 },
  reverse: { name: 'Сменить направление хода' },
  wild: { name: 'Заменяет любую карту' },
};
const BLANK = { game: { players: [2, 4], hand: 5, draw: 1, fromDiscard: false, pass: true, reshuffle: true, matchSuit: true, matchRank: true, set: 0, flush: false, run: 0, runWrap: false, topOnly: true, empty: 0, coin: 1, refill: 0, jackpot: 0, jackpotCoins: 0 }, modes: [{ name: 'Обычная игра', players: '2–4', teams: 'без команд', coins: 1 }], cards: {} };
const pct = x => `${x >= .1 || x === 0 ? Math.round(x * 100) : (x * 100).toFixed(1).replace('.', ',')}%`;
const one = x => (Math.round(x * 10) / 10).toString().replace('.', ',');
/** Шанс, что среди h карт из N есть хотя бы одна из k нужных. */
export const chance = (N, k, h) => { let none = 1; for (let i = 0; i < Math.min(h, N); i++) none *= Math.max(0, N - k - i) / (N - i); return 1 - none; };

export function createRules({ S, $, h, edit, isSolo, suitsOf, total, pane, ask, controls: { check, drop, plural } }) {
  let pick = null;
  const R = () => S.deck.rules, G = () => R().game;
  const ranks = () => S.deck.ranks, by = id => ranks().find(r => r.id === id);
  const fx = r => (R().cards[r.id] || []).filter(e => EFFECTS[e.do]);
  const copies = r => (r.count || 0) * suitsOf(r).length;
  const known = ids => (ids || []).filter(by);
  const cards = n => plural(n, 'карта', 'карты', 'карт');
  const coins = n => plural(n, 'монета', 'монеты', 'монет');

  // ------------------------------------------------------------ эффект → строка инфографики
  function graphic(r, lang) {
    const en = lang === 'en', t = (a, b) => (en ? b : a), out = [];
    let join = null; // добор себе и действие пишем в одну строку
    for (const e of fx(r)) {
      const lab = id => `[${by(id).label}]`;
      const plain = (e.do === 'draw' && e.who === 'self') ? `+${e.n} {card}` : e.do === 'action' ? `+${e.n} {bolt}` : null;
      if (plain) { if (join != null) out[join] += ` ${plain}`; else { join = out.length; out.push(plain); } continue; }
      join = null;
      if (e.do === 'draw') out.push(`${{ one: '{player}', others: t('ДРУГИЕ', 'OTHERS'), all: t('ВСЕ', 'ALL'), least: t('МИНИМУМ КАРТ', 'FEWEST CARDS') }[e.who]} +${e.n} {card}`);
      if (e.do === 'tax') for (const i of e.items || []) if (known(i.ranks).length) out.push(`${known(i.ranks).map(lab).join(' ')} +${i.n} {card}`);
      if (e.do === 'block' && by(e.rank)) out.push(`{shield} ${t('ОТ', 'VS')} ${lab(e.rank)}`);
      if (e.do === 'flip') out.push('{deck} {arrow} {eye}', e.optional ? t('МОЖНО ВСКРЫТЬ', 'MAY FLIP TOP CARD') : t('ВСКРОЙ', 'FLIP TOP CARD'));
      if (e.do === 'swap') out.push('{hand} {swap} {hand}');
      if (e.do === 'toDeck') out.push(`${e.n} {card} {arrow} {deck}`);
      if (e.do === 'give') out.push(`${e.n} {card} {arrow} {player}`);
      if (e.do === 'discard') out.push(`−${e.n} {card}`);
      if (e.do === 'skip') out.push(`{player} ${t('ПРОПУСК', 'SKIP')}${e.n > 1 ? ` ×${e.n}` : ''}`);
      if (e.do === 'reverse') out.push(`{swap} ${t('НАЗАД', 'REVERSE')}`);
      if (e.do === 'wild') { const l = ranks().filter(q => !isSolo(q)).map(q => q.label); if (S.deck.suits.length) out.push('{suits}'); out.push(l.length > 1 ? `${t('ЛЮБАЯ', 'ANY')} ${l[0]}–${l.at(-1)}` : t('ЛЮБАЯ', 'ANY CARD')); }
    }
    return out.join('\n');
  }
  const lines = s => String(s || '').split('\n').map(x => x.trim()).filter(Boolean).sort().join('\n');
  const synced = r => lines(r.graphic) === lines(graphic(r, 'ru')) && lines(r.graphic_en ?? r.graphic) === lines(graphic(r, 'en'));
  const print = r => { r.graphic = graphic(r, 'ru'); r.graphic_en = graphic(r, 'en'); };
  /** Правка правил. Карты, где инфографика совпадала с правилами, меняются вместе с ними. */
  function change(fn, key, repaint = true) {
    const follow = ranks().filter(synced).map(r => r.id);
    edit(d => { fn(d.rules, d); for (const r of d.ranks) if (follow.includes(r.id)) print(r); }, key, false);
    build(); if (repaint) pane();
  }

  // ------------------------------------------------------------ элементы схемы
  const mini = (label, color, more = '') => h('span', { class: `mini ${more}`, style: color ? `--c:${color}` : '' }, label);
  const miniOf = r => mini(r.label, isSolo(r) ? r.color || '#d9a531' : null);
  const arrow = (t = '→') => h('span', { class: 'ru-arrow', 'aria-hidden': 'true' }, t);
  const big = v => h('b', { class: 'ru-n' }, String(v));
  const step = (n, title, ...kids) => h('div', { class: 'ru-step' }, h('small', {}, n), h('h4', {}, title), ...kids);
  const pic = text => { const c = h('canvas', { class: 'ru-pic' }); drawRows(c, text, { suits: S.deck.suits, u: 22 * Math.min(2, devicePixelRatio || 1) }); c.style.height = `${c.height / Math.min(2, devicePixelRatio || 1)}px`; return c; };
  const sec = (title, note, ...kids) => h('section', { class: 'ru-sec' }, h('h3', {}, title), note && h('p', { class: 'soft' }, note), ...kids);

  function flow() {
    const g = G();
    return h('div', { class: 'ru-flow' },
      step('Начало', 'Раздать', h('p', {}, big(g.hand), ' на руку')), arrow(),
      step('Ход, шаг 1', 'Взять', h('p', {}, big(`+${g.draw}`), ' ', g.fromDiscard ? 'из колоды или верхнюю из сброса' : 'из колоды'), h('p', {}, g.reshuffle ? 'колода пуста: перемешать сброс' : 'колода пуста: добора нет')), arrow(),
      step('Ход, шаг 2', 'Выложить', h('p', {}, ['одну карту', g.set && `сет от ${g.set}`, g.run && `стрит от ${g.run}`].filter(Boolean).join(', '), g.pass ? ' или пас' : '')), arrow(),
      step('Ход, шаг 3', 'Эффект', h('p', {}, g.topOnly ? 'только верхней карты' : 'каждой выложенной карты'), ranks().some(r => fx(r).some(e => e.do === 'action')) && h('p', { class: 'ru-loop' }, '⚡ ещё раз шаг 2')), arrow(),
      step('Проверка', `${g.empty} карт на руке?`, h('p', {}, 'да: ', big(`+${g.coin}`), ` ${coins(g.coin).replace(/^\d+ /, '')}`, g.refill ? `, взять ${g.refill}` : ''), h('p', {}, 'нет: ход дальше')));
  }
  function match() {
    const g = G(), s = S.deck.suits, n = ranks().filter(r => !isSolo(r)), a = n[Math.min(4, n.length - 1)], b = n[Math.min(7, n.length - 1)], j = ranks().find(r => fx(r).some(e => e.do === 'wild'));
    const row = (title, ...kids) => h('div', { class: 'ru-match' }, h('span', {}, title), h('div', { class: 'ru-cards' }, kids.flat(3).filter(Boolean)));
    const c = i => s[i % Math.max(1, s.length)]?.color;
    if (!a) return h('p', { class: 'soft' }, 'Мастей и номиналов нет, поэтому сравнивать нечего.');
    const from = Math.min(2, Math.max(0, n.length - 3)), run = n.slice(from, from + Math.max(3, g.run));
    return h('div', { class: 'ru-grid' },
      g.matchSuit && row('Та же масть', mini(a.label, c(0)), arrow(), mini(b.label, c(0))),
      g.matchRank && s.length > 1 && row('Тот же номинал', mini(a.label, c(0)), arrow(), mini(a.label, c(1))),
      g.set > 0 && row(`Сет: от ${g.set} одинаковых`, mini(b.label, c(1)), '+', mini(b.label, c(3))),
      g.flush && g.set > 0 && row(`Пачка одной масти от ${g.set}`, mini(a.label, c(2)), '+', mini(b.label, c(2))),
      g.run > 0 && row(`Стрит: от ${g.run}, шаг +1, масти любые${g.runWrap ? ', по кругу' : ''}`, run.map((r, i) => [i > 0 && arrow('<'), mini(r.label, c(i))])),
      j && row('Заменяет любую', miniOf(j), arrow('='), mini('?', c(0)), mini('?', c(1))));
  }
  function effects() {
    // кто бьёт по этой карте, если она на руке
    const hits = r => ranks().flatMap(q => fx(q).filter(e => e.do === 'tax').flatMap(e => (e.items || []).filter(i => i.ranks.includes(r.id)).map(i => [q, i.n])));
    return h('div', { class: 'ru-cardsgrid' }, ranks().map(r => {
      const l = fx(r), g = graphic(r, 'ru'), hit = hits(r), notes = [];
      if (l.some(e => e.do === 'draw' && e.who === 'least' && e.fixed)) notes.push('минимум карт: защита не помогает');
      if (l.some(e => e.do === 'tax' && e.who === 'others')) notes.push('сыгравшего не трогает');
      if (l.some(e => e.do === 'flip' && e.self)) notes.push('вскрытая карта бьёт и по тебе');
      if (l.some(e => e.do === 'block')) notes.push('защищает, если её сбросить');
      const act = l.some(e => e.do === 'action'), wild = l.some(e => e.do === 'wild'), flip = l.some(e => e.do === 'flip');
      return h('button', { type: 'button', class: `ru-card ${pick === r.id && S.rulesEdit ? 'on' : ''}`, 'data-rank': r.id, onclick: () => { pick = r.id; S.rulesEdit = true; build(); pane(true); } },
        h('span', { class: 'ru-top' }, miniOf(r), h('b', {}, r.title?.ru || r.label), h('span', { class: 'soft' }, `×${copies(r)}`)),
        g ? pic(g) : h('span', { class: 'soft' }, 'без эффекта, только число'),
        h('span', { class: 'ru-tags' },
          l.length > 0 && !wild && !flip && h('span', { class: act ? 'good' : '' }, act ? 'ход продолжается' : 'ход окончен'),
          wild && h('span', {}, 'эффект названной карты'),
          flip && h('span', {}, `сработает с шансом ${pct(live())}`),
          hit.map(([q, n]) => h('span', { class: 'bad' }, `на руке при «${q.label}»: +${n}`)),
          notes.map(t => h('span', {}, t))));
    }));
  }
  function win() {
    const g = G();
    return h('div', { class: 'ru-win' },
      h('div', { class: 'ru-grid' },
        h('div', { class: 'ru-match' }, h('span', {}, 'Рука пуста'), h('div', { class: 'ru-cards' }, big(g.empty), ' карт', arrow(), big(`+${g.coin}`), h('i', { class: 'coin' }), g.refill > 0 && [arrow(), `взять ${g.refill}, ход окончен`])),
        g.jackpot > 0 && h('div', { class: 'ru-match' }, h('span', {}, 'Куш: рука пуста одним приёмом'), h('div', { class: 'ru-cards' }, big(`${g.jackpot}+`), ' карт разом', arrow(), big(`+${g.jackpotCoins}`), h('i', { class: 'coin' })))),
      h('table', { class: 'ru-table' }, h('thead', {}, h('tr', {}, ['Режим', 'Игроков', 'Команды', 'До победы'].map(t => h('th', {}, t)))),
        h('tbody', {}, R().modes.map(m => h('tr', {}, h('td', {}, m.name), h('td', {}, m.players), h('td', {}, m.teams), h('td', { 'aria-label': coins(m.coins) }, Array.from({ length: Math.min(10, m.coins) }, () => h('i', { class: 'coin' }))))))));
  }
  /** Доля карт с эффектом: шанс, что вскрытая карта что-то сделает. */
  const live = () => ranks().filter(q => fx(q).length).reduce((n, q) => n + copies(q), 0) / Math.max(1, total());
  function maths() {
    const g = G(), N = total(), H = Math.min(g.hand, N), l = ranks().map(r => [r, copies(r)]), top = Math.max(1, ...l.map(x => x[1]));
    const taxes = ranks().flatMap(q => fx(q).filter(e => e.do === 'tax').map(e => [q, (e.items || []).reduce((n, i) => n + i.n * known(i.ranks).reduce((k, id) => k + copies(by(id)), 0), 0) / Math.max(1, N) * H]));
    const [a, b] = g.players, left = p => N - p * g.hand;
    const facts = [
      [cards(N), 'в колоде'], [pct(live()), 'карт с эффектом: такой шанс, что верхняя карта что-то сделает'],
      [`${left(a)} → ${left(b)}`, `карт останется в колоде после раздачи на ${a} и на ${b} игроков`],
      ...taxes.map(([q, x]) => [`+${one(x)}`, `карт в среднем берёт рука из ${H} карт от штрафа «${q.label}»`]),
    ];
    const warn = [];
    if (left(b) < b) warn.push(`На ${b} игроков карт не хватает: после раздачи в колоде ${left(b)}. Добавьте копий или раздавайте меньше.`);
    for (const r of ranks()) for (const e of fx(r)) {
      if (e.do === 'block' && (!by(e.rank) || !fx(by(e.rank)).some(x => (x.do === 'tax' || x.do === 'draw' || x.do === 'skip') && !x.fixed))) warn.push(`«${r.label}» защищает от карты, которая ничем не угрожает.`);
      if (e.do === 'tax' && !(e.items || []).some(i => known(i.ranks).length)) warn.push(`У «${r.label}» штраф ни за что: не выбраны карты.`);
    }
    if (g.set > 0 && g.refill > 0 && g.jackpot > 0 && g.jackpotCoins <= g.coin) warn.push('Куш даёт не больше обычной победы.');
    return [
      h('div', { class: 'ru-facts' }, facts.map(([v, t]) => h('div', {}, h('b', {}, v), h('span', {}, t)))),
      h('div', { class: 'ru-bars' }, l.map(([r, n]) => h('div', { title: `${r.title?.ru || r.label}: ${cards(n)}` }, h('span', {}, String(n)), h('i', { style: `height:${Math.round(n / top * 70) + 2}px` }), miniOf(r), h('small', {}, pct(chance(N, n, H)))))),
      h('p', { class: 'soft' }, `Столбик показывает, сколько таких карт в колоде. Процент под картой: шанс получить хотя бы одну в первой руке из ${H}.`),
      ...warn.map(t => h('p', { class: 'note' }, t)),
    ];
  }

  // ------------------------------------------------------------ страница
  function build() {
    const root = $('ru');
    root.parentElement.classList.toggle('wide', !S.rulesEdit);
    if (!R()) {
      root.replaceChildren(h('h2', {}, 'Правила'), h('p', {}, 'У этой колоды правил ещё нет. С чего начать?'),
        h('div', { class: 'row' }, h('button', { id: 'ru-blank', class: 'strong', onclick: () => put(BLANK) }, 'С простых правил'), !S.site && h('button', { id: 'ru-preset', onclick: () => preset() }, 'Взять готовые правила')));
      return;
    }
    const y = root.scrollTop;
    root.replaceChildren(
      h('div', { class: 'ru-head' }, h('h2', {}, S.deck.name), h('p', { class: 'soft' }, `${G().players[0]}–${G().players[1]} игроков, ${cards(total())}`),
        h('button', { id: 'ru-edit', class: S.rulesEdit ? 'strong' : '', 'aria-pressed': String(!!S.rulesEdit), onclick: () => { S.rulesEdit = !S.rulesEdit; if (!S.rulesEdit) pick = null; build(); pane(true); } }, S.rulesEdit ? 'Закрыть настройки' : 'Настроить правила')),
      sec('Ход игры', null, flow()),
      sec('Что на что кладётся', null, match()),
      sec('Что делает каждая карта', 'Нажмите на карту, чтобы поменять её эффект.', effects()),
      sec('Победа', null, win()),
      sec('Расчёты', 'Считаются сами из состава колоды и правил.', ...maths()));
    root.scrollTop = y;
  }
  const put = rules => { edit(d => { d.rules = structuredClone(rules); }, null, false); build(); pane(true); };
  /** В пресете карты названы по обозначению, в колоде у них свои id. */
  async function preset() {
    const p = await (await fetch('presets/rules.json')).json(), id = l => ranks().find(r => r.label === l)?.id;
    const map = {};
    for (const [l, list] of Object.entries(p.cards)) if (id(l)) map[id(l)] = list.map(e => ({ ...e, ...(e.rank && { rank: id(e.rank) }), ...(e.items && { items: e.items.map(i => ({ ...i, ranks: i.ranks.map(id).filter(Boolean) })) }) })).filter(e => e.do !== 'block' || e.rank);
    put({ game: p.game, modes: p.modes, cards: map });
  }

  // ------------------------------------------------------------ настройки
  const num = (label, id, value, set, min = 0, max = 99) => h('label', { class: 'ru-num' }, label, h('input', { type: 'number', id, min, max, value, oninput: e => { if (e.target.value !== '') set(Math.min(max, Math.max(min, parseInt(e.target.value, 10) || 0)), id); } }));
  const gnum = (label, k, min, max) => num(label, `ru-${k}`, G()[k], (v, key) => change(r => { r.game[k] = v; }, key, false), min, max);
  const gchk = (label, k) => check(label, `ru-${k}`, !!G()[k], v => change(r => { r.game[k] = v; }));
  function tab() {
    if (!R()) return [];
    const r = pick && by(pick);
    return r ? cardTab(r) : gameTab();
  }
  function gameTab() {
    return [
      h('h2', {}, 'Настройки правил'), h('p', { class: 'soft' }, 'Схема слева меняется сразу. Чтобы настроить карту, нажмите на неё в схеме.'),
      h('div', { class: 'box' }, h('h3', {}, 'Ход'),
        ...[0, 1].map(i => num(i ? 'Игроков, до' : 'Игроков, от', `ru-pl${i}`, G().players[i], (v, key) => change(x => { x.game.players[i] = v; }, key, false), 1, 20)),
        gnum('Карт в начале', 'hand', 1, 30), gnum('Добор в начале хода', 'draw', 0, 10),
        gchk('Можно брать верхнюю карту сброса', 'fromDiscard'), gchk('Колода кончилась: перемешать сброс', 'reshuffle'), gchk('Можно пасовать', 'pass'), gchk('Работает только верхняя карта комбинации', 'topOnly')),
      h('div', { class: 'box' }, h('h3', {}, 'Что на что кладётся'),
        gchk('Масть к масти', 'matchSuit'), gchk('Номинал к номиналу', 'matchRank'),
        gnum('Сет, от скольких карт', 'set'), gchk('Можно пачку одной масти', 'flush'), gnum('Стрит, от скольких карт', 'run'), gchk('Стрит по кругу', 'runWrap'), h('p', { class: 'soft' }, '0 выключает сет, стрит или куш.')),
      h('div', { class: 'box' }, h('h3', {}, 'Победа'),
        gnum('Монет за пустую руку', 'coin'), gnum('После этого взять карт', 'refill'), gnum('Куш, от скольких карт разом', 'jackpot'), gnum('Монет за куш', 'jackpotCoins')),
      h('div', { class: 'box' }, h('h3', {}, 'Режимы'),
        ...R().modes.map((m, i) => { const f = (k, label) => h('input', { type: 'text', class: 'wide', id: `ru-m${i}${k}`, value: m[k], 'aria-label': label, placeholder: label, oninput: e => change(x => { x.modes[i][k] = e.target.value; }, `ru-m${i}${k}`, false) });
          return h('div', { class: 'ru-mode' }, f('name', 'Режим'), f('players', 'Игроков'), f('teams', 'Команды'), h('input', { type: 'number', class: 'wide', id: `ru-m${i}c`, min: 1, max: 99, value: m.coins, 'aria-label': 'Монет до победы', oninput: e => change(x => { x.modes[i].coins = Math.max(1, parseInt(e.target.value, 10) || 1); }, `ru-m${i}c`, false) }), h('button', { 'aria-label': `Убрать режим ${m.name}`, title: 'Убрать режим', onclick: () => change(x => { x.modes.splice(i, 1); }) }, '✕')); }),
        h('button', { onclick: () => change(x => { x.modes.push({ name: 'Новый режим', players: '2', teams: 'без команд', coins: 1 }); }) }, 'Добавить режим')),
      !S.site && h('button', { onclick: () => ask('Вернуть готовые правила?', 'Все правки правил пропадут. Вернуть их можно кнопкой «Отменить».', 'Вернуть', () => { preset(); }) }, 'Вернуть готовые правила'),
    ];
  }
  function cardTab(r) {
    const list = R().cards[r.id] || [];
    const set = (i, patch, key, rep) => change(x => { x.cards[r.id][i] = { ...x.cards[r.id][i], ...patch }; }, key && `${key}-${r.id}`, rep);
    const toggles = (chosen, fn) => h('div', { class: 'ru-pick' }, ranks().map(q => h('button', { type: 'button', class: chosen.includes(q.id) ? 'on' : '', 'aria-pressed': String(chosen.includes(q.id)), onclick: () => fn(chosen.includes(q.id) ? chosen.filter(x => x !== q.id) : [...chosen, q.id]) }, q.label)));
    return [
      h('button', { class: 'link', style: 'align-self:start', onclick: () => { pick = null; build(); pane(true); } }, '← Общие правила'),
      h('h2', {}, `${r.label} · ${r.title?.ru || ''}`),
      !list.length && h('p', { class: 'soft' }, 'Эффектов нет, карта работает только как число.'),
      ...list.map((e, i) => { const m = EFFECTS[e.do]; if (!m) return null;
        return h('div', { class: 'box ru-fx' }, h('div', { class: 'ru-fxh' }, h('h3', {}, m.name), h('button', { title: 'Убрать эффект', 'aria-label': `Убрать эффект: ${m.name}`, onclick: () => change(x => { x.cards[r.id].splice(i, 1); }) }, '✕')),
          m.n && num('Сколько', `ru-n${i}`, e.n, (v, k) => set(i, { n: v }, k, false), 1, 20),
          m.who && drop('Кому', `ru-w${i}`, e.who, m.who.map(w => [w, WHO[w]]), v => set(i, { who: v })),
          m.rank && drop('От какой карты', `ru-r${i}`, e.rank, ranks().filter(q => q.id !== r.id).map(q => [q.id, `${q.label} · ${q.title?.ru || ''}`]), v => set(i, { rank: v })),
          m.items && [...(e.items || []).map((it, k) => { const upd = (p, key, rep) => set(i, { items: e.items.map((x, n) => (n === k ? { ...(R().cards[r.id][i].items[n]), ...p } : R().cards[r.id][i].items[n])) }, key, rep);
            return h('div', { class: 'ru-tax' }, num('Карт за каждую', `ru-t${i}-${k}`, it.n, (v, key) => upd({ n: v }, key, false), 1, 20), toggles(known(it.ranks), x => upd({ ranks: x }))); }),
            h('button', { onclick: () => set(i, { items: [...(e.items || []), { n: 1, ranks: [] }] }) }, 'Добавить другой размер штрафа')],
          m.fixed && e.who !== 'self' && check('Защита не помогает', `ru-f${i}`, !!e.fixed, v => set(i, { fixed: v })),
          m.optional && check('По желанию', `ru-o${i}`, !!e.optional, v => set(i, { optional: v })),
          m.self && check('Вскрытая карта действует и на тебя', `ru-s${i}`, !!e.self, v => set(i, { self: v }))); }),
      h('label', { class: 'field' }, 'Добавить эффект', h('select', { class: 'wide', id: 'ru-add', onchange: ev => { const k = ev.target.value, m = EFFECTS[k]; if (!k) return; change(x => { (x.cards[r.id] ||= []).push({ do: k, ...(m.n && { n: 1 }), ...(m.who && { who: m.who[0] }), ...(m.items && { items: [{ n: 1, ranks: [] }] }), ...(m.rank && { rank: ranks().find(q => q.id !== r.id)?.id }) }); }); } }, h('option', { value: '' }, 'Выберите…'), Object.entries(EFFECTS).map(([k, m]) => h('option', { value: k }, m.name)))),
      synced(r) ? h('p', { class: 'soft' }, 'Инфографика на карте меняется вместе с правилами. Словесное описание правится на «Столе».')
        : h('div', { class: 'note' }, 'На карте сейчас нарисована другая инфографика. ', h('button', { class: 'link', id: 'ru-print', onclick: () => { edit(d => { print(d.ranks.find(q => q.id === r.id)); }); } }, 'Нарисовать по правилам')),
    ];
  }
  return { build, tab, paint() {}, graphic };
}
