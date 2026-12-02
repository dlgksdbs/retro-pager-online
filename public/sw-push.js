'use strict';

/* =============================================================================
   삐삐 Push 전용 서비스 워커
   -----------------------------------------------------------------------------
   중요: fetch 가로채기/캐싱을 절대 하지 않는다. (예전 캐시 불일치 사고 방지)
   오직 push 와 notificationclick 만 처리한다.
   ============================================================================= */

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { body: event.data ? event.data.text() : '새 삐삐가 왔어' };
  }
  const title = data.title || '삐삐';
  const body = data.body || data.text || data.digits || '새 메시지가 왔어';
  const options = {
    body: String(body).slice(0, 160),
    tag: data.tag || 'pager',
    renotify: true,
    icon: '/icon.svg',
    badge: '/icon.svg',
    vibrate: [70, 45, 70, 45, 70, 220, 70, 45, 70],
    data: { url: data.url || '/', ts: data.ts || Date.now() },
    actions: [{ action: 'open', title: '열기' }]
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ('focus' in c) {
          try {
            c.navigate(target);
          } catch (e) {
            /* ignore */
          }
          return c.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
      return null;
    })
  );
});
