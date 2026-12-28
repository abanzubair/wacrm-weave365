// Minimal Web Push Service Worker for Weave 365 CRM.
// Intentionally does NOT intercept fetch or cache HTML/JS chunks so deployments
// never suffer stale asset mismatches.

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  if (!event.data) return;

  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = { title: "Weave 365", body: event.data.text() };
  }

  const title = payload.title || "Weave 365";
  const url = payload.url || "/inbox";
  const options = {
    body: payload.body || "New WhatsApp message",
    icon: payload.icon || "/icons/icon-192.png",
    badge: payload.badge || "/icons/badge-96.png",
    tag: payload.tag || "weave365-message",
    renotify: true,
    data: { url },
  };

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clients) => {
        const target = new URL(url, self.location.origin);
        const targetConversation = target.searchParams.get("c");
        const alreadyViewing = clients.some((client) => {
          if (!client.focused) return false;
          try {
            const clientUrl = new URL(client.url);
            if (clientUrl.pathname.replace(/\/+$/, "") !== "/inbox") return false;
            return (
              Boolean(targetConversation) &&
              clientUrl.searchParams.get("c") === targetConversation
            );
          } catch {
            return false;
          }
        });
        if (alreadyViewing) return undefined;
        return self.registration.showNotification(title, options);
      }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || "/inbox";
  const absoluteUrl = new URL(targetUrl, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clients) => {
        for (const client of clients) {
          if (client.url.startsWith(self.location.origin) && "focus" in client) {
            return client
              .navigate(absoluteUrl)
              .catch(() => undefined)
              .then(() => client.focus());
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(absoluteUrl);
        }
        return undefined;
      }),
  );
});
