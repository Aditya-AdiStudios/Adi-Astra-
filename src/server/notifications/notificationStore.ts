import crypto from "crypto";
import {
  createDefaultNotificationPreferences,
  normalizeNotificationPreferences,
  type NotificationCategory,
  type NotificationDevicePublic,
  type NotificationHistoryItem,
  type NotificationPreferences,
  type NotificationStatus,
  type ScheduledNotificationItem,
} from "../../shared/notifications.js";
import {
  decryptAtRest,
  encryptAtRest,
  getSupabaseAdminClient,
  kvDelete,
  kvGet,
  kvListByPrefix,
  kvSet,
} from "../storage/persistentStore.js";

export interface StoredNotificationDevice extends NotificationDevicePublic {
  userId: string;
  tokenHash: string;
  tokenEncrypted: string;
  userAgent?: string;
}

export interface StoredNotificationHistory extends NotificationHistoryItem {
  userId: string;
}

export interface StoredScheduledNotification extends ScheduledNotificationItem {
  userId: string;
}

let notificationTablesCache: { ready: boolean; checkedAt: number } | null = null;

export async function areNotificationTablesReady(force = false): Promise<boolean> {
  if (!force && notificationTablesCache && Date.now() - notificationTablesCache.checkedAt < 60_000) {
    return notificationTablesCache.ready;
  }
  const sb = getSupabaseAdminClient();
  if (!sb) {
    notificationTablesCache = { ready: false, checkedAt: Date.now() };
    return false;
  }
  try {
    const { error } = await sb.from("notification_preferences").select("user_id").limit(1);
    const ready = !error;
    notificationTablesCache = { ready, checkedAt: Date.now() };
    return ready;
  } catch {
    notificationTablesCache = { ready: false, checkedAt: Date.now() };
    return false;
  }
}

export function hashDeviceToken(token: string): string {
  return crypto.createHash("sha256").update(String(token || "").trim()).digest("hex");
}

export function maskDeviceToken(token: string): string {
  const t = String(token || "").trim();
  if (t.length <= 12) return "••••";
  return `${t.slice(0, 6)}…${t.slice(-6)}`;
}

export function toPublicDevice(d: StoredNotificationDevice): NotificationDevicePublic {
  return {
    id: d.id,
    tokenPreview: d.tokenPreview,
    platform: d.platform,
    browser: d.browser,
    deviceLabel: d.deviceLabel,
    enabled: d.enabled,
    lastSeenAt: d.lastSeenAt,
    lastError: d.lastError ?? null,
    invalidCount: d.invalidCount,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
  };
}

export function decryptDeviceToken(device: StoredNotificationDevice): string {
  if (!device.tokenEncrypted) return "";
  try {
    return decryptAtRest(device.tokenEncrypted);
  } catch {
    return "";
  }
}

// ============================================================================
// PREFERENCES
// ============================================================================

export async function getUserNotificationPreferences(userId: string): Promise<NotificationPreferences> {
  const ready = await areNotificationTablesReady();
  const sb = getSupabaseAdminClient();
  if (sb && ready) {
    const { data, error } = await sb
      .from("notification_preferences")
      .select("*")
      .eq("user_id", userId)
      .maybeSingle();
    if (!error && data) {
      return normalizeNotificationPreferences({
        enabled: Boolean(data.enabled),
        dndEnabled: Boolean(data.dnd_enabled),
        quietHoursEnabled: Boolean(data.quiet_hours_enabled),
        quietHoursStart: String(data.quiet_hours_start || "22:00"),
        quietHoursEnd: String(data.quiet_hours_end || "07:00"),
        timezone: String(data.timezone || "UTC"),
        soundEnabled: Boolean(data.sound_enabled),
        vibrationEnabled: Boolean(data.vibration_enabled),
        categories: data.categories || {},
        updatedAt: data.updated_at ? new Date(data.updated_at).getTime() : Date.now(),
      });
    }
    return createDefaultNotificationPreferences("UTC");
  }

  const stored = await kvGet<NotificationPreferences>("notification_preferences", userId);
  return normalizeNotificationPreferences(stored, "UTC");
}

export async function saveUserNotificationPreferences(
  userId: string,
  incoming: Partial<NotificationPreferences>
): Promise<NotificationPreferences> {
  const current = await getUserNotificationPreferences(userId);
  const merged = normalizeNotificationPreferences(
    {
      ...current,
      ...incoming,
      categories: incoming.categories
        ? ({ ...current.categories, ...incoming.categories } as NotificationPreferences["categories"])
        : current.categories,
      updatedAt: Date.now(),
    },
    current.timezone
  );

  const ready = await areNotificationTablesReady();
  const sb = getSupabaseAdminClient();
  if (sb && ready) {
    const { error } = await sb.from("notification_preferences").upsert(
      {
        user_id: userId,
        enabled: merged.enabled,
        dnd_enabled: merged.dndEnabled,
        quiet_hours_enabled: merged.quietHoursEnabled,
        quiet_hours_start: merged.quietHoursStart,
        quiet_hours_end: merged.quietHoursEnd,
        timezone: merged.timezone,
        sound_enabled: merged.soundEnabled,
        vibration_enabled: merged.vibrationEnabled,
        categories: merged.categories,
        updated_at: new Date(merged.updatedAt).toISOString(),
      },
      { onConflict: "user_id" }
    );
    if (error) {
      throw new Error(`Failed to save notification preferences: ${error.message}`);
    }
    return merged;
  }

  await kvSet("notification_preferences", userId, merged);
  return merged;
}

// ============================================================================
// DEVICES
// ============================================================================

export async function upsertNotificationDevice(params: {
  userId: string;
  token: string;
  platform?: string;
  browser?: string;
  deviceLabel?: string;
  userAgent?: string;
}): Promise<NotificationDevicePublic> {
  const now = Date.now();
  const cleanToken = String(params.token || "").trim();
  const tokenHash = hashDeviceToken(cleanToken);
  const tokenPreview = maskDeviceToken(cleanToken);
  const tokenEncrypted = encryptAtRest(cleanToken);
  const id = `dev_${tokenHash.slice(0, 24)}`;

  const device: StoredNotificationDevice = {
    id,
    userId: params.userId,
    tokenHash,
    tokenEncrypted,
    tokenPreview,
    platform: String(params.platform || "web").slice(0, 64),
    browser: String(params.browser || "Browser").slice(0, 64),
    deviceLabel: String(params.deviceLabel || "Web Device").slice(0, 100),
    userAgent: String(params.userAgent || "").slice(0, 300),
    enabled: true,
    lastSeenAt: now,
    lastError: null,
    invalidCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  const ready = await areNotificationTablesReady();
  const sb = getSupabaseAdminClient();
  if (sb && ready) {
    const { data, error } = await sb
      .from("notification_devices")
      .upsert(
        {
          id: device.id,
          user_id: device.userId,
          token_hash: device.tokenHash,
          token_encrypted: device.tokenEncrypted,
          token_preview: device.tokenPreview,
          platform: device.platform,
          browser: device.browser,
          device_label: device.deviceLabel,
          user_agent: device.userAgent,
          enabled: true,
          last_seen_at: now,
          last_error: null,
          invalid_count: 0,
          updated_at: new Date(now).toISOString(),
        },
        { onConflict: "user_id,token_hash" }
      )
      .select("id, created_at")
      .maybeSingle();
    if (error) {
      throw new Error(`Failed to register device: ${error.message}`);
    }
    if (data?.id) device.id = data.id;
    if (data?.created_at) device.createdAt = new Date(data.created_at).getTime();
    return toPublicDevice(device);
  }

  const key = `${params.userId}:${tokenHash}`;
  const existing = await kvGet<StoredNotificationDevice>("notification_devices", key);
  if (existing) {
    device.id = existing.id;
    device.createdAt = existing.createdAt;
  }
  await kvSet("notification_devices", key, device);
  return toPublicDevice(device);
}

export async function listUserNotificationDevices(
  userId: string,
  includeDisabled = true
): Promise<StoredNotificationDevice[]> {
  const ready = await areNotificationTablesReady();
  const sb = getSupabaseAdminClient();
  if (sb && ready) {
    let q = sb
      .from("notification_devices")
      .select("*")
      .eq("user_id", userId)
      .order("last_seen_at", { ascending: false });
    if (!includeDisabled) q = q.eq("enabled", true);
    const { data, error } = await q.limit(50);
    if (error || !Array.isArray(data)) return [];
    return data.map((r: any) => ({
      id: r.id,
      userId: r.user_id,
      tokenHash: r.token_hash,
      tokenEncrypted: r.token_encrypted,
      tokenPreview: r.token_preview || "",
      platform: r.platform || "web",
      browser: r.browser || "Browser",
      deviceLabel: r.device_label || "Web Device",
      userAgent: r.user_agent || "",
      enabled: Boolean(r.enabled),
      lastSeenAt: Number(r.last_seen_at || 0),
      lastError: r.last_error || null,
      invalidCount: Number(r.invalid_count || 0),
      createdAt: r.created_at ? new Date(r.created_at).getTime() : Number(r.last_seen_at || 0),
      updatedAt: r.updated_at ? new Date(r.updated_at).getTime() : Number(r.last_seen_at || 0),
    }));
  }

  const items = await kvListByPrefix<StoredNotificationDevice>("notification_devices", `${userId}:`);
  return items
    .map((i) => i.value)
    .filter((d) => includeDisabled || d.enabled)
    .sort((a, b) => b.lastSeenAt - a.lastSeenAt);
}

export async function removeUserNotificationDevice(userId: string, deviceId: string): Promise<boolean> {
  const ready = await areNotificationTablesReady();
  const sb = getSupabaseAdminClient();
  if (sb && ready) {
    const { data, error } = await sb
      .from("notification_devices")
      .delete()
      .eq("id", deviceId)
      .eq("user_id", userId)
      .select("id");
    if (error) return false;
    return Array.isArray(data) && data.length > 0;
  }

  const items = await kvListByPrefix<StoredNotificationDevice>("notification_devices", `${userId}:`);
  const match = items.find((i) => i.value.id === deviceId);
  if (!match) return false;
  await kvDelete("notification_devices", match.key);
  return true;
}

export async function markDeviceDeliveryFailure(
  userId: string,
  device: StoredNotificationDevice,
  errorMsg: string,
  isPermanentInvalid: boolean
): Promise<void> {
  const now = Date.now();
  const nextInvalidCount = isPermanentInvalid ? device.invalidCount + 1 : device.invalidCount;
  const shouldDisable = isPermanentInvalid;
  const safeError = String(errorMsg || "Delivery failed").slice(0, 300);

  const ready = await areNotificationTablesReady();
  const sb = getSupabaseAdminClient();
  if (sb && ready) {
    if (isPermanentInvalid && nextInvalidCount >= 2) {
      await sb.from("notification_devices").delete().eq("id", device.id).eq("user_id", userId);
      return;
    }
    await sb
      .from("notification_devices")
      .update({
        enabled: !shouldDisable,
        last_error: safeError,
        invalid_count: nextInvalidCount,
        updated_at: new Date(now).toISOString(),
      })
      .eq("id", device.id)
      .eq("user_id", userId);
    return;
  }

  const key = `${userId}:${device.tokenHash}`;
  if (isPermanentInvalid && nextInvalidCount >= 2) {
    await kvDelete("notification_devices", key);
    return;
  }
  await kvSet("notification_devices", key, {
    ...device,
    enabled: !shouldDisable,
    lastError: safeError,
    invalidCount: nextInvalidCount,
    updatedAt: now,
  });
}

// ============================================================================
// HISTORY
// ============================================================================

export async function findHistoryByEventId(
  userId: string,
  eventId: string
): Promise<StoredNotificationHistory | null> {
  const ready = await areNotificationTablesReady();
  const sb = getSupabaseAdminClient();
  if (sb && ready) {
    const { data, error } = await sb
      .from("notification_history")
      .select("*")
      .eq("user_id", userId)
      .eq("event_id", eventId)
      .maybeSingle();
    if (error || !data) return null;
    return mapHistoryRow(data);
  }
  const items = await kvListByPrefix<StoredNotificationHistory>("notification_history", `${userId}:`);
  return items.find((i) => i.value.eventId === eventId)?.value || null;
}

function mapHistoryRow(r: any): StoredNotificationHistory {
  return {
    id: r.id,
    userId: r.user_id,
    eventId: r.event_id,
    category: r.category as NotificationCategory,
    eventType: r.event_type || "general",
    title: r.title,
    body: r.body || "",
    deepLink: r.deep_link || "/",
    icon: r.icon || "/astra-icon-192.png",
    status: r.status as NotificationStatus,
    readAt: r.read_at !== null && r.read_at !== undefined ? Number(r.read_at) : null,
    deliveryAttempts: Number(r.delivery_attempts || 0),
    deliveryError: r.delivery_error || null,
    metadata: r.metadata || {},
    expiresAt: r.expires_at !== null && r.expires_at !== undefined ? Number(r.expires_at) : null,
    createdAt: r.created_at ? new Date(r.created_at).getTime() : Date.now(),
    updatedAt: r.updated_at ? new Date(r.updated_at).getTime() : Date.now(),
  };
}

export async function upsertNotificationHistory(record: StoredNotificationHistory): Promise<void> {
  const ready = await areNotificationTablesReady();
  const sb = getSupabaseAdminClient();
  if (sb && ready) {
    await sb.from("notification_history").upsert(
      {
        id: record.id,
        user_id: record.userId,
        event_id: record.eventId,
        category: record.category,
        event_type: record.eventType,
        title: record.title,
        body: record.body,
        deep_link: record.deepLink,
        icon: record.icon,
        status: record.status,
        read_at: record.readAt,
        delivery_attempts: record.deliveryAttempts,
        delivery_error: record.deliveryError || null,
        metadata: record.metadata || {},
        expires_at: record.expiresAt ?? null,
        updated_at: new Date(record.updatedAt).toISOString(),
      },
      { onConflict: "user_id,event_id" }
    );
    return;
  }

  await kvSet("notification_history", `${record.userId}:${record.id}`, record);
}

export async function listUserNotificationHistory(
  userId: string,
  options?: { category?: NotificationCategory; unreadOnly?: boolean; limit?: number }
): Promise<{ items: NotificationHistoryItem[]; unreadCount: number }> {
  const limit = Math.min(Math.max(Number(options?.limit) || 60, 1), 200);
  const ready = await areNotificationTablesReady();
  const sb = getSupabaseAdminClient();
  if (sb && ready) {
    let q = sb
      .from("notification_history")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (options?.category) q = q.eq("category", options.category);
    if (options?.unreadOnly) q = q.is("read_at", null);

    const [{ data }, { count: unreadCount }] = await Promise.all([
      q,
      sb
        .from("notification_history")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .is("read_at", null),
    ]);

    const items = Array.isArray(data)
      ? data.map((r) => {
          const { userId: _u, ...pub } = mapHistoryRow(r);
          return pub;
        })
      : [];
    return { items, unreadCount: Number(unreadCount || 0) };
  }

  const all = (await kvListByPrefix<StoredNotificationHistory>("notification_history", `${userId}:`))
    .map((i) => i.value)
    .sort((a, b) => b.createdAt - a.createdAt);
  const unreadCount = all.filter((item) => item.readAt === null).length;
  const filtered = all
    .filter((item) => (!options?.category || item.category === options.category) && (!options?.unreadOnly || item.readAt === null))
    .slice(0, limit)
    .map(({ userId: _u, ...pub }) => pub);
  return { items: filtered, unreadCount };
}

export async function markNotificationRead(userId: string, notificationId: string): Promise<boolean> {
  const now = Date.now();
  const ready = await areNotificationTablesReady();
  const sb = getSupabaseAdminClient();
  if (sb && ready) {
    const { data, error } = await sb
      .from("notification_history")
      .update({ read_at: now, updated_at: new Date(now).toISOString() })
      .eq("id", notificationId)
      .eq("user_id", userId)
      .select("id");
    return !error && Array.isArray(data) && data.length > 0;
  }

  const key = `${userId}:${notificationId}`;
  const existing = await kvGet<StoredNotificationHistory>("notification_history", key);
  if (!existing || existing.userId !== userId) return false;
  await kvSet("notification_history", key, { ...existing, readAt: now, updatedAt: now });
  return true;
}

export async function markAllNotificationsRead(userId: string): Promise<number> {
  const now = Date.now();
  const ready = await areNotificationTablesReady();
  const sb = getSupabaseAdminClient();
  if (sb && ready) {
    const { data } = await sb
      .from("notification_history")
      .update({ read_at: now, updated_at: new Date(now).toISOString() })
      .eq("user_id", userId)
      .is("read_at", null)
      .select("id");
    return Array.isArray(data) ? data.length : 0;
  }

  const items = await kvListByPrefix<StoredNotificationHistory>("notification_history", `${userId}:`);
  let count = 0;
  for (const item of items) {
    if (item.value.readAt === null) {
      await kvSet("notification_history", item.key, { ...item.value, readAt: now, updatedAt: now });
      count++;
    }
  }
  return count;
}

export async function deleteNotificationHistoryItem(userId: string, notificationId: string): Promise<boolean> {
  const ready = await areNotificationTablesReady();
  const sb = getSupabaseAdminClient();
  if (sb && ready) {
    const { data, error } = await sb
      .from("notification_history")
      .delete()
      .eq("id", notificationId)
      .eq("user_id", userId)
      .select("id");
    return !error && Array.isArray(data) && data.length > 0;
  }

  const key = `${userId}:${notificationId}`;
  const existing = await kvGet<StoredNotificationHistory>("notification_history", key);
  if (!existing || existing.userId !== userId) return false;
  await kvDelete("notification_history", key);
  return true;
}

export async function clearUserNotificationHistory(userId: string): Promise<number> {
  const ready = await areNotificationTablesReady();
  const sb = getSupabaseAdminClient();
  if (sb && ready) {
    const { data } = await sb
      .from("notification_history")
      .delete()
      .eq("user_id", userId)
      .select("id");
    return Array.isArray(data) ? data.length : 0;
  }

  const items = await kvListByPrefix<StoredNotificationHistory>("notification_history", `${userId}:`);
  for (const item of items) {
    await kvDelete("notification_history", item.key);
  }
  return items.length;
}

// ============================================================================
// SCHEDULED NOTIFICATIONS
// ============================================================================

function mapScheduledRow(r: any): StoredScheduledNotification {
  return {
    id: r.id,
    userId: r.user_id,
    eventId: r.event_id,
    category: r.category as NotificationCategory,
    eventType: r.event_type || "reminder",
    title: r.title,
    body: r.body || "",
    deepLink: r.deep_link || "/",
    scheduledFor: Number(r.scheduled_for || 0),
    timezone: r.timezone || "UTC",
    status: r.status,
    retryCount: Number(r.retry_count || 0),
    maxRetries: Number(r.max_retries || 3),
    nextRetryAt: r.next_retry_at !== null && r.next_retry_at !== undefined ? Number(r.next_retry_at) : null,
    lastError: r.last_error || null,
    metadata: r.metadata || {},
    createdAt: r.created_at ? new Date(r.created_at).getTime() : Date.now(),
    updatedAt: r.updated_at ? new Date(r.updated_at).getTime() : Date.now(),
  };
}

export async function upsertScheduledNotification(item: StoredScheduledNotification): Promise<void> {
  const ready = await areNotificationTablesReady();
  const sb = getSupabaseAdminClient();
  if (sb && ready) {
    await sb.from("scheduled_notifications").upsert(
      {
        id: item.id,
        user_id: item.userId,
        event_id: item.eventId,
        category: item.category,
        event_type: item.eventType,
        title: item.title,
        body: item.body,
        deep_link: item.deepLink,
        scheduled_for: item.scheduledFor,
        timezone: item.timezone,
        status: item.status,
        retry_count: item.retryCount,
        max_retries: item.maxRetries,
        next_retry_at: item.nextRetryAt ?? null,
        last_error: item.lastError ?? null,
        metadata: item.metadata || {},
        updated_at: new Date(item.updatedAt).toISOString(),
      },
      { onConflict: "user_id,event_id" }
    );
    return;
  }

  await kvSet("scheduled_notifications", item.id, item);
}

export async function listUserScheduledNotifications(userId: string): Promise<ScheduledNotificationItem[]> {
  const ready = await areNotificationTablesReady();
  const sb = getSupabaseAdminClient();
  if (sb && ready) {
    const { data, error } = await sb
      .from("scheduled_notifications")
      .select("*")
      .eq("user_id", userId)
      .order("scheduled_for", { ascending: true })
      .limit(100);
    if (error || !Array.isArray(data)) return [];
    return data.map((r) => {
      const { userId: _u, ...pub } = mapScheduledRow(r);
      return pub;
    });
  }

  const all = await kvListByPrefix<StoredScheduledNotification>("scheduled_notifications", "");
  return all
    .map((i) => i.value)
    .filter((s) => s.userId === userId)
    .sort((a, b) => a.scheduledFor - b.scheduledFor)
    .map(({ userId: _u, ...pub }) => pub);
}

export async function listDueScheduledNotifications(nowMs = Date.now(), limit = 25): Promise<StoredScheduledNotification[]> {
  const ready = await areNotificationTablesReady();
  const sb = getSupabaseAdminClient();
  if (sb && ready) {
    const { data, error } = await sb
      .from("scheduled_notifications")
      .select("*")
      .eq("status", "scheduled")
      .lte("scheduled_for", nowMs)
      .order("scheduled_for", { ascending: true })
      .limit(limit);
    if (error || !Array.isArray(data)) return [];
    return data
      .map(mapScheduledRow)
      .filter((s) => !s.nextRetryAt || s.nextRetryAt <= nowMs);
  }

  const all = await kvListByPrefix<StoredScheduledNotification>("scheduled_notifications", "");
  return all
    .map((i) => i.value)
    .filter(
      (s) =>
        s.status === "scheduled" &&
        s.scheduledFor <= nowMs &&
        (!s.nextRetryAt || s.nextRetryAt <= nowMs)
    )
    .sort((a, b) => a.scheduledFor - b.scheduledFor)
    .slice(0, limit);
}

export async function deleteScheduledNotification(userId: string, id: string): Promise<boolean> {
  const ready = await areNotificationTablesReady();
  const sb = getSupabaseAdminClient();
  if (sb && ready) {
    const { data, error } = await sb
      .from("scheduled_notifications")
      .delete()
      .eq("id", id)
      .eq("user_id", userId)
      .select("id");
    return !error && Array.isArray(data) && data.length > 0;
  }

  const existing = await kvGet<StoredScheduledNotification>("scheduled_notifications", id);
  if (!existing || existing.userId !== userId) return false;
  await kvDelete("scheduled_notifications", id);
  return true;
}
