// Спільний файл застосунку в Telegram і сторінки на GitHub: змінювати однаково в обох місцях.
// Розділ «Відрядні» в блоці «Спільні та позики»: доплати за відрядження, які ще мають надійти.
// Галочка записує дохід у категорію «Відрядні». У доходу той самий номер, що й у доплати, тож «надійшла» ніде
// окремо не зберігається: видалив дохід — доплата знову чекає, а два пристрої не запишуть її двічі.
(function () {
'use strict';

function tripCat(D) {
  var list = D.categories.filter(function (c) { return c.type === 'income' && /відрядн|відрядж/i.test(c.title); });
  return list.filter(function (c) { return c.is_active; })[0] || list[0] || null;
}
/** { waiting: [доплата], done: [{ trip, tx }] }: новіші першими */
function status(D) {
  var txs = {}, out = { waiting: [], done: [] };
  D.transactions.forEach(function (t) { txs[t.id] = t; });
  (D.trips || []).slice().sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id; }).forEach(function (t) {
    if (txs[t.id]) out.done.push({ trip: t, tx: txs[t.id] }); else out.waiting.push(t);
  });
  return out;
}

var FORM = '<form method="dialog" novalidate><h3 id="tpTitle"></h3>' +
  '<div class="f"><label for="tpSum">Скільки має надійти, грн</label><input id="tpSum" class="amount" inputmode="decimal" autocomplete="off" placeholder="0,00"></div>' +
  '<div class="f"><label for="tpNote">За яке відрядження</label><input id="tpNote" maxlength="500" autocomplete="off" placeholder="Напр. Львів, 12–14 січня"></div>' +
  '<div class="f"><label for="tpAcc">На який рахунок</label><select id="tpAcc"></select></div>' +
  '<div class="ferr" id="tpErr" role="status"></div>' +
  '<div class="actions"><button type="button" class="del" id="tpDel">Видалити</button><button type="button" id="tpCancel">Скасувати</button>' +
  '<button type="submit" class="primary" id="tpSave">Зберегти</button></div></form>';

/**
 * x: { data() → база, el, money, parseAmount, kopToInput, fillSelect, activeAccounts, today, now, error(текст),
 *      save(дія, таблиця, запис, готово(помилка)), openTx(операція) }
 */
function create(x) {
  var $ = function (id) { return document.getElementById(id); }, el = x.el, showDone = false, cur = null, armed = false, busy = false;
  var dlg = document.createElement('dialog'); dlg.id = 'dlgTrip'; dlg.innerHTML = FORM; document.body.append(dlg);
  function day(iso) { return iso.slice(8) + '.' + iso.slice(5, 7) + '.' + iso.slice(2, 4); }

  function row(trip, tx) {
    var box = el('div', 'trip'), tick = document.createElement('input'), body = el('button', 'tbody');
    tick.type = 'checkbox'; tick.checked = !!tx; tick.setAttribute('aria-label', tx ? 'Надійшли' : 'Позначити, що надійшли');
    tick.addEventListener('change', function () { toggle(trip, tx, tick); });
    body.type = 'button';
    body.append(el('span', 'n', trip.comment || 'Відрядні'), el('span', 'num' + (tx ? ' pos' : ''), x.money(tx ? tx.amount : trip.amount)),
      el('span', 's', tx ? 'надійшли ' + day(tx.date) : 'чекаю з ' + day(trip.date)));
    body.addEventListener('click', function () { if (tx) x.openTx(tx); else open(trip); });
    box.append(tick, body); return box;
  }
  function toggle(trip, tx, tick) {
    if (busy) { tick.checked = !!tx; return; }
    var D = x.data(), cat = tripCat(D), no = '';
    if (!tx) {
      if (!cat) no = 'Додай категорію доходів «Відрядні»: туди запишуться ці гроші.';
      else if (!D.accounts.some(function (a) { return a.id === trip.account_id && a.is_active; })) no = 'Обери рахунок, на який надійшли гроші';
    }
    if (no) { tick.checked = false; if (cat) { open(trip); $('tpErr').textContent = no; } else x.error(no); return; }
    busy = true;
    var done = function (err) { busy = false; x.error(err || ''); if (err) render(); };
    if (tx) x.save('delete', 'transactions', { id: tx.id }, done);
    else x.save('add', 'transactions', { id: trip.id, type: 'income', amount: trip.amount, date: x.today(), time: x.now(), account_id: trip.account_id,
      category_id: cat.id, comment: trip.comment || '' }, done);
  }
  function render() {
    var box = $('trips'), s = status(x.data()); box.replaceChildren();
    if (!s.waiting.length) box.append(el('div', 'empty', 'Поки порожньо'));
    s.waiting.forEach(function (t) { box.append(row(t)); });
    if (s.waiting.length > 1) {
      var sum = el('div', 'row'); sum.style.fontWeight = '700';
      sum.append(el('span', null, 'Мають надійти'), el('span', 'num', x.money(s.waiting.reduce(function (n, t) { return n + t.amount; }, 0)))); box.append(sum);
    }
    if (s.done.length) {
      var b = el('button', 'mini', showDone ? 'Сховати ті, що надійшли' : 'Уже надійшли: ' + s.done.length); b.type = 'button'; b.style.marginTop = '8px';
      b.addEventListener('click', function () { showDone = !showDone; render(); }); box.append(b);
      if (showDone) s.done.forEach(function (d) { box.append(row(d.trip, d.tx)); });
    }
  }

  /** Рахунок, на який відрядні приходили востаннє */
  function lastAccount() {
    var D = x.data(), cat = tripCat(D), best = null;
    if (cat) D.transactions.forEach(function (t) { if (t.category_id === cat.id && (!best || t.date + (t.time || '') >= best.date + (best.time || ''))) best = t; });
    return best && best.account_id;
  }
  function open(trip) {
    cur = trip || null; armed = false; $('tpErr').textContent = '';
    $('tpTitle').textContent = trip ? 'Змінити відрядні' : 'Мають надійти відрядні';
    $('tpDel').hidden = !trip; $('tpDel').textContent = 'Видалити';
    $('tpSum').value = trip ? x.kopToInput(trip.amount) : ''; $('tpNote').value = trip ? trip.comment : '';
    var accs = x.activeAccounts(), want = trip ? trip.account_id : lastAccount();
    if (!accs.some(function (a) { return a.id === want; })) want = accs[0] && accs[0].id;
    x.fillSelect($('tpAcc'), accs, want);
    dlg.showModal(); document.documentElement.classList.add('dlg-open');
    if (!trip) $('tpSum').focus();
  }
  function finish(err) {
    $('tpSave').disabled = $('tpDel').disabled = false;
    if (err) $('tpErr').textContent = err; else dlg.close();
  }
  dlg.querySelector('form').addEventListener('submit', function (e) {
    e.preventDefault();
    var sum = x.parseAmount($('tpSum').value), acc = +$('tpAcc').value;
    var no = !sum ? 'Вкажи суму більше нуля, наприклад 1500' : !acc ? 'Спершу додай рахунок' : '';
    if (no) { $('tpErr').textContent = no; return; }
    var rec = { amount: sum, date: cur ? cur.date : x.today(), time: cur ? cur.time || '' : x.now(), account_id: acc, comment: $('tpNote').value.trim() };
    if (cur) rec.id = cur.id;
    $('tpSave').disabled = true; x.save(cur ? 'update' : 'add', 'trips', rec, finish);
  });
  $('tpDel').addEventListener('click', function () {
    if (!armed) { armed = true; $('tpDel').textContent = 'Точно видалити?'; return; }
    $('tpDel').disabled = true; x.save('delete', 'trips', { id: cur.id }, finish);
  });
  $('tpCancel').addEventListener('click', function () { dlg.close(); });
  dlg.addEventListener('close', function () { document.documentElement.classList.remove('dlg-open'); });
  $('tripAdd').addEventListener('click', function () { open(null); });
  return { render: render };
}

window.Trips = { status: status, tripCat: tripCat, create: create };
})();
