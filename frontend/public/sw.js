// Service Worker lama dimatikan: tidak bisa cache respons Range (206) dan
// membuat video selalu di-stream. File ini hanya membersihkan dirinya sendiri.
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
      .then(() => self.registration.unregister()),
  );
});
