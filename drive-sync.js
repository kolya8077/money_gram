// Спільна база сторінки і застосунку в Telegram: обмін через файли у твоєму Google Drive
// (доступ drive.file: сторінка бачить лише свої файли). Копії не замінюють одна одну, а об'єднуються
// по записах (merge.js), тому офлайн-зміни не губляться і питати, яку версію лишити, не треба.
// Вхід через перенаправлення на Google (працює і в застосунку з головного екрана iPhone).
// Модуль спільний для фінансів і car_noties. Вмикається, коли в config.js є GDRIVE_CLIENT_ID.
window.DriveSync = (function () {
  'use strict';
  var cfg = window.APP_CONFIG || {};
  var K = { tok: 'money_drive_token', exp: 'money_drive_token_exp', linked: 'money_drive_linked', state: 'money_drive_state',
            auto: 'money_drive_auto_ts', back: 'money_drive_back' };
  var API = 'https://www.googleapis.com/drive/v3/files', UP = 'https://www.googleapis.com/upload/drive/v3/files';
  var needLogin = false;
  function ls(k, v) {
    try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {}
    return null;
  }
  function here() { return location.href.split(/[?#]/)[0].replace(/index\.html$/, ''); }
  function home() { return here().replace(/car_noties\/$/, ''); }   // Google знає лише адресу сторінки фінансів

  // ---------- вхід ----------
  function token() { var t = ls(K.tok), e = +(ls(K.exp) || 0); return t && Date.now() < e - 60000 ? t : null; }
  function go(state, extra) {
    ls(K.state, state); ls(K.back, here() === home() ? null : here());
    location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams(Object.assign({
      client_id: cfg.GDRIVE_CLIENT_ID, redirect_uri: home(), scope: 'https://www.googleapis.com/auth/drive.file',
      include_granted_scopes: 'true', state: state
    }, extra)));
  }
  function rnd() { return Math.random().toString(36).slice(2); }
  function login(silent) {
    if (silent) ls(K.auto, String(Date.now()));
    needLogin = false;
    go(rnd(), { response_type: 'token', prompt: silent ? 'none' : 'select_account' });
  }
  /** Разовий код входу для застосунку в Telegram: у ньому Google не дозволяє входити напряму */
  function askBotCode() { go('bot.' + rnd(), { response_type: 'code', access_type: 'offline', prompt: 'select_account consent' }); }
  /** Повернення від Google. { away: true } — переходимо на іншу сторінку, { botCode } — код для застосунку в Telegram */
  function readReturn() {
    var p = new URLSearchParams(location.hash.indexOf('state=') >= 0 ? location.hash.slice(1) : location.search);
    if (!p.get('state')) return {};
    history.replaceState(null, '', location.pathname);
    if (p.get('state') !== ls(K.state)) return {};
    ls(K.state, null);
    if (p.get('state').indexOf('bot.') === 0) return { botCode: p.get('code') || '' };
    if (p.get('access_token')) {
      ls(K.tok, p.get('access_token'));
      ls(K.exp, String(Date.now() + (+p.get('expires_in') || 3600) * 1000));
      ls(K.linked, '1');
    } else {
      needLogin = true;   // напр. interaction_required: треба увійти вручну
    }
    var back = ls(K.back); ls(K.back, null);
    if (back && back.indexOf(location.origin + '/') === 0 && back !== here()) { location.replace(back); return { away: true }; }
    return {};
  }
  // Тихий вхід лише якщо вже входив раніше, не частіше ніж раз на 2 хв і коли не відкрито жодного вікна
  function canAutoLogin() {
    return ls(K.linked) && !needLogin && Date.now() - +(ls(K.auto) || 0) > 120000 && !document.querySelector('dialog[open]');
  }
  function logout(idKeys) {
    var t = ls(K.tok);
    // Доступ не відкликаємо: Google забрав би його і в застосунку в Telegram
    if (t) ls(K.tok, null);
    [K.exp, K.linked].concat(idKeys).forEach(function (k) { ls(k, null); });
  }

  // ---------- Drive API ----------
  function call(url, opt) {
    var t = token();
    if (!t) return Promise.reject({ auth: true });
    opt = opt || {}; opt.headers = Object.assign({ Authorization: 'Bearer ' + t }, opt.headers || {});
    return fetch(url, opt).then(function (r) {
      if (r.status === 401) { ls(K.tok, null); throw { auth: true }; }
      if (!r.ok) return r.text().then(function (x) { throw new Error('Drive ' + r.status + ': ' + x.slice(0, 150)); });
      return r.json();
    });
  }
  function findFile(name) {   // якщо файлів кілька, застосунок у Telegram теж бере найстаріший
    return call(API + '?spaces=drive&orderBy=createdTime&fields=files(id,version)&q=' + encodeURIComponent("name='" + name + "' and trashed=false"))
      .then(function (j) { return j.files[0] || null; });
  }
  function writeFile(id, name, doc) {
    var json = { 'Content-Type': 'application/json' };
    var target = id ? Promise.resolve(id)
      : call(API + '?fields=id', { method: 'POST', headers: json, body: JSON.stringify({ name: name, mimeType: 'application/json' }) }).then(function (f) { return f.id; });
    return target.then(function (fid) {
      return call(UP + '/' + fid + '?uploadType=media&fields=id', { method: 'PATCH', headers: json, body: JSON.stringify(doc) });
    });
  }

  // ---------- об'єднання ----------
  function stampOf(d) { return (d && (d.updated || (d.created ? d.created + 'T00:00:00.000Z' : ''))) || ''; }
  /** local — копія з цього телефону, remote — з Drive. legacy: у копії є зміни, зроблені старою сторінкою без часу. */
  function combine(kind, local, remote, synced) {
    var M = window.Merge, now = Date.now();
    if (!local || !remote) return M.tidy(kind, local || remote);
    if (local.legacy) {
      var base = !!synced && (M.isV2(remote) || stampOf(remote) === synced);
      local = M.absorb(kind, local, remote, now, !base);
      remote = M.tidy(kind, remote);
    } else if (!M.isV2(remote)) {
      remote = M.absorb(kind, remote, local, now);
    }
    return M.merge(kind, local, remote);
  }

  /**
   * o: { kind, file, syncKey, read() → копія або null, write(копія, взято_з_Drive), badge(текст), message(текст, помилка), done() }
   */
  function create(o) {
    var busy = false, again = false, timer = null;
    function hhmm() { return new Date().toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' }); }
    function upgrade() {
      var d = o.read();
      if (!d || window.Merge.isV2(d)) return;
      // стара копія: якщо в ній є незаписані в Drive зміни, розберемось із ними під час першого обміну
      var dirty = stampOf(d) > (ls(o.syncKey) || '');
      o.write(Object.assign({}, d, window.Merge.tidy(o.kind, d), dirty ? { legacy: true } : {}), false);
    }
    function attempt(left) {
      var file;
      return findFile(o.file).then(function (f) { file = f; return f ? call(API + '/' + f.id + '?alt=media') : null; }).then(function (remote) {
        var local = o.read();   // саме зараз: поки читали файл, могли додати операцію
        if (!local && !remote) return;
        var next = combine(o.kind, local, remote, ls(o.syncKey) || '');
        var meta = { format: o.kind + '_page/2', updated: new Date().toISOString() };
        var fromDrive = !local || window.Merge.differs(o.kind, local, next);
        if (fromDrive || local.legacy) o.write(Object.assign({ created: (local || remote).created }, next, meta), fromDrive);
        if (remote && window.Merge.isV2(remote) && !window.Merge.differs(o.kind, remote, next)) return;
        // застосунок у Telegram міг записати файл, поки ми рахували: тоді об'єднуємо ще раз
        return (file ? call(API + '/' + file.id + '?fields=version') : Promise.resolve(null)).then(function (v) {
          if (v && v.version !== file.version && left > 0) return attempt(left - 1);
          return writeFile(file && file.id, o.file, Object.assign({}, next, meta));
        });
      });
    }
    function sync() {
      if (busy) { again = true; return; }
      if (!navigator.onLine) { o.badge('офлайн'); return; }
      if (!token()) {
        if (canAutoLogin()) { o.badge('вхід…'); login(true); } else o.badge(ls(K.linked) ? 'Увійти' : 'Підключити');
        o.done(false); return;
      }
      busy = true; o.badge('…');
      attempt(2).then(function () {
        var t = hhmm(); o.badge('✓ ' + t); o.message('Синхронізовано о ' + t + '.', false); o.done(true);
      }, function (e) {
        if (e && e.auth) { o.badge('Увійти'); o.message('Сесія Google закінчилась: натисни «Увійти».', true); }
        else { o.badge('⚠️'); o.message('Помилка Drive: ' + (e && e.message || e) + '. Зміни збережено на телефоні, спробую ще раз пізніше.', true); }
        o.done(false);
      }).then(function () { busy = false; if (again) { again = false; sync(); } });
    }
    return {
      sync: sync,
      start: function () {
        upgrade(); sync();
        window.addEventListener('online', sync);
        document.addEventListener('visibilitychange', function () { if (!document.hidden) sync(); });
        setInterval(function () { if (!document.hidden && token()) sync(); }, 60000);   // зміни з Telegram, поки сторінка відкрита
      },
      changed: function () { clearTimeout(timer); timer = setTimeout(sync, 800); }
    };
  }

  return {
    enabled: function () { return !!cfg.GDRIVE_CLIENT_ID && /^https?:$/.test(location.protocol); },
    create: create, login: login, logout: logout, askBotCode: askBotCode, readReturn: readReturn,
    loggedIn: function () { return !!token(); }, linked: function () { return !!ls(K.linked); }
  };
})();
