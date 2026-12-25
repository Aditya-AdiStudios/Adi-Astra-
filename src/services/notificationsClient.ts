import { apiFetch } from "../config/api";
import {
  createDefaultNotificationPreferences,
  normalizeNotificationPreferences,
  sanitizeNotificationDeepLink,
  type NotificationCategory,
  type NotificationDevicePublic,
  type NotificationHistoryItem,
  type NotificationPermissionState,
  type NotificationPreferences,
  type ScheduledNotificationItem,
} from "../shared/notifications";
import { app, auth } from "./firebase";

const LOCAL_PREFS_KEY = (uid?: string) => `adi_notif_prefs_${uid || "guest"}`;
const LOCAL_DEVICE_TOKEN_KEY = (uid?: string) => `adi_notif_fcm_token_${uid || "guest"}`;
const LOCAL_DEVICE_ID_KEY = (uid?: string) => `adi_notif_device_id_${uid || "guest"}`;

export interface NotificationSystemStatus {
  fcmAdminInitialized: boolean;
  serviceAccountConfigured: boolean;
  vapidConfigured: boolean;
  vapidPublicKey: string;
  dedicatedTablesReady: boolean;
}

export interface IncomingPushPayload {
  notificationId?: string;
  category?: NotificationCategory | string;
  eventType?: string;
  title: string;
  body: string;
  deepLink: string;
  timestamp: number;
  foreground: boolean;
}

let cachedMessagingPromise: Promise<any | null> | null = null;
let foregroundListenerAttached = false;
let swMessageListenerAttached = false;

export function getBrowserNotificationPermissionState(): NotificationPermissionState {
  if (typeof window === "undefined" || !("Notification" in window) || !("serviceWorker" in navigator)) {
    return "unsupported";
  }
  const perm = Notification.permission;
  if (perm === "granted") return "enabled";
  if (perm === "denied") return "denied";
  return "default";
}

export function detectDeviceMetadata(): { platform: string; browser: string; deviceLabel: string } {
  if (typeof navigator === "undefined") {
    return { platform: "web", browser: "Browser", deviceLabel: "Web Browser" };
  }
  const ua = navigator.userAgent || "";
  let platform = "Desktop";
  if (/android/i.test(ua)) platform = "Android";
  else if (/iphone|ipad|ipod/i.test(ua)) platform = "iOS";
  else if (/mac os x|macintosh/i.test(ua)) platform = "macOS";
  else if (/windows/i.test(ua)) platform = "Windows";
  else if (/linux/i.test(ua)) platform = "Linux";

  let browser = "Browser";
  if (/edg\//i.test(ua)) browser = "Edge";
  else if (/opr\//i.test(ua) || /opera/i.test(ua)) browser = "Opera";
  else if (/firefox\//i.test(ua)) browser = "Firefox";
  else if (/chrome\//i.test(ua) && !/edg\//i.test(ua)) browser = "Chrome";
  else if (/safari\//i.test(ua) && !/chrome\//i.test(ua)) browser = "Safari";

  const isStandalone =
    typeof window !== "undefined" &&
    (window.matchMedia?.("(display-mode: standalone)").matches ||
      (window.navigator as any).standalone === true);

  return {
    platform,
    browser,
    deviceLabel: `${platform} • ${browser}${isStandalone ? " (App)" : ""}`,
  };
}

async function getFirebaseAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const user = auth.currentUser;
  if (!user || typeof user.getIdToken !== "function") {
    return headers;
  }
  try {
    const idToken = await user.getIdToken();
    if (idToken) headers["Authorization"] = `Bearer ${idToken}`;
  } catch {}
  return headers;
}

export async function getCurrentUserIdForNotifications(): Promise<string | null> {
  const user = auth.currentUser;
  if (user && !user.isAnonymous) return user.uid;
  return null;
}

export async function fetchNotificationConfig(): Promise<NotificationSystemStatus> {
  const envVapid = String(import.meta.env.VITE_FIREBASE_VAPID_KEY || "").trim();
  try {
    const res = await apiFetch("/api/notifications/config");
    if (res.ok) {
      const json = await res.json();
      return {
        fcmAdminInitialized: Boolean(json.fcmAdminInitialized),
        serviceAccountConfigured: Boolean(json.serviceAccountConfigured),
        vapidConfigured: Boolean(json.vapidConfigured || envVapid),
        vapidPublicKey: String(json.vapidPublicKey || envVapid || "").trim(),
        dedicatedTablesReady: Boolean(json.dedicatedTablesReady),
      };
    }
  } catch {}
  return {
    fcmAdminInitialized: false,
    serviceAccountConfigured: false,
    vapidConfigured: Boolean(envVapid),
    vapidPublicKey: envVapid,
    dedicatedTablesReady: false,
  };
}

async function getMessagingInstance(): Promise<any | null> {
  if (typeof window === "undefined") return null;
  if (!cachedMessagingPromise) {
    cachedMessagingPromise = (async () => {
      try {
        const mod = await import("firebase/messaging");
        const supported = await mod.isSupported().catch(() => false);
        if (!supported) return null;
        return mod.getMessaging(app);
      } catch {
        return null;
      }
    })();
  }
  return cachedMessagingPromise;
}

/**
 * Reuses the existing PWA Service Worker registration (`/sw.js`) instead of
 * registering a conflicting second service worker.
 */
async function getExistingServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    const active = regs.find((r) => r.active || r.waiting || r.installing);
    if (active) return active;
    // Wait briefly for vite-plugin-pwa's registerSW() in production
    const ready = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
    ]);
    return ready;
  } catch {
    return null;
  }
}

export function attachNotificationListeners(): void {
  if (typeof window === "undefined") return;

  if (!swMessageListenerAttached && "serviceWorker" in navigator) {
    swMessageListenerAttached = true;
    navigator.serviceWorker.addEventListener("message", (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "ADI_NOTIFICATION_CLICK") {
        window.dispatchEvent(
          new CustomEvent("adi-notification-navigate", {
            detail: {
              deepLink: sanitizeNotificationDeepLink(msg.deepLink),
              notificationId: msg.notificationId || "",
              category: msg.category || "",
            },
          })
        );
      } else if (msg.type === "ADI_PUSH_BACKGROUND_RECEIVED") {
        window.dispatchEvent(
          new CustomEvent("adi-notification-received", {
            detail: {
              notificationId: msg.notificationId,
              category: msg.category,
              title: msg.title || "Adi AI",
              body: msg.body || "",
              deepLink: sanitizeNotificationDeepLink(msg.deepLink),
              timestamp: Number(msg.timestamp || Date.now()),
              foreground: false,
            } satisfies IncomingPushPayload,
          })
        );
      } else if (msg.type === "ADI_PUSH_SUBSCRIPTION_CHANGED") {
        if (Notification.permission === "granted") {
          refreshFcmTokenIfPermitted().catch(() => {});
        }
      }
    });
  }

  if (!foregroundListenerAttached) {
    foregroundListenerAttached = true;
    getMessagingInstance()
      .then(async (messaging) => {
        if (!messaging) return;
        const { onMessage } = await import("firebase/messaging");
        onMessage(messaging, (payload: any) => {
          const notif = payload?.notification || {};
          const data = payload?.data || {};
          const detail: IncomingPushPayload = {
            notificationId: data.notificationId || "",
            category: data.category || "responses",
            eventType: data.eventType || "general",
            title: String(notif.title || data.title || "Adi AI"),
            body: String(notif.body || data.body || ""),
            deepLink: sanitizeNotificationDeepLink(data.deepLink || payload?.fcmOptions?.link || "/"),
            timestamp: Number(data.timestamp || Date.now()),
            foreground: true,
          };
          window.dispatchEvent(new CustomEvent("adi-notification-received", { detail }));
        });
      })
      .catch(() => {});
  }
}

export function loadLocalNotificationPreferences(uid?: string): NotificationPreferences {
  try {
    const raw = localStorage.getItem(LOCAL_PREFS_KEY(uid));
    if (raw) return normalizeNotificationPreferences(JSON.parse(raw));
  } catch {}
  return createDefaultNotificationPreferences();
}

export function saveLocalNotificationPreferences(prefs: NotificationPreferences, uid?: string): void {
  try {
    localStorage.setItem(LOCAL_PREFS_KEY(uid), JSON.stringify(prefs));
  } catch {}
}

export async function fetchNotificationPreferences(): Promise<{
  preferences: NotificationPreferences;
  systemStatus?: NotificationSystemStatus;
}> {
  const user = auth.currentUser;
  const local = loadLocalNotificationPreferences(user?.uid);
  if (!user || user.isAnonymous) {
    const status = await fetchNotificationConfig();
    return { preferences: local, systemStatus: status };
  }
  try {
    const headers = await getFirebaseAuthHeaders();
    const res = await apiFetch("/api/notifications/preferences", { headers });
    if (res.ok) {
      const json = await res.json();
      if (json.preferences) {
        const normalized = normalizeNotificationPreferences(json.preferences);
        saveLocalNotificationPreferences(normalized, user.uid);
        return { preferences: normalized, systemStatus: json.systemStatus };
      }
    }
  } catch {}
  return { preferences: local };
}

export async function saveNotificationPreferences(
  prefs: NotificationPreferences
): Promise<{ savedRemote: boolean; preferences: NotificationPreferences }> {
  const user = auth.currentUser;
  const normalized = normalizeNotificationPreferences({ ...prefs, updatedAt: Date.now() });
  saveLocalNotificationPreferences(normalized, user?.uid);
  if (!user || user.isAnonymous) {
    return { savedRemote: false, preferences: normalized };
  }
  try {
    const headers = await getFirebaseAuthHeaders();
    const res = await apiFetch("/api/notifications/preferences", {
      method: "PUT",
      headers,
      body: JSON.stringify({ preferences: normalized }),
    });
    if (res.ok) {
      const json = await res.json();
      const serverPrefs = normalizeNotificationPreferences(json.preferences || normalized);
      saveLocalNotificationPreferences(serverPrefs, user.uid);
      return { savedRemote: true, preferences: serverPrefs };
    }
  } catch {}
  return { savedRemote: false, preferences: normalized };
}

export interface EnablePushResult {
  ok: boolean;
  permissionState: NotificationPermissionState;
  device?: NotificationDevicePublic;
  tokenRegistered: boolean;
  message: string;
}

/**
 * Must ONLY be called from an explicit user click (never on page load).
 */
export async function enablePushNotifications(): Promise<EnablePushResult> {
  const currentState = getBrowserNotificationPermissionState();
  if (currentState === "unsupported") {
    return {
      ok: false,
      permissionState: "unsupported",
      tokenRegistered: false,
      message: "This browser does not support Web Push notifications.",
    };
  }

  let permission: NotificationPermission = Notification.permission;
  if (permission === "default") {
    try {
      permission = await Notification.requestPermission();
    } catch {
      return {
        ok: false,
        permissionState: getBrowserNotificationPermissionState(),
        tokenRegistered: false,
        message: "Permission prompt could not be opened in this browser.",
      };
    }
  }

  if (permission === "denied") {
    return {
      ok: false,
      permissionState: "denied",
      tokenRegistered: false,
      message: "Notifications are blocked in your browser settings.",
    };
  }

  if (permission !== "granted") {
    return {
      ok: false,
      permissionState: "default",
      tokenRegistered: false,
      message: "Notification permission was dismissed.",
    };
  }

  return await registerCurrentDeviceToken();
}

export async function registerCurrentDeviceToken(): Promise<EnablePushResult> {
  const user = auth.currentUser;
  if (!user || user.isAnonymous) {
    return {
      ok: true,
      permissionState: "enabled",
      tokenRegistered: false,
      message: "Browser permission enabled. Sign in to sync push notifications across your devices.",
    };
  }

  const config = await fetchNotificationConfig();
  if (!config.vapidPublicKey) {
    return {
      ok: true,
      permissionState: "enabled",
      tokenRegistered: false,
      message:
        "Browser permission granted. Add VITE_FIREBASE_VAPID_KEY (or FIREBASE_VAPID_PUBLIC_KEY) to enable FCM Web Push tokens.",
    };
  }

  const messaging = await getMessagingInstance();
  if (!messaging) {
    return {
      ok: false,
      permissionState: "unsupported",
      tokenRegistered: false,
      message: "Firebase Messaging is not supported in this browser context.",
    };
  }

  const swReg = await getExistingServiceWorkerRegistration();
  if (!swReg) {
    return {
      ok: true,
      permissionState: "enabled",
      tokenRegistered: false,
      message:
        "Browser permission enabled. Background push registration is available in the production HTTPS build.",
    };
  }

  try {
    const { getToken } = await import("firebase/messaging");
    const token = await getToken(messaging, {
      vapidKey: config.vapidPublicKey,
      serviceWorkerRegistration: swReg,
    });
    if (!token) {
      return {
        ok: false,
        permissionState: "enabled",
        tokenRegistered: false,
        message: "Could not obtain an FCM device token. Try again when online.",
      };
    }

    const meta = detectDeviceMetadata();
    const headers = await getFirebaseAuthHeaders();
    const res = await apiFetch("/api/notifications/devices", {
      method: "POST",
      headers,
      body: JSON.stringify({
        token,
        platform: meta.platform,
        browser: meta.browser,
        deviceLabel: meta.deviceLabel,
      }),
    });

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      return {
        ok: false,
        permissionState: "enabled",
        tokenRegistered: false,
        message: errJson.error || "Failed to save device token on server.",
      };
    }

    const json = await res.json();
    try {
      localStorage.setItem(LOCAL_DEVICE_TOKEN_KEY(user.uid), token);
      if (json.device?.id) localStorage.setItem(LOCAL_DEVICE_ID_KEY(user.uid), json.device.id);
    } catch {}

    attachNotificationListeners();
    return {
      ok: true,
      permissionState: "enabled",
      device: json.device,
      tokenRegistered: true,
      message: "Push notifications are enabled on this device.",
    };
  } catch (err: any) {
    return {
      ok: false,
      permissionState: "enabled",
      tokenRegistered: false,
      message: err?.message || "Failed to register FCM token.",
    };
  }
}

export async function refreshFcmTokenIfPermitted(): Promise<void> {
  if (typeof window === "undefined") return;
  if (getBrowserNotificationPermissionState() !== "enabled") return;
  const user = auth.currentUser;
  if (!user || user.isAnonymous) return;
  if (!navigator.onLine) return;
  await registerCurrentDeviceToken();
}

export function getStoredCurrentDeviceId(): string | null {
  try {
    return localStorage.getItem(LOCAL_DEVICE_ID_KEY(auth.currentUser?.uid));
  } catch {
    return null;
  }
}

export async function fetchRegisteredDevices(): Promise<NotificationDevicePublic[]> {
  const user = auth.currentUser;
  if (!user || user.isAnonymous) return [];
  try {
    const headers = await getFirebaseAuthHeaders();
    const res = await apiFetch("/api/notifications/devices", { headers });
    if (res.ok) {
      const json = await res.json();
      return Array.isArray(json.devices) ? json.devices : [];
    }
  } catch {}
  return [];
}

export async function removeRegisteredDevice(deviceId: string): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || user.isAnonymous) return false;
  try {
    const headers = await getFirebaseAuthHeaders();
    const res = await apiFetch(`/api/notifications/devices/${encodeURIComponent(deviceId)}`, {
      method: "DELETE",
      headers,
    });
    if (res.ok) {
      const currentId = getStoredCurrentDeviceId();
      if (currentId === deviceId) {
        try {
          localStorage.removeItem(LOCAL_DEVICE_ID_KEY(user.uid));
          localStorage.removeItem(LOCAL_DEVICE_TOKEN_KEY(user.uid));
        } catch {}
        const messaging = await getMessagingInstance();
        if (messaging) {
          const { deleteToken } = await import("firebase/messaging");
          await deleteToken(messaging).catch(() => {});
        }
      }
      return true;
    }
  } catch {}
  return false;
}

export async function fetchNotificationHistory(options?: {
  category?: NotificationCategory | "all";
  unreadOnly?: boolean;
  limit?: number;
}): Promise<{ items: NotificationHistoryItem[]; unreadCount: number }> {
  const user = auth.currentUser;
  if (!user || user.isAnonymous) return { items: [], unreadCount: 0 };
  const qs = new URLSearchParams();
  if (options?.category && options.category !== "all") qs.set("category", options.category);
  if (options?.unreadOnly) qs.set("unreadOnly", "true");
  if (options?.limit) qs.set("limit", String(options.limit));
  try {
    const headers = await getFirebaseAuthHeaders();
    const res = await apiFetch(`/api/notifications/history?${qs.toString()}`, { headers });
    if (res.ok) {
      const json = await res.json();
      return {
        items: Array.isArray(json.items) ? json.items : [],
        unreadCount: Number(json.unreadCount || 0),
      };
    }
  } catch {}
  return { items: [], unreadCount: 0 };
}

export async function markHistoryNotificationRead(id: string): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || user.isAnonymous) return false;
  try {
    const headers = await getFirebaseAuthHeaders();
    const res = await apiFetch(`/api/notifications/history/${encodeURIComponent(id)}/read`, {
      method: "POST",
      headers,
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function markAllHistoryNotificationsRead(): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || user.isAnonymous) return false;
  try {
    const headers = await getFirebaseAuthHeaders();
    const res = await apiFetch("/api/notifications/history/read-all", {
      method: "POST",
      headers,
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function deleteHistoryNotification(id: string): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || user.isAnonymous) return false;
  try {
    const headers = await getFirebaseAuthHeaders();
    const res = await apiFetch(`/api/notifications/history/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers,
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function clearAllHistoryNotifications(): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || user.isAnonymous) return false;
  try {
    const headers = await getFirebaseAuthHeaders();
    const res = await apiFetch("/api/notifications/history", {
      method: "DELETE",
      headers,
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchScheduledNotifications(): Promise<ScheduledNotificationItem[]> {
  const user = auth.currentUser;
  if (!user || user.isAnonymous) return [];
  try {
    const headers = await getFirebaseAuthHeaders();
    const res = await apiFetch("/api/notifications/scheduled", { headers });
    if (res.ok) {
      const json = await res.json();
      return Array.isArray(json.items) ? json.items : [];
    }
  } catch {}
  return [];
}

export async function sendTestPushNotification(): Promise<{
  ok: boolean;
  message: string;
  devicesTargeted?: number;
  pushSentCount?: number;
  fcmConfigured?: boolean;
}> {
  const user = auth.currentUser;
  if (!user || user.isAnonymous) {
    return {
      ok: false,
      message: "Sign in to send a test push notification from the server.",
    };
  }
  try {
    const headers = await getFirebaseAuthHeaders();
    const res = await apiFetch("/api/notifications/test", {
      method: "POST",
      headers,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, message: json.error || "Test notification failed." };
    }
    const r = json.result || {};
    window.dispatchEvent(new CustomEvent("adi-notification-refresh"));
    if (r.pushSentCount > 0) {
      return {
        ok: true,
        message: `Test push sent to ${r.pushSentCount} device${r.pushSentCount === 1 ? "" : "s"}.`,
        devicesTargeted: r.devicesTargeted,
        pushSentCount: r.pushSentCount,
        fcmConfigured: true,
      };
    }
    if (!r.fcmConfigured) {
      return {
        ok: true,
        message:
          "Saved in Notification Center. To deliver real background Web Push, set FIREBASE_SERVICE_ACCOUNT_KEY on the server.",
        devicesTargeted: r.devicesTargeted,
        pushSentCount: 0,
        fcmConfigured: false,
      };
    }
    if (r.devicesTargeted === 0) {
      return {
        ok: true,
        message:
          "Saved in Notification Center. Enable push notifications on this device to receive system alerts.",
        devicesTargeted: 0,
        pushSentCount: 0,
        fcmConfigured: true,
      };
    }
    return {
      ok: false,
      message: r.error || "Could not deliver test push to registered devices.",
      devicesTargeted: r.devicesTargeted,
      pushSentCount: 0,
      fcmConfigured: r.fcmConfigured,
    };
  } catch (err: any) {
    return { ok: false, message: err?.message || "Network error sending test push." };
  }
}

export async function emitClientNotificationEvent(params: {
  eventId: string;
  category: NotificationCategory;
  eventType: string;
  title: string;
  body: string;
  deepLink?: string;
  metadata?: Record<string, any>;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user || user.isAnonymous) return;
  try {
    const headers = await getFirebaseAuthHeaders();
    await apiFetch("/api/notifications/events", {
      method: "POST",
      headers,
      body: JSON.stringify(params),
    });
    window.dispatchEvent(new CustomEvent("adi-notification-refresh"));
  } catch {}
}
