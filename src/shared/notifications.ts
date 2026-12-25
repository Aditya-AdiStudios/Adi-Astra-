export type NotificationCategory =
  | "codex"
  | "group_chats"
  | "health"
  | "library"
  | "marketing"
  | "personalized_tips"
  | "projects"
  | "responses"
  | "tasks"
  | "usage";

export interface NotificationSubEventDefinition {
  key: string;
  label: string;
  description: string;
  defaultEnabled: boolean;
}

export interface NotificationCategoryDefinition {
  id: NotificationCategory;
  label: string;
  description: string;
  defaultEnabled: boolean;
  defaultPush: boolean;
  defaultInApp: boolean;
  defaultSound: boolean;
  defaultVibration: boolean;
  subEvents: NotificationSubEventDefinition[];
}

export const NOTIFICATION_CATEGORIES: NotificationCategoryDefinition[] = [
  {
    id: "codex",
    label: "Codex",
    description: "Get notified when coding tasks, builds, or background edits finish or fail.",
    defaultEnabled: true,
    defaultPush: true,
    defaultInApp: true,
    defaultSound: true,
    defaultVibration: true,
    subEvents: [
      {
        key: "task_completed",
        label: "Coding task completed",
        description: "When an autonomous Codex task finishes running.",
        defaultEnabled: true,
      },
      {
        key: "code_generation_completed",
        label: "Code generation completed",
        description: "When large multi-file generation finishes.",
        defaultEnabled: true,
      },
      {
        key: "operation_failed",
        label: "Background operation failed",
        description: "When a Codex build or background run encounters an error.",
        defaultEnabled: true,
      },
    ],
  },
  {
    id: "group_chats",
    label: "Group chats",
    description: "Stay updated on new study group messages, mentions, and invitations.",
    defaultEnabled: true,
    defaultPush: true,
    defaultInApp: true,
    defaultSound: true,
    defaultVibration: true,
    subEvents: [
      {
        key: "new_message",
        label: "New group message",
        description: "When someone posts in a group you joined.",
        defaultEnabled: true,
      },
      {
        key: "user_mentioned",
        label: "User mentioned",
        description: "When someone @mentions you in a group chat.",
        defaultEnabled: true,
      },
      {
        key: "group_invitation",
        label: "New group invitation",
        description: "When you are invited to join a collaborative group.",
        defaultEnabled: true,
      },
    ],
  },
  {
    id: "health",
    label: "Health",
    description: "Receive scheduled wellness check-ins and reminders you configure.",
    defaultEnabled: true,
    defaultPush: true,
    defaultInApp: true,
    defaultSound: true,
    defaultVibration: false,
    subEvents: [
      {
        key: "scheduled_reminder",
        label: "Scheduled reminders",
        description: "Recurring wellness or break reminders you scheduled.",
        defaultEnabled: true,
      },
      {
        key: "custom_reminder",
        label: "User-configured reminders",
        description: "Custom reminders created inside Adi AI.",
        defaultEnabled: true,
      },
    ],
  },
  {
    id: "library",
    label: "Library",
    description: "Know when file uploads, processing, or generated documents are ready.",
    defaultEnabled: true,
    defaultPush: true,
    defaultInApp: true,
    defaultSound: false,
    defaultVibration: true,
    subEvents: [
      {
        key: "upload_completed",
        label: "File upload completed",
        description: "When a large file upload finishes saving.",
        defaultEnabled: false,
      },
      {
        key: "processing_completed",
        label: "File processing completed",
        description: "When document extraction or indexing is complete.",
        defaultEnabled: true,
      },
      {
        key: "document_generated",
        label: "Document generation completed",
        description: "When PDF, Word, Excel, or exported artifacts are ready.",
        defaultEnabled: true,
      },
    ],
  },
  {
    id: "marketing",
    label: "Marketing",
    description: "Official Adi AI announcements, major releases, and product updates.",
    defaultEnabled: false,
    defaultPush: false,
    defaultInApp: true,
    defaultSound: false,
    defaultVibration: false,
    subEvents: [
      {
        key: "announcements",
        label: "Official announcements",
        description: "Important news from Adi Studios.",
        defaultEnabled: false,
      },
      {
        key: "new_features",
        label: "New feature releases",
        description: "Major capability launches and updates.",
        defaultEnabled: false,
      },
      {
        key: "product_updates",
        label: "Product updates",
        description: "Release notes and platform improvements.",
        defaultEnabled: false,
      },
    ],
  },
  {
    id: "personalized_tips",
    label: "Personalized tips",
    description: "Helpful AI workflow tips and recommendations tailored to how you use Adi AI.",
    defaultEnabled: false,
    defaultPush: false,
    defaultInApp: true,
    defaultSound: false,
    defaultVibration: false,
    subEvents: [
      {
        key: "ai_suggestions",
        label: "Useful AI suggestions",
        description: "Contextual shortcuts to get better results.",
        defaultEnabled: false,
      },
      {
        key: "feature_recommendations",
        label: "New feature recommendations",
        description: "Tools matched to your workspace activity.",
        defaultEnabled: false,
      },
    ],
  },
  {
    id: "projects",
    label: "Projects",
    description: "Updates about project activity, completed milestones, and key changes.",
    defaultEnabled: true,
    defaultPush: true,
    defaultInApp: true,
    defaultSound: false,
    defaultVibration: true,
    subEvents: [
      {
        key: "project_activity",
        label: "Project activity",
        description: "Changes and sync updates across your projects.",
        defaultEnabled: true,
      },
      {
        key: "project_task_completed",
        label: "Project task completed",
        description: "When a long-running project operation finishes.",
        defaultEnabled: true,
      },
      {
        key: "project_updates",
        label: "Important project updates",
        description: "Critical status notices and milestones.",
        defaultEnabled: true,
      },
    ],
  },
  {
    id: "responses",
    label: "Responses",
    description: "Get notified when Adi AI finishes generating a response while you are away.",
    defaultEnabled: true,
    defaultPush: true,
    defaultInApp: true,
    defaultSound: true,
    defaultVibration: true,
    subEvents: [
      {
        key: "response_ready",
        label: "Response completed while away",
        description: "When an AI reply finishes while this tab is hidden or closed.",
        defaultEnabled: true,
      },
      {
        key: "long_operation_completed",
        label: "Long-running operation completed",
        description: "When deep reasoning, research, or media jobs finish.",
        defaultEnabled: true,
      },
      {
        key: "follow_up_available",
        label: "Important follow-up available",
        description: "When a background check produces follow-up results.",
        defaultEnabled: true,
      },
    ],
  },
  {
    id: "tasks",
    label: "Tasks",
    description: "Alerts for scheduled tasks, reminders, failures, and background runs.",
    defaultEnabled: true,
    defaultPush: true,
    defaultInApp: true,
    defaultSound: true,
    defaultVibration: true,
    subEvents: [
      {
        key: "scheduled_task_completed",
        label: "Scheduled task completed",
        description: "When an automated workflow finishes running.",
        defaultEnabled: true,
      },
      {
        key: "task_reminder",
        label: "Task reminder",
        description: "When a scheduled reminder is due.",
        defaultEnabled: true,
      },
      {
        key: "task_failed",
        label: "Task failure",
        description: "When a scheduled or background task fails.",
        defaultEnabled: true,
      },
      {
        key: "background_completed",
        label: "Background operation completed",
        description: "When queued background work finishes.",
        defaultEnabled: true,
      },
    ],
  },
  {
    id: "usage",
    label: "Usage",
    description: "Stay informed when approaching usage limits or important quota changes.",
    defaultEnabled: true,
    defaultPush: true,
    defaultInApp: true,
    defaultSound: false,
    defaultVibration: true,
    subEvents: [
      {
        key: "limit_approaching",
        label: "Usage approaching limits",
        description: "When usage reaches 80% of a configured limit.",
        defaultEnabled: true,
      },
      {
        key: "limit_reached",
        label: "Usage limit reached",
        description: "When an API or storage quota limit is hit.",
        defaultEnabled: true,
      },
      {
        key: "quota_updates",
        label: "Account quota updates",
        description: "Important quota resets or billing threshold notices.",
        defaultEnabled: true,
      },
    ],
  },
];

export const NOTIFICATION_CATEGORY_IDS: NotificationCategory[] = NOTIFICATION_CATEGORIES.map((c) => c.id);

export interface NotificationCategoryPreference {
  enabled: boolean;
  push: boolean;
  inApp: boolean;
  sound: boolean;
  vibration: boolean;
  events: Record<string, boolean>;
}

export interface NotificationPreferences {
  enabled: boolean;
  dndEnabled: boolean;
  quietHoursEnabled: boolean;
  quietHoursStart: string; // HH:mm 24h
  quietHoursEnd: string; // HH:mm 24h
  timezone: string; // IANA timezone string
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  categories: Record<NotificationCategory, NotificationCategoryPreference>;
  updatedAt: number;
}

export type NotificationStatus =
  | "pending"
  | "queued"
  | "sent"
  | "delivered"
  | "suppressed"
  | "failed"
  | "expired";

export interface NotificationDevicePublic {
  id: string;
  tokenPreview: string;
  platform: string;
  browser: string;
  deviceLabel: string;
  enabled: boolean;
  lastSeenAt: number;
  lastError?: string | null;
  invalidCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface NotificationHistoryItem {
  id: string;
  eventId: string;
  category: NotificationCategory;
  eventType: string;
  title: string;
  body: string;
  deepLink: string;
  icon: string;
  status: NotificationStatus;
  readAt: number | null;
  deliveryAttempts: number;
  deliveryError?: string | null;
  metadata?: Record<string, any>;
  expiresAt?: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface ScheduledNotificationItem {
  id: string;
  eventId: string;
  category: NotificationCategory;
  eventType: string;
  title: string;
  body: string;
  deepLink: string;
  scheduledFor: number;
  timezone: string;
  status: "scheduled" | "processing" | "sent" | "cancelled" | "failed" | "expired";
  retryCount: number;
  maxRetries: number;
  nextRetryAt?: number | null;
  lastError?: string | null;
  metadata?: Record<string, any>;
  createdAt: number;
  updatedAt: number;
}

export type NotificationPermissionState = "enabled" | "default" | "denied" | "unsupported";

export function detectDefaultTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && typeof tz === "string") return tz;
  } catch {}
  return "UTC";
}

export function createDefaultNotificationPreferences(timezone?: string): NotificationPreferences {
  const categories = {} as Record<NotificationCategory, NotificationCategoryPreference>;
  for (const def of NOTIFICATION_CATEGORIES) {
    const events: Record<string, boolean> = {};
    for (const ev of def.subEvents) {
      events[ev.key] = ev.defaultEnabled;
    }
    categories[def.id] = {
      enabled: def.defaultEnabled,
      push: def.defaultPush,
      inApp: def.defaultInApp,
      sound: def.defaultSound,
      vibration: def.defaultVibration,
      events,
    };
  }
  return {
    enabled: true,
    dndEnabled: false,
    quietHoursEnabled: false,
    quietHoursStart: "22:00",
    quietHoursEnd: "07:00",
    timezone: timezone || detectDefaultTimezone(),
    soundEnabled: true,
    vibrationEnabled: true,
    categories,
    updatedAt: Date.now(),
  };
}

export function normalizeNotificationPreferences(
  raw: Partial<NotificationPreferences> | null | undefined,
  fallbackTimezone?: string
): NotificationPreferences {
  const defaults = createDefaultNotificationPreferences(fallbackTimezone);
  if (!raw || typeof raw !== "object") return defaults;

  const mergedCategories = { ...defaults.categories };
  const rawCats = raw.categories && typeof raw.categories === "object" ? raw.categories : {};
  for (const def of NOTIFICATION_CATEGORIES) {
    const incoming = (rawCats as any)[def.id];
    const base = defaults.categories[def.id];
    if (incoming && typeof incoming === "object") {
      const mergedEvents: Record<string, boolean> = { ...base.events };
      if (incoming.events && typeof incoming.events === "object") {
        for (const ev of def.subEvents) {
          if (typeof incoming.events[ev.key] === "boolean") {
            mergedEvents[ev.key] = incoming.events[ev.key];
          }
        }
      }
      mergedCategories[def.id] = {
        enabled: typeof incoming.enabled === "boolean" ? incoming.enabled : base.enabled,
        push: typeof incoming.push === "boolean" ? incoming.push : base.push,
        inApp: typeof incoming.inApp === "boolean" ? incoming.inApp : base.inApp,
        sound: typeof incoming.sound === "boolean" ? incoming.sound : base.sound,
        vibration: typeof incoming.vibration === "boolean" ? incoming.vibration : base.vibration,
        events: mergedEvents,
      };
    }
  }

  const timePattern = /^([01]\d|2[0-3]):([0-5]\d)$/;
  const start = typeof raw.quietHoursStart === "string" && timePattern.test(raw.quietHoursStart)
    ? raw.quietHoursStart
    : defaults.quietHoursStart;
  const end = typeof raw.quietHoursEnd === "string" && timePattern.test(raw.quietHoursEnd)
    ? raw.quietHoursEnd
    : defaults.quietHoursEnd;

  let tz = defaults.timezone;
  if (typeof raw.timezone === "string" && raw.timezone.trim()) {
    try {
      Intl.DateTimeFormat(undefined, { timeZone: raw.timezone.trim() });
      tz = raw.timezone.trim();
    } catch {}
  }

  return {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : defaults.enabled,
    dndEnabled: typeof raw.dndEnabled === "boolean" ? raw.dndEnabled : defaults.dndEnabled,
    quietHoursEnabled: typeof raw.quietHoursEnabled === "boolean" ? raw.quietHoursEnabled : defaults.quietHoursEnabled,
    quietHoursStart: start,
    quietHoursEnd: end,
    timezone: tz,
    soundEnabled: typeof raw.soundEnabled === "boolean" ? raw.soundEnabled : defaults.soundEnabled,
    vibrationEnabled: typeof raw.vibrationEnabled === "boolean" ? raw.vibrationEnabled : defaults.vibrationEnabled,
    categories: mergedCategories,
    updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : Date.now(),
  };
}

export function isValidNotificationCategory(value: unknown): value is NotificationCategory {
  return typeof value === "string" && (NOTIFICATION_CATEGORY_IDS as string[]).includes(value);
}

/**
 * Sanitizes deep links so notifications only ever open safe same-origin relative paths.
 */
export function sanitizeNotificationDeepLink(raw: unknown): string {
  if (typeof raw !== "string") return "/";
  const trimmed = raw.trim();
  if (!trimmed) return "/";
  if (/^(javascript|data|vbscript|file):/i.test(trimmed)) return "/";
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed.slice(0, 512);
  }
  return "/";
}

function parseHhMmToMinutes(value: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || ""));
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/**
 * Checks whether `nowMs` falls inside the user's configured quiet hours window
 * evaluated in their IANA timezone. Supports overnight windows (e.g. 22:00 -> 07:00).
 */
export function isInsideQuietHours(
  prefs: Pick<NotificationPreferences, "quietHoursEnabled" | "quietHoursStart" | "quietHoursEnd" | "timezone">,
  nowMs = Date.now()
): boolean {
  if (!prefs.quietHoursEnabled) return false;
  const startMin = parseHhMmToMinutes(prefs.quietHoursStart);
  const endMin = parseHhMmToMinutes(prefs.quietHoursEnd);
  if (startMin === null || endMin === null || startMin === endMin) return false;

  let curMin: number;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: prefs.timezone || "UTC",
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(new Date(nowMs));
    const hour = Number(parts.find((p) => p.type === "hour")?.value || 0) % 24;
    const minute = Number(parts.find((p) => p.type === "minute")?.value || 0);
    curMin = hour * 60 + minute;
  } catch {
    const d = new Date(nowMs);
    curMin = d.getUTCHours() * 60 + d.getUTCMinutes();
  }

  if (startMin < endMin) {
    return curMin >= startMin && curMin < endMin;
  }
  // Overnight wrap (e.g., 22:00 -> 07:00)
  return curMin >= startMin || curMin < endMin;
}
