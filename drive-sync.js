// Автосинхронізація бази з Google Drive (доступ drive.file: сторінка бачить лише свої файли).
// При відкритті бере новішу версію з Drive, після кожної зміни одразу записує туди.
// Вхід через перенаправлення на сторінку Google (працює і в застосунку з головного екрана iPhone).
// Вмикається, тільки коли в config.js вписано GDRIVE_CLIENT_ID.
(function () {
  'use strict';
  var cfg = window.APP_CONFIG || {};
  var SCOPE = 'https://www.googleapis.com/auth/drive.file';
  var FILE_NAME = cfg.GDRIVE_FILE_NAME || 'money_data.json';
  var K = { id: 'money_drive_file_id', sync: 'money_drive_synced', tok: 'money_drive_token', exp: 'money_drive_token_exp',
            linked: 'money_drive_linked', state: 'money_drive_state', auto: 'money_drive_auto_ts',
            back: 'money_drive_back' };
  var API = 'https://www.googleapis.com/drive/v3/files', UP = 'https://www.googleapis.com/upload/drive/v3/files';
  var busy = false, again = false, timer = null, conflict = false, needLogin = false, lastOk = '';
  var $ = function (id) { return document.getElementById(id); };
  function ls(k, v) {
    try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {}
    return null;
  }
  function stamp(d) { return (d && (d.updated || (d.created ? d.created + 'T00:00:00.000Z' : ''))) || ''; }
  function when(s) { var t = new Date(s); return s && !isNaN(t) ? t.toLocaleString('uk-UA', { dateStyle: 'short', timeStyle: 'short' }) : '?'; }
  function hhmm() { return new Date().toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' }); }
  function msg(t, ok) { if ($('dMsg')) { $('dMsg').textContent = t || ''; $('dMsg').classList.toggle('ok', !!ok); } }
  function badge(t) { if ($('driveBtn')) $('driveBtn').textContent = '☁️ ' + t; }
  function redirectUri() { return location.origin + location.pathname.replace(/index\.html$/, ''); }

  // ---------- вхід ----------
  function token() { var t = ls(K.tok), e = +(ls(K.exp) || 0); return t && Date.now() < e - 60000 ? t : null; }
  function login(silent) {
    var st = Math.random().toString(36).slice(2);
    ls(K.state, st);
    if (silent) ls(K.auto, String(Date.now()));
    location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
      client_id: cfg.GDRIVE_CLIENT_ID, redirect_uri: redirectUri(), response_type: 'token', scope: SCOPE,
      include_granted_scopes: 'true', state: st, prompt: silent ? 'none' : 'select_account'
    }));
  }
  // Повернення від Google: токен або помилка приходять у #hash
  // Інші сторінки сайту (напр. car_noties) входять через цю сторінку: Google знає лише її адресу.
  // Вони кладуть у K.back свою адресу, і після входу ми повертаємо туди.
  function goBack() {
    var back = ls(K.back); ls(K.back, null);
    if (back && back.indexOf(location.origin + '/') === 0 && back.split('#')[0] !== location.href.split('#')[0]) { location.replace(back); return true; }
    return false;
  }
  function readReturn() {
    if (location.hash.indexOf('state=') < 0) return false;
    var p = new URLSearchParams(location.hash.slice(1));
    history.replaceState(null, '', location.pathname + location.search);
    if (p.get('state') !== ls(K.state)) return;
    ls(K.state, null);
    if (p.get('access_token')) {
      ls(K.tok, p.get('access_token'));
      ls(K.exp, String(Date.now() + (+p.get('expires_in') || 3600) * 1000));
      ls(K.linked, '1'); needLogin = false;
    } else {
      needLogin = true;   // напр. interaction_required: треба увійти вручну
    }
    return goBack();
  }
  // Тихий вхід лише якщо вже входив раніше, не частіше ніж раз на 2 хв і коли не відкрито жодного вікна
  function canAutoLogin() {
    return ls(K.linked) && !needLogin && Date.now() - +(ls(K.auto) || 0) > 120000 && navigator.onLine &&
           !document.querySelector('dialog[open]');
  }

  // ---------- Drive API ----------
  function call(url, opt) {
    var t = token();
    if (!t) return Promise.reject({ auth: true });
    opt = opt || {}; opt.headers = Object.assign({ Authorization: 'Bearer ' + t }, opt.headers || {});
    return fetch(url, opt).then(function (r) {
      if (r.status === 401) { ls(K.tok, null); throw { auth: true }; }
      if (!r.ok) return r.text().then(function (x) { throw new Error('Drive ' + r.status + ': ' + x.slice(0, 150)); });
      return r;
    });
  }
  function findFile() {
    var id = ls(K.id);
    if (id) return call(API + '/' + id + '?fields=id,trashed').then(function (r) { return r.json(); })
      .then(function (f) { if (f.trashed) throw 0; return f.id; })
      .catch(function (e) { if (e && e.auth) throw e; ls(K.id, null); return findFile(); });
    var q = encodeURIComponent("name='" + FILE_NAME + "' and trashed=false");
    return call(API + '?spaces=drive&orderBy=modifiedTime desc&fields=files(id)&q=' + q).then(function (r) { return r.json(); })
      .then(function (j) { var f = j.files && j.files[0]; if (f) ls(K.id, f.id); return f ? f.id : null; });
  }
  function readRemote(id) { return id ? call(API + '/' + id + '?alt=media').then(function (r) { return r.json(); }) : Promise.resolve(null); }
  function writeRemote(id, dump) {
    var body = JSON.stringify(dump);
    if (id) return call(UP + '/' + id + '?uploadType=media', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: body });
    var b = 'money' + Date.now(), meta = { name: FILE_NAME, mimeType: 'application/json' };
    var multi = '--' + b + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) +
                '\r\n--' + b + '\r\nContent-Type: application/json\r\n\r\n' + body + '\r\n--' + b + '--';
    return call(UP + '?uploadType=multipart&fields=id', { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body: multi })
      .then(function (r) { return r.json(); }).then(function (f) { ls(K.id, f.id); });
  }

  // ---------- синхронізація ----------
  // force: 'push' — записати цю версію, 'pull' — взяти з Drive (для розв'язання конфлікту)
  function sync(force) {
    if (busy) { again = true; return; }
    if (!navigator.onLine) { badge('офлайн'); return; }
    if (!token()) {
      if (canAutoLogin()) { badge('вхід…'); login(true); } else badge(ls(K.linked) ? 'Увійти' : 'Підключити');
      return;
    }
    busy = true; badge('…');
    var fid, local = window.MoneyApp.dump(), synced = ls(K.sync) || '';
    findFile().then(function (id) { fid = id; return readRemote(id); }).then(function (remote) {
      var ls_ = stamp(local), rs = stamp(remote);
      var localNew = !!local && ls_ > synced, remoteNew = !!remote && rs > synced;
      if (force === 'pull' || (remote && !local) || (remote && rs !== ls_ && remoteNew && !localNew)) {
        if (!remote) throw new Error('У Drive ще немає бази.');
        window.MoneyApp.load(remote, 'Дані з Google Drive · ' + when(rs));
        ls(K.sync, rs); return 'взято';
      }
      if (!local) return 'порожньо';
      if (remote && rs === ls_) { ls(K.sync, ls_); return 'ok'; }
      if (force !== 'push' && localNew && remoteNew) { conflict = true; return 'conflict'; }
      return writeRemote(fid, local).then(function () { ls(K.sync, ls_); window.MoneyApp.markSaved(); return 'записано'; });
    }).then(function (res) {
      if (res === 'conflict') {
        badge('⚠️ конфлікт');
        msg('Базу змінено і тут, і в Drive (напр., на іншому пристрої). Обери, яку версію залишити.');
        if (!document.querySelector('dialog[open]')) openDialog(true);
      } else {
        conflict = false; lastOk = hhmm(); badge('✓ ' + lastOk);
        if (force) msg(res === 'взято' ? 'Взято з Drive.' : 'Записано в Drive.', true);
      }
    }).catch(function (e) {
      if (e && e.auth) { busy = false; return sync(force); }
      badge('⚠️'); msg('Помилка Drive: ' + (e && e.message || e) + '. Спробую ще раз пізніше.');
    }).then(function () {
      busy = false;
      if (again) { again = false; sync(); }
    });
  }

  var wired = false;
  function openDialog(keepMsg) {
    if (!wired) {
      wired = true;
      $('dIn').addEventListener('click', function () { needLogin = false; login(false); });
      $('dPush').addEventListener('click', function () { sync('push'); });
      $('dPull').addEventListener('click', function () { sync('pull'); });
      $('dOut').addEventListener('click', function () {
        var t = ls(K.tok);
        if (t) fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(t), { method: 'POST' }).catch(function () {});
        [K.tok, K.exp, K.linked, K.id, K.sync].forEach(function (k) { ls(k, null); });
        badge('Підключити'); msg('Відключено від Google. Дані на телефоні лишились.', true); setButtons();
      });
      $('dDone').addEventListener('click', function () { $('dlgDrive').close(); });
    }
    if (!keepMsg) {
      msg(!token() ? (ls(K.linked) ? 'Сесія Google закінчилась: натисни «Увійти».' : 'Увійди в Google, щоб база зберігалась у Drive.')
          : (lastOk ? 'Синхронізовано о ' + lastOk + '.' : ''), !!lastOk);
    }
    setButtons();
    if (!$('dlgDrive').open) $('dlgDrive').showModal();
  }
  function setButtons() {
    var on = !!token();
    $('dIn').hidden = on; $('dPush').hidden = !on; $('dPull').hidden = !on; $('dOut').hidden = !ls(K.linked);
    $('dPush').classList.toggle('primary', on);
  }

  window.DriveSync = {
    enabled: function () { return !!cfg.GDRIVE_CLIENT_ID && /^https:$|^http:$/.test(location.protocol); },
    openDialog: function () { openDialog(false); },
    start: function () {
      if (readReturn()) return;
      sync();
      window.addEventListener('online', function () { sync(); });
      document.addEventListener('visibilitychange', function () { if (!document.hidden) sync(); });
    },
    // Викликається сторінкою після кожної зміни (додати/змінити/видалити операцію)
    changed: function () { clearTimeout(timer); timer = setTimeout(function () { sync(); }, 800); }
  };
})();
