import {
  BookOpen,
  Bell,
  GraduationCap,
  MessageSquare,
  Receipt,
  Shield,
  Star,
  Users,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { cn } from "~/lib/utils";
import type { NotificationIconKey } from "~/lib/notifications";

/**
 * The UI pieces both inbox surfaces (the bell dropdown and the notifications
 * page) render, so the mapping exists once. `app/lib/notifications.ts` stays
 * lucide-free and hands out the `iconKey`; this module is where keys become
 * components (spec §9's table).
 */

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

export function NotificationIcon({
  iconKey,
  className,
}: {
  iconKey: NotificationIconKey;
  className?: string;
}) {
  const Icon = ICONS[iconKey];
  return <Icon className={className} />;
}

/**
 * Empty-inbox state (spec §9): the empty bell + "You're all caught up".
 * `className` carries each surface's own vertical padding.
 */
export function AllCaughtUp({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center px-6 text-center",
        className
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
