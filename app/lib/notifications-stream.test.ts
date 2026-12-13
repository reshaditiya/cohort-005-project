import { describe, expect, it } from "vitest";
import { detectInboxChange } from "./notifications-stream";

describe("detectInboxChange", () => {
  it("stays silent when neither the unread count nor the newest id moved", () => {
    expect(
      detectInboxChange({ unread: 3, maxId: 42 }, { unread: 3, maxId: 42 })
    ).toBeNull();
  });

  it("stays silent for an empty inbox seen twice", () => {
    expect(
      detectInboxChange({ unread: 0, maxId: null }, { unread: 0, maxId: null })
    ).toBeNull();
  });

  it("pings when only the unread count moves — a mark-read landing from another tab", () => {
    expect(detectInboxChange({ unread: 3, maxId: 42 }, { unread: 2, maxId: 42 })).toEqual({
      unread: 2,
      maxId: 42,
    });
  });

  it("pings when only the newest id moves — an insert and a read cancelling out in one tick", () => {
    expect(detectInboxChange({ unread: 2, maxId: 42 }, { unread: 2, maxId: 43 })).toEqual({
      unread: 2,
      maxId: 43,
    });
  });

  it("pings when both numbers move", () => {
    expect(detectInboxChange({ unread: 2, maxId: 42 }, { unread: 4, maxId: 45 })).toEqual({
      unread: 4,
      maxId: 45,
    });
  });

  it("pings when the first row lands in an empty inbox (maxId null becomes a number)", () => {
    expect(detectInboxChange({ unread: 0, maxId: null }, { unread: 1, maxId: 7 })).toEqual({
      unread: 1,
      maxId: 7,
    });
  });

  it("pings when mark-all-read empties the badge without any new row", () => {
    expect(detectInboxChange({ unread: 5, maxId: 9 }, { unread: 0, maxId: 9 })).toEqual({
      unread: 0,
      maxId: 9,
    });
  });

  it("never mutates the cursor it was given", () => {
    const cursor = { unread: 3, maxId: 42 };
    detectInboxChange(cursor, { unread: 1, maxId: 42 });
    expect(cursor).toEqual({ unread: 3, maxId: 42 });
  });
});
