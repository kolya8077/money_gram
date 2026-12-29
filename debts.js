// Спільний файл застосунку в Telegram і сторінки на GitHub: змінювати однаково в обох місцях.
// Блок «Мені винні»: кому позичив гроші. Скільки повернули, ніде не зберігається: рахуємо з доходів у категорії
// «Повернення», де в коментарі є ім'я боржника. Тож зміна чи видалення такого доходу сама виправляє борг.
(function () {
'use strict';

// ---------- хто повернув ----------
var ENDS = ['', 'а', 'я', 'у', 'ю', 'е', 'є', 'и', 'і', 'ї', 'о', 'й', 'ь', 'ом', 'ем', 'єм', 'им', 'ою', 'ею', 'єю', 'ові', 'еві', 'єві', 'ого', 'ому', 'ої', 'ій'];
function words(s) { return String(s || '').toLowerCase().replace(/[’ʼ'`]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean); }
/** 2 — те саме слово, 1 — інший відмінок («Іван» і «від Івана»), 0 — інше слово */
function fits(name, word) {
  if (name === word) return 2;
  var stem = name.replace(/[аеєиіїоуюяйь]$/, '');
  return stem.length > 1 && word.indexOf(stem) === 0 && ENDS.indexOf(word.slice(stem.length)) >= 0 ? 1 : 0;
}
/** Боржники, чиє ім'я є в коментарі повністю. Точніший збіг відкидає слабші; кілька в списку — незрозуміло, хто саме. */
function whoIn(comment, people) {
  var text = words(comment), best = 0, found = [];
  people.forEach(function (p) {
    var score = 0;
    var all = words(p.name).every(function (n) {
      var f = Math.max.apply(null, [0].concat(text.map(function (w) { return fits(n, w); })));
      score += f ? 10 + f : 0; return f > 0;
    });
    if (!all || !score || score < best) return;
    if (score > best) { best = score; found = []; }
    found.push(p);
  });
  return found;
}
function isReturnCat(c) { return !!c && c.type === 'income' && /^\s*поверн/i.test(c.title); }

/** Люди з боргами: { key, name, loans, returns, lent, back, left, from }. skip — номер операції, яку не рахувати. */
function people(D, skip) {
  var map = {}, list = [], cats = {};
  D.categories.forEach(function (c) { if (isReturnCat(c)) cats[c.id] = 1; });
  (D.debts || []).slice().sort(byDate).forEach(function (d) {
    var key = words(d.name).join(' '), p = map[key];
    if (!p) { p = map[key] = { key: key, loans: [], returns: [], lent: 0, back: 0, from: d.date }; list.push(p); }
    p.name = d.name; p.loans.push(d); p.lent += d.amount;
  });
  if (list.length) D.transactions.forEach(function (t) {
    if (t.type !== 'income' || !cats[t.category_id] || t.id === skip) return;
    var who = whoIn(t.comment, list);
    // повернення, давніше за першу позику, стосується чогось іншого
    if (who.length === 1 && t.date >= who[0].from) { who[0].returns.push(t); who[0].back += t.amount; }
  });
  list.forEach(function (p) { p.left = p.lent - p.back; p.returns.sort(byDate); });
  return list.sort(function (a, b) { return b.left - a.left || a.name.localeCompare(b.name, 'uk'); });
}
/** Номери повернень боргів: це не заробіток, у доходи за місяць вони не входять */
function returnIds(D) {
  var ids = {};
  people(D).forEach(function (p) { p.returns.forEach(function (t) { ids[t.id] = 1; }); });
  return ids;
}
/** Борги, що є частинами покупок: { номер витрати: [борги] } */
function parts(D) {
  var map = {};
  (D.debts || []).forEach(function (d) { if (d.tx_id) (map[d.tx_id] = map[d.tx_id] || []).push(d); });
  return map;
}
function dropParts(d, txId) { d.debts = d.debts.filter(function (x) { return x.tx_id !== txId; }); }
/**
 * Ділить покупку: tx.amount — уся сума, rows — [{ id?, name, amount }], хто скільки поверне. У витраті лишається моя частина.
 * Якщо моєї частини немає, витрата зникає і лишаються самі борги.
 */
function split(d, tx, rows, newId) {
  var old = d.debts.filter(function (x) { return x.tx_id === tx.id; }), own = tx.amount;
  dropParts(d, tx.id);
  rows.forEach(function (r) { own -= r.amount; });
  rows.forEach(function (r) {
    var known = old.some(function (x) { return x.id === r.id; });
    d.debts.push({ id: known ? r.id : newId(d.debts), name: r.name, amount: r.amount, date: tx.date, time: tx.time || '', account_id: tx.account_id,
      tx_id: own > 0 ? tx.id : null, comment: own > 0 ? '' : tx.comment || '' });
  });
  if (own > 0) tx.amount = own;
  else d.transactions = d.transactions.filter(function (t) { return t.id !== tx.id; });
}
function byDate(a, b) { var x = a.date + (a.time || ''), y = b.date + (b.time || ''); return x < y ? -1 : x > y ? 1 : a.id - b.id; }

// ---------- екран ----------
var FORM = '<form method="dialog" novalidate><h3 id="dbTitle"></h3>' +
  '<div class="f"><label for="dbName">Кому позичив</label><input id="dbName" list="dbNames" maxlength="60" autocomplete="off" placeholder="Ім\'я"><datalist id="dbNames"></datalist></div>' +
  '<div class="f"><label for="dbSum">Сума, грн</label><input id="dbSum" class="amount" inputmode="decimal" autocomplete="off" placeholder="0,00"></div>' +
  '<div class="f"><label for="dbDate">Дата</label><input id="dbDate" type="date"></div>' +
  '<div class="f"><label for="dbAcc">З якого рахунку</label><select id="dbAcc"></select></div>' +
  '<div class="f"><label for="dbNote">Коментар</label><input id="dbNote" maxlength="500" autocomplete="off"></div>' +
  '<div class="ferr" id="dbErr" role="status"></div>' +
  '<div class="actions"><button type="button" class="del" id="dbDel">Видалити</button><button type="button" id="dbCancel">Скасувати</button>' +
  '<button type="submit" class="primary" id="dbSave">Зберегти</button></div></form>';

/**
 * x: { data() → база, el, money, parseAmount, kopToInput, fillSelect, activeAccounts, today, now,
 *      save(дія, запис, готово(помилка)), openTx(операція), addReturn({ amount, comment }) }
 */
function create(x) {
  var $ = function (id) { return document.getElementById(id); }, el = x.el, opened = null, showDone = false, cur = null, armed = false;
  var dlg = document.createElement('dialog'); dlg.id = 'dlgDebt'; dlg.innerHTML = FORM; document.body.append(dlg);

  function line(date, text, sum, cls, open) {
    var b = el('button', 'dline'); b.type = 'button';
    b.append(el('span', 'd', date.slice(8) + '.' + date.slice(5, 7) + '.' + date.slice(2, 4)), el('span', 'n', text), el('span', 'num ' + cls, sum));
    b.addEventListener('click', open); return b;
  }
  function txOf(d) { return d.tx_id ? x.data().transactions.filter(function (t) { return t.id === d.tx_id; })[0] : null; }
  function loanLine(d) {
    var t = txOf(d), cat = t && x.data().categories.filter(function (c) { return c.id === t.category_id; })[0], note = t ? t.comment : d.comment;
    return line(d.date, (t ? 'Покупка' + (cat ? ': ' + cat.title : '') : 'Позичив') + (note ? ' · ' + note : ''), x.money(d.amount), '', function () { if (t) x.openTx(t); else open(d); });
  }
  function personRow(p) {
    var box = el('div', 'debt'), on = opened === p.key, head = el('button', 'dhead'); head.type = 'button';
    head.setAttribute('aria-expanded', String(on));
    var sub = p.left > 0 ? (p.back ? 'повернуто ' + x.money(p.back) + ' з ' + x.money(p.lent) : 'ще нічого не повернуто')
      : p.left < 0 ? 'повернуто на ' + x.money(-p.left) + ' більше' : 'повернуто все: ' + x.money(p.lent);
    head.append(el('span', 'n', p.name), el('span', 'num', p.left > 0 ? x.money(p.left) : '✓'), el('span', 's', sub));
    head.addEventListener('click', function () { opened = on ? null : p.key; render(); });
    box.append(head);
    if (!on) return box;
    p.loans.map(function (d) { return { r: d, node: loanLine(d) }; })
      .concat(p.returns.map(function (t) { return { r: t, node: line(t.date, 'Повернення', '−' + x.money(t.amount), 'pos', function () { x.openTx(t); }) }; }))
      .sort(function (a, b) { return byDate(b.r, a.r); }).forEach(function (i) { box.append(i.node); });
    if (p.left > 0) {
      var act = el('div', 'dact'), back = el('button', 'mini', '➕ Повернення'), more = el('button', 'mini', '➕ Позичив ще');
      back.type = more.type = 'button';
      back.addEventListener('click', function () { x.addReturn({ amount: p.left, comment: p.name }); });
      more.addEventListener('click', function () { open(null, p.name); });
      act.append(back, more); box.append(act);
    }
    return box;
  }
  function render() {
    var box = $('debts'), list = people(x.data()), owe = list.filter(function (p) { return p.left > 0; }), done = list.filter(function (p) { return p.left <= 0; });
    box.replaceChildren();
    if (!owe.length) box.append(el('div', 'empty', 'Ніхто не винен'));
    owe.forEach(function (p) { box.append(personRow(p)); });
    if (owe.length > 1) {
      var sum = el('div', 'row'); sum.style.fontWeight = '700';
      sum.append(el('span', null, 'Разом'), el('span', 'num', x.money(owe.reduce(function (s, p) { return s + p.left; }, 0)))); box.append(sum);
    }
    if (done.length) {
      var t = el('button', 'mini', (showDone ? 'Сховати тих, хто повернув' : 'Уже повернули: ' + done.length)); t.type = 'button'; t.style.marginTop = '8px';
      t.addEventListener('click', function () { showDone = !showDone; render(); }); box.append(t);
      if (showDone) done.forEach(function (p) { box.append(personRow(p)); });
    }
  }

  function fillNames() {
    $('dbNames').replaceChildren.apply($('dbNames'), people(x.data()).map(function (p) { var o = document.createElement('option'); o.value = p.name; return o; }));
  }
  function open(debt, name) {
    cur = debt; armed = false; $('dbErr').textContent = '';
    $('dbTitle').textContent = debt ? 'Змінити позику' : 'Позичив гроші';
    $('dbDel').hidden = !debt; $('dbDel').textContent = 'Видалити';
    $('dbName').value = debt ? debt.name : name || ''; $('dbSum').value = debt ? x.kopToInput(debt.amount) : '';
    $('dbDate').value = debt ? debt.date : x.today();
    $('dbNote').value = debt ? debt.comment || '' : ''; fillNames();
    // вибір обов'язковий: давній борг міг бути вже врахований у залишку, і мовчки знімати гроші не можна
    x.fillSelect($('dbAcc'), (debt ? [] : [{ id: '', title: 'Обери…' }]).concat(x.activeAccounts(debt && debt.account_id), [{ id: 0, title: 'Не знімати: уже враховано' }]), debt ? debt.account_id || 0 : '');
    dlg.showModal(); document.documentElement.classList.add('dlg-open');
    if (!debt) $(name ? 'dbSum' : 'dbName').focus();
  }
  function finish(err) {
    $('dbSave').disabled = $('dbDel').disabled = false;
    if (err) $('dbErr').textContent = err; else dlg.close();
  }
  dlg.querySelector('form').addEventListener('submit', function (e) {
    e.preventDefault();
    var name = $('dbName').value.trim().replace(/\s+/g, ' '), sum = x.parseAmount($('dbSum').value), date = $('dbDate').value, acc = $('dbAcc').value;
    var no = !words(name).length ? 'Впиши ім\'я' : !sum ? 'Вкажи суму більше нуля, наприклад 500' : !/^\d{4}-\d{2}-\d{2}$/.test(date) ? 'Вкажи дату'
      : acc === '' ? 'Обери, з якого рахунку ці гроші' : '';
    if (no) { $('dbErr').textContent = no; return; }
    var row = { name: name, amount: sum, date: date, time: cur ? cur.time || '' : x.now(), account_id: +acc || null, tx_id: null, comment: $('dbNote').value.trim() };
    if (cur) row.id = cur.id;
    $('dbSave').disabled = true; opened = words(name).join(' ');
    x.save(cur ? 'update' : 'add', row, finish);
  });
  $('dbDel').addEventListener('click', function () {
    if (!armed) { armed = true; $('dbDel').textContent = 'Точно видалити?'; return; }
    $('dbDel').disabled = true; x.save('delete', { id: cur.id }, finish);
  });
  $('dbCancel').addEventListener('click', function () { dlg.close(); });
  dlg.addEventListener('close', function () { document.documentElement.classList.remove('dlg-open'); });
  $('debtAdd').addEventListener('click', function () { open(null); });

  /**
   * Підказка у формі операції: чий борг зменшить це повернення.
   * o: { on — це дохід у «Повернення», id, amount, date, comment, pick(ім'я) }
   */
  function hint(o) {
    var box = $('debtHint'), all = o.on ? people(x.data(), o.id) : [], owe = all.filter(function (p) { return p.left > 0; });
    box.replaceChildren(); box.hidden = !all.length;
    if (!all.length) return;
    var who = whoIn(o.comment, all), p = who[0], text;
    if (who.length > 1) text = 'Підходить кілька людей: ' + who.map(function (w) { return w.name; }).join(', ') + '. Уточни ім\'я, інакше борг не зміниться.';
    else if (!p) text = owe.length ? 'Хто повернув? Без імені борг не зміниться.' : '';
    else if (o.date < p.from) text = p.name + ': дата раніша за позику, борг не зміниться.';
    else {
      var left = p.left - (o.amount || 0);
      text = p.name + ': борг ' + x.money(Math.max(0, p.left)) + (o.amount ? ', після запису ' + (left > 0 ? 'лишиться ' + x.money(left) : left < 0 ? 'закрито, зайвих ' + x.money(-left) : 'закрито') : '');
    }
    if (!p && owe.length) {
      var chips = el('div', 'dact');
      owe.forEach(function (w) {
        var b = el('button', 'mini', w.name + ' · ' + x.money(w.left)); b.type = 'button';
        b.addEventListener('click', function () { o.pick(w.name); }); chips.append(b);
      });
      box.append(chips);
    }
    box.append(el('div', 'src', text));
  }

  // ---------- покупка, частину якої повернуть: рядки «ім'я і сума» у формі витрати ----------
  var rows = [], total = null;
  var add = el('button', 'mini', '🤝 Частину повернуть'), list = el('div'), mine = el('div', 'src'); add.type = 'button';
  $('splitBox').append(list, add, mine);
  function addPart(d) {
    var r = { id: d && d.id }, box = el('div', 'part');
    r.name = document.createElement('input'); r.sum = document.createElement('input');
    r.name.placeholder = 'Хто поверне'; r.name.maxLength = 60; r.name.autocomplete = r.sum.autocomplete = 'off'; r.name.setAttribute('list', 'dbNames'); r.name.setAttribute('aria-label', 'Хто поверне');
    r.sum.placeholder = 'Сума, грн'; r.sum.inputMode = 'decimal'; r.sum.setAttribute('aria-label', 'Скільки поверне, грн');
    if (d) { r.name.value = d.name; r.sum.value = x.kopToInput(d.amount); }
    var del = el('button', 'mini', '✕'); del.type = 'button'; del.setAttribute('aria-label', 'Прибрати');
    del.addEventListener('click', function () { rows.splice(rows.indexOf(r), 1); box.remove(); mineText(); });
    r.sum.addEventListener('input', mineText);
    box.append(r.name, r.sum, del); list.append(box); rows.push(r); return r;
  }
  function mineText() {
    add.textContent = rows.length ? '➕ Ще людина' : '🤝 Частину повернуть';
    var sum = rows.reduce(function (s, r) { return s + (x.parseAmount(r.sum.value) || 0); }, 0);
    mine.textContent = !rows.length || !total ? '' : sum > total ? 'Повернуть більше, ніж уся сума' : sum === total ? 'Моєї частини немає: запишу лише борг'
      : 'У витрати піде моя частина: ' + x.money(total - sum);
  }
  add.addEventListener('click', function () { addPart().name.focus(); mineText(); });
  var share = {
    /** Борги цієї витрати (null — нова операція) */
    load: function (txId) {
      rows = []; list.replaceChildren(); fillNames();
      (txId ? parts(x.data())[txId] || [] : []).forEach(addPart); mineText();
    },
    show: function (on, amount) { $('splitBox').hidden = !on; total = amount; mineText(); },
    /** { error } або { rows } */
    read: function (amount) {
      var out = [], sum = 0, error = '';
      rows.forEach(function (r) {
        var name = r.name.value.trim().replace(/\s+/g, ' '), s = x.parseAmount(r.sum.value);
        if (!name && !r.sum.value.trim()) return;   // порожній рядок не заважає
        if (!words(name).length) error = error || 'Впиши, хто поверне гроші';
        else if (!s) error = error || 'Вкажи, скільки поверне ' + name;
        else { sum += s; out.push({ id: r.id, name: name, amount: s }); }
      });
      return error ? { error: error } : sum > amount ? { error: 'Повернуть більше, ніж уся сума покупки' } : { rows: out };
    }
  };
  return { render: render, open: open, hint: hint, share: share };
}

window.Debts = { people: people, whoIn: whoIn, isReturnCat: isReturnCat, returnIds: returnIds, parts: parts, split: split, dropParts: dropParts, create: create };
})();
