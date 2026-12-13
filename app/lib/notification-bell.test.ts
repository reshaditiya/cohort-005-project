import { describe, expect, it } from "vitest";
import { UserRole } from "~/db/schema";
import type {
  NotificationEventType,
  NotificationPayloadByEvent,
  NotificationRow,
  NotificationRowFor,
} from "./notifications";
import { formatUnreadBadge, mapBellRows } from "./notification-bell";

/** Build a raw row the way a loader would pass it through (ticket A style). */
function rowFor<T extends NotificationEventType>(
  eventType: T,
  fields: Omit<NotificationPayloadByEvent[T], "eventType">,
  over: Partial<Pick<NotificationRowFor<T>, "id" | "readAt" | "createdAt">> = {}
): NotificationRowFor<T> {
  return {
    id: 1,
    userId: 42,
    eventType,
    payload: { eventType, ...fields } as NotificationPayloadByEvent[T],
    readAt: null,
    createdAt: "2026-12-13T10:00:00.000Z",
    ...over,
  };
}

describe("formatUnreadBadge", () => {
  it("hides the badge at zero unread", () => {
    expect(formatUnreadBadge(0)).toBeNull();
  });

  it("shows the plain count for 1 through 9", () => {
    expect(formatUnreadBadge(1)).toBe("1");
    expect(formatUnreadBadge(9)).toBe("9");
  });

  it("caps at \"9+\" from 10 upward", () => {
    expect(formatUnreadBadge(10)).toBe("9+");
    expect(formatUnreadBadge(42)).toBe("9+");
  });
});

describe("mapBellRows", () => {
  it("maps raw rows through renderNotification and flags unread from readAt", () => {
    const unread = rowFor("S1", {
      courseTitle: "Watercolor Basics",
      courseSlug: "watercolor-basics",
    });
    const read = rowFor(
      "I7",
      { courseTitle: "Sourdough Deep Dive", courseId: 7 },
      { readAt: "2026-12-13T11:00:00.000Z" }
    );

    expect(mapBellRows([unread, read])).toEqual([
      {
        id: 1,
        read: false,
        title: "You're enrolled in Watercolor Basics. Start watching.",
        snippet: "Enrollment",
        iconKey: "graduation-cap",
        createdAt: "2026-12-13T10:00:00.000Z",
      },
      {
        id: 1,
        read: true,
        title: "Sourdough Deep Dive is now live.",
        snippet: "Course",
        iconKey: "book-open",
        createdAt: "2026-12-13T10:00:00.000Z",
      },
    ]);
  });

  it("uses the decision note as the snippet when present", () => {
    const [row] = mapBellRows([
      rowFor("S4", {
        courseTitle: "Watercolor Basics",
        amountCents: 4900,
        decisionNote: "Happy to refund this one.",
      }),
    ]);

    expect(row?.snippet).toBe("Happy to refund this one.");
  });

  it("keeps the loader order for every row handed over (the query caps at 10)", () => {
    const rows = Array.from({ length: 11 }, (_, i) =>
      rowFor("S6", { role: UserRole.Student }, { id: 11 - i })
    );

    const mapped = mapBellRows(rows);

    expect(mapped).toHaveLength(11);
    expect(mapped.map((r) => r.id)).toEqual([
      11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1,
    ]);
  });

  it("maps an empty loader slice to an empty list", () => {
    expect(mapBellRows([])).toEqual([]);
  });
});
