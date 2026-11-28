const offlinePage = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>RigTracker Pro · Offline</title>
<style>body{background:#05080d;color:#f3f7fc;font:16px system-ui,sans-serif;margin:0;padding:28px}
main{max-width:480px;margin:15vh auto}a{display:inline-block;padding:12px 20px;background:#164b84;border-radius:8px;color:#fff}</style></head>
<body><main><h1>You’re offline</h1><p>Reconnect to open your loads, messages, and settlements.</p>
<a href="./?app=driver">Try again</a></main></body></html>`;

self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.mode !== 'navigate') return;
  const scope = new URL(self.registration.scope);
  const url = new URL(request.url);
  if (url.origin !== scope.origin || ![scope.pathname, scope.pathname + 'index.html'].includes(url.pathname)) return;
  // Revalidate the page on launch so the installed app picks up new releases.
  event.respondWith(fetch(request, { cache: 'no-cache' }).catch(() => new Response(offlinePage, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
  })));
});

self.addEventListener('install',event => event.waitUntil(self.skipWaiting()));

self.addEventListener('push',event => {
  let kind;
  try { kind = event.data?.json()?.kind; } catch {}
  if (kind !== 'loads' && kind !== 'messages') return;
  const icon = new URL('icons/rigtracker-192.png',self.registration.scope).href;
  event.waitUntil(self.registration.showNotification('RigTracker Pro',{
    body:kind === 'loads' ? 'You have a new load assignment.' : 'You have a new fleet message.',
    icon,
    tag:'rigtracker-' + kind,
    data:{kind}
  }));
});

self.addEventListener('notificationclick',event => {
  event.notification.close();
  const kind = event.notification.data?.kind;
  if (kind !== 'loads' && kind !== 'messages') return;
  const url = new URL(self.registration.scope);
  url.searchParams.set('app','driver');
  url.searchParams.set('push',kind);
  event.waitUntil(self.clients.openWindow(url.href));
});
