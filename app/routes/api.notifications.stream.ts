import { data } from "react-router";
import { eq, sql } from "drizzle-orm";
import type { Route } from "./+types/api.notifications.stream";
import { db } from "~/db";
import { notifications } from "~/db/schema";
import { detectInboxChange, type InboxState } from "~/lib/notifications-stream";
import { getCurrentUserId } from "~/lib/session";

/**
 * SSE notification stream (spec §8) — ping-only, poll-backed.
 *
 * The stream carries no notification data and no `id:` field: it sends a
 * `retry:` directive, state-change pings, and comment-line heartbeats, and
 * loaders stay the single data path. No registry, no replay, no
 * `Last-Event-ID` handling.
 */

/** Aggregate state per poll — one sub-millisecond query, watching *state*. */
function readInboxState(userId: number): InboxState {
  const row = db
    .select({
      unread: sql<number>`count(*) filter (where ${notifications.readAt} is null)`,
      maxId: sql<number | null>`max(${notifications.id})`,
    })
    .from(notifications)
    .where(eq(notifications.userId, userId))
    .get();

  // An aggregate always yields one row; the fallbacks only satisfy the type.
  return { unread: row?.unread ?? 0, maxId: row?.maxId ?? null };
}

const POLL_INTERVAL_MS = 1000;
const HEARTBEAT_INTERVAL_MS = 15_000; // under nginx's 60 s idle default
const MAX_LIFETIME_MS = 240_000; // heals stale identity; clients auto-reconnect

export async function loader({ request }: Route.LoaderArgs) {
  // Same-origin cookies ride EventSource automatically. Identity is frozen at
  // connect — the bounded lifetime below is what heals a stale one.
  const userId = await getCurrentUserId(request);
  if (!userId) {
    throw data("Unauthorized", { status: 401 });
  }

  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  let lifetimeTimer: ReturnType<typeof setTimeout> | undefined;
  let cleanedUp = false;

  // Idempotent teardown: reached by request abort AND by stream cancel().
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    clearInterval(pollTimer);
    clearInterval(heartbeatTimer);
    clearTimeout(lifetimeTimer);
    request.signal.removeEventListener("abort", cleanup);
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      const close = () => {
        try {
          controller.close();
        } catch {
          // Already closed or errored — nothing left to settle.
        }
      };
      const teardown = () => {
        cleanup();
        close();
      };
      const send = (frame: string) => {
        try {
          controller.enqueue(encoder.encode(frame));
        } catch {
          teardown(); // consumer is gone; a failed write ends the stream
        }
      };

      send("retry: 3000\n\n");

      // A transient DB failure must not escape an interval callback (an
      // uncaught throw there takes the whole process down) — retry next tick.
      const readState = (): InboxState | undefined => {
        try {
          return readInboxState(userId);
        } catch {
          return undefined;
        }
      };

      // Initial state is read, never announced — no initial ping; the client
      // refetches on `open`. A failed read is retried by the first poll.
      let cursor = readState();

      pollTimer = setInterval(() => {
        const next = readState();
        if (!next) return; // transient failure — the next tick retries
        const changed = cursor ? detectInboxChange(cursor, next) : null;
        cursor = next;
        if (changed) {
          send("event: ping\ndata: changed\n\n");
        }
      }, POLL_INTERVAL_MS);

      heartbeatTimer = setInterval(() => send(": hb\n\n"), HEARTBEAT_INTERVAL_MS);

      // Bounded lifetime: stock react-router-serve waits on open streams,
      // so end it ourselves — the client reconnects and refetches.
      lifetimeTimer = setTimeout(teardown, MAX_LIFETIME_MS);
    },
    cancel() {
      cleanup();
    },
  });

  request.signal.addEventListener("abort", cleanup);

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
