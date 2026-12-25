import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  BarChart3,
  Bell,
  CheckCheck,
  Code2,
  FolderKanban,
  HeartPulse,
  Library,
  Megaphone,
  MessageSquare,
  RefreshCw,
  Settings,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import {
  NOTIFICATION_CATEGORIES,
  type NotificationCategory,
  type NotificationHistoryItem,
} from "../shared/notifications";
import {
  clearAllHistoryNotifications,
  deleteHistoryNotification,
  fetchNotificationHistory,
  markAllHistoryNotificationsRead,
  markHistoryNotificationRead,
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

function formatRelative(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "Just now";
  const m = Math.floor(diffSec / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d`;
  return new Date(ts).toLocaleDateString();
}

export const NotificationBellButton: React.FC<{
  unreadCount: number;
  onClick: () => void;
  isDarkMode: boolean;
}> = ({ unreadCount, onClick, isDarkMode }) => (
  <button
    type="button"
    onClick={onClick}
    className={`relative p-2 rounded-full transition-colors text-premium-text-dim hover:text-premium-text cursor-pointer flex items-center justify-center ${
      isDarkMode ? "hover:bg-white/10" : "hover:bg-black/5"
    }`}
    title="Notifications"
    aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : "Notifications"}
  >
    <Bell className="w-5 h-5" />
    {unreadCount > 0 && (
      <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center leading-none shadow-sm">
        {unreadCount > 99 ? "99+" : unreadCount}
      </span>
    )}
  </button>
);

interface NotificationCenterModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
  onNavigate: (deepLink: string) => void;
  onUnreadCountChange: (count: number) => void;
  isDarkMode: boolean;
}

export const NotificationCenterModal: React.FC<NotificationCenterModalProps> = ({
  isOpen,
  onClose,
  onOpenSettings,
  onNavigate,
  onUnreadCountChange,
  isDarkMode,
}) => {
  const [items, setItems] = useState<NotificationHistoryItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [tab, setTab] = useState<"all" | "unread" | "read">("all");
  const [categoryFilter, setCategoryFilter] = useState<NotificationCategory | "all">("all");
  const [loading, setLoading] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchNotificationHistory({
        category: categoryFilter,
        unreadOnly: tab === "unread",
        limit: 80,
      });
      const list = tab === "read" ? res.items.filter((i) => i.readAt !== null) : res.items;
      setItems(list);
      setUnreadCount(res.unreadCount);
      onUnreadCountChange(res.unreadCount);
    } finally {
      setLoading(false);
    }
  }, [categoryFilter, tab, onUnreadCountChange]);

  useEffect(() => {
    if (!isOpen) return;
    loadHistory();
  }, [isOpen, loadHistory]);

  useEffect(() => {
    const refresh = () => {
      if (isOpen) loadHistory();
    };
    window.addEventListener("adi-notification-refresh", refresh);
    window.addEventListener("adi-notification-received", refresh);
    return () => {
      window.removeEventListener("adi-notification-refresh", refresh);
      window.removeEventListener("adi-notification-received", refresh);
    };
  }, [isOpen, loadHistory]);

  const handleMarkRead = async (item: NotificationHistoryItem) => {
    if (item.readAt === null) {
      await markHistoryNotificationRead(item.id);
      const nextCount = Math.max(0, unreadCount - 1);
      setUnreadCount(nextCount);
      onUnreadCountChange(nextCount);
      setItems((prev) =>
        prev.map((x) => (x.id === item.id ? { ...x, readAt: Date.now() } : x))
      );
    }
    if (item.deepLink) {
      onClose();
      onNavigate(item.deepLink);
    }
  };

  const handleMarkAllRead = async () => {
    const ok = await markAllHistoryNotificationsRead();
    if (ok) {
      const now = Date.now();
      setItems((prev) => (tab === "unread" ? [] : prev.map((x) => ({ ...x, readAt: x.readAt || now }))));
      setUnreadCount(0);
      onUnreadCountChange(0);
    }
  };

  const handleDelete = async (e: React.MouseEvent, id: string, wasUnread: boolean) => {
    e.stopPropagation();
    const ok = await deleteHistoryNotification(id);
    if (ok) {
      setItems((prev) => prev.filter((x) => x.id !== id));
      if (wasUnread) {
        const nextCount = Math.max(0, unreadCount - 1);
        setUnreadCount(nextCount);
        onUnreadCountChange(nextCount);
      }
    }
  };

  const handleClearAll = async () => {
    const ok = await clearAllHistoryNotifications();
    setConfirmClearAll(false);
    if (ok) {
      setItems([]);
      setUnreadCount(0);
      onUnreadCountChange(0);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[110] flex justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/50 backdrop-blur-sm"
          />
          <motion.aside
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", stiffness: 380, damping: 36 }}
            className={`relative w-full max-w-md h-full flex flex-col shadow-2xl border-l border-premium-border ${
              isDarkMode ? "bg-premium-dark text-premium-text" : "bg-white text-gray-900"
            }`}
          >
            {/* Header */}
            <div className="p-4 border-b border-premium-border flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5">
                <Bell className="w-5 h-5 text-premium-blue" />
                <h2 className="text-base font-bold text-premium-text">Notifications</h2>
                {unreadCount > 0 && (
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-premium-blue/15 text-premium-blue">
                    {unreadCount} unread
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSettings();
                  }}
                  className="p-2 rounded-full hover:bg-premium-border/40 text-premium-text-dim hover:text-premium-text transition-colors cursor-pointer"
                  title="Notification Settings"
                >
                  <Settings className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="p-2 rounded-full hover:bg-premium-border/40 text-premium-text-dim hover:text-premium-text transition-colors cursor-pointer"
                  aria-label="Close notifications"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Tabs + Bulk Actions */}
            <div className="px-4 pt-3 pb-2 border-b border-premium-border/70 space-y-2.5 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 rounded-xl p-1 bg-premium-surface border border-premium-border">
                  {(["all", "unread", "read"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTab(t)}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold capitalize transition-colors cursor-pointer ${
                        tab === t
                          ? "bg-premium-blue text-white"
                          : "text-premium-text-dim hover:text-premium-text"
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={handleMarkAllRead}
                      className="text-[11px] font-semibold text-premium-blue hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <CheckCheck className="w-3.5 h-3.5" />
                      <span>Read all</span>
                    </button>
                  )}
                  {items.length > 0 && !confirmClearAll && (
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(true)}
                      className="text-[11px] font-semibold text-premium-text-dim hover:text-red-500 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                  {confirmClearAll && (
                    <button
                      type="button"
                      onClick={handleClearAll}
                      className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-red-500 text-white cursor-pointer"
                    >
                      Confirm
                    </button>
                  )}
                </div>
              </div>

              {/* Category Filter Strip */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                <button
                  type="button"
                  onClick={() => setCategoryFilter("all")}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium shrink-0 border transition-colors cursor-pointer ${
                    categoryFilter === "all"
                      ? "bg-premium-blue/15 border-premium-blue/40 text-premium-blue"
                      : "bg-premium-surface border-premium-border text-premium-text-dim hover:text-premium-text"
                  }`}
                >
                  All
                </button>
                {NOTIFICATION_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setCategoryFilter(cat.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium shrink-0 border transition-colors cursor-pointer ${
                      categoryFilter === cat.id
                        ? "bg-premium-blue/15 border-premium-blue/40 text-premium-blue"
                        : "bg-premium-surface border-premium-border text-premium-text-dim hover:text-premium-text"
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Notification List */}
            <div className="flex-1 overflow-y-auto divide-y divide-premium-border/60">
              {loading && items.length === 0 ? (
                <div className="py-16 flex flex-col items-center justify-center gap-2 text-premium-text-dim text-xs">
                  <RefreshCw className="w-5 h-5 animate-spin" />
                  <span>Loading notifications…</span>
                </div>
              ) : items.length === 0 ? (
                <div className="py-16 px-6 flex flex-col items-center justify-center text-center gap-2">
                  <div className="w-12 h-12 rounded-2xl bg-premium-surface border border-premium-border flex items-center justify-center text-premium-text-dim">
                    <Bell className="w-6 h-6" />
                  </div>
                  <div className="text-sm font-semibold text-premium-text">No notifications here</div>
                  <p className="text-xs text-premium-text-dim max-w-xs">
                    {tab === "unread"
                      ? "You're all caught up."
                      : "Updates from Adi AI responses, Codex tasks, reminders, and library jobs will appear here."}
                  </p>
                </div>
              ) : (
                items.map((item) => {
                  const Icon = CATEGORY_ICONS[item.category] || Bell;
                  const isUnread = item.readAt === null;
                  return (
                    <div
                      key={item.id}
                      onClick={() => handleMarkRead(item)}
                      className={`px-4 py-3.5 flex items-start gap-3 transition-colors cursor-pointer ${
                        isUnread
                          ? "bg-premium-blue/[0.06] hover:bg-premium-blue/[0.11]"
                          : "hover:bg-premium-border/20"
                      }`}
                    >
                      <div
                        className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                          isUnread
                            ? "bg-premium-blue/15 text-premium-blue"
                            : "bg-premium-surface text-premium-text-dim"
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-xs font-semibold text-premium-text flex items-center gap-1.5 min-w-0">
                            {isUnread && <span className="w-2 h-2 rounded-full bg-premium-blue shrink-0" />}
                            <span className="truncate">{item.title}</span>
                          </div>
                          <span className="text-[10px] text-premium-text-dim shrink-0">
                            {formatRelative(item.createdAt)}
                          </span>
                        </div>
                        <p className="text-xs text-premium-text-dim mt-1 leading-relaxed">
                          {item.body}
                        </p>
                        <div className="flex items-center justify-between mt-1.5">
                          <span className="text-[10px] font-medium text-premium-text-dim capitalize">
                            {item.category.replace("_", " ")}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => handleDelete(e, item.id, isUnread)}
                            className="p-1 rounded-md text-premium-text-dim hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer"
                            title="Delete notification"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
};
