import { describe, expect, it } from "vitest";
import { UserRole } from "~/db/schema";
import type {
  NotificationEventType,
  NotificationPayloadByEvent,
  NotificationRow,
  NotificationRowFor,
} from "./notifications";
import { getDecisionNote, renderNotification } from "./notifications";

/** Build a raw row the way a loader would pass it through. */
function rowFor<T extends NotificationEventType>(
  eventType: T,
  fields: Omit<NotificationPayloadByEvent[T], "eventType">
): NotificationRowFor<T> {
  return {
    id: 1,
    userId: 42,
    eventType,
    payload: { eventType, ...fields } as NotificationPayloadByEvent[T],
    readAt: null,
    createdAt: "2026-12-13T10:00:00.000Z",
  };
}

describe("renderNotification", () => {
  describe("S1 — enrollment granted, Individual Purchase", () => {
    it("greets the buyer and links to the course welcome page", () => {
      const rendered = renderNotification(
        rowFor("S1", {
          courseTitle: "Watercolor Basics",
          courseSlug: "watercolor-basics",
        })
      );

      expect(rendered.title).toBe(
        "You're enrolled in Watercolor Basics. Start watching."
      );
      expect(rendered.href).toBe("/courses/watercolor-basics/welcome");
      expect(rendered.kindLabel).toBe("Enrollment");
      expect(rendered.iconKey).toBe("graduation-cap");
      // No decision note on this event: the snippet falls back to the kind label.
      expect(rendered.snippet).toBe("Enrollment");
    });
  });

  describe("S2 — enrollment granted, Seat claim", () => {
    it("confirms the seat claim to the claimant with the welcome link", () => {
      const rendered = renderNotification(
        rowFor("S2", {
          courseTitle: "Portrait Drawing",
          courseSlug: "portrait-drawing",
        })
      );

      expect(rendered.title).toBe(
        "Seat claimed — you're enrolled in Portrait Drawing."
      );
      expect(rendered.href).toBe("/courses/portrait-drawing/welcome");
      expect(rendered.kindLabel).toBe("Enrollment");
      expect(rendered.iconKey).toBe("graduation-cap");
      expect(rendered.snippet).toBe("Enrollment");
    });
  });

  describe("I3 — new Enrollment, Individual Purchase (Instructor view)", () => {
    it("names the buyer and links to the instructor course page", () => {
      const rendered = renderNotification(
        rowFor("I3", {
          actorName: "Maya Lind",
          courseTitle: "Watercolor Basics",
          courseId: 7,
        })
      );

      expect(rendered.title).toBe("Maya Lind purchased Watercolor Basics.");
      expect(rendered.href).toBe("/instructor/7");
      expect(rendered.kindLabel).toBe("Enrollment");
      // I3/I4 share the kind label but use the team icon, not the cap.
      expect(rendered.iconKey).toBe("users");
      expect(rendered.snippet).toBe("Enrollment");
    });
  });

  describe("I4 — new Enrollment, Seat claim (Instructor view)", () => {
    it("names the claimant and links to the instructor course page", () => {
      const rendered = renderNotification(
        rowFor("I4", {
          actorName: "Omar Haddad",
          courseTitle: "Gouache Landscapes",
          courseId: 12,
        })
      );

      expect(rendered.title).toBe("Omar Haddad claimed a seat on Gouache Landscapes.");
      expect(rendered.href).toBe("/instructor/12");
      expect(rendered.kindLabel).toBe("Enrollment");
      expect(rendered.iconKey).toBe("users");
    });
  });

  describe("S3 — reply to your question", () => {
    it("links to the lesson with the reply's comment anchor", () => {
      const rendered = renderNotification(
        rowFor("S3", {
          actorName: "Priya Nair",
          courseSlug: "watercolor-basics",
          lessonId: 5,
          lessonTitle: "Wet-on-wet washes",
          commentId: 91,
        })
      );

      expect(rendered.title).toBe(
        "Priya Nair replied to your question in Wet-on-wet washes."
      );
      expect(rendered.href).toBe(
        "/courses/watercolor-basics/lessons/5?comment=91"
      );
      expect(rendered.kindLabel).toBe("Reply");
      expect(rendered.iconKey).toBe("message-square");
      expect(rendered.snippet).toBe("Reply");
    });
  });

  describe("I2 — reply to your comment (Instructor view)", () => {
    it("says 'comment', not 'question', and carries the same anchor", () => {
      const rendered = renderNotification(
        rowFor("I2", {
          actorName: "Tomás Rivera",
          courseSlug: "gouache-landscapes",
          lessonId: 3,
          lessonTitle: "Sky gradients",
          commentId: 77,
        })
      );

      expect(rendered.title).toBe(
        "Tomás Rivera replied to your comment in Sky gradients."
      );
      expect(rendered.href).toBe(
        "/courses/gouache-landscapes/lessons/3?comment=77"
      );
      expect(rendered.kindLabel).toBe("Reply");
      expect(rendered.iconKey).toBe("message-square");
    });
  });

  describe("I1 — new question on your lesson", () => {
    it("links to the staff question queue", () => {
      const rendered = renderNotification(
        rowFor("I1", {
          actorName: "Ada Q",
          lessonTitle: "Perspective grids",
        })
      );

      expect(rendered.title).toBe("Ada Q asked a question in Perspective grids.");
      expect(rendered.href).toBe("/instructor/questions");
      expect(rendered.kindLabel).toBe("Question");
      expect(rendered.iconKey).toBe("message-square");
    });
  });

  describe("S4 — refund request approved", () => {
    it("renders the amount through formatPrice and links to settings", () => {
      const rendered = renderNotification(
        rowFor("S4", {
          courseTitle: "Watercolor Basics",
          amountCents: 4500,
          decisionNote: null,
        })
      );

      expect(rendered.title).toBe(
        "Your refund for Watercolor Basics was approved. $45.00 is on its way back to you."
      );
      expect(rendered.href).toBe("/settings");
      expect(rendered.kindLabel).toBe("Refund");
      expect(rendered.iconKey).toBe("receipt");
      // Null decision note → snippet falls back to the kind label.
      expect(rendered.snippet).toBe("Refund");
    });

    it("uses the decision note as the snippet when present", () => {
      const rendered = renderNotification(
        rowFor("S4", {
          courseTitle: "Watercolor Basics",
          amountCents: 4500,
          decisionNote: "Approved — the lessons were unusable on mobile.",
        })
      );

      expect(rendered.snippet).toBe(
        "Approved — the lessons were unusable on mobile."
      );
    });
  });

  describe("S5 — refund request declined", () => {
    it("carries the mandatory decision note as the snippet", () => {
      const rendered = renderNotification(
        rowFor("S5", {
          courseTitle: "Gouache Landscapes",
          decisionNote: "The viewing window has passed.",
        })
      );

      expect(rendered.title).toBe(
        "Your refund request for Gouache Landscapes was declined."
      );
      expect(rendered.href).toBe("/settings");
      expect(rendered.kindLabel).toBe("Refund");
      expect(rendered.iconKey).toBe("receipt");
      expect(rendered.snippet).toBe("The viewing window has passed.");
    });
  });

  describe("S6 — role changed", () => {
    it("names the new role and links to that role's home", () => {
      const rendered = renderNotification(
        rowFor("S6", { role: UserRole.Instructor })
      );

      expect(rendered.title).toBe("Your role is now Instructor.");
      expect(rendered.href).toBe("/instructor");
      expect(rendered.kindLabel).toBe("Role");
      expect(rendered.iconKey).toBe("shield");
    });

    it("renders the admin role as 'Platform Admin' linking to the users page", () => {
      const rendered = renderNotification(rowFor("S6", { role: UserRole.Admin }));

      expect(rendered.title).toBe("Your role is now Platform Admin.");
      expect(rendered.href).toBe("/admin/users");
    });

    it("links a demoted student to the dashboard", () => {
      const rendered = renderNotification(rowFor("S6", { role: UserRole.Student }));

      expect(rendered.title).toBe("Your role is now Student.");
      expect(rendered.href).toBe("/dashboard");
    });
  });

  describe("I5 — new rating, first only", () => {
    it("renders the star value and links to the public course page", () => {
      const rendered = renderNotification(
        rowFor("I5", {
          actorName: "Maya Lind",
          courseTitle: "Watercolor Basics",
          courseSlug: "watercolor-basics",
          rating: 4,
        })
      );

      expect(rendered.title).toBe("Maya Lind rated Watercolor Basics 4★.");
      expect(rendered.href).toBe("/courses/watercolor-basics");
      expect(rendered.kindLabel).toBe("Rating");
      expect(rendered.iconKey).toBe("star");
    });
  });

  describe("I6 — refund request opened (Instructor awareness)", () => {
    it("tells the instructor admins will decide", () => {
      const rendered = renderNotification(
        rowFor("I6", {
          actorName: "Sam Okafor",
          courseTitle: "Portrait Drawing",
          courseId: 9,
        })
      );

      expect(rendered.title).toBe(
        "Sam Okafor requested a refund on Portrait Drawing. Platform Admins will decide."
      );
      expect(rendered.href).toBe("/instructor/9");
      expect(rendered.kindLabel).toBe("Refund Request");
      expect(rendered.iconKey).toBe("receipt");
    });
  });

  describe("A1 — new Refund Request (Platform Admins)", () => {
    it("includes the amount in parentheses", () => {
      const rendered = renderNotification(
        rowFor("A1", {
          actorName: "Sam Okafor",
          courseTitle: "Gouache Landscapes",
          amountCents: 2999,
        })
      );

      expect(rendered.title).toBe(
        "Sam Okafor requested a refund on Gouache Landscapes ($29.99)."
      );
      expect(rendered.href).toBe("/admin/refunds");
      expect(rendered.kindLabel).toBe("Refund Request");
      expect(rendered.iconKey).toBe("receipt");
    });
  });

  describe("I7 — course published by a Platform Admin", () => {
    it("announces the course is live", () => {
      const rendered = renderNotification(
        rowFor("I7", { courseTitle: "Ink & Wash", courseId: 21 })
      );

      expect(rendered.title).toBe("Ink & Wash is now live.");
      expect(rendered.href).toBe("/instructor/21");
      expect(rendered.kindLabel).toBe("Course");
      expect(rendered.iconKey).toBe("book-open");
    });
  });

  describe("I8 — course archived by a Platform Admin", () => {
    it("names a Platform Admin as the actor", () => {
      const rendered = renderNotification(
        rowFor("I8", { courseTitle: "Ink & Wash", courseId: 21 })
      );

      expect(rendered.title).toBe("Ink & Wash was archived by a Platform Admin.");
      expect(rendered.href).toBe("/instructor/21");
      expect(rendered.kindLabel).toBe("Course");
      expect(rendered.iconKey).toBe("book-open");
    });
  });

  describe("T1 — seat claimed on your licence", () => {
    it("addresses the Team Admin as the licence owner", () => {
      const rendered = renderNotification(
        rowFor("T1", { actorName: "Jonas We", courseTitle: "Watercolor Basics" })
      );

      expect(rendered.title).toBe(
        "Jonas We claimed a seat on your Team Licence for Watercolor Basics."
      );
      expect(rendered.href).toBe("/team");
      expect(rendered.kindLabel).toBe("Seat claim");
      expect(rendered.iconKey).toBe("users-round");
    });
  });

  describe("T2 — Team Licence refund approved (the longest copy)", () => {
    it("names the licence, amount and cancelled seats", () => {
      const rendered = renderNotification(
        rowFor("T2", {
          courseTitle: "Watercolor Basics",
          amountCents: 120000,
          seatsCancelled: 5,
          decisionNote: null,
        })
      );

      expect(rendered.title).toBe(
        "Your refund for the Watercolor Basics Team Licence was approved. " +
          "$1200.00 is on its way back. 5 unclaimed seats were cancelled."
      );
      expect(rendered.href).toBe("/team");
      expect(rendered.kindLabel).toBe("Team Licence refund");
      expect(rendered.iconKey).toBe("receipt");
      expect(rendered.snippet).toBe("Team Licence refund");
    });

    it("surfaces a decision note in the snippet when present", () => {
      const rendered = renderNotification(
        rowFor("T2", {
          courseTitle: "Watercolor Basics",
          amountCents: 120000,
          seatsCancelled: 5,
          decisionNote: "Full refund issued.",
        })
      );

      expect(rendered.snippet).toBe("Full refund issued.");
    });
  });

  describe("T3 — Team Licence refund declined", () => {
    it("uses S5 wording with the licence named", () => {
      const rendered = renderNotification(
        rowFor("T3", {
          courseTitle: "Gouache Landscapes",
          decisionNote: "Seats were already claimed.",
        })
      );

      expect(rendered.title).toBe(
        "Your refund request for the Gouache Landscapes Team Licence was declined."
      );
      expect(rendered.href).toBe("/team");
      expect(rendered.kindLabel).toBe("Team Licence refund");
      expect(rendered.iconKey).toBe("receipt");
      expect(rendered.snippet).toBe("Seats were already claimed.");
    });
  });
});

describe("getDecisionNote (spec §5: the one note-extraction, shared by render + page)", () => {
  it("returns the note for a declined refund (S5: mandatory string)", () => {
    const row = rowFor("S5", {
      courseTitle: "Watercolor Basics",
      decisionNote: "Past the 14-day window.",
    });

    expect(getDecisionNote(row)).toBe("Past the 14-day window.");
  });

  it("returns the note for an approved refund carrying one (T2)", () => {
    const row = rowFor("T2", {
      courseTitle: "Watercolor Basics",
      amountCents: 120000,
      seatsCancelled: 5,
      decisionNote: "Full refund issued.",
    });

    expect(getDecisionNote(row)).toBe("Full refund issued.");
  });

  it("returns null when the optional note is null (S4) or blank", () => {
    const nullNote = rowFor("S4", {
      courseTitle: "Watercolor Basics",
      amountCents: 4900,
      decisionNote: null,
    });
    const blankNote = rowFor("S5", {
      courseTitle: "Watercolor Basics",
      decisionNote: "",
    });

    expect(getDecisionNote(nullNote)).toBeNull();
    expect(getDecisionNote(blankNote)).toBeNull();
  });

  it("returns null for events without the field at all — no payload-key branching at call sites", () => {
    const row = rowFor("S3", {
      actorName: "Ada",
      courseSlug: "watercolor-basics",
      lessonId: 3,
      lessonTitle: "Wet-on-wet",
      commentId: 88,
    });

    expect(getDecisionNote(row)).toBeNull();
  });
});
