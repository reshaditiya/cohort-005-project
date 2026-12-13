import { Link, useFetcher } from "react-router";
import { Popover as PopoverPrimitive } from "radix-ui";
import {
  Bell,
  BookOpen,
  GraduationCap,
  MessageSquare,
  Receipt,
  Shield,
  Star,
  Users,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { cn, formatRelativeTime } from "~/lib/utils";
import type { NotificationIconKey, NotificationRow } from "~/lib/notifications";
import { formatUnreadBadge, mapBellRows } from "~/lib/notification-bell";

/** iconKey (shared module) → lucide component, per spec §9's table. */
const ICONS: Record<NotificationIconKey, LucideIcon> = {
  "graduation-cap": GraduationCap,
  users: Users,
  "message-square": MessageSquare,
  receipt: Receipt,
  shield: Shield,
  star: Star,
  "book-open": BookOpen,
  "users-round": UsersRound,
};

interface NotificationBellProps {
  /** Server-truth unread count from the layout loader; 0 hides the badge. */
  unreadCount: number;
  /** Latest 10 raw rows from the layout loader, newest first. */
  latestNotifications: NotificationRow[];
}

/**
 * Bell + unread badge + inbox dropdown (spec §9, prototype variant B).
 * Mounted by the sidebar header beside the "Cadence" wordmark. Data rides the
 * layout loader; the only mutation here is "Mark all read", posted to the
 * read API via `useFetcher` — the resulting revalidation refreshes bell and
 * dropdown together. No toasts, no optimistic UI. Rows navigate to
 * /notifications?selected={id}; the page owns marking a row read (§9).
 */
export function NotificationBell({
  unreadCount,
  latestNotifications,
}: NotificationBellProps) {
  const fetcher = useFetcher<{ success: boolean }>();
  const rows = mapBellRows(latestNotifications);
  const badge = formatUnreadBadge(unreadCount);

  function markAllRead() {
    fetcher.submit(
      { intent: "mark-all-read" },
      { method: "post", action: "/api/notifications/read", encType: "application/json" }
    );
  }

  return (
    <PopoverPrimitive.Root>
      <PopoverPrimitive.Trigger asChild>
        <button
          type="button"
          aria-label="Notifications"
          className="relative ml-auto rounded-md p-1.5 text-sidebar-foreground/60 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
        >
          <Bell className="size-4" />
          {badge && (
            <span className="absolute -right-1 -top-1 inline-flex min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-semibold leading-4 text-white">
              {badge}
            </span>
          )}
        </button>
      </PopoverPrimitive.Trigger>

      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          side="right"
          align="start"
          sideOffset={8}
          className="z-50 w-[420px] overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-xl focus:outline-none"
        >
          <div className="flex items-center justify-between border-b px-4 py-2.5">
            <span className="text-sm font-semibold">
              Notifications
              {unreadCount > 0 && (
                <span className="ml-1.5 font-normal text-muted-foreground">
                  · {unreadCount} unread
                </span>
              )}
            </span>
            <button
              type="button"
              disabled={unreadCount === 0 || fetcher.state !== "idle"}
              onClick={markAllRead}
              className="text-xs font-medium text-primary disabled:opacity-40"
            >
              Mark all read
            </button>
          </div>

          {rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-8 text-center">
              <div className="flex size-11 items-center justify-center rounded-full border bg-muted/40">
                <Bell className="size-4 text-muted-foreground" />
              </div>
              <p className="mt-3 text-sm font-medium">You&apos;re all caught up</p>
              <p className="mt-1 text-xs text-muted-foreground">
                New notifications will appear here.
              </p>
            </div>
          ) : (
            <div>
              {rows.map((row) => {
                const Icon = ICONS[row.iconKey];
                return (
                  <PopoverPrimitive.Close asChild key={row.id}>
                    <Link
                      to={`/notifications?selected=${row.id}`}
                      className={cn(
                        "block border-b px-4 py-3 transition-colors last:border-b-0 hover:bg-accent/60",
                        !row.read && "bg-primary/[0.04]"
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <Icon
                          className={cn(
                            "size-3.5 shrink-0",
                            row.read ? "text-muted-foreground" : "text-primary"
                          )}
                        />
                        <span
                          className={cn(
                            "min-w-0 flex-1 truncate text-sm",
                            row.read ? "text-muted-foreground" : "font-semibold"
                          )}
                        >
                          {row.title}
                        </span>
                        <span
                          className="shrink-0 text-xs text-muted-foreground"
                          suppressHydrationWarning
                        >
                          {formatRelativeTime(row.createdAt)}
                        </span>
                      </span>
                      <span className="mt-1 block truncate pl-5.5 text-xs text-muted-foreground">
                        {row.snippet}
                      </span>
                    </Link>
                  </PopoverPrimitive.Close>
                );
              })}
            </div>
          )}

          <PopoverPrimitive.Close asChild>
            <Link
              to="/notifications"
              className="block border-t px-4 py-2.5 text-center text-xs font-medium text-primary hover:bg-accent/60"
            >
              Open notifications
            </Link>
          </PopoverPrimitive.Close>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
