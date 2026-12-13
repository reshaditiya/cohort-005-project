import { describe, expect, it } from "vitest";
import {
  pageStatus,
  parseSelectedId,
  readMarkOnSelect,
  type SelectableRow,
} from "./notifications-page";

/** Two rows of my own inbox: 7 unread, 6 read (ids literal, from the spec's scenario). */
const rows: SelectableRow[] = [
  { id: 7, readAt: null },
  { id: 6, readAt: "2026-12-12T09:00:00.000Z" },
];

describe("parseSelectedId", () => {
  it("parses a plain positive integer id", () => {
    expect(parseSelectedId("17")).toBe(17);
    expect(parseSelectedId("1")).toBe(1);
  });

  it("treats a missing or empty param as no selection", () => {
    expect(parseSelectedId(null)).toBeNull();
    expect(parseSelectedId("")).toBeNull();
  });

  it("rejects anything that is not a plain positive integer", () => {
    expect(parseSelectedId("abc")).toBeNull();
    expect(parseSelectedId("0")).toBeNull();
    expect(parseSelectedId("-3")).toBeNull();
    expect(parseSelectedId("1.5")).toBeNull();
    expect(parseSelectedId("1e3")).toBeNull();
    expect(parseSelectedId(" 7")).toBeNull();
  });
});

describe("readMarkOnSelect", () => {
  it("marks the selected unread row (click and arrival share this decision)", () => {
    expect(readMarkOnSelect(rows, 7)).toBe(7);
  });

  it("marks nothing when there is no selection", () => {
    expect(readMarkOnSelect(rows, null)).toBeNull();
  });

  it("marks nothing when the selected row is already read", () => {
    expect(readMarkOnSelect(rows, 6)).toBeNull();
  });

  it("marks nothing for an id outside the user's inbox (other user's row, deleted row)", () => {
    expect(readMarkOnSelect(rows, 999)).toBeNull();
  });

  it("marks nothing on an empty inbox", () => {
    expect(readMarkOnSelect([], 7)).toBeNull();
  });
});

describe("pageStatus", () => {
  it("shows the no-notifications state for an empty inbox", () => {
    expect(pageStatus([], null)).toBe("no-notifications");
  });

  it("shows the no-notifications state even when arriving with a selection", () => {
    expect(pageStatus([], 3)).toBe("no-notifications");
  });

  it("shows the no-selection state when the inbox has rows but none is selected", () => {
    expect(pageStatus(rows, null)).toBe("no-selection");
  });

  it("shows the no-selection state for an id outside the inbox, never another user's detail", () => {
    expect(pageStatus(rows, 999)).toBe("no-selection");
  });

  it("shows the detail for a selected row, read or unread", () => {
    expect(pageStatus(rows, 7)).toBe("detail");
    expect(pageStatus(rows, 6)).toBe("detail");
  });
});
