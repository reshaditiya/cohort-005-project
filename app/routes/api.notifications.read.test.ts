import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The action reaches the session and the database only through module
// boundaries. Mock the session user directly (precedent:
// country.server.test.ts) and swap the lazy `~/db` proxy for the in-memory
// test database (precedent: createTestDb + the real drizzle/ migrations).
const session = vi.hoisted(() => ({ userId: null as number | null }));

vi.mock("~/lib/session", () => ({
  getCurrentUserId: async () => session.userId,
}));

vi.mock("~/db", async () => {
  const { createTestDb } = await import("~/test/setup");
  return { db: createTestDb() };
});

import { db } from "~/db";
import { notifications, UserRole } from "~/db/schema";
import { seedBaseData } from "~/test/setup";
import type { Route } from "./+types/api.notifications.read";
import { action } from "./api.notifications.read";

const base = seedBaseData(db);

/** POST the read-action body the way the client's useFetcher would. */
function postAction(body: unknown) {
  return new Request("http://localhost/api/notifications/read", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function runAction(body: unknown) {
  return action({ request: postAction(body) } as Route.ActionArgs);
}

/** Insert one S6 notification for `userId`; S6's payload is the minimal valid one. */
function insertNotification(userId: number, readAt: string | null = null) {
  return db
    .insert(notifications)
    .values({
      userId,
      eventType: "S6",
      payload: { eventType: "S6", role: UserRole.Student },
      readAt,
    })
    .returning()
    .get();
}

function getRow(id: number) {
  return db.select().from(notifications).where(eq(notifications.id, id)).get();
}

describe("POST /api/notifications/read", () => {
  beforeEach(() => {
    db.delete(notifications).run();
    session.userId = base.user.id;
  });

  it("rejects with 401 when there is no session user", async () => {
    session.userId = null;

    await expect(runAction({ intent: "mark-all-read" })).rejects.toMatchObject({
      data: "Unauthorized",
      init: { status: 401 },
    });
  });

  it("mark-read stamps readAt with the current time on the user's unread row", async () => {
    const row = insertNotification(base.user.id);
    const before = new Date().toISOString();

    await expect(
      runAction({ intent: "mark-read", notificationId: row.id })
    ).resolves.toEqual({
      success: true,
    });

    const readAt = getRow(row.id)?.readAt;
    expect(typeof readAt).toBe("string");
    if (typeof readAt === "string") {
      // ISO strings compare lexicographically: now must fall inside the window.
      expect(readAt >= before).toBe(true);
      expect(readAt <= new Date().toISOString()).toBe(true);
    }
  });

  it("mark-read on an already-read row is a no-op — the first read time survives", async () => {
    const firstRead = "2026-01-01T00:00:00.000Z";
    const row = insertNotification(base.user.id, firstRead);

    await runAction({ intent: "mark-read", notificationId: row.id });

    expect(getRow(row.id)?.readAt).toBe(firstRead);
  });

  it("mark-unread clears readAt on the user's read row", async () => {
    const row = insertNotification(base.user.id, "2026-01-01T00:00:00.000Z");

    await expect(
      runAction({ intent: "mark-unread", notificationId: row.id })
    ).resolves.toEqual({
      success: true,
    });

    expect(getRow(row.id)?.readAt).toBeNull();
  });

  it("mark-all-read stamps now on all the user's unread rows, leaving read time and other users alone", async () => {
    const mineUnread1 = insertNotification(base.user.id);
    const mineUnread2 = insertNotification(base.user.id);
    const firstRead = "2026-01-01T00:00:00.000Z";
    const mineRead = insertNotification(base.user.id, firstRead);
    const theirsUnread = insertNotification(base.instructor.id);
    const before = new Date().toISOString();

    await expect(runAction({ intent: "mark-all-read" })).resolves.toEqual({
      success: true,
    });

    const readAt1 = getRow(mineUnread1.id)?.readAt;
    const readAt2 = getRow(mineUnread2.id)?.readAt;
    expect(typeof readAt1).toBe("string");
    expect(typeof readAt2).toBe("string");
    if (typeof readAt1 === "string") {
      expect(readAt1 >= before).toBe(true);
      expect(readAt1 <= new Date().toISOString()).toBe(true);
    }
    expect(getRow(mineRead.id)?.readAt).toBe(firstRead);
    expect(getRow(theirsUnread.id)?.readAt).toBeNull();
  });

  it("rejects an invalid body with 400", async () => {
    // Unknown intent, missing intent, wrong field type, and a missing id on a
    // single-row intent are all invalid bodies (spec §7: 404 is reserved for
    // ids that don't exist or aren't the user's).
    for (const body of [
      { intent: "self-destruct" },
      { notificationId: 1 },
      { intent: "mark-read" },
      { intent: "mark-unread" },
      { intent: "mark-read", notificationId: "42" },
      { intent: "mark-read", notificationId: 1.5 },
    ]) {
      await expect(runAction(body)).rejects.toMatchObject({
        data: "Invalid parameters",
        init: { status: 400 },
      });
    }
  });

  it("rejects a non-JSON body with 400, not a 500", async () => {
    const request = new Request("http://localhost/api/notifications/read", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "intent=mark-all-read",
    });

    await expect(
      action({ request } as Route.ActionArgs)
    ).rejects.toMatchObject({
      data: "Invalid parameters",
      init: { status: 400 },
    });
  });

  it("answers 404 when the notificationId does not exist", async () => {
    insertNotification(base.user.id); // authenticated user, unrelated id

    await expect(
      runAction({ intent: "mark-read", notificationId: 999_999 })
    ).rejects.toMatchObject({ data: "Not found", init: { status: 404 } });
  });

  it("answers 404 — without leaking or touching — a notification owned by another user", async () => {
    const theirs = insertNotification(base.instructor.id);

    await expect(
      runAction({ intent: "mark-read", notificationId: theirs.id })
    ).rejects.toMatchObject({ data: "Not found", init: { status: 404 } });

    // Same 404 shape as a nonexistent id (no existence leak), and no state change.
    expect(getRow(theirs.id)?.readAt).toBeNull();
  });
});
