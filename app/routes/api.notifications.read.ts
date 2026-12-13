import { data } from "react-router";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Route } from "./+types/api.notifications.read";
import { db } from "~/db";
import { notifications } from "~/db/schema";
import { getCurrentUserId } from "~/lib/session";
import { parseJsonBody } from "~/lib/validation";

/**
 * Read actions (spec §7) — one resource route for mark-read / mark-unread /
 * mark-all-read, following the `api.video-tracking.ts` pattern: action only,
 * no default export, `throw data(...)` rejections. Dropdown and page both
 * call it via `useFetcher`; revalidation does the rest.
 */

/**
 * One intent decides the body shape: the single-row intents carry their id,
 * mark-all-read doesn't. A missing id there is an invalid body (400), not a
 * lookup miss — 404 stays reserved for nonexistent/other-user ids (spec §7).
 */
const readIntentSchema = z.discriminatedUnion("intent", [
  z.object({
    intent: z.literal("mark-read"),
    notificationId: z.number().int(),
  }),
  z.object({
    intent: z.literal("mark-unread"),
    notificationId: z.number().int(),
  }),
  z.object({
    intent: z.literal("mark-all-read"),
    notificationId: z.number().int().optional(),
  }),
]);

export async function action({ request }: Route.ActionArgs) {
  const userId = await getCurrentUserId(request);
  if (!userId) {
    throw data("Unauthorized", { status: 401 });
  }

  const parsed = await parseJsonBody(request, readIntentSchema);
  if (!parsed.success) {
    throw data("Invalid parameters", { status: 400 });
  }

  const { intent, notificationId } = parsed.data;
  const now = new Date().toISOString();

  if (intent === "mark-all-read") {
    // The user's own null rows only; already-read timestamps survive.
    db.update(notifications)
      .set({ readAt: now })
      .where(
        and(eq(notifications.userId, userId), isNull(notifications.readAt))
      )
      .run();
    return { success: true };
  }

  // mark-read / mark-unread target a single row; the schema guarantees the id
  // is present (also narrows notificationId for the writes).
  // Ownership check — another user's row answers 404 just like a nonexistent
  // one, so the API never leaks which notifications exist.
  const owned = db
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        eq(notifications.id, notificationId),
        eq(notifications.userId, userId)
      )
    )
    .get();
  if (!owned) {
    throw data("Not found", { status: 404 });
  }

  // mark-read stamps only rows currently null (re-reading keeps the first
  // read time); mark-unread clears unconditionally.
  if (intent === "mark-read") {
    db.update(notifications)
      .set({ readAt: now })
      .where(
        and(eq(notifications.id, notificationId), isNull(notifications.readAt))
      )
      .run();
  } else {
    db.update(notifications)
      .set({ readAt: null })
      .where(eq(notifications.id, notificationId))
      .run();
  }

  return { success: true };
}
