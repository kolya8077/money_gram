// Спільний файл застосунку в Telegram і сторінки на GitHub: змінювати однаково в обох місцях.
(function () {
'use strict';
// Об'єднання двох копій бази: з пристрою і з файлу в Google Drive.
// Кожен запис має u — коли його змінили (мс), видалені лишають слід у deleted: { таблиця: [[id, коли], …] }.
// Для кожного запису виграє новіша дія, тож порядок і кількість об'єднань не важливі, і загублений
// запис файлу виправляється наступною синхронізацією. u = 0 означає «як було до початку обміну».

const op = { amount: 0, date: '', time: '', comment: '' };
const TABLES = {
  money: {
    accounts: { title: '', position: 0, is_active: 1 },
    categories: { title: '', type: 'expense', position: 0, is_active: 1 },
    transactions: { type: 'expense', ...op, account_id: 0, category_id: null },
    transfers: { from_account: 0, to_account: 0, ...op },
    debts: { name: '', amount: 0, date: '', time: '', account_id: null, tx_id: null, comment: '' }, // кому позичив; account_id null: з рахунку не знімали; tx_id: частина цієї покупки
    trips: { amount: 0, date: '', time: '', account_id: null, comment: '' }, // відрядні, які мають надійти; надійшли — є дохід з тим самим id
  },
  // записи авто вільної форми: колонок не перелічуємо, лише відкидаємо дораховане для екрана
  car: { fuel: null, service: null, reminders: null, settings: null },
};
const COMPUTED = ['total', 'dist', 'l100', 'perKm'];

const isV2 = (doc) => !!doc && doc.v === 2;

// Налаштування авто — один об'єкт; усередині поводимось з ним як з таблицею з одного запису
const listOf = (doc, t) => (t === 'settings'
  ? (doc.settings ? [{ ...doc.settings, id: 'settings' }] : [])
  : Array.isArray(doc[t]) ? doc[t] : []);

function clean(columns, rec) {
  let out;
  if (columns) {
    out = { id: rec.id };
    for (const c of Object.keys(columns)) out[c] = rec[c] ?? columns[c];
  } else {
    out = { ...rec };
    for (const c of COMPUTED) delete out[c];
  }
  out.u = Number(rec.u) || 0;
  return out;
}

/** Вміст запису без u: однаковий текст = однакові дані */
function content(rec) {
  return JSON.stringify(Object.keys(rec).filter((k) => k !== 'u' && rec[k] !== undefined && rec[k] !== '').sort().map((k) => [k, rec[k]]));
}

function open(kind, doc) {
  const s = { deleted: {}, ignored: new Set((doc.finIgnored || []).map(String)) };
  for (const [t, columns] of Object.entries(TABLES[kind])) {
    s[t] = new Map(listOf(doc, t).map((r) => [String(r.id), clean(columns, r)]));
    s.deleted[t] = Object.fromEntries((doc.deleted && doc.deleted[t]) || []);
  }
  return s;
}

function close(kind, s) {
  const doc = { v: 2, deleted: {} };
  for (const t of Object.keys(TABLES[kind])) {
    const list = [...s[t].values()];
    if (t === 'settings') {
      const { id, ...settings } = list[0] || {};
      doc.settings = settings;
    } else {
      doc[t] = list;
    }
    const marks = Object.entries(s.deleted[t]);
    if (marks.length) doc.deleted[t] = marks;
  }
  if (kind === 'car') doc.finIgnored = [...s.ignored];
  return doc;
}

/** Приводить копію до формату v2, нічого не змінюючи */
const tidy = (kind, doc) => close(kind, open(kind, doc));

/** Чи відрізняються копії (порядок записів не важить) */
function differs(kind, a, b) {
  const text = (doc) => {
    const s = open(kind, doc);
    return JSON.stringify([...Object.keys(TABLES[kind]).map((t) => [
      [...s[t].values()].map((r) => `${content(r)} ${r.u}`).sort(),
      Object.entries(s.deleted[t]).sort(),
    ]), [...s.ignored].sort()]);
  };
  return text(a) !== text(b);
}

/** Користувач змінив prev на next: ставить час на те, що справді змінилось. Без prev час не чіпає. */
function stamp(kind, prev, next, now) {
  if (!prev) return tidy(kind, next);
  const a = open(kind, prev), b = open(kind, next);
  for (const t of Object.keys(TABLES[kind])) {
    b.deleted[t] = { ...b.deleted[t], ...a.deleted[t] };
    for (const [id, rec] of b[t]) {
      const old = a[t].get(id);
      // max: годинник іншого пристрою міг спішити, а ця зміна все одно пізніша
      if (old && content(old) === content(rec)) rec.u = old.u;
      else rec.u = Math.max(now, old ? old.u + 1 : 0, (b.deleted[t][id] || 0) + 1);
    }
    for (const [id, old] of a[t]) if (!b[t].has(id)) b.deleted[t][id] = Math.max(now, old.u);
  }
  return close(kind, b);
}

const newer = (x, y) => {
  if (!x || !y) return x || y;
  if (x.u !== y.u) return x.u > y.u ? x : y;
  // однаковий час: аби всі вибрали те саме. Довший першим: стара версія викидає поля, яких не знає
  const a = content(x), b = content(y);
  return a.length !== b.length ? (a.length > b.length ? x : y) : a >= b ? x : y;
};

function merge(kind, docA, docB) {
  const a = open(kind, docA), b = open(kind, docB);
  const out = { deleted: {}, ignored: new Set([...a.ignored, ...b.ignored]) };
  for (const t of Object.keys(TABLES[kind])) {
    out[t] = new Map();
    out.deleted[t] = { ...a.deleted[t] };
    for (const [id, at] of Object.entries(b.deleted[t])) out.deleted[t][id] = Math.max(at, out.deleted[t][id] || 0);
    for (const id of new Set([...a[t].keys(), ...b[t].keys()])) {
      const rec = newer(a[t].get(id), b[t].get(id));
      if (!(out.deleted[t][id] >= rec.u)) out[t].set(id, rec);
    }
  }
  if (kind === 'money') keepUsed(out, a, b); else oneFuelPerPayment(out);
  return close(kind, out);
}

/** Один бік видалив рахунок чи категорію, а інший тим часом додав туди операцію: повертаємо, щоб операція не осиротіла */
function keepUsed(out, a, b) {
  const need = (t, id, blank) => {
    const key = String(id);
    if (id === null || out[t].has(key)) return;
    const rec = newer(a[t].get(key), b[t].get(key)) || { id, title: 'Відновлено', position: 0, is_active: 1, ...blank };
    out[t].set(key, { ...rec, u: (out.deleted[t][key] || 0) + 1 });
  };
  for (const r of out.transactions.values()) {
    need('accounts', r.account_id);
    need('categories', r.category_id, { type: r.type });
  }
  for (const r of out.transfers.values()) {
    need('accounts', r.from_account);
    need('accounts', r.to_account);
  }
  for (const t of ['debts', 'trips']) for (const r of out[t].values()) need('accounts', r.account_id);
}

/** Заправку з тієї самої витрати могли створити обидві сторони: лишаємо одну */
function oneFuelPerPayment(out) {
  const best = new Map();
  const drop = (r) => {
    out.fuel.delete(String(r.id));
    out.deleted.fuel[r.id] = Math.max(r.u, out.deleted.fuel[r.id] || 0);
  };
  const rank = (x, y) => Number(!!y.edited) - Number(!!x.edited) || y.u - x.u || (String(x.id) < String(y.id) ? -1 : 1);
  for (const r of [...out.fuel.values()]) {
    if (!r.fin) continue;
    if (out.ignored.has(r.fin)) { drop(r); continue; }
    const other = best.get(r.fin);
    if (!other) { best.set(r.fin, r); continue; }
    const [win, lose] = [other, r].sort(rank);
    best.set(r.fin, win);
    drop(lose);
  }
}

/**
 * Копія зі старої сторінки, де ще не було u. Порівнює її з відомою копією known і позначає, що в ній змінили.
 * keepMissing: не вважати видаленим те, чого в старій копії немає.
 */
function absorb(kind, legacy, known, now, keepMissing = false) {
  const a = open(kind, legacy), k = open(kind, known);
  for (const t of Object.keys(TABLES[kind])) {
    for (const [id, rec] of a[t]) {
      if (rec.u) continue; // вже змінено новою версією
      const old = k[t].get(id);
      if (old && (content(old) === content(rec) || old.u)) a[t].set(id, old); // відома копія така сама або новіша
      else if (old || !k.deleted[t][id]) rec.u = now;
    }
    if (keepMissing) continue;
    for (const [id, old] of k[t]) if (!old.u && !a[t].has(id) && !a.deleted[t][id]) a.deleted[t][id] = now;
  }
  return close(kind, a);
}

window.Merge = { isV2, tidy, differs, stamp, merge, absorb };
})();
