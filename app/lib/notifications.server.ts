import { and, desc, eq, isNull, ne, sql } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "~/db/schema";
import {
  comments,
  coupons,
  courses,
  enrollments,
  lessons,
  notifications,
  purchases,
  refunds,
  users,
  CourseStatus,
  UserRole,
} from "~/db/schema";
import type {
  NotificationPayload,
  NotificationRow,
} from "~/lib/notifications";

// ─── Notifications: write path ───
// The single entry point every trigger site calls. notify() owns the whole
// catalog: it resolves recipients, applies every suppression rule from spec
// §4, snapshots payload fields at write time, and inserts one row per
// recipient (spec §6). Synchronous — pass the caller's db or open transaction
// so notifications never outlive a rolled-back action.
//
// Every function takes the database first, so tests can hand in an in-memory
// one. Uses positional parameters (project convention).

export type Db = BetterSQLite3Database<typeof schema>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Queryable = Db | Tx;

/**
 * A happened-at call-site fact, one variant per trigger in spec §6's call-site
 * table (10 sites → 9 event shapes: the two `createComment()` copies share
 * `comment-created`, the two `updateCourseStatus()` copies share
 * `course-status-changed`). Each variant carries the actorId plus the ids/
 * entities that its call sites already hold; names, titles and slugs are
 * re-read here as write-time snapshots, and every §4 rule lives in notify().
 */
export type NotificationEvent =
  /** `confirm-purchase` after enrollUser() → S1 (buyer) + I3 (Instructor). */
  | { type: "individual-purchase-confirmed"; actorId: number; courseId: number }
  /** `redeemCoupon()` → S2 (claimant) + I4 (Instructor) + T1 (licence buyer). */
  | {
      type: "seat-redeemed";
      actorId: number;
      courseId: number;
      licencePurchaseId: number;
    }
  /** Either `createComment()` copy. Top-level → I1; reply → S3 or I2 (rule 13). */
  | {
      type: "comment-created";
      actorId: number;
      courseId: number;
      commentId: number;
    }
  /** `raiseRefundRequest()` → I6 (Instructor) + A1 (Admins except requester). */
  | { type: "refund-request-raised"; actorId: number; purchaseId: number }
  /** `approveRefundRequest()` → S4 or T2 by purchase kind (rule 12). */
  | {
      type: "refund-approved";
      actorId: number;
      refundRequestId: number;
      seatsCancelled: number;
    }
  /** `declineRefundRequest()` → S5 or T3 by purchase kind (rule 12). */
  | { type: "refund-declined"; actorId: number; refundRequestId: number }
  /**
   * `rateCourse()` — the upsert. Only the call site knows whether this was the
   * insert or the update branch, so it passes that fact as `firstRating`;
   * notify() then enforces rule 7 (re-rates silent) from that fact, with no
   * DB re-read.
   */
  | {
      type: "course-rated";
      actorId: number;
      courseId: number;
      rating: number;
      /** Rule 7 (spec §4): true only on the `rateCourse()` insert path; the update path never calls notify. */
      firstRating: boolean;
    }
  /**
   * Both `updateCourseStatus()` copies (admin.courses + instructor.$courseId).
   * I7/I8 on →published/→archived (rule 10); actor = owner → silent (rule 11).
   */
  | {
      type: "course-status-changed";
      actorId: number;
      courseId: number;
      status: CourseStatus;
    }
  /** `updateUserRole()` → S6 to the affected user. Name/email edits: no event. */
  | {
      type: "user-role-changed";
      actorId: number;
      userId: number;
      role: UserRole;
    };

function insert(
  db: Queryable,
  userId: number,
  payload: NotificationPayload
) {
  // The payload carries eventType as its discriminator; keep the column equal.
  db.insert(notifications)
    .values({ userId, eventType: payload.eventType, payload })
    .run();
}

function getCourse(db: Queryable, courseId: number) {
  return db.select().from(courses).where(eq(courses.id, courseId)).get();
}

function getUser(db: Queryable, userId: number) {
  return db.select().from(users).where(eq(users.id, userId)).get();
}

function getComment(db: Queryable, commentId: number) {
  return db.select().from(comments).where(eq(comments.id, commentId)).get();
}

function getLesson(db: Queryable, lessonId: number) {
  return db.select().from(lessons).where(eq(lessons.id, lessonId)).get();
}

function getPurchase(db: Queryable, purchaseId: number) {
  return db
    .select()
    .from(purchases)
    .where(eq(purchases.id, purchaseId))
    .get();
}

function getRefund(db: Queryable, refundRequestId: number) {
  return db.select().from(refunds).where(eq(refunds.id, refundRequestId)).get();
}

/** rule 12: a Purchase is a Team Licence iff coupons reference it. */
function isTeamLicence(db: Queryable, purchaseId: number) {
  return (
    db
      .select({ id: coupons.id })
      .from(coupons)
      .where(eq(coupons.purchaseId, purchaseId))
      .get() !== undefined
  );
}

/** Resolve the refund → purchase → course chain a decision needs. */
function loadDecision(db: Queryable, refundRequestId: number) {
  const refund = getRefund(db, refundRequestId);
  const purchase = refund ? getPurchase(db, refund.purchaseId) : undefined;
  const course = purchase ? getCourse(db, purchase.courseId) : undefined;
  return { refund, purchase, course };
}

/** rule 4: a lapsed Student (no Enrollment, not staff) gets content no, money yes. */
function holdsEnrollment(db: Queryable, userId: number, courseId: number) {
  return db
    .select({ id: enrollments.id })
    .from(enrollments)
    .where(
      and(eq(enrollments.userId, userId), eq(enrollments.courseId, courseId))
    )
    .get();
}

function isStaff(db: Queryable, userId: number) {
  const user = getUser(db, userId);
  return (
    user?.role === UserRole.Instructor || user?.role === UserRole.Admin
  );
}

function canReceiveContent(db: Queryable, userId: number, courseId: number) {
  return (
    holdsEnrollment(db, userId, courseId) !== undefined || isStaff(db, userId)
  );
}

export function notify(db: Queryable, event: NotificationEvent): void {
  switch (event.type) {
    case "individual-purchase-confirmed": {
      const course = getCourse(db, event.courseId);
      if (!course) return;
      const actor = getUser(db, event.actorId);
      // S1 — transactional confirmation, always reaches the buyer (rule 2).
      insert(db, event.actorId, {
        eventType: "S1",
        courseTitle: course.title,
        courseSlug: course.slug,
      });
      // I3 — owning Instructor; no actor exclusion on I3 (rule 14).
      if (actor) {
        insert(db, course.instructorId, {
          eventType: "I3",
          actorName: actor.name,
          courseTitle: course.title,
          courseId: course.id,
        });
      }
      return;
    }

    case "seat-redeemed": {
      const course = getCourse(db, event.courseId);
      if (!course) return;
      // S2 — transactional confirmation for the claimant (rule 2: the system
      // is the actor). It needs only the course, so it must not depend on the
      // actor/licence reads below.
      insert(db, event.actorId, {
        eventType: "S2",
        courseTitle: course.title,
        courseSlug: course.slug,
      });
      const actor = getUser(db, event.actorId);
      if (!actor) return;
      // I4 — owning Instructor, no actor exclusion (rule 14).
      insert(db, course.instructorId, {
        eventType: "I4",
        actorName: actor.name,
        courseTitle: course.title,
        courseId: course.id,
      });
      const licence = getPurchase(db, event.licencePurchaseId);
      if (!licence) return;
      // T1 — the Team Admin is always the buyer (rule 8), no actor exclusion.
      insert(db, licence.userId, {
        eventType: "T1",
        actorName: actor.name,
        courseTitle: course.title,
      });
      return;
    }

    case "comment-created": {
      const comment = getComment(db, event.commentId);
      if (!comment) return;
      const actor = getUser(db, event.actorId);
      const lesson = getLesson(db, comment.lessonId);
      if (!actor || !lesson) return;

      // Top-level question → I1, owning Instructor only (rule 5).
      if (comment.parentId === null) {
        const course = getCourse(db, event.courseId);
        // rule 2: never notify an Instructor of their own action.
        if (course && course.instructorId !== event.actorId) {
          insert(db, course.instructorId, {
            eventType: "I1",
            actorName: actor.name,
            lessonTitle: lesson.title,
          });
        }
        return;
      }

      // Reply → notify the parent's author; role selects S3 vs I2 (rule 13).
      const parent = getComment(db, comment.parentId);
      if (!parent) return;
      const recipientId = parent.userId;
      if (recipientId === event.actorId) return; // rule 2: actor ≠ recipient
      if (!canReceiveContent(db, recipientId, event.courseId)) return; // rule 4

      const recipient = getUser(db, recipientId);
      const course = getCourse(db, event.courseId);
      if (!recipient || !course) return;

      const replyPayload = {
        actorName: actor.name,
        courseSlug: course.slug,
        lessonId: comment.lessonId,
        lessonTitle: lesson.title,
        commentId: comment.id,
      };
      // rule 13: Instructor parent → I2 ("comment"); anyone else → S3.
      if (recipient.role === UserRole.Instructor) {
        insert(db, recipientId, { eventType: "I2", ...replyPayload });
      } else {
        insert(db, recipientId, { eventType: "S3", ...replyPayload });
      }
      return;
    }

    case "refund-request-raised": {
      const purchase = getPurchase(db, event.purchaseId);
      if (!purchase) return;
      const course = getCourse(db, purchase.courseId);
      const actor = getUser(db, event.actorId);
      if (!course || !actor) return;
      // I6 — awareness ping to the owning Instructor, no actor exclusion.
      insert(db, course.instructorId, {
        eventType: "I6",
        actorName: actor.name,
        courseTitle: course.title,
        courseId: course.id,
      });
      // A1 — every Platform Admin except the requester (rule 6). The buyer is
      // deliberately not pinged on opening (their next ping is the decision).
      const admins = db
        .select()
        .from(users)
        .where(
          and(eq(users.role, UserRole.Admin), ne(users.id, event.actorId))
        )
        .all();
      for (const admin of admins) {
        insert(db, admin.id, {
          eventType: "A1",
          actorName: actor.name,
          courseTitle: course.title,
          amountCents: purchase.amountPaid,
        });
      }
      return;
    }

    case "refund-approved": {
      const { refund, purchase, course } = loadDecision(db, event.refundRequestId);
      if (!refund || !purchase || !course) return;
      const payload = {
        courseTitle: course.title,
        // §5: always the full amount — amountRefunded ?? amountPaid.
        amountCents: refund.amountRefunded ?? purchase.amountPaid,
        decisionNote: refund.decisionNote,
      };
      // rule 12: coupons rows make the Purchase a Team Licence.
      // rule 8: the recipient is the buyer either way (licence buyer = Team Admin).
      if (isTeamLicence(db, purchase.id)) {
        insert(db, purchase.userId, {
          eventType: "T2",
          ...payload,
          seatsCancelled: event.seatsCancelled,
        });
      } else {
        insert(db, purchase.userId, { eventType: "S4", ...payload });
      }
      return;
    }

    case "refund-declined": {
      const { refund, purchase, course } = loadDecision(db, event.refundRequestId);
      if (!refund || !purchase || !course) return;
      // declineRefundRequest() rejects a blank note before writing, so S5/T3's
      // mandatory `decisionNote: string` is an invariant here. Throwing — not
      // coercing to "" — keeps the transaction honest: a broken invariant
      // rolls the decision back instead of snapshotting a lie.
      if (!refund.decisionNote) {
        throw new Error(
          `Refund Request ${refund.id} is declined without a decision note.`
        );
      }
      const payload = {
        courseTitle: course.title,
        decisionNote: refund.decisionNote,
      };
      if (isTeamLicence(db, purchase.id)) {
        insert(db, purchase.userId, { eventType: "T3", ...payload });
      } else {
        insert(db, purchase.userId, { eventType: "S5", ...payload });
      }
      return;
    }

    case "course-rated": {
      // rule 7: re-rates are silent — only the insert path notifies.
      if (!event.firstRating) return;
      const course = getCourse(db, event.courseId);
      const actor = getUser(db, event.actorId);
      if (!course || !actor) return;
      // rule 2: an Instructor rating their own course is not notified (I5).
      if (course.instructorId !== event.actorId) {
        insert(db, course.instructorId, {
          eventType: "I5",
          actorName: actor.name,
          courseTitle: course.title,
          courseSlug: course.slug,
          rating: event.rating,
        });
      }
      return;
    }

    case "course-status-changed": {
      // rule 10: only →published and →archived notify; →draft is silent.
      if (
        event.status !== CourseStatus.Published &&
        event.status !== CourseStatus.Archived
      ) {
        return;
      }
      const course = getCourse(db, event.courseId);
      if (!course) return;
      // rule 11: the owning Instructor's own status change is silent.
      if (course.instructorId === event.actorId) return;
      insert(
        db,
        course.instructorId,
        event.status === CourseStatus.Published
          ? {
              eventType: "I7",
              courseTitle: course.title,
              courseId: course.id,
            }
          : {
              eventType: "I8",
              courseTitle: course.title,
              courseId: course.id,
            }
      );
      return;
    }

    case "user-role-changed": {
      // S6 — the affected user, always (transactional confirmation).
      insert(db, event.userId, { eventType: "S6", role: event.role });
      return;
    }
  }
}

// ─── Read path (spec §7) ───

/** count(*) where userId = ? and readAt is null. */
export function getUnreadCount(db: Queryable, userId: number): number {
  const row = db
    .select({ count: sql<number>`count(*)` })
    .from(notifications)
    .where(
      and(eq(notifications.userId, userId), isNull(notifications.readAt))
    )
    .get();
  return row?.count ?? 0;
}

/** The inbox dropdown slice (spec §7 + §9): the 10 newest, id desc. No pagination. */
export function getLatestNotifications(
  db: Queryable,
  userId: number
): NotificationRow[] {
  return db
    .select()
    .from(notifications)
    .where(eq(notifications.userId, userId))
    .orderBy(desc(notifications.id))
    .limit(10)
    .all();
}

/** The full inbox for the notifications page, newest first. No pagination. */
export function getAllNotifications(
  db: Queryable,
  userId: number
): NotificationRow[] {
  return db
    .select()
    .from(notifications)
    .where(eq(notifications.userId, userId))
    .orderBy(desc(notifications.id))
    .all();
}
