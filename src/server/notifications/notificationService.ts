import crypto from "crypto";
import {
  isInsideQuietHours,
  sanitizeNotificationDeepLink,
  type NotificationCategory,
  type NotificationStatus,
} from "../../shared/notifications.js";
import { getMessagingAdmin, hasServiceAccountKeyConfigured } from "../core/firebaseAdmin.js";
import {
  areNotificationTablesReady,
  decryptDeviceToken,
  findHistoryByEventId,
  getUserNotificationPreferences,
  listDueScheduledNotifications,
  listUserNotificationDevices,
  markDeviceDeliveryFailure,
  upsertNotificationHistory,
  upsertScheduledNotification,
  type StoredNotificationHistory,
  type StoredScheduledNotification,
} from "./notificationStore.js";

export interface DispatchNotificationInput {
  userId: string;
  eventId: string;
  category: NotificationCategory;
  eventType: string;
  title: string;
  body: string;
  deepLink?: string;
  icon?: string;
  metadata?: Record<string, any>;
  ttlSeconds?: number;
  forcePush?: boolean; // Used strictly by user-triggered Test Push
  respectQuietHours?: boolean;
}

export interface DispatchNotificationResult {
  deduplicated: boolean;
  historyId: string;
  status: NotificationStatus;
  devicesTargeted: number;
  pushSentCount: number;
  pushFailedCount: number;
  invalidTokensCleaned: number;
  suppressedReason?: string;
  fcmConfigured: boolean;
  error?: string;
}

const PERMANENT_INVALID_TOKEN_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "messaging/mismatched-credential",
]);

const TRANSIENT_RETRYABLE_CODES = new Set([
  "messaging/internal-error",
  "messaging/server-unavailable",
  "messaging/message-rate-exceeded",
  "messaging/device-message-rate-exceeded",
  "messaging/unknown-error",
]);

export function getPublicVapidKey(): string {
  return String(
    process.env.FIREBASE_VAPID_PUBLIC_KEY || process.env.VITE_FIREBASE_VAPID_KEY || ""
  ).trim();
}

export async function getNotificationSystemStatus() {
  const messaging = getMessagingAdmin();
  const hasServiceAccount = hasServiceAccountKeyConfigured();
  const vapidPublicKey = getPublicVapidKey();
  const tablesReady = await areNotificationTablesReady();
  return {
    fcmAdminInitialized: Boolean(messaging),
    serviceAccountConfigured: hasServiceAccount,
    vapidConfigured: Boolean(vapidPublicKey),
    vapidPublicKey,
    dedicatedTablesReady: tablesReady,
  };
}

function buildAbsoluteDeepLink(relativeLink: string): string {
  const safePath = sanitizeNotificationDeepLink(relativeLink);
  const appUrl = String(
    process.env.APP_URL ||
      (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "") ||
      "https://adi-ai-astra.vercel.app"
  )
    .trim()
    .replace(/\/+$/, "");
  return `${appUrl}${safePath}`;
}

export async function dispatchNotificationToUser(
  input: DispatchNotificationInput
): Promise<DispatchNotificationResult> {
  const userId = String(input.userId || "").trim();
  const eventId = String(input.eventId || "").trim();
  if (!userId || !eventId) {
    return {
      deduplicated: false,
      historyId: "",
      status: "failed",
      devicesTargeted: 0,
      pushSentCount: 0,
      pushFailedCount: 0,
      invalidTokensCleaned: 0,
      fcmConfigured: hasServiceAccountKeyConfigured(),
      error: "Missing userId or eventId",
    };
  }

  const now = Date.now();
  const ttlSec = Math.min(Math.max(Number(input.ttlSeconds) || 7 * 24 * 3600, 60), 30 * 24 * 3600);
  const expiresAt = now + ttlSec * 1000;
  const safeDeepLink = sanitizeNotificationDeepLink(input.deepLink || "/");
  const safeIcon = input.icon && input.icon.startsWith("/") ? input.icon : "/astra-icon-192.png";
  const safeTitle = String(input.title || "Adi AI").slice(0, 120);
  const safeBody = String(input.body || "").slice(0, 400);

  // 1. Deduplication check via unique (userId, eventId)
  const existing = await findHistoryByEventId(userId, eventId);
  if (existing) {
    return {
      deduplicated: true,
      historyId: existing.id,
      status: existing.status,
      devicesTargeted: 0,
      pushSentCount: 0,
      pushFailedCount: 0,
      invalidTokensCleaned: 0,
      fcmConfigured: hasServiceAccountKeyConfigured(),
    };
  }

  // 2. Load user preferences & evaluate master, category, event, DND, and quiet hours
  const prefs = await getUserNotificationPreferences(userId);
  const catPref = prefs.categories[input.category];
  let suppressedReason: string | undefined;

  if (!input.forcePush) {
    if (!prefs.enabled) {
      suppressedReason = "All notifications disabled by user.";
    } else if (prefs.dndEnabled) {
      suppressedReason = "Do Not Disturb is active.";
    } else if (catPref && !catPref.enabled) {
      suppressedReason = `Category '${input.category}' is disabled.`;
    } else if (
      catPref &&
      typeof catPref.events?.[input.eventType] === "boolean" &&
      !catPref.events[input.eventType]
    ) {
      suppressedReason = `Event '${input.eventType}' in '${input.category}' is disabled.`;
    } else if (input.respectQuietHours !== false && isInsideQuietHours(prefs, now)) {
      suppressedReason = `Suppressed during quiet hours (${prefs.quietHoursStart}–${prefs.quietHoursEnd} ${prefs.timezone}).`;
    }
  }

  const historyId = `ntf_${crypto.createHash("sha256").update(`${userId}:${eventId}`).digest("hex").slice(0, 24)}`;
  const historyRecord: StoredNotificationHistory = {
    id: historyId,
    userId,
    eventId,
    category: input.category,
    eventType: String(input.eventType || "general").slice(0, 64),
    title: safeTitle,
    body: safeBody,
    deepLink: safeDeepLink,
    icon: safeIcon,
    status: suppressedReason ? "suppressed" : "queued",
    readAt: null,
    deliveryAttempts: 0,
    deliveryError: suppressedReason || null,
    metadata: input.metadata || {},
    expiresAt,
    createdAt: now,
    updatedAt: now,
  };

  if (suppressedReason) {
    // Store in-app history only if user didn't completely turn off in-app for that category
    if (catPref?.inApp !== false && prefs.enabled) {
      await upsertNotificationHistory(historyRecord);
    }
    return {
      deduplicated: false,
      historyId,
      status: "suppressed",
      devicesTargeted: 0,
      pushSentCount: 0,
      pushFailedCount: 0,
      invalidTokensCleaned: 0,
      suppressedReason,
      fcmConfigured: hasServiceAccountKeyConfigured(),
    };
  }

  // Record history entry immediately so in-app Notification Center stays synced even if push fails
  await upsertNotificationHistory(historyRecord);

  // Skip Web Push if user disabled push specifically for this category
  if (!input.forcePush && catPref && !catPref.push) {
    historyRecord.status = "delivered";
    historyRecord.updatedAt = Date.now();
    await upsertNotificationHistory(historyRecord);
    return {
      deduplicated: false,
      historyId,
      status: "delivered",
      devicesTargeted: 0,
      pushSentCount: 0,
      pushFailedCount: 0,
      invalidTokensCleaned: 0,
      suppressedReason: "In-app only (push disabled for category).",
      fcmConfigured: hasServiceAccountKeyConfigured(),
    };
  }

  // 3. Deliver via FCM Web Push to all active devices
  const devices = await listUserNotificationDevices(userId, false);
  const messaging = getMessagingAdmin();
  const fcmReady = Boolean(messaging) && hasServiceAccountKeyConfigured();

  if (devices.length === 0) {
    historyRecord.status = "delivered";
    historyRecord.deliveryError = "Saved to Notification Center (no active push devices registered).";
    historyRecord.updatedAt = Date.now();
    await upsertNotificationHistory(historyRecord);
    return {
      deduplicated: false,
      historyId,
      status: "delivered",
      devicesTargeted: 0,
      pushSentCount: 0,
      pushFailedCount: 0,
      invalidTokensCleaned: 0,
      fcmConfigured: fcmReady,
    };
  }

  if (!messaging || !fcmReady) {
    historyRecord.status = "queued";
    historyRecord.deliveryError =
      "Saved in Notification Center; set FIREBASE_SERVICE_ACCOUNT_KEY on server for real Web Push delivery.";
    historyRecord.updatedAt = Date.now();
    await upsertNotificationHistory(historyRecord);
    return {
      deduplicated: false,
      historyId,
      status: "queued",
      devicesTargeted: devices.length,
      pushSentCount: 0,
      pushFailedCount: 0,
      invalidTokensCleaned: 0,
      fcmConfigured: false,
      error: historyRecord.deliveryError,
    };
  }

  const resolvedTokens = devices
    .map((device) => ({ device, token: decryptDeviceToken(device) }))
    .filter((entry) => entry.token.length > 0);

  if (resolvedTokens.length === 0) {
    historyRecord.status = "failed";
    historyRecord.deliveryError = "Stored device tokens could not be decrypted.";
    historyRecord.updatedAt = Date.now();
    await upsertNotificationHistory(historyRecord);
    return {
      deduplicated: false,
      historyId,
      status: "failed",
      devicesTargeted: 0,
      pushSentCount: 0,
      pushFailedCount: devices.length,
      invalidTokensCleaned: 0,
      fcmConfigured: true,
      error: historyRecord.deliveryError,
    };
  }

  const wantSound = prefs.soundEnabled && (catPref?.sound !== false);
  const wantVibration = prefs.vibrationEnabled && (catPref?.vibration !== false);
  const absoluteLink = buildAbsoluteDeepLink(safeDeepLink);

  let pushSentCount = 0;
  let pushFailedCount = 0;
  let invalidTokensCleaned = 0;
  let lastDeliveryError: string | null = null;
  let attempts = 0;

  const sendWithRetry = async (batchTokens: typeof resolvedTokens, attempt = 1): Promise<void> => {
    attempts = attempt;
    const response = await messaging.sendEachForMulticast({
      tokens: batchTokens.map((b) => b.token),
      notification: {
        title: safeTitle,
        body: safeBody,
      },
      data: {
        notificationId: historyId,
        eventId,
        category: input.category,
        eventType: input.eventType,
        title: safeTitle,
        body: safeBody,
        deepLink: safeDeepLink,
        icon: safeIcon,
        timestamp: String(now),
        silent: wantSound ? "false" : "true",
        vibrate: wantVibration ? "true" : "false",
      },
      webpush: {
        headers: {
          TTL: String(Math.min(ttlSec, 2419200)),
          Urgency: "high",
        },
        notification: {
          title: safeTitle,
          body: safeBody,
          icon: safeIcon,
          badge: "/astra-icon-192.png",
          tag: `${input.category}:${eventId}`,
          renotify: true,
          silent: !wantSound,
          vibrate: wantVibration ? [120, 60, 120] : [],
          timestamp: now,
          data: {
            notificationId: historyId,
            deepLink: safeDeepLink,
            category: input.category,
          },
        },
        fcmOptions: {
          link: absoluteLink,
        },
      },
    });

    const retryBatch: typeof resolvedTokens = [];
    for (let i = 0; i < response.responses.length; i++) {
      const resp = response.responses[i];
      const target = batchTokens[i];
      if (resp.success) {
        pushSentCount++;
        continue;
      }
      const errCode = String((resp.error as any)?.code || "");
      const errMsg = String((resp.error as any)?.message || "FCM delivery failed");
      lastDeliveryError = errCode ? `${errCode}: ${errMsg}` : errMsg;

      if (PERMANENT_INVALID_TOKEN_CODES.has(errCode)) {
        invalidTokensCleaned++;
        await markDeviceDeliveryFailure(userId, target.device, lastDeliveryError, true);
      } else if (TRANSIENT_RETRYABLE_CODES.has(errCode) && attempt < 3) {
        retryBatch.push(target);
      } else {
        pushFailedCount++;
        await markDeviceDeliveryFailure(userId, target.device, lastDeliveryError, false);
      }
    }

    if (retryBatch.length > 0 && attempt < 3) {
      await new Promise((resolve) => setTimeout(resolve, 250 * Math.pow(2, attempt - 1)));
      await sendWithRetry(retryBatch, attempt + 1);
    } else if (retryBatch.length > 0) {
      pushFailedCount += retryBatch.length;
    }
  };

  try {
    await sendWithRetry(resolvedTokens, 1);
  } catch (err: any) {
    pushFailedCount = resolvedTokens.length - pushSentCount;
    lastDeliveryError = String(err?.message || "Unexpected FCM multicast failure");
  }

  historyRecord.deliveryAttempts = attempts;
  historyRecord.status = pushSentCount > 0 ? "sent" : "failed";
  historyRecord.deliveryError = pushSentCount > 0 ? null : lastDeliveryError;
  historyRecord.updatedAt = Date.now();
  await upsertNotificationHistory(historyRecord);

  return {
    deduplicated: false,
    historyId,
    status: historyRecord.status,
    devicesTargeted: resolvedTokens.length,
    pushSentCount,
    pushFailedCount,
    invalidTokensCleaned,
    fcmConfigured: true,
    error: historyRecord.deliveryError || undefined,
  };
}

/**
 * Convenience helper for backend tasks (Codex, Automations, Library) to emit real events
 * without throwing or interrupting the caller's workflow.
 */
export function emitBackendNotificationSafe(input: DispatchNotificationInput): void {
  if (!input.userId || input.userId === "anonymous" || input.userId.startsWith("guest_")) {
    return;
  }
  dispatchNotificationToUser(input).catch((err) => {
    console.warn("[Notifications] Background dispatch skipped:", err?.message || err);
  });
}

export async function scheduleUserNotification(params: {
  userId: string;
  eventId?: string;
  category: NotificationCategory;
  eventType: string;
  title: string;
  body: string;
  deepLink?: string;
  scheduledFor: number;
  timezone?: string;
  metadata?: Record<string, any>;
}): Promise<StoredScheduledNotification> {
  const now = Date.now();
  const eventId =
    params.eventId || `sched_${crypto.randomBytes(8).toString("hex")}_${Math.floor(params.scheduledFor / 1000)}`;
  const id = `sch_${crypto.createHash("sha256").update(`${params.userId}:${eventId}`).digest("hex").slice(0, 24)}`;
  const item: StoredScheduledNotification = {
    id,
    userId: params.userId,
    eventId,
    category: params.category,
    eventType: params.eventType,
    title: String(params.title || "Adi AI Reminder").slice(0, 120),
    body: String(params.body || "").slice(0, 400),
    deepLink: sanitizeNotificationDeepLink(params.deepLink || "/"),
    scheduledFor: Number(params.scheduledFor),
    timezone: params.timezone || "UTC",
    status: "scheduled",
    retryCount: 0,
    maxRetries: 3,
    nextRetryAt: null,
    lastError: null,
    metadata: params.metadata || {},
    createdAt: now,
    updatedAt: now,
  };
  await upsertScheduledNotification(item);
  return item;
}

let isProcessingScheduled = false;

export async function processDueScheduledNotifications(): Promise<{
  checked: number;
  sent: number;
  failed: number;
}> {
  if (isProcessingScheduled) return { checked: 0, sent: 0, failed: 0 };
  isProcessingScheduled = true;
  let sent = 0;
  let failed = 0;
  let checked = 0;

  try {
    const due = await listDueScheduledNotifications(Date.now(), 25);
    checked = due.length;
    for (const item of due) {
      const now = Date.now();
      // Expire items older than 24h past scheduled time
      if (now - item.scheduledFor > 24 * 60 * 60 * 1000) {
        await upsertScheduledNotification({ ...item, status: "expired", updatedAt: now });
        continue;
      }

      const result = await dispatchNotificationToUser({
        userId: item.userId,
        eventId: item.eventId,
        category: item.category,
        eventType: item.eventType,
        title: item.title,
        body: item.body,
        deepLink: item.deepLink,
        metadata: item.metadata,
        respectQuietHours: true,
      });

      if (result.status === "sent" || result.status === "delivered" || result.status === "suppressed" || result.deduplicated) {
        await upsertScheduledNotification({
          ...item,
          status: "sent",
          lastError: null,
          updatedAt: Date.now(),
        });
        sent++;
      } else {
        const nextRetry = item.retryCount + 1;
        if (nextRetry >= item.maxRetries) {
          await upsertScheduledNotification({
            ...item,
            status: "failed",
            retryCount: nextRetry,
            lastError: result.error || "Max retries exceeded",
            updatedAt: Date.now(),
          });
          failed++;
        } else {
          const backoffMs = Math.min(60_000 * Math.pow(2, nextRetry), 30 * 60_000);
          await upsertScheduledNotification({
            ...item,
            retryCount: nextRetry,
            nextRetryAt: Date.now() + backoffMs,
            lastError: result.error || "Temporary failure; retrying",
            updatedAt: Date.now(),
          });
        }
      }
    }
  } finally {
    isProcessingScheduled = false;
  }

  return { checked, sent, failed };
}

let schedulerInterval: NodeJS.Timeout | null = null;

/**
 * Starts the lightweight durable reminder dispatcher on long-running Node hosts (server.ts).
 * Never relies on Vercel Hobby cron jobs.
 */
export function startNotificationScheduler(): void {
  if (schedulerInterval) return;
  schedulerInterval = setInterval(() => {
    processDueScheduledNotifications().catch(() => {});
  }, 60_000);
  if (typeof schedulerInterval.unref === "function") {
    schedulerInterval.unref();
  }
}
