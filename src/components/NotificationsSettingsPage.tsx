import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Code2,
  FolderKanban,
  HeartPulse,
  Library,
  Megaphone,
  MessageSquare,
  Moon,
  RefreshCw,
  Send,
  Smartphone,
  Sparkles,
  Trash2,
  Users,
  Vibrate,
  Volume2,
  XCircle,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import {
  NOTIFICATION_CATEGORIES,
  createDefaultNotificationPreferences,
  type NotificationCategory,
  type NotificationDevicePublic,
  type NotificationHistoryItem,
  type NotificationPermissionState,
  type NotificationPreferences,
} from "../shared/notifications";
import {
  clearAllHistoryNotifications,
  enablePushNotifications,
  fetchNotificationHistory,
  fetchNotificationPreferences,
  fetchRegisteredDevices,
  getBrowserNotificationPermissionState,
  getStoredCurrentDeviceId,
  refreshFcmTokenIfPermitted,
  removeRegisteredDevice,
  saveNotificationPreferences,
  sendTestPushNotification,
  type NotificationSystemStatus,
} from "../services/notificationsClient";

const CATEGORY_ICONS: Record<NotificationCategory, React.ComponentType<{ className?: string }>> = {
  codex: Code2,
  group_chats: Users,
  health: HeartPulse,
  library: Library,
  marketing: Megaphone,
  personalized_tips: Sparkles,
  projects: FolderKanban,
  responses: MessageSquare,
  tasks: Activity,
  usage: BarChart3,
};

const COMMON_TIMEZONES = [
  "UTC",
  "Asia/Kolkata",
  "Asia/Dubai",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Europe/London",
  "Europe/Berlin",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Australia/Sydney",
];

function formatRelativeTime(ts: number): string {
  if (!ts) return "Never";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString();
}

const Switch: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label?: string;
}> = ({ checked, onChange, disabled, label }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    onClick={(e) => {
      e.stopPropagation();
      if (!disabled) onChange(!checked);
    }}
    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 focus:outline-none ${
      disabled ? "opacity-45 cursor-not-allowed" : "cursor-pointer"
    } ${checked ? "bg-premium-blue" : "bg-premium-border"}`}
  >
    <span
      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform duration-200 ${
        checked ? "translate-x-6" : "translate-x-1"
      }`}
    />
  </button>
);

export const NotificationsSettingsPage: React.FC = () => {
  const [prefs, setPrefs] = useState<NotificationPreferences>(() => createDefaultNotificationPreferences());
  const [permissionState, setPermissionState] = useState<NotificationPermissionState>(() =>
    getBrowserNotificationPermissionState()
  );
  const [systemStatus, setSystemStatus] = useState<NotificationSystemStatus | null>(null);
  const [devices, setDevices] = useState<NotificationDevicePublic[]>([]);
  const [history, setHistory] = useState<NotificationHistoryItem[]>([]);
  const [expandedCat, setExpandedCat] = useState<NotificationCategory | null>(null);
  const [loading, setLoading] = useState(true);
  const [enabling, setEnabling] = useState(false);
  const [testing, setTesting] = useState(false);
  const [refreshingDevice, setRefreshingDevice] = useState(false);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "success" | "warning" | "error"; text: string } | null>(null);
  const [savingIndicator, setSavingIndicator] = useState<"idle" | "saving" | "saved">("idle");

  const currentDeviceId = getStoredCurrentDeviceId();

  const showToast = useCallback((kind: "success" | "warning" | "error", text: string) => {
    setFeedback({ kind, text });
    window.setTimeout(() => {
      setFeedback((prev) => (prev?.text === text ? null : prev));
    }, 5500);
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      setPermissionState(getBrowserNotificationPermissionState());
      const [prefRes, devList, histRes] = await Promise.all([
        fetchNotificationPreferences(),
        fetchRegisteredDevices(),
        fetchNotificationHistory({ limit: 8 }),
      ]);
      setPrefs(prefRes.preferences);
      if (prefRes.systemStatus) setSystemStatus(prefRes.systemStatus);
      setDevices(devList);
      setHistory(histRes.items);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
    const handleRefresh = () => {
      fetchNotificationHistory({ limit: 8 })
        .then((res) => setHistory(res.items))
        .catch(() => {});
    };
    window.addEventListener("adi-notification-refresh", handleRefresh);
    window.addEventListener("adi-notification-received", handleRefresh);
    return () => {
      window.removeEventListener("adi-notification-refresh", handleRefresh);
      window.removeEventListener("adi-notification-received", handleRefresh);
    };
  }, [loadAll]);

  const persistPrefs = useCallback(async (next: NotificationPreferences) => {
    setPrefs(next);
    setSavingIndicator("saving");
    const res = await saveNotificationPreferences(next);
    setPrefs(res.preferences);
    setSavingIndicator("saved");
    window.setTimeout(() => {
      setSavingIndicator((prev) => (prev === "saved" ? "idle" : prev));
    }, 1500);
  }, []);

  const handleEnableNotifications = async () => {
    setEnabling(true);
    try {
      const result = await enablePushNotifications();
      setPermissionState(result.permissionState);
      if (result.ok) {
        showToast(result.tokenRegistered ? "success" : "warning", result.message);
        const list = await fetchRegisteredDevices();
        setDevices(list);
      } else {
        showToast(result.permissionState === "denied" ? "warning" : "error", result.message);
      }
    } finally {
      setEnabling(false);
    }
  };

  const handleRefreshToken = async () => {
    setRefreshingDevice(true);
    try {
      await refreshFcmTokenIfPermitted();
      const list = await fetchRegisteredDevices();
      setDevices(list);
      showToast("success", "Device push token refreshed.");
    } finally {
      setRefreshingDevice(false);
    }
  };

  const handleRemoveDevice = async (deviceId: string) => {
    const ok = await removeRegisteredDevice(deviceId);
    if (ok) {
      setDevices((prev) => prev.filter((d) => d.id !== deviceId));
      showToast("success", "Device removed from notifications.");
    } else {
      showToast("error", "Could not remove device.");
    }
  };

  const handleSendTest = async () => {
    setTesting(true);
    try {
      const res = await sendTestPushNotification();
      showToast(res.ok ? (res.pushSentCount ? "success" : "warning") : "error", res.message);
      const hist = await fetchNotificationHistory({ limit: 8 });
      setHistory(hist.items);
    } finally {
      setTesting(false);
    }
  };

  const handleEnableAll = () => {
    const nextCats = { ...prefs.categories };
    for (const def of NOTIFICATION_CATEGORIES) {
      nextCats[def.id] = {
        ...nextCats[def.id],
        enabled: true,
        push: true,
        inApp: true,
      };
    }
    persistPrefs({ ...prefs, enabled: true, dndEnabled: false, categories: nextCats });
    showToast("success", "All notification categories enabled.");
  };

  const handleDisableAll = () => {
    const nextCats = { ...prefs.categories };
    for (const def of NOTIFICATION_CATEGORIES) {
      nextCats[def.id] = {
        ...nextCats[def.id],
        enabled: false,
      };
    }
    persistPrefs({ ...prefs, enabled: false, categories: nextCats });
    showToast("warning", "All notifications disabled.");
  };

  const handleToggleCategory = (catId: NotificationCategory, enabled: boolean) => {
    persistPrefs({
      ...prefs,
      enabled: enabled ? true : prefs.enabled,
      categories: {
        ...prefs.categories,
        [catId]: {
          ...prefs.categories[catId],
          enabled,
        },
      },
    });
  };

  const handleUpdateCategoryField = (
    catId: NotificationCategory,
    field: "push" | "inApp" | "sound" | "vibration",
    value: boolean
  ) => {
    persistPrefs({
      ...prefs,
      categories: {
        ...prefs.categories,
        [catId]: {
          ...prefs.categories[catId],
          [field]: value,
        },
      },
    });
  };

  const handleToggleSubEvent = (catId: NotificationCategory, eventKey: string, value: boolean) => {
    persistPrefs({
      ...prefs,
      categories: {
        ...prefs.categories,
        [catId]: {
          ...prefs.categories[catId],
          events: {
            ...prefs.categories[catId].events,
            [eventKey]: value,
          },
        },
      },
    });
  };

  const handleClearHistory = async () => {
    const ok = await clearAllHistoryNotifications();
    setConfirmClearHistory(false);
    if (ok) {
      setHistory([]);
      window.dispatchEvent(new CustomEvent("adi-notification-refresh"));
      showToast("success", "Notification history cleared.");
    } else {
      showToast("error", "Could not clear history right now.");
    }
  };

  const timezoneOptions = COMMON_TIMEZONES.includes(prefs.timezone)
    ? COMMON_TIMEZONES
    : [prefs.timezone, ...COMMON_TIMEZONES];

  const permissionBanner = (() => {
    if (permissionState === "enabled") {
      return {
        tone: "border-emerald-500/30 bg-emerald-500/10 text-emerald-500",
        Icon: CheckCircle2,
        title: "Push notifications enabled",
        subtitle:
          devices.length > 0
            ? `${devices.length} registered device${devices.length === 1 ? "" : "s"} synced with your account.`
            : "Permission is granted. Register this device to start receiving background alerts.",
      };
    }
    if (permissionState === "denied") {
      return {
        tone: "border-red-500/30 bg-red-500/10 text-red-500",
        Icon: XCircle,
        title: "Blocked by browser",
        subtitle:
          "On Android Chrome: tap the lock/tune icon beside the address bar → Permissions → Notifications → Allow. On desktop: open Site Settings and allow Notifications, then reload.",
      };
    }
    if (permissionState === "unsupported") {
      return {
        tone: "border-amber-500/30 bg-amber-500/10 text-amber-500",
        Icon: AlertTriangle,
        title: "Unsupported browser",
        subtitle:
          "This browser does not support Web Push. Use Android Chrome, desktop Chrome, Edge, or Firefox (HTTPS) for background push alerts.",
      };
    }
    return {
      tone: "border-premium-blue/30 bg-premium-blue/10 text-premium-blue",
      Icon: Bell,
      title: "Stay in sync with Adi AI",
      subtitle:
        "Get instant alerts when long AI responses, Codex builds, reminders, or document exports finish—even while the app is closed.",
    };
  })();

  const BannerIcon = permissionBanner.Icon;

  return (
    <div className="space-y-5 max-w-2xl mx-auto pb-8">
      {/* Status Feedback Banner */}
      <AnimatePresence>
        {feedback && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs sm:text-sm ${
              feedback.kind === "success"
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-500"
                : feedback.kind === "warning"
                ? "bg-amber-500/10 border-amber-500/30 text-amber-500"
                : "bg-red-500/10 border-red-500/30 text-red-500"
            }`}
          >
            {feedback.kind === "success" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span className="leading-snug">{feedback.text}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Permission Opt-In / Status Card */}
      <div className={`p-4 rounded-2xl border ${permissionBanner.tone}`}>
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <div className="w-9 h-9 rounded-xl bg-current/10 flex items-center justify-center shrink-0">
              <BannerIcon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-bold text-premium-text">{permissionBanner.title}</h3>
                {savingIndicator !== "idle" && (
                  <span className="text-[10px] font-medium text-premium-text-dim flex items-center gap-1">
                    {savingIndicator === "saving" ? (
                      <>
                        <RefreshCw className="w-3 h-3 animate-spin" /> Saving…
                      </>
                    ) : (
                      <>
                        <Check className="w-3 h-3 text-emerald-500" /> Synced
                      </>
                    )}
                  </span>
                )}
              </div>
              <p className="text-xs text-premium-text-dim mt-1 leading-relaxed">
                {permissionBanner.subtitle}
              </p>
            </div>
          </div>

          {permissionState === "default" && (
            <button
              type="button"
              onClick={handleEnableNotifications}
              disabled={enabling}
              className="px-4 py-2 rounded-xl bg-premium-blue hover:bg-blue-600 text-white text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-60"
            >
              {enabling ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Bell className="w-3.5 h-3.5" />}
              <span>Enable Notifications</span>
            </button>
          )}
          {permissionState === "enabled" && devices.length === 0 && (
            <button
              type="button"
              onClick={handleEnableNotifications}
              disabled={enabling}
              className="px-3.5 py-2 rounded-xl bg-premium-blue hover:bg-blue-600 text-white text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-60"
            >
              {enabling ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Smartphone className="w-3.5 h-3.5" />}
              <span>Register This Device</span>
            </button>
          )}
        </div>

        {systemStatus && (!systemStatus.vapidConfigured || !systemStatus.serviceAccountConfigured) && (
          <div className="mt-3 pt-3 border-t border-premium-border/60 text-[11px] text-premium-text-dim leading-relaxed">
            <strong className="text-premium-text">Cloud Push setup note:</strong>{" "}
            {!systemStatus.vapidConfigured && !systemStatus.serviceAccountConfigured
              ? "In-app Notification Center & synced settings work immediately. To deliver real background Web Push, set VITE_FIREBASE_VAPID_KEY and server FIREBASE_SERVICE_ACCOUNT_KEY."
              : !systemStatus.vapidConfigured
              ? "Set VITE_FIREBASE_VAPID_KEY (or FIREBASE_VAPID_PUBLIC_KEY) so browsers can mint FCM push tokens."
              : "Set FIREBASE_SERVICE_ACCOUNT_KEY on the server so FCM Web Push messages can be dispatched."}
          </div>
        )}
      </div>

      {/* Quick Global Actions */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleEnableAll}
          className="px-3 py-1.5 rounded-xl bg-premium-surface border border-premium-border hover:bg-premium-border/40 text-xs font-semibold text-premium-text transition-colors flex items-center gap-1.5 cursor-pointer"
        >
          <Bell className="w-3.5 h-3.5 text-emerald-500" />
          <span>Enable all</span>
        </button>
        <button
          type="button"
          onClick={handleDisableAll}
          className="px-3 py-1.5 rounded-xl bg-premium-surface border border-premium-border hover:bg-premium-border/40 text-xs font-semibold text-premium-text transition-colors flex items-center gap-1.5 cursor-pointer"
        >
          <BellOff className="w-3.5 h-3.5 text-premium-text-dim" />
          <span>Disable all</span>
        </button>
        <button
          type="button"
          onClick={handleSendTest}
          disabled={testing}
          className="px-3 py-1.5 rounded-xl bg-premium-blue/10 border border-premium-blue/30 hover:bg-premium-blue/20 text-xs font-semibold text-premium-blue transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-60 ml-auto"
        >
          {testing ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
          <span>Send test notification</span>
        </button>
      </div>

      {/* 10 Independently Configurable Categories (ChatGPT Settings List Style) */}
      <div>
        <div className="px-1 mb-2 flex items-center justify-between">
          <h4 className="text-xs font-bold uppercase tracking-wider text-premium-text-dim">
            Notification categories
          </h4>
          {loading && <RefreshCw className="w-3.5 h-3.5 animate-spin text-premium-text-dim" />}
        </div>

        <div className="rounded-2xl border border-premium-border bg-premium-surface overflow-hidden divide-y divide-premium-border/70">
          {NOTIFICATION_CATEGORIES.map((def) => {
            const Icon = CATEGORY_ICONS[def.id];
            const cat = prefs.categories[def.id];
            const isExpanded = expandedCat === def.id;
            const channelSummary = !cat.enabled
              ? "Off"
              : cat.push && cat.inApp
              ? "Push & In-app"
              : cat.push
              ? "Push only"
              : cat.inApp
              ? "In-app only"
              : "Silent";

            return (
              <div key={def.id} className="transition-colors">
                <div
                  onClick={() => setExpandedCat(isExpanded ? null : def.id)}
                  className="px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-premium-border/25 cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                        cat.enabled
                          ? "bg-premium-blue/10 text-premium-blue"
                          : "bg-premium-border/40 text-premium-text-dim"
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-premium-text flex items-center gap-1.5">
                        <span className="truncate">{def.label}</span>
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 text-premium-text-dim shrink-0" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-premium-text-dim shrink-0" />
                        )}
                      </div>
                      <div className="text-xs text-premium-text-dim truncate mt-0.5">
                        {channelSummary}
                      </div>
                    </div>
                  </div>
                  <Switch
                    checked={cat.enabled}
                    onChange={(next) => handleToggleCategory(def.id, next)}
                    label={`Toggle ${def.label} notifications`}
                  />
                </div>

                <AnimatePresence initial={false}>
                  {isExpanded && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.18 }}
                      className="overflow-hidden bg-premium-dark/30 border-t border-premium-border/50"
                    >
                      <div className="p-4 space-y-3">
                        <p className="text-xs text-premium-text-dim leading-relaxed">{def.description}</p>

                        {/* Delivery Channels */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          {(
                            [
                              { key: "push", label: "Push" },
                              { key: "inApp", label: "In-app" },
                              { key: "sound", label: "Sound" },
                              { key: "vibration", label: "Vibration" },
                            ] as const
                          ).map((ch) => (
                            <label
                              key={ch.key}
                              className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border border-premium-border/70 bg-premium-surface cursor-pointer text-xs"
                            >
                              <span className="text-premium-text font-medium">{ch.label}</span>
                              <input
                                type="checkbox"
                                checked={Boolean(cat[ch.key])}
                                onChange={(e) => handleUpdateCategoryField(def.id, ch.key, e.target.checked)}
                                className="accent-blue-500 h-3.5 w-3.5 cursor-pointer"
                              />
                            </label>
                          ))}
                        </div>

                        {/* Event-level sub-preferences */}
                        <div className="space-y-2 pt-1">
                          {def.subEvents.map((ev) => (
                            <div
                              key={ev.key}
                              className="flex items-center justify-between gap-3 py-1"
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-medium text-premium-text">{ev.label}</div>
                                <div className="text-[11px] text-premium-text-dim">{ev.description}</div>
                              </div>
                              <Switch
                                checked={cat.events[ev.key] !== false}
                                disabled={!cat.enabled}
                                onChange={(next) => handleToggleSubEvent(def.id, ev.key, next)}
                                label={ev.label}
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </div>

      {/* Do Not Disturb, Quiet Hours & Sound/Vibration */}
      <div>
        <h4 className="px-1 mb-2 text-xs font-bold uppercase tracking-wider text-premium-text-dim">
          Focus & Delivery
        </h4>
        <div className="rounded-2xl border border-premium-border bg-premium-surface divide-y divide-premium-border/70">
          <div className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <Moon className="w-4 h-4 text-premium-text-dim shrink-0" />
              <div>
                <div className="text-sm font-semibold text-premium-text">Do Not Disturb</div>
                <div className="text-xs text-premium-text-dim">Temporarily pause all push alerts</div>
              </div>
            </div>
            <Switch
              checked={prefs.dndEnabled}
              onChange={(next) => persistPrefs({ ...prefs, dndEnabled: next })}
              label="Do Not Disturb"
            />
          </div>

          <div className="px-4 py-3.5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <Clock className="w-4 h-4 text-premium-text-dim shrink-0" />
                <div>
                  <div className="text-sm font-semibold text-premium-text">Quiet hours</div>
                  <div className="text-xs text-premium-text-dim">
                    Silence push notifications during scheduled hours
                  </div>
                </div>
              </div>
              <Switch
                checked={prefs.quietHoursEnabled}
                onChange={(next) => persistPrefs({ ...prefs, quietHoursEnabled: next })}
                label="Quiet hours"
              />
            </div>

            {prefs.quietHoursEnabled && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                <label className="text-xs space-y-1">
                  <span className="text-premium-text-dim font-medium">Start</span>
                  <input
                    type="time"
                    value={prefs.quietHoursStart}
                    onChange={(e) => persistPrefs({ ...prefs, quietHoursStart: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-premium-border bg-premium-dark/40 text-premium-text text-xs"
                  />
                </label>
                <label className="text-xs space-y-1">
                  <span className="text-premium-text-dim font-medium">End</span>
                  <input
                    type="time"
                    value={prefs.quietHoursEnd}
                    onChange={(e) => persistPrefs({ ...prefs, quietHoursEnd: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-premium-border bg-premium-dark/40 text-premium-text text-xs"
                  />
                </label>
                <label className="text-xs space-y-1">
                  <span className="text-premium-text-dim font-medium">Timezone</span>
                  <select
                    value={prefs.timezone}
                    onChange={(e) => persistPrefs({ ...prefs, timezone: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-premium-border bg-premium-dark/40 text-premium-text text-xs"
                  >
                    {timezoneOptions.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
          </div>

          <div className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <Volume2 className="w-4 h-4 text-premium-text-dim shrink-0" />
              <div>
                <div className="text-sm font-semibold text-premium-text">Sound</div>
                <div className="text-xs text-premium-text-dim">Play alert sound where supported</div>
              </div>
            </div>
            <Switch
              checked={prefs.soundEnabled}
              onChange={(next) => persistPrefs({ ...prefs, soundEnabled: next })}
              label="Notification sound"
            />
          </div>

          <div className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <Vibrate className="w-4 h-4 text-premium-text-dim shrink-0" />
              <div>
                <div className="text-sm font-semibold text-premium-text">Vibration</div>
                <div className="text-xs text-premium-text-dim">Vibrate on mobile devices where supported</div>
              </div>
            </div>
            <Switch
              checked={prefs.vibrationEnabled}
              onChange={(next) => persistPrefs({ ...prefs, vibrationEnabled: next })}
              label="Notification vibration"
            />
          </div>
        </div>
      </div>

      {/* Registered Devices */}
      <div>
        <div className="px-1 mb-2 flex items-center justify-between">
          <h4 className="text-xs font-bold uppercase tracking-wider text-premium-text-dim">
            Registered devices ({devices.length})
          </h4>
          {permissionState === "enabled" && (
            <button
              type="button"
              onClick={handleRefreshToken}
              disabled={refreshingDevice}
              className="text-xs text-premium-blue hover:underline flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${refreshingDevice ? "animate-spin" : ""}`} />
              <span>Refresh token</span>
            </button>
          )}
        </div>
        <div className="rounded-2xl border border-premium-border bg-premium-surface divide-y divide-premium-border/70">
          {devices.length === 0 ? (
            <div className="px-4 py-5 text-xs text-premium-text-dim text-center">
              No devices registered for push notifications yet.
            </div>
          ) : (
            devices.map((dev) => {
              const isCurrent = currentDeviceId === dev.id;
              return (
                <div key={dev.id} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Smartphone className="w-4 h-4 text-premium-text-dim shrink-0" />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-premium-text flex items-center gap-2 flex-wrap">
                        <span className="truncate">{dev.deviceLabel}</span>
                        {isCurrent && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-premium-blue/15 text-premium-blue">
                            This device
                          </span>
                        )}
                        {!dev.enabled && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-red-500/15 text-red-500">
                            Token expired
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-premium-text-dim truncate mt-0.5">
                        Last active {formatRelativeTime(dev.lastSeenAt)} · {dev.tokenPreview}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveDevice(dev.id)}
                    className="p-2 rounded-lg text-premium-text-dim hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer shrink-0"
                    title="Remove device"
                    aria-label={`Remove ${dev.deviceLabel}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Notification History */}
      <div>
        <div className="px-1 mb-2 flex items-center justify-between gap-2">
          <h4 className="text-xs font-bold uppercase tracking-wider text-premium-text-dim">
            Recent history ({history.length})
          </h4>
          {history.length > 0 && !confirmClearHistory && (
            <button
              type="button"
              onClick={() => setConfirmClearHistory(true)}
              className="text-xs text-red-500 hover:underline flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>Clear history</span>
            </button>
          )}
          {confirmClearHistory && (
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={handleClearHistory}
                className="px-2.5 py-1 rounded-lg bg-red-500 text-white font-semibold cursor-pointer"
              >
                Confirm
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearHistory(false)}
                className="px-2.5 py-1 rounded-lg bg-premium-border/60 text-premium-text cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
        <div className="rounded-2xl border border-premium-border bg-premium-surface divide-y divide-premium-border/70">
          {history.length === 0 ? (
            <div className="px-4 py-5 text-xs text-premium-text-dim text-center">
              No notifications recorded yet.
            </div>
          ) : (
            history.map((item) => {
              const Icon = CATEGORY_ICONS[item.category] || Bell;
              return (
                <div key={item.id} className="px-4 py-3 flex items-start gap-3">
                  <Icon className="w-4 h-4 text-premium-blue mt-0.5 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-premium-text truncate">{item.title}</span>
                      <span className="text-[10px] text-premium-text-dim shrink-0">
                        {formatRelativeTime(item.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs text-premium-text-dim mt-0.5 line-clamp-2">{item.body}</p>
                    <div className="text-[10px] text-premium-text-dim mt-1 capitalize">
                      {item.category.replace("_", " ")} · {item.status}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
