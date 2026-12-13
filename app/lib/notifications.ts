import { UserRole } from "~/db/schema";
import { formatPrice } from "./utils";

/**
 * Shared notification module — client-safe (no server imports).
 *
 * The single source of truth for the 18-event catalog: payload shapes, wording
 * templates, deep links, kind labels and icon keys. Loaders pass raw rows;
 * every surface renders them through `renderNotification`.
 */

/** The 18 settled catalog event ids (spec §4). Doubles as the detail-pane chip. */
export type NotificationEventType =
  | "S1"
  | "S2"
  | "S3"
  | "S4"
  | "S5"
  | "S6"
  | "I1"
  | "I2"
  | "I3"
  | "I4"
  | "I5"
  | "I6"
  | "I7"
  | "I8"
  | "A1"
  | "T1"
  | "T2"
  | "T3";

/** Payload fields per event, snapshotted at write time (spec §5). */
export interface NotificationPayloadByEvent {
  S1: { eventType: "S1"; courseTitle: string; courseSlug: string };
  S2: { eventType: "S2"; courseTitle: string; courseSlug: string };
  S3: {
    eventType: "S3";
    actorName: string;
    courseSlug: string;
    lessonId: number;
    lessonTitle: string;
    commentId: number;
  };
  S4: {
    eventType: "S4";
    courseTitle: string;
    amountCents: number;
    decisionNote: string | null;
  };
  S5: { eventType: "S5"; courseTitle: string; decisionNote: string };
  S6: { eventType: "S6"; role: UserRole };
  I1: { eventType: "I1"; actorName: string; lessonTitle: string };
  I2: {
    eventType: "I2";
    actorName: string;
    courseSlug: string;
    lessonId: number;
    lessonTitle: string;
    commentId: number;
  };
  I3: { eventType: "I3"; actorName: string; courseTitle: string; courseId: number };
  I4: { eventType: "I4"; actorName: string; courseTitle: string; courseId: number };
  I5: {
    eventType: "I5";
    actorName: string;
    courseTitle: string;
    courseSlug: string;
    rating: number;
  };
  I6: { eventType: "I6"; actorName: string; courseTitle: string; courseId: number };
  I7: { eventType: "I7"; courseTitle: string; courseId: number };
  I8: { eventType: "I8"; courseTitle: string; courseId: number };
  A1: { eventType: "A1"; actorName: string; courseTitle: string; amountCents: number };
  T1: { eventType: "T1"; actorName: string; courseTitle: string };
  T2: {
    eventType: "T2";
    courseTitle: string;
    amountCents: number;
    seatsCancelled: number;
    decisionNote: string | null;
  };
  T3: { eventType: "T3"; courseTitle: string; decisionNote: string };
}

/** The JSON stored in `notifications.payload`. */
export type NotificationPayload =
  NotificationPayloadByEvent[NotificationEventType];

/** Raw row shape as it comes out of the database. */
export type NotificationRowFor<T extends NotificationEventType> = {
  id: number;
  userId: number;
  eventType: T;
  payload: NotificationPayloadByEvent[T];
  readAt: string | null;
  createdAt: string;
};

export type NotificationRow =
  NotificationRowFor<NotificationEventType>;

/** lucide-react key resolved to a component by the UI surfaces. */
export type NotificationIconKey =
  | "graduation-cap"
  | "users"
  | "message-square"
  | "receipt"
  | "shield"
  | "star"
  | "book-open"
  | "users-round";

export type RenderedNotification = {
  title: string;
  snippet: string;
  href: string;
  kindLabel: string;
  iconKey: NotificationIconKey;
};

type CatalogEntry<T extends NotificationEventType> = {
  /** Wording template with `{placeholders}` filled from the payload. */
  template: string;
  /** Deep-link template, same placeholders. */
  href: string;
  kindLabel: string;
  iconKey: NotificationIconKey;
  vars: (payload: NotificationPayloadByEvent[T]) => Record<string, string>;
};

/** Role display labels: the admin role reads as "Platform Admin" (spec §4 S6). */
const ROLE_LABELS: Record<UserRole, string> = {
  [UserRole.Student]: "Student",
  [UserRole.Instructor]: "Instructor",
  [UserRole.Admin]: "Platform Admin",
};

/** Each role's home route, the S6 deep link. */
const ROLE_HOME: Record<UserRole, string> = {
  [UserRole.Student]: "/dashboard",
  [UserRole.Instructor]: "/instructor",
  [UserRole.Admin]: "/admin/users",
};

/** The vars shared by reply events S3 and I2 (same payload shape). */
function replyVars(
  p: NotificationPayloadByEvent["S3"] | NotificationPayloadByEvent["I2"]
): Record<string, string> {
  return {
    actor: p.actorName,
    lesson: p.lessonTitle,
    courseSlug: p.courseSlug,
    lessonId: String(p.lessonId),
    commentId: String(p.commentId),
  };
}

const catalog: { [T in NotificationEventType]: CatalogEntry<T> } = {
  S1: {
    template: "You're enrolled in {course}. Start watching.",
    href: "/courses/{courseSlug}/welcome",
    kindLabel: "Enrollment",
    iconKey: "graduation-cap",
    vars: (p) => ({ course: p.courseTitle, courseSlug: p.courseSlug }),
  },
  S2: {
    template: "Seat claimed — you're enrolled in {course}.",
    href: "/courses/{courseSlug}/welcome",
    kindLabel: "Enrollment",
    iconKey: "graduation-cap",
    vars: (p) => ({ course: p.courseTitle, courseSlug: p.courseSlug }),
  },
  I3: {
    template: "{actor} purchased {course}.",
    href: "/instructor/{courseId}",
    kindLabel: "Enrollment",
    iconKey: "users",
    vars: (p) => ({
      actor: p.actorName,
      course: p.courseTitle,
      courseId: String(p.courseId),
    }),
  },
  I4: {
    template: "{actor} claimed a seat on {course}.",
    href: "/instructor/{courseId}",
    kindLabel: "Enrollment",
    iconKey: "users",
    vars: (p) => ({
      actor: p.actorName,
      course: p.courseTitle,
      courseId: String(p.courseId),
    }),
  },
  S3: {
    template: "{actor} replied to your question in {lesson}.",
    href: "/courses/{courseSlug}/lessons/{lessonId}?comment={commentId}",
    kindLabel: "Reply",
    iconKey: "message-square",
    vars: (p) => replyVars(p),
  },
  I2: {
    template: "{actor} replied to your comment in {lesson}.",
    href: "/courses/{courseSlug}/lessons/{lessonId}?comment={commentId}",
    kindLabel: "Reply",
    iconKey: "message-square",
    vars: (p) => replyVars(p),
  },
  I1: {
    template: "{actor} asked a question in {lesson}.",
    href: "/instructor/questions",
    kindLabel: "Question",
    iconKey: "message-square",
    vars: (p) => ({ actor: p.actorName, lesson: p.lessonTitle }),
  },
  S4: {
    template:
      "Your refund for {course} was approved. {amount} is on its way back to you.",
    href: "/settings",
    kindLabel: "Refund",
    iconKey: "receipt",
    vars: (p) => ({
      course: p.courseTitle,
      amount: formatPrice(p.amountCents),
    }),
  },
  S5: {
    template: "Your refund request for {course} was declined.",
    href: "/settings",
    kindLabel: "Refund",
    iconKey: "receipt",
    vars: (p) => ({ course: p.courseTitle }),
  },
  S6: {
    template: "Your role is now {role}.",
    href: "{roleHome}",
    kindLabel: "Role",
    iconKey: "shield",
    vars: (p) => ({
      role: ROLE_LABELS[p.role],
      roleHome: ROLE_HOME[p.role],
    }),
  },
  I5: {
    template: "{actor} rated {course} {value}★.",
    href: "/courses/{courseSlug}",
    kindLabel: "Rating",
    iconKey: "star",
    vars: (p) => ({
      actor: p.actorName,
      course: p.courseTitle,
      courseSlug: p.courseSlug,
      value: String(p.rating),
    }),
  },
  I6: {
    template:
      "{actor} requested a refund on {course}. Platform Admins will decide.",
    href: "/instructor/{courseId}",
    kindLabel: "Refund Request",
    iconKey: "receipt",
    vars: (p) => ({
      actor: p.actorName,
      course: p.courseTitle,
      courseId: String(p.courseId),
    }),
  },
  I7: {
    template: "{course} is now live.",
    href: "/instructor/{courseId}",
    kindLabel: "Course",
    iconKey: "book-open",
    vars: (p) => ({ course: p.courseTitle, courseId: String(p.courseId) }),
  },
  I8: {
    template: "{course} was archived by a Platform Admin.",
    href: "/instructor/{courseId}",
    kindLabel: "Course",
    iconKey: "book-open",
    vars: (p) => ({ course: p.courseTitle, courseId: String(p.courseId) }),
  },
  A1: {
    template: "{actor} requested a refund on {course} ({amount}).",
    href: "/admin/refunds",
    kindLabel: "Refund Request",
    iconKey: "receipt",
    vars: (p) => ({
      actor: p.actorName,
      course: p.courseTitle,
      amount: formatPrice(p.amountCents),
    }),
  },
  T1: {
    template: "{actor} claimed a seat on your Team Licence for {course}.",
    href: "/team",
    kindLabel: "Seat claim",
    iconKey: "users-round",
    vars: (p) => ({ actor: p.actorName, course: p.courseTitle }),
  },
  T2: {
    template:
      "Your refund for the {course} Team Licence was approved. {amount} is on its way back. {n} unclaimed seats were cancelled.",
    href: "/team",
    kindLabel: "Team Licence refund",
    iconKey: "receipt",
    vars: (p) => ({
      course: p.courseTitle,
      amount: formatPrice(p.amountCents),
      n: String(p.seatsCancelled),
    }),
  },
  T3: {
    template:
      "Your refund request for the {course} Team Licence was declined.",
    href: "/team",
    kindLabel: "Team Licence refund",
    iconKey: "receipt",
    vars: (p) => ({ course: p.courseTitle }),
  },
};

function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in vars ? vars[key] : match
  );
}

/**
 * The payload's decision note (spec §5: S4/T2 optional, S5/T3 mandatory),
 * normalized to `string | null`. The single extraction shared by
 * `renderNotification`'s snippet and the detail pane — no call site does its
 * own `"decisionNote" in payload` branching.
 */
export function getDecisionNote(row: NotificationRow): string | null {
  const { payload } = row;
  return "decisionNote" in payload && payload.decisionNote
    ? payload.decisionNote
    : null;
}

export function renderNotification(
  row: NotificationRow
): RenderedNotification {
  const entry = catalog[row.eventType] as CatalogEntry<NotificationEventType>;
  const vars = entry.vars(row.payload);
  const decisionNote = getDecisionNote(row);

  return {
    title: fill(entry.template, vars),
    snippet: decisionNote ?? entry.kindLabel,
    href: fill(entry.href, vars),
    kindLabel: entry.kindLabel,
    iconKey: entry.iconKey,
  };
}
