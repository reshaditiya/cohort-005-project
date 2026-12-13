import { describe, it, expect, beforeEach } from "vitest";
import { asc, eq } from "drizzle-orm";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { UserRole } from "~/db/schema";
import type { NotificationRow } from "~/lib/notifications";
import {
  getAllNotifications,
  getLatestNotifications,
  getUnreadCount,
  notify,
  type NotificationEvent,
} from "./notifications.server";
import * as notificationsServer from "./notifications.server";

type TestDb = ReturnType<typeof createTestDb>;

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let platformAdmin: typeof schema.users.$inferSelect;
let lessonId: number;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);

  platformAdmin = db
    .insert(schema.users)
    .values({ name: "Pat Admin", email: "pat@example.com", role: UserRole.Admin })
    .returning()
    .get();

  const module = db
    .insert(schema.modules)
    .values({ courseId: base.course.id, title: "Basics", position: 1 })
    .returning()
    .get();

  lessonId = db
    .insert(schema.lessons)
    .values({ moduleId: module.id, title: "Lesson 1", position: 1 })
    .returning()
    .get().id;
});

/** Every notification row in the inbox, oldest first — insertion order. */
function allRows(): NotificationRow[] {
  return db
    .select()
    .from(schema.notifications)
    .orderBy(asc(schema.notifications.id))
    .all();
}

function rowsFor(userId: number): NotificationRow[] {
  return allRows().filter((r) => r.userId === userId);
}

function addLearner(name: string) {
  return db
    .insert(schema.users)
    .values({
      name,
      email: `${name.toLowerCase().replace(/\s+/g, ".")}@example.com`,
      role: UserRole.Student,
    })
    .returning()
    .get();
}

function enroll(userId: number) {
  db.insert(schema.enrollments)
    .values({ userId, courseId: base.course.id })
    .run();
}

function buyLicence(buyerId: number, seats: number) {
  const team = db.insert(schema.teams).values({}).returning().get();
  const purchase = db
    .insert(schema.purchases)
    .values({ userId: buyerId, courseId: base.course.id, amountPaid: seats * 5900 })
    .returning()
    .get();
  const coupons = Array.from({ length: seats }, (_, i) =>
    db
      .insert(schema.coupons)
      .values({
        teamId: team.id,
        courseId: base.course.id,
        code: `SEAT-${buyerId}-${i}`,
        purchaseId: purchase.id,
      })
      .returning()
      .get()
  );
  return { team, purchase, coupons };
}

function claimSeat(couponId: number, claimantId: number) {
  db.update(schema.coupons)
    .set({ redeemedByUserId: claimantId, redeemedAt: new Date().toISOString() })
    .where(eq(schema.coupons.id, couponId))
    .run();
  db.insert(schema.enrollments)
    .values({ userId: claimantId, courseId: base.course.id })
    .run();
}

describe("notify", () => {
  describe("individual-purchase-confirmed (S1 + I3)", () => {
    it("notifies the buyer and the owning Instructor with snapshot payloads", () => {
      notify(db, {
        type: "individual-purchase-confirmed",
        actorId: base.user.id,
        courseId: base.course.id,
      } satisfies NotificationEvent);

      const rows = allRows();
      expect(rows).toHaveLength(2);

      expect(rows[0]).toMatchObject({
        userId: base.user.id,
        eventType: "S1",
        payload: {
          eventType: "S1",
          courseTitle: "Test Course",
          courseSlug: "test-course",
        },
      });
      expect(rows[1]).toMatchObject({
        userId: base.instructor.id,
        eventType: "I3",
        payload: {
          eventType: "I3",
          actorName: "Test User",
          courseTitle: "Test Course",
          courseId: base.course.id,
        },
      });
    });
  });

  describe("seat-redeemed (S2 + I4 + T1)", () => {
    it("notifies claimant, owning Instructor, and licence buyer — one row each", () => {
      const buyer = addLearner("Team Buyer");
      const claimant = addLearner("Anna Claim");
      const { purchase, coupons } = buyLicence(buyer.id, 2);
      claimSeat(coupons[0].id, claimant.id);

      notify(db, {
        type: "seat-redeemed",
        actorId: claimant.id,
        courseId: base.course.id,
        licencePurchaseId: purchase.id,
      } satisfies NotificationEvent);

      const rows = allRows();
      expect(rows.map((r) => r.eventType)).toEqual(["S2", "I4", "T1"]);
      expect(rows[0]).toMatchObject({
        userId: claimant.id,
        payload: {
          eventType: "S2",
          courseTitle: "Test Course",
          courseSlug: "test-course",
        },
      });
      expect(rows[1]).toMatchObject({
        userId: base.instructor.id,
        payload: {
          eventType: "I4",
          actorName: "Anna Claim",
          courseTitle: "Test Course",
          courseId: base.course.id,
        },
      });
      expect(rows[2]).toMatchObject({
        userId: buyer.id,
        payload: { eventType: "T1", actorName: "Anna Claim", courseTitle: "Test Course" },
      });
    });

    it("rule 14: no actor exclusion — a self-claim still notifies the buyer-Instructor's rows", () => {
      // Claimant is the licence buyer and the course's Instructor: S2, I4 and
      // T1 all fire at him (role overlap, rule 9: both role rows).
      const { purchase, coupons } = buyLicence(base.instructor.id, 1);
      claimSeat(coupons[0].id, base.instructor.id);

      notify(db, {
        type: "seat-redeemed",
        actorId: base.instructor.id,
        courseId: base.course.id,
        licencePurchaseId: purchase.id,
      });

      const rows = rowsFor(base.instructor.id);
      expect(rows.map((r) => r.eventType).sort()).toEqual(["I4", "S2", "T1"]);
    });

    it("S2/I4 do not depend on the licence read — a missing licence only skips T1", () => {
      const claimant = addLearner("Orphan Claim");

      notify(db, {
        type: "seat-redeemed",
        actorId: claimant.id,
        courseId: base.course.id,
        licencePurchaseId: 999_999,
      });

      // Rule 1: the claimant and Instructor rows still fire; only the
      // licence-buyer row needs the licence.
      expect(allRows().map((r) => r.eventType).sort()).toEqual(["I4", "S2"]);
      expect(rowsFor(claimant.id).map((r) => r.eventType)).toEqual(["S2"]);
    });
  });

  describe("refund-request-raised (I6 + A1)", () => {
    function buyForSelf(amountPaid: number, userId = base.user.id) {
      return db
        .insert(schema.purchases)
        .values({ userId, courseId: base.course.id, amountPaid })
        .returning()
        .get();
    }

    it("notifies the owning Instructor with I6 and every Platform Admin with A1", () => {
      const purchase = buyForSelf(7900);

      notify(db, {
        type: "refund-request-raised",
        actorId: base.user.id,
        purchaseId: purchase.id,
      });

      const rows = allRows();
      expect(rows.map((r) => r.eventType).sort()).toEqual(["A1", "I6"]);
      expect(rows.find((r) => r.eventType === "I6")).toMatchObject({
        userId: base.instructor.id,
        payload: {
          eventType: "I6",
          actorName: "Test User",
          courseTitle: "Test Course",
          courseId: base.course.id,
        },
      });
      expect(rows.find((r) => r.eventType === "A1")).toMatchObject({
        userId: platformAdmin.id,
        payload: {
          eventType: "A1",
          actorName: "Test User",
          courseTitle: "Test Course",
          amountCents: 7900,
        },
      });
    });

    it("rule 6: a Platform Admin requester is excluded from their own A1", () => {
      const purchase = buyForSelf(5900, platformAdmin.id);

      notify(db, {
        type: "refund-request-raised",
        actorId: platformAdmin.id,
        purchaseId: purchase.id,
      });

      expect(rowsFor(platformAdmin.id).map((r) => r.eventType)).toEqual([]);
      expect(allRows().map((r) => r.eventType)).toEqual(["I6"]);
    });

    it("rule 9: an Instructor who is also a Platform Admin gets both role rows (I6 + A1)", () => {
      const teachAdmin = db
        .insert(schema.users)
        .values({
          name: "Teach Admin",
          email: "teach.admin@example.com",
          role: UserRole.Admin,
        })
        .returning()
        .get();
      const course = db
        .insert(schema.courses)
        .values({
          title: "Overlap Course",
          slug: "overlap-course",
          description: "d",
          salesCopy: "s",
          instructorId: teachAdmin.id,
          categoryId: base.category.id,
          status: schema.CourseStatus.Published,
        })
        .returning()
        .get();
      const purchase = db
        .insert(schema.purchases)
        .values({ userId: base.user.id, courseId: course.id, amountPaid: 4900 })
        .returning()
        .get();

      notify(db, {
        type: "refund-request-raised",
        actorId: base.user.id,
        purchaseId: purchase.id,
      });

      const rows = rowsFor(teachAdmin.id);
      expect(rows.map((r) => r.eventType).sort()).toEqual(["A1", "I6"]);
    });
  });

  describe("refund-approved (S4 | T2 by rule 12)", () => {
    function buyForSelf(amountPaid: number, userId = base.user.id) {
      return db
        .insert(schema.purchases)
        .values({ userId, courseId: base.course.id, amountPaid })
        .returning()
        .get();
    }

    function approveIndividual(
      userId = base.user.id,
      overrides: Partial<typeof schema.refunds.$inferInsert> = {}
    ) {
      const purchase = buyForSelf(7900, userId);
      const refund = db
        .insert(schema.refunds)
        .values({
          purchaseId: purchase.id,
          reason: "Too hard",
          status: schema.RefundStatus.Approved,
          amountRefunded: 7900,
          resolvedAt: new Date().toISOString(),
          resolvedByUserId: platformAdmin.id,
          ...overrides,
        })
        .returning()
        .get();
      return { purchase, refund };
    }

    it("Individual Purchase notifies the buyer with S4, amounts per §5", () => {
      const { refund } = approveIndividual();

      notify(db, {
        type: "refund-approved",
        actorId: platformAdmin.id,
        refundRequestId: refund.id,
        seatsCancelled: 0,
      });

      expect(allRows()).toMatchObject([
        {
          userId: base.user.id,
          eventType: "S4",
          payload: {
            eventType: "S4",
            courseTitle: "Test Course",
            amountCents: 7900,
            decisionNote: null,
          },
        },
      ]);
    });

    it("§5: amountCents falls back to amountPaid when amountRefunded is null", () => {
      const { refund } = approveIndividual(base.user.id, { amountRefunded: null });

      notify(db, {
        type: "refund-approved",
        actorId: platformAdmin.id,
        refundRequestId: refund.id,
        seatsCancelled: 0,
      });

      expect(allRows()[0].payload).toMatchObject({ amountCents: 7900 });
    });

    it("decisionNote from the refund row is snapshotted", () => {
      const { refund } = approveIndividual(base.user.id, {
        decisionNote: "Hope the next one clicks.",
      });

      notify(db, {
        type: "refund-approved",
        actorId: platformAdmin.id,
        refundRequestId: refund.id,
        seatsCancelled: 0,
      });

      expect(allRows()[0].payload).toMatchObject({
        decisionNote: "Hope the next one clicks.",
      });
    });

    it("rule 12: coupons on the purchase make it a Team Licence → T2 with seatsCancelled", () => {
      const buyer = addLearner("Licence Lady");
      const { purchase } = buyLicence(buyer.id, 3);
      const refund = db
        .insert(schema.refunds)
        .values({
          purchaseId: purchase.id,
          reason: "Team folded",
          status: schema.RefundStatus.Approved,
          amountRefunded: 17700,
          resolvedByUserId: platformAdmin.id,
        })
        .returning()
        .get();

      notify(db, {
        type: "refund-approved",
        actorId: platformAdmin.id,
        refundRequestId: refund.id,
        seatsCancelled: 3,
      });

      expect(allRows()).toMatchObject([
        {
          userId: buyer.id,
          eventType: "T2",
          payload: {
            eventType: "T2",
            courseTitle: "Test Course",
            amountCents: 17700,
            seatsCancelled: 3,
            decisionNote: null,
          },
        },
      ]);
    });

    it("rule 8: the T2 recipient is the licence buyer even when a Team Admin member asks", () => {
      // Buyer and refund resolver differ — the row still lands with the buyer.
      const buyer = addLearner("Buyer B");
      const { purchase } = buyLicence(buyer.id, 1);
      const refund = db
        .insert(schema.refunds)
        .values({
          purchaseId: purchase.id,
          reason: "Changed plans",
          status: schema.RefundStatus.Approved,
          amountRefunded: 5900,
          resolvedByUserId: platformAdmin.id,
        })
        .returning()
        .get();

      notify(db, {
        type: "refund-approved",
        actorId: platformAdmin.id,
        refundRequestId: refund.id,
        seatsCancelled: 1,
      });

      expect(rowsFor(buyer.id).map((r) => r.eventType)).toEqual(["T2"]);
    });

    it("rule 4 (money yes): a lapsed buyer with no Enrollment still gets the decision", () => {
      const lapsed = addLearner("Lapsed Luc");
      const { refund } = approveIndividual(lapsed.id);
      // No enrollment row for lapsed — refund decisions ignore rule 4 entirely.

      notify(db, {
        type: "refund-approved",
        actorId: platformAdmin.id,
        refundRequestId: refund.id,
        seatsCancelled: 0,
      });

      expect(rowsFor(lapsed.id).map((r) => r.eventType)).toEqual(["S4"]);
    });
  });

  describe("refund-declined (S5 | T3 by rule 12)", () => {
    it("Individual Purchase notifies the buyer with S5 and the note", () => {
      const purchase = db
        .insert(schema.purchases)
        .values({ userId: base.user.id, courseId: base.course.id, amountPaid: 7900 })
        .returning()
        .get();
      const refund = db
        .insert(schema.refunds)
        .values({
          purchaseId: purchase.id,
          reason: "Meh",
          status: schema.RefundStatus.Declined,
          decisionNote: "Window passed.",
          resolvedByUserId: platformAdmin.id,
        })
        .returning()
        .get();

      notify(db, {
        type: "refund-declined",
        actorId: platformAdmin.id,
        refundRequestId: refund.id,
      });

      expect(allRows()).toMatchObject([
        {
          userId: base.user.id,
          eventType: "S5",
          payload: {
            eventType: "S5",
            courseTitle: "Test Course",
            decisionNote: "Window passed.",
          },
        },
      ]);
    });

    it("rule 12: a Team Licence decline sends T3 with Team-Licence payload to the buyer", () => {
      const buyer = addLearner("Declined Dan");
      const { purchase } = buyLicence(buyer.id, 2);
      const refund = db
        .insert(schema.refunds)
        .values({
          purchaseId: purchase.id,
          reason: "No",
          status: schema.RefundStatus.Declined,
          decisionNote: "Seats claimed.",
          resolvedByUserId: platformAdmin.id,
        })
        .returning()
        .get();

      notify(db, {
        type: "refund-declined",
        actorId: platformAdmin.id,
        refundRequestId: refund.id,
      });

      expect(allRows()).toMatchObject([
        {
          userId: buyer.id,
          eventType: "T3",
          payload: {
            eventType: "T3",
            courseTitle: "Test Course",
            decisionNote: "Seats claimed.",
          },
        },
      ]);
    });

    it("fails loudly when a declined refund carries no decision note", () => {
      const purchase = db
        .insert(schema.purchases)
        .values({
          userId: base.user.id,
          courseId: base.course.id,
          amountPaid: 7900,
        })
        .returning()
        .get();
      const refund = db
        .insert(schema.refunds)
        .values({
          purchaseId: purchase.id,
          reason: "Meh",
          status: schema.RefundStatus.Declined,
          decisionNote: null,
          resolvedByUserId: platformAdmin.id,
        })
        .returning()
        .get();

      // S5/T3's payload requires the note; never snapshot "" in its place.
      expect(() =>
        notify(db, {
          type: "refund-declined",
          actorId: platformAdmin.id,
          refundRequestId: refund.id,
        })
      ).toThrow(/without a decision note/);
      expect(allRows()).toEqual([]);
    });
  });

  describe("course-rated (I5)", () => {
    it("a first rating notifies the owning Instructor with the rating snapshot", () => {
      const student = addLearner("Rate R");
      enroll(student.id);
      db.insert(schema.courseRatings)
        .values({ userId: student.id, courseId: base.course.id, rating: 5 })
        .run();

      notify(db, {
        type: "course-rated",
        actorId: student.id,
        courseId: base.course.id,
        rating: 5,
        firstRating: true,
      });

      expect(allRows()).toMatchObject([
        {
          userId: base.instructor.id,
          eventType: "I5",
          payload: {
            eventType: "I5",
            actorName: "Rate R",
            courseTitle: "Test Course",
            courseSlug: "test-course",
            rating: 5,
          },
        },
      ]);
    });

    it("rule 7: a re-rate is silent", () => {
      const student = addLearner("Ret R");
      enroll(student.id);

      notify(db, {
        type: "course-rated",
        actorId: student.id,
        courseId: base.course.id,
        rating: 4,
        firstRating: false,
      });

      expect(allRows()).toEqual([]);
    });

    it("rule 2: the Instructor rating their own course gets no self-notification", () => {
      notify(db, {
        type: "course-rated",
        actorId: base.instructor.id,
        courseId: base.course.id,
        rating: 5,
        firstRating: true,
      });

      expect(allRows()).toEqual([]);
    });
  });

  describe("course-status-changed (I7 / I8)", () => {
    function setStatus(status: schema.CourseStatus) {
      db.update(schema.courses)
        .set({ status })
        .where(eq(schema.courses.id, base.course.id))
        .run();
    }

    it("a Platform Admin publishing notifies the owning Instructor with I7", () => {
      setStatus(schema.CourseStatus.Published);

      notify(db, {
        type: "course-status-changed",
        actorId: platformAdmin.id,
        courseId: base.course.id,
        status: schema.CourseStatus.Published,
      });

      expect(allRows()).toMatchObject([
        {
          userId: base.instructor.id,
          eventType: "I7",
          payload: {
            eventType: "I7",
            courseTitle: "Test Course",
            courseId: base.course.id,
          },
        },
      ]);
    });

    it("a Platform Admin archiving notifies with I8", () => {
      setStatus(schema.CourseStatus.Archived);

      notify(db, {
        type: "course-status-changed",
        actorId: platformAdmin.id,
        courseId: base.course.id,
        status: schema.CourseStatus.Archived,
      });

      expect(allRows()[0]).toMatchObject({ eventType: "I8" });
    });

    it("rule 11: the owning Instructor's own status change is silent", () => {
      setStatus(schema.CourseStatus.Archived);

      notify(db, {
        type: "course-status-changed",
        actorId: base.instructor.id,
        courseId: base.course.id,
        status: schema.CourseStatus.Archived,
      });

      expect(allRows()).toEqual([]);
    });

    it("rule 10: →draft never notifies", () => {
      setStatus(schema.CourseStatus.Draft);

      notify(db, {
        type: "course-status-changed",
        actorId: platformAdmin.id,
        courseId: base.course.id,
        status: schema.CourseStatus.Draft,
      });

      expect(allRows()).toEqual([]);
    });
  });

  describe("user-role-changed (S6)", () => {
    it("notifies only the affected user with the new role", () => {
      const student = addLearner("Promote P");
      db.update(schema.users)
        .set({ role: UserRole.Instructor })
        .where(eq(schema.users.id, student.id))
        .run();

      notify(db, {
        type: "user-role-changed",
        actorId: platformAdmin.id,
        userId: student.id,
        role: UserRole.Instructor,
      });

      expect(allRows()).toMatchObject([
        {
          userId: student.id,
          eventType: "S6",
          payload: { eventType: "S6", role: "instructor" },
        },
      ]);
    });
  });

  describe("payload discriminator (ticket A interface decision)", () => {
    it("keeps event_type equal to payload.eventType for every row notify writes", () => {
      const student = addLearner("Disc D");
      const purchase = db
        .insert(schema.purchases)
        .values({ userId: student.id, courseId: base.course.id, amountPaid: 100 })
        .returning()
        .get();

      notify(db, {
        type: "individual-purchase-confirmed",
        actorId: student.id,
        courseId: base.course.id,
      });
      notify(db, {
        type: "refund-request-raised",
        actorId: student.id,
        purchaseId: purchase.id,
      });

      const rows = allRows();
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row.payload.eventType).toBe(row.eventType);
      }
    });
  });

  describe("transaction safety", () => {
    it("notify runs on the caller's transaction handle and rolls back with it", () => {
      expect(() =>
        db.transaction((tx) => {
          notify(tx, {
            type: "individual-purchase-confirmed",
            actorId: base.user.id,
            courseId: base.course.id,
          });
          throw new Error("action failed");
        })
      ).toThrow("action failed");

      expect(allRows()).toEqual([]);
    });

    it("committed transactions keep the rows", () => {
      db.transaction((tx) => {
        notify(tx, {
          type: "individual-purchase-confirmed",
          actorId: base.user.id,
          courseId: base.course.id,
        });
      });

      expect(allRows()).toHaveLength(2);
    });
  });
});

describe("read queries", () => {
  function seedInbox(userId: number, count: number, readCount = 0) {
    for (let i = 0; i < count; i++) {
      const [row] = db
        .insert(schema.notifications)
        .values({
          userId,
          eventType: "S6",
          payload: { eventType: "S6", role: UserRole.Student },
        })
        .returning()
        .all();
      if (i < readCount) {
        db.update(schema.notifications)
          .set({ readAt: new Date().toISOString() })
          .where(eq(schema.notifications.id, row.id))
          .run();
      }
    }
  }

  it("getUnreadCount counts only unread rows of the user", () => {
    expect(getUnreadCount(db, base.user.id)).toBe(0);
    seedInbox(base.user.id, 5, 2);
    seedInbox(base.instructor.id, 3, 0);

    expect(getUnreadCount(db, base.user.id)).toBe(3);
    expect(getUnreadCount(db, base.instructor.id)).toBe(3);
  });

  it("getLatestNotifications returns the 10 newest, id desc", () => {
    seedInbox(base.user.id, 12);
    seedInbox(platformAdmin.id, 4);

    const latest = getLatestNotifications(db, base.user.id);
    expect(latest).toHaveLength(10);
    const ids = latest.map((r) => r.id);
    expect(ids).toEqual([...ids].sort((a, b) => b - a));
    expect(ids[0]).toBe(12);
  });

  it("getAllNotifications returns the full inbox, newest first, no limit", () => {
    seedInbox(base.user.id, 12);
    seedInbox(platformAdmin.id, 4);

    const all = getAllNotifications(db, base.user.id);
    expect(all).toHaveLength(12);
    const ids = all.map((r) => r.id);
    expect(ids).toEqual([...ids].sort((a, b) => b - a));
    expect(ids.at(-1)).toBe(1);
  });
});

describe("preferences absence (spec §1)", () => {
  it("neither the schema nor the write path stores notification preferences", () => {
    expect(Object.keys(schema).filter((k) => /prefer/i.test(k))).toEqual([]);
    expect(
      Object.keys(notificationsServer).filter((k) => /prefer/i.test(k))
    ).toEqual([]);
  });
});

describe("comment-created (I1 / S3 / I2)", () => {
  function addComment(userId: number, parentId: number | null = null) {
  return db
    .insert(schema.comments)
    .values({ lessonId, userId, parentId, body: "Body" })
    .returning()
    .get();
  }

  it("top-level question notifies the owning Instructor (I1)", () => {
    const student = addLearner("Q Q");
    enroll(student.id);
    const comment = addComment(student.id);

    notify(db, {
      type: "comment-created",
      actorId: student.id,
      courseId: base.course.id,
      commentId: comment.id,
    });

    expect(allRows()).toMatchObject([
      {
        userId: base.instructor.id,
        eventType: "I1",
        payload: {
          eventType: "I1",
          actorName: "Q Q",
          lessonTitle: "Lesson 1",
        },
      },
    ]);
  });

  it("rule 2: a top-level question by the owning Instructor about their own lesson is silent", () => {
    const comment = addComment(base.instructor.id);

    notify(db, {
      type: "comment-created",
      actorId: base.instructor.id,
      courseId: base.course.id,
      commentId: comment.id,
    });

    expect(allRows()).toEqual([]);
  });

  it("reply to a Student's question notifies the parent author with S3, never the actor", () => {
    const asker = addLearner("Q Ask");
    enroll(asker.id);
    const answerer = addLearner("Ana Ans");
    enroll(answerer.id);
    const question = addComment(asker.id);
    const reply = addComment(answerer.id, question.id);

    notify(db, {
      type: "comment-created",
      actorId: answerer.id,
      courseId: base.course.id,
      commentId: reply.id,
    });

    expect(allRows()).toMatchObject([
      {
        userId: asker.id,
        eventType: "S3",
        payload: {
          eventType: "S3",
          actorName: "Ana Ans",
          courseSlug: "test-course",
          lessonId,
          lessonTitle: "Lesson 1",
          commentId: reply.id,
        },
      },
    ]);
  });

  it("rule 13: reply to an Instructor's comment notifies the Instructor with I2", () => {
    const student = addLearner("R Rep");
    enroll(student.id);
    const question = addComment(base.instructor.id);
    const reply = addComment(student.id, question.id);

    notify(db, {
      type: "comment-created",
      actorId: student.id,
      courseId: base.course.id,
      commentId: reply.id,
    });

    expect(allRows()).toMatchObject([
      {
        userId: base.instructor.id,
        eventType: "I2",
        payload: {
          eventType: "I2",
          actorName: "R Rep",
          courseSlug: "test-course",
          lessonId,
          lessonTitle: "Lesson 1",
          commentId: reply.id,
        },
      },
    ]);
  });

  it("rule 13: reply to a Platform Admin's comment is S3, not I2", () => {
    const student = addLearner("S St");
    enroll(student.id);
    const adminQuestion = addComment(platformAdmin.id);
    const reply = addComment(student.id, adminQuestion.id);

    notify(db, {
      type: "comment-created",
      actorId: student.id,
      courseId: base.course.id,
      commentId: reply.id,
    });

    expect(allRows()).toMatchObject([
      { userId: platformAdmin.id, eventType: "S3" },
    ]);
  });

  it("rule 2: a reply to one's own comment is silent", () => {
    const student = addLearner("Solo Self");
    enroll(student.id);
    const question = addComment(student.id);
    const reply = addComment(student.id, question.id);

    notify(db, {
      type: "comment-created",
      actorId: student.id,
      courseId: base.course.id,
      commentId: reply.id,
    });

    expect(allRows()).toEqual([]);
  });

  it("rule 4: a lapsed Student (no Enrollment, not staff) gets no content reply", () => {
    const lapsed = addLearner("Lapsed Lear");
    const replier = addLearner("Helpful Help");
    enroll(replier.id);
    const question = addComment(lapsed.id);
    const reply = addComment(replier.id, question.id);

    notify(db, {
      type: "comment-created",
      actorId: replier.id,
      courseId: base.course.id,
      commentId: reply.id,
    });

    expect(allRows()).toEqual([]);
  });

  it("rule 4: a non-enrolled Platform Admin parent author qualifies via the staff exemption", () => {
    const student = addLearner("P Post");
    enroll(student.id);
    const adminQuestion = addComment(platformAdmin.id);
    const reply = addComment(student.id, adminQuestion.id);

    notify(db, {
      type: "comment-created",
      actorId: student.id,
      courseId: base.course.id,
      commentId: reply.id,
    });

    expect(allRows()).toMatchObject([
      { userId: platformAdmin.id, eventType: "S3" },
    ]);
  });
  });
