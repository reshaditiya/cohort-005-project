import { describe, expect, it } from "vitest";
import type { Route } from "./+types/api.notifications.stream";
import { loader } from "./api.notifications.stream";

describe("GET /api/notifications/stream", () => {
  it("rejects an unauthenticated request with a 401 before any stream opens", async () => {
    // No cadence_session cookie → getCurrentUserId finds nothing. The loader
    // rejects with the repo's `throw data(...)` convention, which the
    // framework renders as a 401 response; EventSource then fails the
    // connection permanently — a case avoided by construction, since the
    // client never opens a stream without a user.
    const request = new Request("http://localhost/api/notifications/stream");

    let thrown: unknown;
    try {
      await loader({ request } as Route.LoaderArgs);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toMatchObject({
      data: "Unauthorized",
      init: { status: 401 },
    });
  });
});
