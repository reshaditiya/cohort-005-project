import { useEffect } from "react";
import {
  data,
  isRouteErrorResponse,
  Link,
  useFetcher,
  useSearchParams,
} from "react-router";
import {
  AlertTriangle,
  Bell,
  BookOpen,
  GraduationCap,
  Inbox,
  MessageSquare,
  Receipt,
  Shield,
  Star,
  Users,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import type { Route } from "./+types/notifications";
import { db } from "~/db";
import { getCurrentUserId } from "~/lib/session";
import { getAllNotifications } from "~/lib/notifications.server";
import {
  renderNotification,
  type NotificationIconKey,
  type NotificationRow,
} from "~/lib/notifications";
import {
  pageStatus,
  parseSelectedId,
  readMarkOnSelect,
} from "~/lib/notifications-page";
import { cn, formatRelativeTime } from "~/lib/utils";
import { Button } from "~/components/ui/button";

/**
 * /notifications — the two-pane mail-client page (spec §9, prototype variant
 * B). No sidebar nav item: the bell/dropdown is the entry. Left pane is the
 * full inbox (own scroll, mark-all-read in its header); the right pane details
 * the row in `?selected={id}`. Selecting an unread row marks it read through
 * the read API (on click and on arrival — one decision, `readMarkOnSelect`);
 * the detail toggle reverses it. No toasts, no optimistic UI: every mutation
 * rides `useFetcher` and revalidation is the only data path.
 */

// Same iconKey → component mapping the bell uses (spec §9's table); kept local
// so this page stays self-contained until the surfaces agree on one home.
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

export function meta() {
  return [
    { title: "Notifications — Cadence" },
    { name: "description", content: "Your notification inbox" },
  ];
}

export async function loader({ request }: Route.LoaderArgs) {
  const userId = await getCurrentUserId(request);
  if (!userId) {
    throw data("Select a user from the DevUI panel to view notifications.", {
      status: 401,
    });
  }

  const url = new URL(request.url);
  const selectedId = parseSelectedId(url.searchParams.get("selected"));

  return {
    // Full list, newest first, no pagination (spec §7). Marking happens on the
    // client through the read API, never here — revalidation reveals it.
    notifications: getAllNotifications(db, userId),
    selectedId,
  };
}

export default function NotificationsPage({
  loaderData,
}: Route.ComponentProps) {
  const { notifications, selectedId } = loaderData;
  const fetcher = useFetcher<{ success: boolean }>();
  const [, setSearchParams] = useSearchParams();

  const status = pageStatus(notifications, selectedId);
  const selected =
    notifications.find((row) => row.id === selectedId) ?? null;
  const unread = notifications.filter((row) => row.readAt === null).length;

  function postRead(
    intent: "mark-read" | "mark-unread" | "mark-all-read",
    notificationId?: number
  ) {
    fetcher.submit(
      notificationId === undefined
        ? { intent }
        : { intent, notificationId },
      {
        method: "post",
        action: "/api/notifications/read",
        encType: "application/json",
      }
    );
  }

  // Mark-read on selection (spec §9): keyed on the id alone, so this fires on
  // arrival with ?selected= and on each new selection, never on a plain
  // revalidation — which is what lets the detail toggle's mark-unread stick.
  useEffect(() => {
    const markId = readMarkOnSelect(notifications, selectedId);
    if (markId !== null) postRead("mark-read", markId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  return (
    <div className="grid h-full grid-cols-[minmax(300px,380px)_1fr] overflow-hidden">
      <aside className="flex min-h-0 flex-col border-r">
        <div className="border-b px-4 py-4">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-lg font-bold tracking-tight">Notifications</h1>
            <button
              type="button"
              disabled={unread === 0 || fetcher.state !== "idle"}
              onClick={() => postRead("mark-all-read")}
              className="text-xs font-medium text-primary disabled:opacity-40"
            >
              Mark all read
            </button>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {unread} unread · {notifications.length} total
          </p>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {status === "no-notifications" ? (
            <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
              <div className="flex size-11 items-center justify-center rounded-full border bg-muted/40">
                <Bell className="size-4 text-muted-foreground" />
              </div>
              <p className="mt-3 text-sm font-medium">You&apos;re all caught up</p>
              <p className="mt-1 text-xs text-muted-foreground">
                New notifications will appear here.
              </p>
            </div>
          ) : (
            notifications.map((row) => (
              <ListRow
                key={row.id}
                row={row}
                isSelected={status === "detail" && row.id === selectedId}
                onSelect={() => setSearchParams({ selected: String(row.id) })}
              />
            ))
          )}
        </div>
      </aside>

      <section className="min-h-0 overflow-y-auto">
        {selected && status === "detail" ? (
          <Detail row={selected} onToggleRead={postRead} />
        ) : (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center">
            <div className="flex size-11 items-center justify-center rounded-full border bg-muted/40">
              <Inbox className="size-4 text-muted-foreground" />
            </div>
            <p className="mt-3 text-sm font-medium">No notification selected</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Pick one from the list to see the details.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}

function ListRow({
  row,
  isSelected,
  onSelect,
}: {
  row: NotificationRow;
  isSelected: boolean;
  onSelect: () => void;
}) {
  const rendered = renderNotification(row);
  const Icon = ICONS[rendered.iconKey];
  const isUnread = row.readAt === null;

  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "flex w-full items-start gap-3 border-b px-4 py-3 text-left transition-colors hover:bg-accent/50",
        isSelected && "bg-accent",
        isUnread && "bg-primary/[0.04]"
      )}
    >
      <span className="mt-0.5">
        <Icon
          className={cn(
            "size-4 shrink-0",
            isUnread ? "text-primary" : "text-muted-foreground"
          )}
        />
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block truncate text-sm",
            isUnread ? "font-semibold" : "text-muted-foreground"
          )}
        >
          {rendered.title}
        </span>
        <span className="mt-0.5 block truncate text-xs text-muted-foreground">
          {rendered.snippet}
        </span>
        <span
          className="mt-0.5 block text-xs text-muted-foreground"
          suppressHydrationWarning
        >
          {formatRelativeTime(row.createdAt)}
        </span>
      </span>
      {isUnread && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" />}
    </button>
  );
}

function Detail({
  row,
  onToggleRead,
}: {
  row: NotificationRow;
  onToggleRead: (
    intent: "mark-read" | "mark-unread",
    notificationId: number
  ) => void;
}) {
  const rendered = renderNotification(row);
  const decisionNote =
    "decisionNote" in row.payload && row.payload.decisionNote
      ? row.payload.decisionNote
      : null;

  return (
    <article className="mx-auto max-w-xl px-8 py-10">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="rounded-full border px-2 py-0.5 font-mono">
          {row.eventType}
        </span>
        <span>{rendered.kindLabel}</span>
        <span>·</span>
        <span suppressHydrationWarning>
          {new Date(row.createdAt).toLocaleString()}
        </span>
        <span>·</span>
        <span suppressHydrationWarning>
          {formatRelativeTime(row.createdAt)}
        </span>
      </div>

      <h2 className="mt-4 text-xl font-semibold leading-snug">
        {rendered.title}
      </h2>

      {decisionNote && (
        <p className="mt-3 rounded-md border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
          {decisionNote}
        </p>
      )}

      <div className="mt-6 flex items-center gap-2">
        <Button asChild size="sm">
          <Link to={rendered.href}>Go to notification</Link>
        </Button>
        {row.readAt === null ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => onToggleRead("mark-read", row.id)}
          >
            Mark as read
          </Button>
        ) : (
          <Button
            size="sm"
            variant="outline"
            onClick={() => onToggleRead("mark-unread", row.id)}
          >
            Mark as unread
          </Button>
        )}
      </div>
    </article>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let message = "An unexpected error occurred.";

  if (isRouteErrorResponse(error)) {
    if (error.status === 401) {
      title = "Sign in required";
      message =
        typeof error.data === "string"
          ? error.data
          : "Please select a user from the DevUI panel.";
    } else {
      title = `Error ${error.status}`;
      message = typeof error.data === "string" ? error.data : error.statusText;
    }
  }

  return (
    <div className="flex min-h-[50vh] items-center justify-center p-6">
      <div className="text-center">
        <AlertTriangle className="mx-auto mb-4 size-12 text-muted-foreground" />
        <h1 className="mb-2 text-2xl font-bold">{title}</h1>
        <p className="mb-6 text-muted-foreground">{message}</p>
        <Link to="/dashboard">
          <Button variant="outline">Back to dashboard</Button>
        </Link>
      </div>
    </div>
  );
}
