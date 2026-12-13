/**
 * The aggregate state a notification stream polls for — the shape of the
 * one `count(*) filter (where read_at is null) ... max(id) ...` query (spec §8).
 */
export type InboxState = {
  /** Unread count — moving down propagates marks-read across tabs. */
  unread: number;
  /** Newest row id, null while the inbox is empty. */
  maxId: number | null;
};

/**
 * Change detection for the SSE stream's in-memory cursor.
 *
 * Compares a freshly-read inbox state with the cursor the last poll settled
 * on: returns the new state when anything moved, or null when the stream
 * should stay silent. Watching *state* (not inserts) is what carries a
 * mark-read made in one tab to every other open tab.
 */
export function detectInboxChange(
  cursor: InboxState,
  state: InboxState
): InboxState | null {
  if (cursor.unread === state.unread && cursor.maxId === state.maxId) {
    return null;
  }

  return state;
}
