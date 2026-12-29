// Слияние правок: двое меняют одну колоду, и обе правки остаются.
// base: колода, которую видели оба. Если оба поменяли одно и то же поле, остаётся mine.
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isMap = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const isList = x => Array.isArray(x) && x.every(v => isMap(v) && typeof v.id === 'string');
const byId = list => new Map(list.map(v => [v.id, v]));

export function merge(base, mine, theirs) {
  if (eq(mine, base)) return theirs;
  if (eq(theirs, base) || eq(mine, theirs)) return mine;
  if (isMap(mine) && isMap(theirs)) {
    const b = isMap(base) ? base : {}, out = {};
    for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
      const v = merge(b[k], mine[k], theirs[k]);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (isList(mine) && isList(theirs)) {
    const list = isList(base) ? base : [], b = byId(list), m = byId(mine), t = byId(theirs);
    // Порядок берём у того, кто его менял; новое у второго добавляем в конец.
    const kept = mine.filter(v => b.has(v.id)).map(v => v.id), moved = !eq(kept, list.filter(v => m.has(v.id)).map(v => v.id));
    const [first, second] = moved ? [m, t] : [t, m];
    return [...new Set([...first.keys(), ...second.keys()])].map(id => merge(b.get(id), m.get(id), t.get(id))).filter(v => v !== undefined);
  }
  return mine;
}
