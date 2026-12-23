// Mayoi service worker: makes the site installable as an app, shows a
// friendly screen when there's no connection, and shows phone notifications
// (lib/push.ts sends them). Nothing else is cached, so pages, lists and video
// always come live from the network.

const CACHE = "mayoi-offline-v1";
const OFFLINE_URL = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll([OFFLINE_URL, "/icons/icon-192.png"])));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  // Only page loads get the offline fallback; everything else goes straight to the network.
  if (event.request.mode !== "navigate") return;
  event.respondWith(fetch(event.request).catch(() => caches.match(OFFLINE_URL)));
});

self.addEventListener("push", (event) => {
  let m = {};
  try {
    m = event.data.json();
  } catch {}
  // Always shows something: a push that shows nothing makes Safari take the permission away.
  event.waitUntil(
    self.registration.showNotification(m.title || "Mayoi", {
      body: m.body || "Something new is out",
      icon: m.icon || "/icons/icon-192.png",
      tag: m.tag,
      data: { url: m.url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((open) => {
      const there = open.find((c) => c.url === url);
      return there ? there.focus() : self.clients.openWindow(url);
    }),
  );
});
