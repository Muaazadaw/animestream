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
  event.waitUntil(notify(m));
});

async function notify(m) {
  // Pictures and buttons are for Android and computers. iPhones show the text and the app's own icon.
  const art = "image" in Notification.prototype ? await artwork(m).catch(() => ({})) : {};
  const buttons = m.buttons || [];
  // Always shows something: a push that shows nothing makes Safari take the permission away.
  await self.registration.showNotification(m.title || "Mayoi", {
    body: m.body || "Something new is out",
    icon: art.icon || m.icon || "/icons/icon-192.png",
    image: art.image || m.image || undefined,
    badge: "/icons/badge-96.png",
    tag: m.tag,
    actions: buttons.map((b, i) => ({ action: String(i), title: b.title })),
    data: { url: m.url || "/", buttons: buttons.map((b) => b.url) },
  });
  // One after another: several can arrive at once, and each adds to the last number.
  counting = counting.then(countOne).catch(() => {});
  await counting;
}
let counting = Promise.resolve();

/** The red number on the app's icon. Opening Mayoi clears it (lib/push-client.ts), so nothing is counted while it's open. */
async function countOne() {
  if (!self.navigator.setAppBadge) return;
  const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  if (open.some((c) => c.visibilityState === "visible")) return;
  const cache = await caches.open(CACHE);
  const had = await cache.match("/__new");
  const n = (had ? Number(await had.text()) : 0) + 1;
  await cache.put("/__new", new Response(String(n)));
  await self.navigator.setAppBadge(n);
}

async function picture(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(String(res.status));
  return createImageBitmap(await res.blob());
}

/** Fills the box with the picture, cropping what sticks out; `top` is how much of the crop is taken off the top (0 to 1). */
function fill(ctx, pic, x, y, w, h, top) {
  const scale = Math.max(w / pic.width, h / pic.height);
  const [sw, sh] = [w / scale, h / scale];
  ctx.drawImage(pic, (pic.width - sw) / 2, (pic.height - sh) * top, sw, sh, x, y, w, h);
}

async function dataUrl(canvas) {
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.88 });
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** The notification's pictures: the cover as a square, and a wide card of the show's artwork with its logo on it. */
async function artwork(m) {
  const [wide, logo, cover] = await Promise.all([m.image, m.logo, m.icon].map((url) => (url ? picture(url).catch(() => null) : null)));
  const out = {};
  if (cover) {
    const square = new OffscreenCanvas(256, 256);
    fill(square.getContext("2d"), cover, 0, 0, 256, 256, 0.18);
    out.icon = await dataUrl(square);
  }
  if (!wide && !cover) return out;

  // Android shows it twice as wide as it is high.
  const [W, H] = [1200, 600];
  const card = new OffscreenCanvas(W, H);
  const ctx = card.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  if (wide) {
    fill(ctx, wide, 0, 0, W, H, 0.35);
  } else {
    // No wide artwork (most manga): the cover, in front of itself out of focus.
    ctx.filter = "blur(44px) saturate(1.25) brightness(0.62)";
    fill(ctx, cover, -90, -90, W + 180, H + 180, 0.3);
    ctx.filter = "none";
    const h = H - 72;
    const w = Math.min((h * cover.width) / cover.height, W * 0.6);
    const [x, y] = [(W - w) / 2, 36];
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
    ctx.shadowBlur = 48;
    ctx.shadowOffsetY = 18;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 18);
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.clip();
    fill(ctx, cover, x, y, w, h, 0.5);
    ctx.restore();
  }
  if (wide && logo) {
    // The logo's corner is darkened so a pale one can be read on bright artwork.
    const shade = ctx.createRadialGradient(0, H, 0, 0, H, W * 0.72);
    shade.addColorStop(0, "rgba(9, 8, 13, 0.88)");
    shade.addColorStop(0.45, "rgba(9, 8, 13, 0.5)");
    shade.addColorStop(1, "rgba(9, 8, 13, 0)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, W, H);
    const scale = Math.min((W * 0.44) / logo.width, (H * 0.36) / logo.height);
    const [w, h] = [logo.width * scale, logo.height * scale];
    ctx.shadowColor = "rgba(0, 0, 0, 0.6)";
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 4;
    ctx.drawImage(logo, 52, H - 48 - h, w, h);
  }
  out.image = await dataUrl(card);
  return out;
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { url, buttons = [] } = event.notification.data || {};
  // A tap on the notification itself has no action; a button's action is its place in the list.
  const to = new URL(buttons[event.action] || url || "/", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((open) => {
      const there = open.find((c) => c.url === to);
      return there ? there.focus() : self.clients.openWindow(to);
    }),
  );
});
