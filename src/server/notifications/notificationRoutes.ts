import { Router } from "express";
import {
  isValidNotificationCategory,
  normalizeNotificationPreferences,
  sanitizeNotificationDeepLink,
  type NotificationCategory,
} from "../../shared/notifications.js";
import {
  dispatchNotificationToUser,
  getNotificationSystemStatus,
  processDueScheduledNotifications,
  scheduleUserNotification,
} from "./notificationService.js";
import {
  clearUserNotificationHistory,
  deleteNotificationHistoryItem,
  deleteScheduledNotification,
  getUserNotificationPreferences,
  listUserNotificationDevices,
  listUserNotificationHistory,
  listUserScheduledNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  removeUserNotificationDevice,
  saveUserNotificationPreferences,
  toPublicDevice,
  upsertNotificationDevice,
} from "./notificationStore.js";

export function createNotificationRoutes(options: { authAdmin: any }): Router {
  const router = Router();
  const { authAdmin } = options;

  const verifyFirebaseUser = async (req: any, res: any, next: any) => {
    try {
      const authHeader = String(req.headers.authorization || "");
      if (!authHeader.startsWith("Bearer ")) {
        return res.status(401).json({
          error: "Unauthorized: Missing Authorization Bearer Firebase ID token.",
        });
      }
      const token = authHeader.slice(7).trim();
      if (!token || token === "null" || token === "undefined" || token === "local-token") {
        return res.status(401).json({
          error: "Unauthorized: Valid Firebase ID token is required.",
        });
      }
      if (!authAdmin || typeof authAdmin.verifyIdToken !== "function") {
        return res.status(503).json({
          error: "Firebase Auth verification is not available on this server.",
        });
      }
      const decoded = await authAdmin.verifyIdToken(token);
      if (!decoded?.uid) {
        return res.status(401).json({ error: "Unauthorized: Invalid token UID." });
      }
      req.verifiedUserId = String(decoded.uid);
      req.verifiedUserEmail = decoded.email ? String(decoded.email) : "";
      return next();
    } catch (err: any) {
      return res.status(401).json({
        error: "Unauthorized: Firebase ID token verification failed.",
        details: err?.message || "Invalid token",
      });
    }
  };

  // Public non-secret client configuration (VAPID public key + capability status)
  router.get("/api/notifications/config", async (_req, res) => {
    try {
      const status = await getNotificationSystemStatus();
      return res.json({ success: true, ...status });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to load notification config" });
    }
  });

  // Preferences
  router.get("/api/notifications/preferences", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const preferences = await getUserNotificationPreferences(req.verifiedUserId);
      const status = await getNotificationSystemStatus();
      return res.json({ success: true, preferences, systemStatus: status });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to load preferences" });
    }
  });

  router.put("/api/notifications/preferences", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const incoming = req.body?.preferences || req.body || {};
      const normalized = normalizeNotificationPreferences(incoming);
      const saved = await saveUserNotificationPreferences(req.verifiedUserId, normalized);
      return res.json({ success: true, preferences: saved });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to save preferences" });
    }
  });

  // Devices (FCM token registration & management)
  router.get("/api/notifications/devices", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const devices = await listUserNotificationDevices(req.verifiedUserId, true);
      return res.json({ success: true, devices: devices.map(toPublicDevice) });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to list devices" });
    }
  });

  router.post("/api/notifications/devices", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const token = String(req.body?.token || "").trim();
      if (!token || token.length < 20 || token.length > 4096) {
        return res.status(400).json({ error: "Invalid FCM registration token." });
      }
      const device = await upsertNotificationDevice({
        userId: req.verifiedUserId,
        token,
        platform: req.body?.platform,
        browser: req.body?.browser,
        deviceLabel: req.body?.deviceLabel,
        userAgent: req.headers["user-agent"],
      });
      return res.json({ success: true, device });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to register device" });
    }
  });

  router.delete("/api/notifications/devices/:deviceId", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const deviceId = String(req.params.deviceId || "").trim();
      if (!deviceId) return res.status(400).json({ error: "Missing deviceId." });
      const removed = await removeUserNotificationDevice(req.verifiedUserId, deviceId);
      if (!removed) return res.status(404).json({ error: "Device not found." });
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to remove device" });
    }
  });

  // Notification History & Unread Sync
  router.get("/api/notifications/history", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      // Opportunistically process any due reminders without requiring Vercel cron
      processDueScheduledNotifications().catch(() => {});

      const rawCategory = String(req.query.category || "").trim();
      const category = rawCategory && isValidNotificationCategory(rawCategory)
        ? (rawCategory as NotificationCategory)
        : undefined;
      const unreadOnly = String(req.query.unreadOnly || "") === "true";
      const limit = Number(req.query.limit) || 60;

      const result = await listUserNotificationHistory(req.verifiedUserId, {
        category,
        unreadOnly,
        limit,
      });
      return res.json({ success: true, ...result });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to load history" });
    }
  });

  router.post("/api/notifications/history/:id/read", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const id = String(req.params.id || "").trim();
      const ok = await markNotificationRead(req.verifiedUserId, id);
      if (!ok) return res.status(404).json({ error: "Notification not found." });
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to mark read" });
    }
  });

  router.post("/api/notifications/history/read-all", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const updated = await markAllNotificationsRead(req.verifiedUserId);
      return res.json({ success: true, updated });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to mark all read" });
    }
  });

  router.delete("/api/notifications/history/:id", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const id = String(req.params.id || "").trim();
      const ok = await deleteNotificationHistoryItem(req.verifiedUserId, id);
      if (!ok) return res.status(404).json({ error: "Notification not found." });
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to delete notification" });
    }
  });

  router.delete("/api/notifications/history", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const deleted = await clearUserNotificationHistory(req.verifiedUserId);
      return res.json({ success: true, deleted });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to clear history" });
    }
  });

  // Scheduled Reminders / Notifications
  router.get("/api/notifications/scheduled", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const items = await listUserScheduledNotifications(req.verifiedUserId);
      return res.json({ success: true, items });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to load scheduled notifications" });
    }
  });

  router.post("/api/notifications/scheduled", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const category = req.body?.category;
      if (!isValidNotificationCategory(category)) {
        return res.status(400).json({ error: "Invalid notification category." });
      }
      const scheduledFor = Number(req.body?.scheduledFor);
      if (!Number.isFinite(scheduledFor) || scheduledFor < Date.now() - 60_000) {
        return res.status(400).json({ error: "scheduledFor must be a valid future timestamp." });
      }
      const title = String(req.body?.title || "").trim();
      const body = String(req.body?.body || "").trim();
      if (!title) {
        return res.status(400).json({ error: "Notification title is required." });
      }
      const item = await scheduleUserNotification({
        userId: req.verifiedUserId,
        eventId: req.body?.eventId ? String(req.body.eventId).slice(0, 128) : undefined,
        category,
        eventType: String(req.body?.eventType || "scheduled_reminder").slice(0, 64),
        title,
        body,
        deepLink: sanitizeNotificationDeepLink(req.body?.deepLink || "/"),
        scheduledFor,
        timezone: String(req.body?.timezone || "UTC").slice(0, 64),
        metadata: req.body?.metadata && typeof req.body.metadata === "object" ? req.body.metadata : {},
      });
      const { userId: _u, ...pub } = item;
      return res.json({ success: true, item: pub });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to schedule notification" });
    }
  });

  router.delete("/api/notifications/scheduled/:id", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const id = String(req.params.id || "").trim();
      const removed = await deleteScheduledNotification(req.verifiedUserId, id);
      if (!removed) return res.status(404).json({ error: "Scheduled notification not found." });
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to delete scheduled notification" });
    }
  });

  // Real Backend Test Push Notification
  router.post("/api/notifications/test", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const eventId = `test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const result = await dispatchNotificationToUser({
        userId: req.verifiedUserId,
        eventId,
        category: "responses",
        eventType: "response_ready",
        title: "Adi AI",
        body: "Push notifications are active and connected on this device.",
        deepLink: "/?notification=settings",
        forcePush: true,
        respectQuietHours: false,
        metadata: { isTest: true },
      });
      return res.json({ success: result.status !== "failed", result });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to send test notification" });
    }
  });

  // Verified user-scoped real event trigger (e.g., AI response finished while tab is away, group mention)
  router.post("/api/notifications/events", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const category = req.body?.category;
      if (!isValidNotificationCategory(category)) {
        return res.status(400).json({ error: "Invalid notification category." });
      }
      const eventId = String(req.body?.eventId || "").trim();
      const title = String(req.body?.title || "").trim();
      const body = String(req.body?.body || "").trim();
      if (!eventId || eventId.length > 128 || !title) {
        return res.status(400).json({ error: "eventId and title are required." });
      }
      const result = await dispatchNotificationToUser({
        userId: req.verifiedUserId,
        eventId,
        category,
        eventType: String(req.body?.eventType || "general").slice(0, 64),
        title,
        body,
        deepLink: sanitizeNotificationDeepLink(req.body?.deepLink || "/"),
        metadata: req.body?.metadata && typeof req.body.metadata === "object" ? req.body.metadata : {},
      });
      return res.json({ success: true, result });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to dispatch notification event" });
    }
  });

  return router;
}
