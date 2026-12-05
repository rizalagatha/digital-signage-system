// Service Worker lama dimatikan: tidak bisa cache respons Range (206) dan
// membuat video tersendat. File ini hanya membersihkan dirinya sendiri.
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
      await self.clients.claim();
      const windows = await self.clients.matchAll({ type: "window" });
      windows.forEach((c) => c.navigate(c.url)); // muat ulang sekali, tanpa SW
      await self.registration.unregister();
    })(),
  );
});
