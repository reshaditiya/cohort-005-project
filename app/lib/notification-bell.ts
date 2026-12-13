/**
 * Bell-dropdown pure logic, colocated with the client-safe shared module's
 * consumers. The badge cap and the dropdown row mapping are separated from
 * the component so they can be tested without a DOM (the repo has no
 * component-test convention).
 */
import type { NotificationIconKey, NotificationRow } from "./notifications";
import { renderNotification } from "./notifications";

/**
 * The unread-count badge label (spec §9): hidden at 0, capped at "9+".
 * Null means render nothing.
 */
export function formatUnreadBadge(count: number): string | null {
  if (count <= 0) return null;
  return count > 9 ? "9+" : String(count);
}

/** One dropdown row, ready to render (the deep-link `href` belongs to the page). */
export interface BellRow {
  id: number;
  read: boolean;
  title: string;
  snippet: string;
  iconKey: NotificationIconKey;
  createdAt: string;
}

/**
 * The dropdown slice (spec §9): the loader already hands over the latest 10
 * newest-first, so this only caps defensively, preserves that order, and
 * renders each row through the shared `renderNotification`.
 */
export function mapBellRows(rows: NotificationRow[]): BellRow[] {
  return rows.slice(0, 10).map((row) => {
    const { title, snippet, iconKey } = renderNotification(row);
    return {
      id: row.id,
      read: row.readAt !== null,
      title,
      snippet,
      iconKey,
      createdAt: row.createdAt,
    };
  });
}
