// Офлайн-режим: сторінка і її файли кешуються на телефоні.
// Після зміни будь-якого файлу збільш VERSION і число ?v= біля скриптів в index.html та car_noties/index.html.
// Без ?v= браузер до 10 хвилин бере старі скрипти до нової сторінки, і вона ламається.
var VERSION = 'money-v15';
var FILES = ['./', 'index.html', 'config.js', 'merge.js', 'debts.js', 'trips.js', 'drive-sync.js', 'manifest.webmanifest',
             'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
             'car_noties/', 'car_noties/index.html'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) { return c.addAll(FILES.map(function (f) { return new Request(f, { cache: 'reload' }); })); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== VERSION; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
// Свої файли: спершу мережа (щоб бачити оновлення), без мережі — кеш. Google і Drive не кешуємо.
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  // no-cache: щоразу питаємо сервер, чи файл не змінився, а не віримо кешу браузера
  e.respondWith(fetch(req, { cache: 'no-cache' }).then(function (r) {
    if (r.ok) { var copy = r.clone(); caches.open(VERSION).then(function (c) { c.put(req, copy); }); }
    return r;
  }).catch(function () {
    return caches.match(req, { ignoreSearch: true }).then(function (r) { return r || caches.match('index.html'); });
  }));
});
