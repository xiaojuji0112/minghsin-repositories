self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
// 首頁與程式檔永遠先抓最新版，避免主畫面 App 卡在舊畫面、新功能按鈕不出現。
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;
  const fresh = e.request.mode === "navigate" || /\/(app\.js|style\.css|index\.html)$/.test(url.pathname);
  if (!fresh) return;
  e.respondWith(fetch(e.request.url, { cache: "no-store" }).catch(() => fetch(e.request)));
});
self.addEventListener("push", (e) => {
  let data = { title: "明新工務所", body: "" };
  try { data = { ...data, ...e.data.json() }; } catch (err) {}
  e.waitUntil(self.registration.showNotification(data.title, {
    body: data.body,
    icon: "icon-192.png",
    badge: "icon-192.png",
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) if ("focus" in c) return c.focus();
    return clients.openWindow("./");
  }));
});
