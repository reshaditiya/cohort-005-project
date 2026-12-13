import { z } from "zod";

/**
 * Notifications-page pure logic (spec §9), colocated with the client-safe
 * shared module's consumers like `notification-bell.ts`: the `?selected=`
 * parsing, the mark-read-on-selection decision, and the pane-state conditions
 * are separated from the route so they can be tested without a DOM (the repo
 * has no component-test convention).
 */

/** The row fields the page logic needs; `NotificationRow` satisfies it. */
export interface SelectableRow {
  id: number;
  readAt: string | null;
}

/** A plain positive integer, coerced from a digits-only string (zod precedent: `parseParams`). */
const selectedIdSchema = z
  .string()
  .regex(/^\d+$/)
  .transform((raw) => Number(raw))
  .pipe(z.number().int().positive());

/**
 * Parse the `?selected={id}` search param. Only a plain positive integer is a
 * selection; anything else (missing, junk, `0`, negatives, decimals) means
 * "no selection", so a hand-edited URL can never smuggle in a non-id query.
 */
export function parseSelectedId(raw: string | null): number | null {
  const result = selectedIdSchema.safeParse(raw);
  return result.success ? result.data : null;
}

/**
 * Which id marking-read-on-selection targets (spec §9): the selected row, and
 * only when it is the user's own (the loader rows already are) and unread.
 * Clicking a row and arriving with `?selected=` share this one decision; the
 * detail toggle reverses it afterwards, so revalidation must never re-mark.
 */
export function readMarkOnSelect(
  rows: readonly SelectableRow[],
  selectedId: number | null
): number | null {
  if (selectedId === null) return null;
  const row = rows.find((r) => r.id === selectedId);
  return row && row.readAt === null ? row.id : null;
}

/** Which state the panes render (spec §9's empty states included). */
export type PageStatus = "no-notifications" | "no-selection" | "detail";

/**
 * Empty states take precedence in order: an empty inbox shows
 * "no notifications" even with a `?selected=` param, and an id that is not in
 * the inbox (another user's row, a deleted row) degrades to "no selection" —
 * the detail never renders a row the user doesn't own.
 */
export function pageStatus(
  rows: readonly SelectableRow[],
  selectedId: number | null
): PageStatus {
  if (rows.length === 0) return "no-notifications";
  if (selectedId === null || !rows.some((r) => r.id === selectedId)) {
    return "no-selection";
  }
  return "detail";
}
