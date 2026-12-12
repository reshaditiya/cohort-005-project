// ─────────────────────────────────────────────────────────────────────────────
// PROTOTYPE — throwaway code, deleted once a variant wins.
//
// Question: how should the notification surfaces (bell + unread badge,
// dropdown, /prototype/notifications page) look and behave?
//
// Three structurally different variants, switchable with `?variant=A|B|C`:
//   A — Classic inbox: bell in the sidebar footer, compact popover, flat list page.
//   B — Mail client:   bell in the sidebar header, wide preview popover, two-pane page.
//   C — Activity feed: bell as a sidebar nav row, unread-only popover, timeline page.
//
// Seeded from the settled event catalog (#5). State is in-memory only — a
// reload or DevUI user switch reseeds it. Never ships: the page 404s and the
// bell unmounts outside dev.
// ─────────────────────────────────────────────────────────────────────────────

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import {
  Bell,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  GraduationCap,
  MessageCircle,
  MessageSquare,
  Receipt,
  Rocket,
  ShieldCheck,
  ShoppingCart,
  Star,
  Ticket,
  type LucideIcon,
} from "lucide-react";
import { Button } from "~/components/ui/button";
import type { UserRole } from "~/db/schema";
import { cn, formatRelativeTime } from "~/lib/utils";

export interface ProtoUser {
  id: number;
  name: string;
  role: UserRole;
  avatarUrl: string | null;
}

type Kind =
  | "enrollment"
  | "reply"
  | "refund"
  | "refund-request"
  | "question"
  | "purchase"
  | "rating"
  | "publish"
  | "seat";

interface ProtoNotification {
  /** Catalog event id (S1, I3, A1, T2, …) — shown in the detail view. */
  event: string;
  id: string;
  kind: Kind;
  title: string;
  detail?: string;
  href: string;
  createdAt: string;
  read: boolean;
}

export type ProtoVariant = "A" | "B" | "C";

const VARIANTS: ProtoVariant[] = ["A", "B", "C"];
const VARIANT_LABELS: Record<ProtoVariant, string> = {
  A: "Classic inbox",
  B: "Two-pane mail",
  C: "Activity feed",
};

const KIND_LABELS: Record<Kind, string> = {
  enrollment: "Enrollment",
  reply: "Reply",
  refund: "Refund decision",
  "refund-request": "Refund Request",
  question: "Question",
  purchase: "Purchase",
  rating: "Rating",
  publish: "Course status",
  seat: "Seat",
};

const KIND_ICONS: Record<Kind, LucideIcon> = {
  enrollment: GraduationCap,
  reply: MessageSquare,
  refund: Receipt,
  "refund-request": Receipt,
  question: MessageCircle,
  purchase: ShoppingCart,
  rating: Star,
  publish: Rocket,
  seat: Ticket,
};

// ── Seed data ────────────────────────────────────────────────────────────────

const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

function studentSeed(isTeamAdmin: boolean): ProtoNotification[] {
  const items: ProtoNotification[] = [
    {
      id: "s-reply-1",
      event: "S3",
      kind: "reply",
      title:
        "Sarah Chen replied to your question in Installing and Configuring TypeScript.",
      detail:
        "“Exactly — `strict` is off by default when you write your own tsconfig.”",
      href: "/courses/introduction-to-typescript/lessons/2?comment=118",
      createdAt: ago(18),
      read: false,
    },
    {
      id: "s-refund-1",
      event: "S4",
      kind: "refund",
      title:
        "Your refund for Design Systems with Tailwind was approved. $49.00 is on its way back to you.",
      detail: "Decision note: Sorry it wasn't the right fit — refunded in full.",
      href: "/settings",
      createdAt: ago(3 * 60),
      read: false,
    },
    {
      id: "s-reply-2",
      event: "S3",
      kind: "reply",
      title:
        "Olivia Martinez replied to your comment in What is TypeScript?",
      href: "/courses/introduction-to-typescript/lessons/1?comment=94",
      createdAt: ago(9 * 60),
      read: true,
    },
    {
      id: "s-seat-1",
      event: "S2",
      kind: "seat",
      title:
        "Seat claimed — you're enrolled in Building REST APIs with Node.js.",
      href: "/courses/building-rest-apis-with-nodejs/welcome",
      createdAt: ago(27 * 60),
      read: false,
    },
    {
      id: "s-enroll-1",
      event: "S1",
      kind: "enrollment",
      title:
        "You're enrolled in Introduction to TypeScript. Start watching.",
      href: "/courses/introduction-to-typescript/welcome",
      createdAt: ago(3 * 24 * 60),
      read: true,
    },
    {
      id: "s-reply-3",
      event: "S3",
      kind: "reply",
      title: "Sarah Chen replied to your comment in Generic Constraints.",
      href: "/courses/introduction-to-typescript/lessons/10?comment=52",
      createdAt: ago(6 * 24 * 60),
      read: true,
    },
  ];

  if (isTeamAdmin) {
    items.push(
      {
        id: "t-seat-1",
        event: "T1",
        kind: "seat",
        title:
          "Emma Wilson claimed a seat on your Team Licence for Building REST APIs with Node.js.",
        href: "/team",
        createdAt: ago(35),
        read: false,
      },
      {
        id: "t-refund-1",
        event: "T2",
        kind: "refund",
        title:
          "Your refund for the Practical Data Visualisation Team Licence was approved. $199.00 is on its way back. 3 unclaimed seats were cancelled.",
        detail: "Decision note: Unused seats confirmed.",
        href: "/team",
        createdAt: ago(2 * 24 * 60),
        read: true,
      }
    );
  }

  return items;
}

function instructorSeed(): ProtoNotification[] {
  return [
    {
      id: "i-question-1",
      event: "I1",
      kind: "question",
      title: "Olivia Martinez asked a question in Generics Basics.",
      detail:
        "“Do I need to annotate the generic parameter when calling a function that infers it?”",
      href: "/instructor/questions",
      createdAt: ago(6),
      read: false,
    },
    {
      id: "i-purchase-1",
      event: "I3",
      kind: "purchase",
      title: "James Park purchased Building REST APIs with Node.js.",
      href: "/instructor/2",
      createdAt: ago(40),
      read: false,
    },
    {
      id: "i-rating-1",
      event: "I5",
      kind: "rating",
      title: "Sophia Davis rated Design Systems with Tailwind 5★.",
      href: "/courses/design-systems-with-tailwind",
      createdAt: ago(5 * 60),
      read: false,
    },
    {
      id: "i-reply-1",
      event: "I2",
      kind: "reply",
      title:
        "Emma Wilson replied to your comment in Union and Intersection Types.",
      href: "/courses/introduction-to-typescript/lessons/7?comment=204",
      createdAt: ago(10 * 60),
      read: true,
    },
    {
      id: "i-refund-1",
      event: "I6",
      kind: "refund",
      title:
        "Liam Thompson requested a refund on Introduction to TypeScript. Platform Admins will decide.",
      href: "/instructor/1",
      createdAt: ago(30 * 60),
      read: false,
    },
    {
      id: "i-publish-1",
      event: "I7",
      kind: "publish",
      title: "Practical Data Visualisation is now live.",
      href: "/instructor/4",
      createdAt: ago(2 * 24 * 60),
      read: true,
    },
    {
      id: "i-archive-1",
      event: "I8",
      kind: "publish",
      title:
        "Shipping with Docker and Kubernetes was archived by a Platform Admin.",
      href: "/instructor/5",
      createdAt: ago(5 * 24 * 60),
      read: true,
    },
  ];
}

function adminSeed(): ProtoNotification[] {
  return [
    {
      id: "a-refund-1",
      event: "A1",
      kind: "refund-request",
      title:
        "Marcus Johnson requested a refund on Introduction to TypeScript ($49.00).",
      href: "/admin/refunds",
      createdAt: ago(9),
      read: false,
    },
    {
      id: "a-refund-2",
      event: "A1",
      kind: "refund-request",
      title:
        "Priya Nair requested a refund on Practical Data Visualisation ($39.00).",
      href: "/admin/refunds",
      createdAt: ago(4 * 60),
      read: false,
    },
    {
      id: "a-refund-3",
      event: "A1",
      kind: "refund-request",
      title:
        "Sophia Davis requested a refund on Design Systems with Tailwind ($49.00).",
      href: "/admin/refunds",
      createdAt: ago(26 * 60),
      read: true,
    },
    {
      id: "a-refund-4",
      event: "A1",
      kind: "refund-request",
      title:
        "Emma Wilson requested a refund on Building REST APIs with Node.js ($59.00).",
      href: "/admin/refunds",
      createdAt: ago(4 * 24 * 60),
      read: true,
    },
  ];
}

function buildSeed(user: ProtoUser, isTeamAdmin: boolean): ProtoNotification[] {
  const items =
    user.role === "instructor"
      ? instructorSeed()
      : user.role === "admin"
        ? adminSeed()
        : studentSeed(isTeamAdmin);

  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// ── In-memory store (one inbox per user, reseeded on reset) ──────────────────

const inboxes = new Map<number, ProtoNotification[]>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emit() {
  listeners.forEach((listener) => listener());
}

function ensureInbox(userId: number, seed: ProtoNotification[]) {
  let inbox = inboxes.get(userId);
  if (!inbox) {
    inbox = seed;
    inboxes.set(userId, inbox);
  }
  return inbox;
}

function mutateInbox(
  userId: number,
  fn: (items: ProtoNotification[]) => ProtoNotification[]
) {
  const current = inboxes.get(userId);
  if (!current) return;
  inboxes.set(userId, fn(current));
  emit();
}

function markRead(userId: number, id: string) {
  mutateInbox(userId, (items) =>
    items.map((n) => (n.id === id && !n.read ? { ...n, read: true } : n))
  );
}

function markUnread(userId: number, id: string) {
  mutateInbox(userId, (items) =>
    items.map((n) => (n.id === id ? { ...n, read: false } : n))
  );
}

function markAllRead(userId: number) {
  mutateInbox(userId, (items) =>
    items.some((n) => !n.read)
      ? items.map((n) => ({ ...n, read: true }))
      : items
  );
}

function clearInbox(userId: number) {
  mutateInbox(userId, () => []);
}

function resetInbox(userId: number) {
  inboxes.delete(userId);
  emit();
}

function useInbox(user: ProtoUser, isTeamAdmin: boolean) {
  const seed = useMemo(
    () => buildSeed(user, isTeamAdmin),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user.id, user.role, isTeamAdmin]
  );

  return useSyncExternalStore(
    subscribe,
    () => ensureInbox(user.id, seed),
    () => ensureInbox(user.id, seed)
  );
}

function useProtoVariant(): ProtoVariant {
  const [searchParams] = useSearchParams();
  const value = searchParams.get("variant");
  return value === "B" || value === "C" ? value : "A";
}

function useUnreadCount(items: ProtoNotification[]) {
  return items.filter((n) => !n.read).length;
}

function useDismissable(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: PointerEvent) {
      if (!ref.current?.contains(event.target as Node)) close();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") close();
    }

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, close]);

  return ref;
}

// ── Shared bits ──────────────────────────────────────────────────────────────

function KindIcon({ kind, className }: { kind: Kind; className?: string }) {
  const Icon = KIND_ICONS[kind];
  return <Icon className={cn("size-4", className)} />;
}

function UnreadBadge({
  count,
  className,
}: {
  count: number;
  className?: string;
}) {
  if (count <= 0) return null;
  return (
    <span
      className={cn(
        "inline-flex min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-semibold leading-4 text-white",
        className
      )}
    >
      {count > 9 ? "9+" : count}
    </span>
  );
}

function TimeAgo({ iso }: { iso: string }) {
  return <span suppressHydrationWarning>{formatRelativeTime(iso)}</span>;
}

function EmptyInbox({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center px-6 text-center",
        compact ? "py-8" : "py-16"
      )}
    >
      <div className="flex size-11 items-center justify-center rounded-full border bg-muted/40">
        <Bell className="size-4 text-muted-foreground" />
      </div>
      <p className="mt-3 text-sm font-medium">You&apos;re all caught up</p>
      <p className="mt-1 text-xs text-muted-foreground">
        New notifications will appear here.
      </p>
    </div>
  );
}

function ProtoDevTools({
  user,
  compact = false,
}: {
  user: ProtoUser;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-md border border-dashed px-3 py-1.5 text-[11px] text-muted-foreground",
        compact ? "mt-3" : "mt-4"
      )}
    >
      <span className="font-semibold uppercase tracking-wider">Prototype</span>
      <span className="min-w-0 flex-1 truncate">
        In-memory only — reseeds on reload
      </span>
      <button
        type="button"
        className="underline hover:text-foreground"
        onClick={() => clearInbox(user.id)}
      >
        clear
      </button>
      <button
        type="button"
        className="underline hover:text-foreground"
        onClick={() => resetInbox(user.id)}
      >
        reset
      </button>
    </div>
  );
}

function dayBucket(iso: string): "Today" | "Yesterday" | "Earlier" {
  const hoursAgo = (Date.now() - new Date(iso).getTime()) / 3_600_000;
  if (hoursAgo < 24) return "Today";
  if (hoursAgo < 48) return "Yesterday";
  return "Earlier";
}

// ── Bell + dropdown: A — classic inbox ───────────────────────────────────────

function ClassicBell({
  user,
  isTeamAdmin,
}: {
  user: ProtoUser;
  isTeamAdmin: boolean;
}) {
  const [open, setOpen] = useState(false);
  const items = useInbox(user, isTeamAdmin);
  const unread = useUnreadCount(items);
  const close = useCallback(() => setOpen(false), []);
  const wrapRef = useDismissable(open, close);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
      >
        <span className="relative">
          <Bell className="size-4" />
          {unread > 0 && (
            <span className="absolute -right-1.5 -top-1.5">
              <UnreadBadge count={unread} />
            </span>
          )}
        </span>
        Notifications
      </button>

      {open && (
        <div className="absolute bottom-0 left-full z-50 ml-2 w-[360px] overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-xl">
          <div className="flex items-center justify-between border-b px-4 py-2.5">
            <span className="text-sm font-semibold">Notifications</span>
            <button
              type="button"
              disabled={unread === 0}
              onClick={() => markAllRead(user.id)}
              className="text-xs font-medium text-primary disabled:opacity-40"
            >
              Mark all as read
            </button>
          </div>

          {items.length === 0 ? (
            <EmptyInbox compact />
          ) : (
            <div>
              {items.slice(0, 6).map((n) => (
                <Link
                  key={n.id}
                  to={n.href}
                  onClick={() => {
                    markRead(user.id, n.id);
                    close();
                  }}
                  className={cn(
                    "flex gap-3 border-b px-4 py-3 transition-colors last:border-b-0 hover:bg-accent/60",
                    !n.read && "bg-primary/[0.04]"
                  )}
                >
                  <span className="mt-0.5">
                    <KindIcon
                      kind={n.kind}
                      className={cn(
                        "size-4",
                        n.read ? "text-muted-foreground" : "text-primary"
                      )}
                    />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        "block text-sm leading-snug",
                        n.read ? "text-muted-foreground" : "font-medium"
                      )}
                    >
                      {n.title}
                    </span>
                    <span className="mt-1 block text-xs text-muted-foreground">
                      <TimeAgo iso={n.createdAt} />
                    </span>
                  </span>
                  {!n.read && (
                    <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" />
                  )}
                </Link>
              ))}
            </div>
          )}

          <Link
            to="/prototype/notifications"
            onClick={close}
            className="block border-t px-4 py-2.5 text-center text-xs font-medium text-primary hover:bg-accent/60"
          >
            View all notifications
          </Link>
        </div>
      )}
    </div>
  );
}

// ── Bell + dropdown: B — mail client ─────────────────────────────────────────

function HeaderBell({
  user,
  isTeamAdmin,
}: {
  user: ProtoUser;
  isTeamAdmin: boolean;
}) {
  const [open, setOpen] = useState(false);
  const items = useInbox(user, isTeamAdmin);
  const unread = useUnreadCount(items);
  const close = useCallback(() => setOpen(false), []);
  const wrapRef = useDismissable(open, close);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        aria-label="Notifications"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="relative rounded-md p-1.5 text-sidebar-foreground/60 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
      >
        <Bell className="size-4" />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1">
            <UnreadBadge count={unread} />
          </span>
        )}
      </button>

      {open && (
        <div className="absolute left-full top-0 z-50 ml-2 w-[420px] overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-xl">
          <div className="flex items-center justify-between border-b px-4 py-2.5">
            <span className="text-sm font-semibold">
              Notifications
              {unread > 0 && (
                <span className="ml-1.5 font-normal text-muted-foreground">
                  · {unread} unread
                </span>
              )}
            </span>
            <button
              type="button"
              disabled={unread === 0}
              onClick={() => markAllRead(user.id)}
              className="text-xs font-medium text-primary disabled:opacity-40"
            >
              Mark all read
            </button>
          </div>

          {items.length === 0 ? (
            <EmptyInbox compact />
          ) : (
            <div>
              {items.slice(0, 5).map((n) => (
                <Link
                  key={n.id}
                  to={n.href}
                  onClick={() => {
                    markRead(user.id, n.id);
                    close();
                  }}
                  className={cn(
                    "block border-b px-4 py-3 transition-colors last:border-b-0 hover:bg-accent/60",
                    !n.read && "bg-primary/[0.04]"
                  )}
                >
                  <span className="flex items-center gap-2">
                    <KindIcon
                      kind={n.kind}
                      className={cn(
                        "size-3.5",
                        n.read ? "text-muted-foreground" : "text-primary"
                      )}
                    />
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate text-sm",
                        n.read ? "text-muted-foreground" : "font-semibold"
                      )}
                    >
                      {n.title}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      <TimeAgo iso={n.createdAt} />
                    </span>
                  </span>
                  <span className="mt-1 block truncate pl-5.5 text-xs text-muted-foreground">
                    {n.detail ?? KIND_LABELS[n.kind]}
                  </span>
                </Link>
              ))}
            </div>
          )}

          <Link
            to="/prototype/notifications"
            onClick={close}
            className="block border-t px-4 py-2.5 text-center text-xs font-medium text-primary hover:bg-accent/60"
          >
            Open notifications
          </Link>
        </div>
      )}
    </div>
  );
}

// ── Bell + dropdown: C — activity feed ───────────────────────────────────────

function NavBell({
  user,
  isTeamAdmin,
}: {
  user: ProtoUser;
  isTeamAdmin: boolean;
}) {
  const [open, setOpen] = useState(false);
  const items = useInbox(user, isTeamAdmin);
  const unread = useUnreadCount(items);
  const unreadItems = items.filter((n) => !n.read);
  const close = useCallback(() => setOpen(false), []);
  const wrapRef = useDismissable(open, close);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
          open
            ? "bg-sidebar-accent text-sidebar-accent-foreground"
            : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
        )}
      >
        <Bell className="size-4" />
        Activity
        {unread > 0 && (
          <span className="ml-auto rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-semibold leading-none text-primary-foreground">
            {unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute left-full top-0 z-50 ml-2 w-[380px] overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-xl">
          <div className="flex items-center justify-between border-b px-4 py-2.5">
            <span className="text-sm font-semibold">
              Unread activity
              {unread > 0 && (
                <span className="ml-1.5 font-normal text-muted-foreground">
                  · {unread}
                </span>
              )}
            </span>
            <button
              type="button"
              disabled={unread === 0}
              onClick={() => markAllRead(user.id)}
              className="text-xs font-medium text-primary disabled:opacity-40"
            >
              Mark all read
            </button>
          </div>

          {unreadItems.length === 0 ? (
            <EmptyInbox compact />
          ) : (
            <div>
              {unreadItems.slice(0, 6).map((n) => (
                <div
                  key={n.id}
                  className="flex items-start gap-2 border-b px-3 py-2.5 transition-colors last:border-b-0 hover:bg-accent/60"
                >
                  <Link
                    to={n.href}
                    onClick={() => {
                      markRead(user.id, n.id);
                      close();
                    }}
                    className="min-w-0 flex-1"
                  >
                    <span className="block text-sm font-medium leading-snug">
                      {n.title}
                    </span>
                    <span className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                      <KindIcon kind={n.kind} className="size-3" />
                      {KIND_LABELS[n.kind]} · <TimeAgo iso={n.createdAt} />
                    </span>
                  </Link>
                  <button
                    type="button"
                    title="Mark as read"
                    onClick={() => markRead(user.id, n.id)}
                    className="mt-0.5 rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <Check className="size-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <Link
            to="/prototype/notifications"
            onClick={close}
            className="block border-t px-4 py-2.5 text-center text-xs font-medium text-primary hover:bg-accent/60"
          >
            View all activity
          </Link>
        </div>
      )}
    </div>
  );
}

export function NotificationBellPrototype({
  placement,
  user,
  isTeamAdmin,
}: {
  placement: "header" | "nav" | "footer";
  user: ProtoUser | null;
  isTeamAdmin: boolean;
}) {
  const variant = useProtoVariant();

  if (!user) return null;
  if (placement === "footer") {
    return variant === "A" ? (
      <ClassicBell user={user} isTeamAdmin={isTeamAdmin} />
    ) : null;
  }
  if (placement === "header") {
    return variant === "B" ? (
      <HeaderBell user={user} isTeamAdmin={isTeamAdmin} />
    ) : null;
  }
  return variant === "C" ? (
    <NavBell user={user} isTeamAdmin={isTeamAdmin} />
  ) : null;
}

// ── Page: A — classic inbox ──────────────────────────────────────────────────

function ClassicPage({ user, isTeamAdmin }: InboxProps) {
  const items = useInbox(user, isTeamAdmin);
  const unread = useUnreadCount(items);

  return (
    <div className="mx-auto max-w-2xl px-6 py-10">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Notifications</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {unread} unread · {items.length} total
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={unread === 0}
          onClick={() => markAllRead(user.id)}
        >
          <CheckCheck className="size-4" />
          Mark all as read
        </Button>
      </div>

      <ProtoDevTools user={user} />

      {items.length === 0 ? (
        <div className="mt-6 rounded-lg border">
          <EmptyInbox />
        </div>
      ) : (
        <ul className="mt-6 overflow-hidden rounded-lg border">
          {items.map((n) => (
            <li
              key={n.id}
              className={cn("border-b last:border-b-0", !n.read && "bg-primary/[0.04]")}
            >
              <Link
                to={n.href}
                onClick={() => markRead(user.id, n.id)}
                className="flex gap-3 px-4 py-3.5 transition-colors hover:bg-accent/50"
              >
                <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full border bg-background">
                  <KindIcon kind={n.kind} className="size-4 text-muted-foreground" />
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className={cn(
                      "block text-sm leading-snug",
                      n.read ? "text-muted-foreground" : "font-medium"
                    )}
                  >
                    {n.title}
                  </span>
                  {n.detail && (
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {n.detail}
                    </span>
                  )}
                  <span className="mt-1 block text-xs text-muted-foreground">
                    <TimeAgo iso={n.createdAt} />
                  </span>
                </span>
                {!n.read && (
                  <span className="mt-2 size-2 shrink-0 rounded-full bg-primary" />
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── Page: B — mail client (two-pane) ─────────────────────────────────────────

interface InboxProps {
  user: ProtoUser;
  isTeamAdmin: boolean;
}

function MailDetail({ user, notification }: { user: ProtoUser; notification: ProtoNotification }) {
  return (
    <article className="mx-auto max-w-xl px-8 py-10">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="rounded-full border px-2 py-0.5 font-mono">
          {notification.event}
        </span>
        <span>{KIND_LABELS[notification.kind]}</span>
        <span>·</span>
        <span suppressHydrationWarning>
          {new Date(notification.createdAt).toLocaleString(undefined, {
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })}
        </span>
      </div>

      <h2 className="mt-4 text-xl font-semibold leading-snug">
        {notification.title}
      </h2>

      {notification.detail && (
        <p className="mt-3 rounded-md border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
          {notification.detail}
        </p>
      )}

      <div className="mt-6 flex items-center gap-2">
        <Button asChild size="sm">
          <Link
            to={notification.href}
            onClick={() => markRead(user.id, notification.id)}
          >
            Go to notification
          </Link>
        </Button>
        {notification.read ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => markUnread(user.id, notification.id)}
          >
            Mark as unread
          </Button>
        ) : (
          <Button
            size="sm"
            variant="outline"
            onClick={() => markRead(user.id, notification.id)}
          >
            Mark as read
          </Button>
        )}
      </div>
    </article>
  );
}

function MailPage({ user, isTeamAdmin }: InboxProps) {
  const items = useInbox(user, isTeamAdmin);
  const unread = useUnreadCount(items);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const selected =
    items.find((n) => n.id === selectedId) ??
    items.find((n) => !n.read) ??
    items[0] ??
    null;

  return (
    <div className="grid h-full grid-cols-[minmax(300px,380px)_1fr] overflow-hidden">
      <aside className="flex min-h-0 flex-col border-r">
        <div className="border-b px-4 py-4">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-lg font-bold tracking-tight">Notifications</h1>
            <button
              type="button"
              disabled={unread === 0}
              onClick={() => markAllRead(user.id)}
              className="text-xs font-medium text-primary disabled:opacity-40"
            >
              Mark all read
            </button>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {unread} unread · {items.length} total
          </p>
          <ProtoDevTools user={user} compact />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {items.length === 0 ? (
            <EmptyInbox />
          ) : (
            items.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => {
                  setSelectedId(n.id);
                  markRead(user.id, n.id);
                }}
                className={cn(
                  "flex w-full items-start gap-3 border-b px-4 py-3 text-left transition-colors hover:bg-accent/50",
                  selected?.id === n.id && "bg-accent",
                  !n.read && "bg-primary/[0.04]"
                )}
              >
                <span className="mt-0.5">
                  <KindIcon
                    kind={n.kind}
                    className={cn(
                      "size-4",
                      n.read ? "text-muted-foreground" : "text-primary"
                    )}
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className={cn(
                      "block truncate text-sm",
                      n.read ? "text-muted-foreground" : "font-semibold"
                    )}
                  >
                    {n.title}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                    {n.detail ?? KIND_LABELS[n.kind]}
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    <TimeAgo iso={n.createdAt} />
                  </span>
                </span>
                {!n.read && (
                  <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" />
                )}
              </button>
            ))
          )}
        </div>
      </aside>

      <section className="min-h-0 overflow-y-auto">
        {selected ? (
          <MailDetail user={user} notification={selected} />
        ) : (
          <EmptyInbox />
        )}
      </section>
    </div>
  );
}

// ── Page: C — activity feed (timeline) ───────────────────────────────────────

const FEED_GROUPS = ["Today", "Yesterday", "Earlier"] as const;

function FeedPage({ user, isTeamAdmin }: InboxProps) {
  const items = useInbox(user, isTeamAdmin);
  const unread = useUnreadCount(items);

  const groups = FEED_GROUPS.map((label) => ({
    label,
    items: items.filter((n) => dayBucket(n.createdAt) === label),
  })).filter((group) => group.items.length > 0);

  return (
    <div className="mx-auto max-w-2xl px-6 py-10">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Activity</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {unread} unread · {items.length} total
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={unread === 0}
          onClick={() => markAllRead(user.id)}
        >
          <CheckCheck className="size-4" />
          Mark all as read
        </Button>
      </div>

      <ProtoDevTools user={user} />

      {items.length === 0 ? (
        <div className="mt-6 rounded-lg border">
          <EmptyInbox />
        </div>
      ) : (
        <div className="mt-6 space-y-8">
          {groups.map((group) => {
            const groupUnread = group.items.filter((n) => !n.read);
            return (
              <section key={group.label}>
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    {group.label}
                  </h2>
                  {groupUnread.length > 0 && (
                    <button
                      type="button"
                      className="text-xs font-medium text-primary"
                      onClick={() =>
                        groupUnread.forEach((n) => markRead(user.id, n.id))
                      }
                    >
                      Mark {group.label.toLowerCase()} read
                    </button>
                  )}
                </div>

                <ol className="relative ml-2 space-y-1 border-l pl-6">
                  {group.items.map((n) => (
                    <li key={n.id} className="relative">
                      <span
                        className={cn(
                          "absolute -left-[29px] top-3 size-2.5 rounded-full border-2 bg-background",
                          n.read
                            ? "border-muted-foreground/30"
                            : "border-primary bg-primary/20"
                        )}
                      />
                      <Link
                        to={n.href}
                        onClick={() => markRead(user.id, n.id)}
                        className={cn(
                          "block rounded-lg border border-transparent px-3 py-2.5 transition-colors hover:bg-accent/50",
                          !n.read && "border-primary/20 bg-primary/[0.04]"
                        )}
                      >
                        <span className="flex items-baseline gap-2">
                          <span
                            className={cn(
                              "min-w-0 flex-1 text-sm leading-snug",
                              n.read
                                ? "text-muted-foreground"
                                : "font-medium"
                            )}
                          >
                            {n.title}
                          </span>
                          <span className="shrink-0 text-xs text-muted-foreground">
                            <TimeAgo iso={n.createdAt} />
                          </span>
                        </span>
                        {n.detail && (
                          <span className="mt-1 block text-xs text-muted-foreground">
                            {n.detail}
                          </span>
                        )}
                        <span className="mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <KindIcon kind={n.kind} className="size-3" />
                          {KIND_LABELS[n.kind]}
                          <span className="font-mono">· {n.event}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ol>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Page entry ───────────────────────────────────────────────────────────────

function PageBody({
  user,
  isTeamAdmin,
}: {
  user: ProtoUser;
  isTeamAdmin: boolean;
}) {
  const variant = useProtoVariant();

  if (variant === "B") return <MailPage user={user} isTeamAdmin={isTeamAdmin} />;
  if (variant === "C") return <FeedPage user={user} isTeamAdmin={isTeamAdmin} />;
  return <ClassicPage user={user} isTeamAdmin={isTeamAdmin} />;
}

export function NotificationsPagePrototype({
  user,
  isTeamAdmin,
}: {
  user: ProtoUser | null;
  isTeamAdmin: boolean;
}) {
  if (!user) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="max-w-sm rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          Pick a user in the DevUI panel (bottom right) to see that role&apos;s
          notifications.
        </div>
      </div>
    );
  }

  return <PageBody user={user} isTeamAdmin={isTeamAdmin} />;
}

// ── Floating variant switcher ────────────────────────────────────────────────

export function PrototypeSwitcher() {
  const variant = useProtoVariant();
  const navigate = useNavigate();
  const location = useLocation();

  const setVariant = useCallback(
    (next: ProtoVariant) => {
      const params = new URLSearchParams(location.search);
      params.set("variant", next);
      navigate(
        { pathname: location.pathname, search: params.toString() },
        { replace: true }
      );
    },
    [location.pathname, location.search, navigate]
  );

  const step = useCallback(
    (delta: number) => {
      const index = VARIANTS.indexOf(variant);
      setVariant(
        VARIANTS[(index + delta + VARIANTS.length) % VARIANTS.length]
      );
    },
    [variant, setVariant]
  );

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) {
        return;
      }
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      step(event.key === "ArrowRight" ? 1 : -1);
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [step]);

  return (
    <div className="fixed bottom-4 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-1 rounded-full border border-white/15 bg-neutral-900/95 px-1.5 py-1 text-white shadow-xl backdrop-blur">
      <button
        type="button"
        aria-label="Previous variant"
        onClick={() => step(-1)}
        className="rounded-full p-1 transition-colors hover:bg-white/15"
      >
        <ChevronLeft className="size-4" />
      </button>
      <span className="px-1 text-xs font-medium">
        Notifications prototype · <span className="font-mono">{variant}</span> —{" "}
        {VARIANT_LABELS[variant]}
      </span>
      <button
        type="button"
        aria-label="Next variant"
        onClick={() => step(1)}
        className="rounded-full p-1 transition-colors hover:bg-white/15"
      >
        <ChevronRight className="size-4" />
      </button>
    </div>
  );
}