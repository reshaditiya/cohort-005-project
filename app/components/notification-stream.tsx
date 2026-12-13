import { useEffect, useRef } from "react";
import { useRevalidator } from "react-router";

interface NotificationStreamProps {
  /** Current user's id — null when signed out, and then no stream opens. */
  userId: number | null;
}

/**
 * Holds the notification SSE stream open for the current user (spec §8).
 * Headless: renders nothing, mounted once per tab by the app layout.
 *
 * Ping-only semantics — the stream carries no data, so every `open` and every
 * `ping` triggers one full revalidation; badge, dropdown, and any open page
 * converge in a single move, and loaders stay the data path.
 *
 * Keyed on the user id: a DevUI switch revalidates → new id → this effect
 * closes and reopens the stream under the fresh cookie. On `error` nothing
 * happens: EventSource reconnects on its own after the server's `retry: 3000`;
 * a non-200 fails the connection permanently and it stays dead until the next
 * navigation/remount — accepted for v1 (sessions here never expire).
 */
export function NotificationStream({ userId }: NotificationStreamProps) {
  const revalidator = useRevalidator();

  // Ref, not dependency: revalidator identity churn must never reopen the
  // stream (that would ping → revalidate → reconnect forever). The effect is
  // keyed on userId alone.
  const revalidateRef = useRef(revalidator.revalidate);
  revalidateRef.current = revalidator.revalidate;

  useEffect(() => {
    if (userId === null) return;

    const source = new EventSource("/api/notifications/stream");
    const revalidate = () => revalidateRef.current();
    source.addEventListener("open", revalidate);
    source.addEventListener("ping", revalidate);

    return () => source.close();
  }, [userId]);

  return null;
}
