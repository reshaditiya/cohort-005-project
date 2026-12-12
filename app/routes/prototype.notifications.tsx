// PROTOTYPE — throwaway route for the notification-inbox prototype.
// Answers: how should the notifications page look and behave?
// Three variants live on `?variant=A|B|C` — see app/prototype/notification-inbox.tsx.

import { and, eq } from "drizzle-orm";
import type { Route } from "./+types/prototype.notifications";
import { db } from "~/db";
import { teamMembers, TeamMemberRole, users } from "~/db/schema";
import { getCurrentUserId } from "~/lib/session";
import { NotificationsPagePrototype } from "~/prototype/notification-inbox";

export async function loader({ request }: Route.LoaderArgs) {
  if (!import.meta.env.DEV) {
    throw new Response("Not Found", { status: 404 });
  }

  const userId = await getCurrentUserId(request);
  if (!userId) return { currentUser: null, isTeamAdmin: false };

  const user = db.select().from(users).where(eq(users.id, userId)).get();
  if (!user) return { currentUser: null, isTeamAdmin: false };

  const teamMembership = db
    .select()
    .from(teamMembers)
    .where(
      and(
        eq(teamMembers.userId, userId),
        eq(teamMembers.role, TeamMemberRole.Admin)
      )
    )
    .get();

  return {
    currentUser: {
      id: user.id,
      name: user.name,
      role: user.role,
      avatarUrl: user.avatarUrl ?? null,
    },
    isTeamAdmin: !!teamMembership,
  };
}

export default function PrototypeNotificationsRoute({
  loaderData,
}: Route.ComponentProps) {
  return (
    <NotificationsPagePrototype
      user={loaderData.currentUser}
      isTeamAdmin={loaderData.isTeamAdmin}
    />
  );
}