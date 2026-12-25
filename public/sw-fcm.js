/* Adi AI — FCM Web Push Extension loaded inside the single PWA Service Worker via importScripts */
/* Avoids creating duplicate service worker registrations or external CDN dependencies. */

(function () {
  function sanitizeDeepLink(raw) {
    if (typeof raw !== "string") return "/";
    const trimmed = raw.trim();
    if (!trimmed) return "/";
    if (/^(javascript|data|vbscript|file):/i.test(trimmed)) return "/";
    if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
      return trimmed.slice(0, 512);
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.origin === self.location.origin) {
        return parsed.pathname + parsed.search + parsed.hash;
      }
    } catch {}
    return "/";
  }

  self.addEventListener("push", function (event) {
    if (!event.data) return;

    let payload = {};
    try {
      payload = event.data.json() || {};
    } catch {
      try {
        payload = { notification: { title: "Adi AI", body: event.data.text() } };
      } catch {
        return;
      }
    }

    const notif = payload.notification || {};
    const data = payload.data || {};
    const fcmOptions = (payload.fcmOptions || (payload.webpush && payload.webpush.fcmOptions)) || {};

    const title = String(notif.title || data.title || "Adi AI");
    const body = String(notif.body || data.body || "You have a new update from Adi AI.");
    const icon = String(notif.icon || data.icon || "/astra-icon-192.png");
    const badge = String(notif.badge || "/astra-icon-192.png");
    const deepLink = sanitizeDeepLink(data.deepLink || fcmOptions.link || "/");
    const tag = String(notif.tag || (data.category ? data.category + ":" + (data.eventId || data.notificationId || "adi") : "adi-ai-push"));
    const silent = notif.silent === true || data.silent === "true";
    const vibrateEnabled = data.vibrate !== "false";
    const timestamp = Number(data.timestamp || notif.timestamp || Date.now());

    const options = {
      body,
      icon,
      badge,
      tag,
      renotify: true,
      silent,
      timestamp,
      data: {
        notificationId: data.notificationId || "",
        eventId: data.eventId || "",
        category: data.category || "responses",
        eventType: data.eventType || "general",
        deepLink,
        timestamp,
      },
    };

    if (!silent && vibrateEnabled) {
      options.vibrate = [120, 60, 120];
    }

    event.waitUntil(
      Promise.all([
        self.registration.showNotification(title, options),
        // Notify any open clients so the Notification Center badge refreshes immediately
        self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (clientList) {
          for (let i = 0; i < clientList.length; i++) {
            try {
              clientList[i].postMessage({
                type: "ADI_PUSH_BACKGROUND_RECEIVED",
                notificationId: data.notificationId || "",
                category: data.category || "responses",
                title,
                body,
                deepLink,
                timestamp,
              });
            } catch {}
          }
        }),
      ])
    );
  });

  self.addEventListener("notificationclick", function (event) {
    event.notification.close();
    const data = event.notification.data || {};
    const deepLink = sanitizeDeepLink(data.deepLink || "/");
    const targetUrl = new URL(deepLink, self.location.origin).href;

    event.waitUntil(
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (clientList) {
        // Focus an existing Adi AI tab/window and route cleanly inside the SPA
        for (let i = 0; i < clientList.length; i++) {
          const client = clientList[i];
          if (client.url && client.url.startsWith(self.location.origin) && "focus" in client) {
            return client.focus().then(function (focused) {
              try {
                focused.postMessage({
                  type: "ADI_NOTIFICATION_CLICK",
                  deepLink,
                  notificationId: data.notificationId || "",
                  category: data.category || "",
                  eventType: data.eventType || "",
                });
              } catch {}
              return focused;
            });
          }
        }
        // Otherwise open a fresh window at the deep link
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
    );
  });

  self.addEventListener("pushsubscriptionchange", function (event) {
    event.waitUntil(
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (clientList) {
        for (let i = 0; i < clientList.length; i++) {
          try {
            clientList[i].postMessage({
              type: "ADI_PUSH_SUBSCRIPTION_CHANGED",
            });
          } catch {}
        }
      })
    );
  });
})();
