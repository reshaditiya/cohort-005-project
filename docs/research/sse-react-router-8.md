# SSE over React Router 8 framework mode on the Cadence stack

Ticket: reshaditiya/cohort-005-project#6
Date: 2026-12-12
Method: primary sources only — the react-router 8.3.0 package sources in `node_modules/`, the
`remix-run/react-router` GitHub repo (docs + source + tests), the HTML spec, MDN, Node.js docs,
the expressjs/compression README, the nginx docs, plus two throwaway empirical checks described
inline. Stack under investigation: `react-router@8.3.0`, `@react-router/serve@8.3.0`,
`@react-router/dev@8.3.0` (Vite 7.3.7 dev), `better-sqlite3@12.x`, Node v26.13.1 (repo `engines`
requires `>=22.22.0` — `node_modules/@react-router/serve/package.json`).

## Question

How does React Router 8 (framework mode, `react-router-serve` Node server, Vite dev) support
Server-Sent Events to authenticated clients, and what constraints does Cadence's stack impose?

**Confidence markers.** *Verified* = quoted from a primary source or observed in a test described
here. *Reasoned* = an inference from verified facts. *Unverified* = could not confirm from a
primary source.

## Findings

### 1. Resource routes can stream `text/event-stream` — the framework does not buffer or serialize a returned `Response`

- **Resource routes are exactly this feature.** "A route becomes a resource route by convention
  when its module exports a loader or action but does not export a default component." A loader
  may return a `Response` instance directly, which is served verbatim. —
  <https://reactrouter.com/how-to/resource-routes> (source: `remix-run/react-router` →
  `docs/how-to/resource-routes.md`; the site version-pins to `/8.5.x`, Cadence is on 8.3.0 — see
  version-drift note below).
- **Response return values bypass serialization.** The docs advise returning `Response` instances
  "rather than having to wonder how React Router might convert `data() -> Response` under the
  hood". Non-`Response` returns from *data* requests go through turbo-stream — the v7.1.4
  changelog: raw strings/objects "serialize … as `text/plain` or `application/json` … When
  accessed from a Single Fetch `.data` request, they will still be encoded via `turbo-stream`"
  (<https://github.com/remix-run/react-router/blob/main/packages/react-router/CHANGELOG.md>,
  also <https://reactrouter.com/changelog>). An EventSource GET is a plain request to the route
  URL (not a `.data` single-fetch request), so no serialization layer sees the stream.
  *Verified (docs + changelog).*
- **Raw pass-through is tested.** `integration/resource-routes-test.ts` asserts status and custom
  headers survive ("should handle responses returned from resource routes" expects status 207 and
  `x-foo: Bar`) —
  <https://github.com/remix-run/react-router/blob/main/integration/resource-routes-test.ts>.
  Streaming from a resource route is a supported scenario: the v8.5.2 changelog fixes "a resource
  route streaming a file … leak[s] its file descriptor" on `HEAD`
  (<https://reactrouter.com/changelog>) — note that fix is **after** 8.3.0. *Verified (tests +
  changelog).*
- **How the stream reaches the socket.** Both server adapters iterate the `ReadableStream` and
  `res.write()` per chunk with drain-based backpressure until the stream ends:
  - Express path: `writeReadableStreamToWritable` —
    `node_modules/@react-router/node/dist/index.js:107-136`.
  - Fetch-listener path: `sendResponse` —
    `node_modules/@remix-run/node-fetch-server/dist/lib/request-listener.js:222-283`.
  Nothing in either adapter limits how long a stream may stay open. *Verified (source).*
- **Gotchas found:**
  - Client-side routing must not intercept the URL. Docs: link to resource routes with
    `<Link reloadDocument>` / `<Navigate reloadDocument>` "otherwise React Router will attempt to
    use client side routing and fetching the payload". EventSource issues a real network GET, so
    this is only a gotcha for in-app navigation code. *Verified (docs).*
  - A resource route response with a 4xx/5xx status "is considered a successful execution and
    will not trigger `handleError`" — throwing `new Response(null, { status: 401 })` from a
    loader is the documented way to reject. *Verified (docs).*
  - Loader cancellation: React Router "may abort some interrupted requests" —
    `docs/how-to/error-reporting.md` shows guarding `handleError` with
    `!request.signal.aborted`
    (<https://github.com/remix-run/react-router/blob/main/docs/how-to/error-reporting.md>). An SSE
    loader that resolves forever is never "interrupted" by navigation, but client disconnect does
    abort the request (§4). *Verified (docs).*
  - Caching: React Router adds no cache headers to resource-route responses (none found in the
    adapter sources), and the browser will not cache an EventSource request — the spec sets the
    fetch's cache mode to `"no-store"` (HTML spec §9.2.3,
    <https://html.spec.whatwg.org/multipage/server-sent-events.html>). *Headers-passthrough:
    source-reading only, low-stakes; no-store: verified (spec).*

### 2. `react-router-serve` 8.3.0 = Express 5 **with `compression()` on by default** — but the Express handler is SSE-aware and flushes every chunk

- **What it runs.** `node_modules/@react-router/serve/dist/cli.js`:
  - L17-21 imports `createRequestHandler` from `@react-router/express`,
    `createRequestListener` from `@remix-run/node-fetch-server`, plus `compression`, `express`,
    `morgan`.
  - L111-113: `let app = express(); … if (!isRSCBuild) app.use(compression());` — compression
    applies to every response of a normal (non-RSC) framework build. *Verified (source).*
  - Dependencies (`node_modules/@react-router/serve/package.json`): `express ^5.2.1` (Express 5;
    the serve CHANGELOG records the "Bump `express` from `4.21.2` to `5.2.1`" at 8.0.0),
    `compression ^1.8.1`, `morgan ^1.10.1`, `@remix-run/node-fetch-server ^0.13.3`,
    `@react-router/express 8.3.0`; engines `node >=22.22.0`. *Verified (package source).*
  - L122-126: it uses `createRequestListener(build.fetch)` only if the server build exports
    `fetch`; otherwise it uses `createRequestHandler` from `@react-router/express`. **Empirically,
    a standard framework-mode build of Cadence exports neither** (`build/server/index.js` named
    exports are `routes`, `entry`, `assets`, … — checked by importing the real build output), so
    the Express/SSE-aware branch runs. `npm start` is
    `react-router-serve ./build/server/index.js` (`package.json`). *Verified (source + build
    inspection).*
- **Is SSE buffered by compression?** The classic failure ("compression middleware buffers SSE")
  is real for `compression()` in general — the README's own example notes that after `res.write`
  you must call `res.flush()` "when you need the data written to actually make it to the client"
  — <https://github.com/expressjs/compression> (`README.md`, "Server-sent events" example, lines
  ~257-287). But the react-router Express adapter does exactly that:
  - `@react-router/express` `sendRemixResponse`: `if (nodeResponse.headers.get("Content-Type")?.match(/text\/event-stream/i)) res.flushHeaders();`
    then `await writeReadableStreamToWritable(nodeResponse.body, res)` —
    `node_modules/@react-router/express/dist/index.js:55-71` (L63 the flushHeaders). This is the
    descendant of the Remix fix "Flush headers for `text/event-stream` responses"
    (`@remix-run/express` CHANGELOG 2.1.0, PR remix-run/remix#7619 —
    <https://github.com/remix-run/react-router/blob/main/packages/react-router-express/CHANGELOG.md>).
  - `@react-router/node` `writeReadableStreamToWritable` calls, after **every** `writable.write(value)`,
    `if (typeof flushable.flush === "function") flushable.flush();` —
    `node_modules/@react-router/node/dist/index.js:120-121`. `res.flush` is precisely what the
    compression middleware adds (`node_modules/compression/index.js:92-97`, which calls
    `stream.flush()` on the zlib stream).
  - So: `text/event-stream` **is** treated as compressible (`node_modules/compressible` →
    `compressible('text/event-stream')` returns `true`, checked by running it), compression
    engages, and each SSE event is individually flushed through the gzip stream.
- **Wire-level confirmation (empirical).** A throwaway script in the session temp dir
  (`sse-compression-test.mjs`) replicated the exact chain (Express 5 + `compression()` +
  `res.flushHeaders()` + `writeReadableStreamToWritable`, all the real packages from this repo's
  `node_modules`) serving 5 events 400 ms apart; a raw TCP client saw, with `gzip` accepted:
  headers at t+6 ms (`Content-Encoding: gzip`, `Transfer-Encoding: chunked`,
  `Keep-Alive: timeout=5`), then one chunked gzip segment every ~400 ms ending with the
  Z_SYNC_FLUSH trailer `02 00 00 00 FF FF` — per-event incremental delivery *while compressed*.
  Separately, the real Cadence build under `react-router-serve` answered with
  `Content-Encoding: gzip` and keep-alive headers (live curl, 2026-12-12). *Verified (source +
  empirical).*
- **Caveats found in the same sources:**
  - The `build.fetch` / `@remix-run/node-fetch-server` branch does **not** call `res.flush`
    anywhere (`request-listener.js:222-283` writes raw), so a build or adapter that takes that
    path *behind compression* would stall SSE. Standard framework-mode `react-router-serve`
    doesn't take that path (above); RSC builds take it but `cli.js:113` skips compression for
    them. *Verified (source); which-branch-per-mode: reasoned from the build inspection.*
  - Per-route opt-outs from compression exist in `node_modules/compression/index.js`:
    `Cache-Control: no-transform` (L44 regex, checked by `shouldTransform`) and any preset
    `Content-Encoding` ("already encoded", L197-200). A stream route can set either if double
    processing is ever a concern. *Verified (source).*
  - The custom-server template keeps `app.use(compression())` in userland
    (<https://github.com/remix-run/react-router-templates/blob/main/node-custom-server/server.js>),
    i.e. moving to a custom Express server does not remove compression unless you delete it.
    *Verified (template source).*
  - Cadence is on 8.3.0; 8.5.x doc/changelog entries cited above may have drifted. The *code*
    citations are from the installed 8.3.0 packages. *Version drift: flagged.*

### 3. Vite dev (`react-router dev`) streams in-process, without compression; the known dev-mode buffering problems live in `server.proxy`, which Cadence doesn't use

- **The dev request path.** The `@react-router/dev` Vite plugin appends a final middleware to the
  Vite dev server when not in middleware mode:
  `createRequestHandler(await ssrEnvironment.runner.import(serverBuild.id), "development")` and
  `await sendResponse(nodeRes, await handler(req, …))` —
  `node_modules/@react-router/dev/dist/vite.js:1649-1666`; the preview (build) server does the
  same at L1716-1727. `fromNodeRequest` is `createRequest` from `@remix-run/node-fetch-server`
  (L37-41). There is **no compression middleware in this chain**. *Verified (source).*
- **No compression in Vite dev** is confirmed by a Vite maintainer on the SSE-related issue:
  "Yes, Vite does not use compression middlewares in dev" — vitejs/vite#12157
  (<https://github.com/vitejs/vite/issues/12157>). Cadence's `vite.config.ts` adds only
  tailwind/react-router/tsconfig-paths plugins. *Verified (issue comment + repo config).*
- **Known dev-mode SSE issue: `server.proxy`.** vitejs/vite#12157 ("Dev server doesn't receive SSE
  close event", closed): when an SSE endpoint is reached through Vite's `server.proxy`
  (node-http-proxy under the hood), the client-disconnect `close` event never fires upstream, and
  connections accumulate. Only relevant if the stream route goes through a Vite proxy — in
  framework mode it doesn't (requests hit the in-process middleware above). *Verified (issue).*
- **Cadence's `request-logger` proxy** (`npm run request-logger`, `request-logger/proxy.ts`)
  forwards response chunks unbuffered — `res.write(chunk); // stream straight back to the agent,
  unbuffered` (L160-163) — but accumulates the whole response body in memory for its capture
  (`responseChunks`, L149/L161), so an unbounded SSE stream routed through it would grow memory.
  It is an agent-inspection tool, not the browser path (browser hits Vite on :5173 directly).
  *Source-verified; how it is actually wired for a given run: unverified.*
- **HMR caveat (reasoned, not tested):** dev SSR modules are re-imported/invalidated on file edits
  (`vite.js` middleware imports per request path), so any module-level in-memory state (an
  event-registry, §6) resets when you touch the serving route's module graph mid-stream. Treat
  dev-restart semantics as: streams break on route edits. *Reasoned from source, untested.*

### 4. Session-cookie auth on a long-lived stream: cookies ride automatically; identity is frozen at connect time; disconnect arrives as `request.signal` abort

- **EventSource sends same-origin cookies automatically; it cannot send custom headers.** The
  IDL accepts only `EventSourceInit { boolean withCredentials }` — "Setting withCredentials to
  true will set the credentials mode for connection requests to url to `include`" (HTML spec §9.2.2
  / constructor steps, <https://html.spec.whatwg.org/multipage/server-sent-events.html>); the
  default credentials mode is fetch's `same-origin`, so a same-origin stream includes
  `cadence_session`. MDN: `withCredentials` is "false, the default" and concerns *cross-origin*
  CORS credentials — <https://developer.mozilla.org/en-US/docs/Web/API/EventSource>. There is no
  way to attach an `Authorization` header, so cookie session auth is the *only* workable scheme
  for Cadence. *Verified (spec + MDN).*
- **Cadence auth is per-request cookie reads** — `getCurrentUserId(request)` parses the
  `cadence_session` cookie (`app/lib/session.ts:3,13-21`; `httpOnly`, `sameSite: "lax"`, `path:
  "/"`, no `secure` flag — dev-grade). An SSE loader would call it once, at stream open; that
  identity is then **frozen for the life of the stream** — no further requests means no further
  cookie observations. *Verified (repo source).*
- **Disconnect detection.** Both adapters abort the loader's `Request.signal` when the socket
  closes:
  - Express path (`react-router-serve`): `res.on("close", () => controller?.abort())` in
    `createRemixRequest` — `node_modules/@react-router/express/dist/index.js:41-53`.
  - node-fetch-server path (dev + fetch-listener): `res.once('close', () => controller?.abort())`
    — `node_modules/@remix-run/node-fetch-server/dist/lib/request-listener.js:169-176`; `sendResponse`
    also cancels the response body reader on `res` close (L257-261).
    So the canonical cleanup is `request.signal.addEventListener("abort", …)` (or the
    `ReadableStream` `cancel()` callback) in the loader — mirroring the compression README's
    `res.on('close', …)` example. *Verified (source).*
- **What a DevUI user switch does to an open stream.** `api.switch-user.ts` sets a new session
  cookie and returns `redirect(redirectTo)` (L19-23), and DevUI submits via React Router's
  `<Form>` (`app/components/dev-ui.tsx:2,112-128`) — a client-side form submission, **not** a
  document reload. Consequences:
  - The browser re-runs loaders with the new cookie (revalidation), but an already-open
    EventSource connection is untouched: it was opened by a raw network GET whose cookies were
    snapshotted at connect time. The stale stream keeps pushing the *previous* user's data until
    something closes it. *Verified (repo source) — consequence reasoned.*
  - Patterns the evidence supports for handling identity change (all are *decision inputs*, not a
    recommendation):
    1. **Key the client connection on identity**: render the stream only while the loader-provided
       `currentUser.id` matches, and put the effect's dependency on that id — a switch triggers
       revalidation → new id → effect closes and reopens the stream, and the reopen carries the
       new cookie.
    2. **Echo identity in the URL and re-check at every (re)connect**: `?userId=N` compared with
       `getCurrentUserId(request)` at stream open; mismatch → throw a `Response` (per §1 the
       documented way to reject; note per §5 a non-200 makes EventSource stop reconnecting).
    3. **Replay-guard via `Last-Event-ID`** (§5): on reconnect the server sees the new cookie and
       the old stream's event ids together — ids can embed a session/user token so a changed
       identity forces a fresh stream instead of replay.
    4. **Short stream lifetime**: server ends the stream after N minutes; EventSource reconnects
       automatically with fresh cookies (§5), bounding how long a stale identity can persist.
  - There is no in-band auth refresh: SSE is one-way and cannot re-read the cookie mid-stream
    (spec has no re-authorization step; §9.2.2 IDL carries no headers). *Verified (spec).*

### 5. `EventSource` client semantics (spec + MDN)

- **Automatic reconnection.** Spec (HTML §9.2.3): after an ordinary stream close, "if res is not a
  network error, then reestablish the connection"; on network error → reestablish (unless futile);
  the client "must … wait a delay equal to the reconnection time", which "must initially be an
  implementation-defined value, probably in the region of a few seconds", and user agents "might
  introduce an exponential backoff delay". MDN summarizes: "By default, if the connection between
  the client and server closes, the connection is restarted" —
  <https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events>.
  *Verified (spec + MDN).*
- **Stopping reconnection.** Only two documented stops: `EventSource.close()` (MDN, same page) and
  HTTP **204 No Content**: "a client can be told to stop reconnecting using the HTTP 204 No
  Content response code" (spec authoring notes, §9.2.1/§9.2.8 area). Crucially, "If res's status is
  not 200, or if res's `Content-Type` is not `text/event-stream`, then fail the connection", and
  "Once the user agent has failed the connection, it does not attempt to reconnect" (spec). So a
  **401 at connect kills retries permanently** — readyState goes CLOSED after one `error` event —
  which is a kill-switch *or* a footgun depending on delivery-semantics choices. Exact browser
  behavior beyond the spec wording: unverified per-browser. *Verified (spec).*
- **Replay: `id:` field + `Last-Event-ID`.** The `id:` field sets the EventSource's "last event ID
  string"; on reestablish the browser sends the `Last-Event-ID` HTTP header (§9.2.4: "reports an
  EventSource object's last event ID string to the server when the user agent is to reestablish
  the connection"; ids are "any UTF-8 encoded string, that does not contain U+0000 NULL, U+000A
  LF, or U+000D CR"). Server-side replay windows (look up what the client missed by id) are the
  standard pattern. MDN field reference agrees (`id`, `retry` fields). *Verified (spec + MDN).*
- **`retry:` field.** "If the field value consists of only ASCII digits … set the event stream's
  reconnection time to that integer" (milliseconds) — spec §9.2.5; MDN same. Lets the server tune
  reconnect frequency per deployment. *Verified (spec + MDN).*
- **Heartbeats / proxies.** Comment lines (`": keep-alive"`) are ignored by the parser but keep
  traffic moving: "The comment line can be used to prevent connections from timing out; a server
  can send a comment periodically to keep the connection alive" (MDN, Using SSE → Event stream
  format). Proxy evidence: nginx `proxy_read_timeout` default **60s**, "set only between two
  successive read operations, not for the transmission of the whole response. If the proxied
  server does not transmit anything within this time, the connection is closed" —
  <https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_read_timeout>; and
  `X-Accel-Buffering: no` per-response disables nginx proxy buffering (nginx docs, same module;
  MDN's PHP SSE example sets it). A heartbeat faster than the shortest idle-timeout in the chain
  is required; 15-30 s is the usual choice (the number itself: reasoned, not a primary fact).
  Node itself adds no inactivity timeout (§7). *Verified (MDN + spec + nginx); interval choice:
  reasoned.*
- **Connection limits.** MDN (both EventSource pages): "When **not used over HTTP/2**, SSE suffers
  from a limitation to the maximum number of open connections … the limit is *per browser* and is
  set to a very low number (6) … marked as 'Won't fix' in Chrome (crbug.com/275955) and Firefox
  (bugzil.la/906896). This limit is per browser + domain … When using HTTP/2, the maximum number
  of simultaneous *HTTP streams* is negotiated between the server and the client (defaults to
  100)." So multiple tabs to the same origin share 6 slots over HTTP/1.1. `react-router-serve`
  and Vite dev serve plain HTTP/1.1 Node servers (`cli.js` uses `app.listen`; no http2 found), so
  the 6-connection limit is what dev and a bare `npm start` deployment hit — anything terminating
  HTTP/2 in front changes the math. *Verified (MDN; HTTP/1.1 server: source-verified).*
- Also: EventSource is available in Web Workers (MDN banner), and it is one-way — no client→server
  messages over the stream (MDN "unidirectional").

### 6. Per-user fan-out from synchronous better-sqlite3 in one Node process

- **Stack facts.** One server process holds one lazily-opened WAL-mode connection
  (`app/db/index.ts`: `new Database("data.db")`, `journal_mode = WAL`, `foreign_keys = ON`).
  better-sqlite3 is deliberately synchronous: "Easy-to-use synchronous API *(better concurrency
  than an asynchronous API… yes, you read that correctly)*" and its README argues the async
  alternative wastes resources (`node_modules/better-sqlite3/README.md:7,62`). *Verified
  (repo source + README).*
- **Does sync DB block an async SSE handler?** Not in the way it sounds. An open stream is cheap
  to *hold*: the loader returned a `Response`; while idle, nothing runs (the adapter is awaiting
  `reader.read()` — `@react-router/node/dist/index.js:112-123`). The real coupling is the shared
  event loop: *any* synchronous better-sqlite3 query (from any request handler) runs on the main
  thread and delays every open stream's flush by its duration; conversely each stream's polling
  query blocks the loop for its duration. For Cadence-sized single queries this is sub-millisecond
  (reasoned; no benchmark run). *Reasoned from verified facts.*
- **Pattern (a) — poll the DB from the stream handler on an interval.** Per-connection
  `setInterval` + prepared `SELECT … WHERE user_id = ?`; emit new rows.
  Pros: no coupling to write sites; stateless across restarts (survives HMR; a client reconnect
  just reopens); trivially correct with WAL reads. Cons: delivery latency = interval; cost scales
  as connections × tick-rate of synchronous queries; per-connection timers must be cleared on the
  abort/close signal (§4) or they leak (the exact failure mode seen in vitejs/vite#12157's
  accumulating connections). *Trade-offs reasoned; mechanics verified against §1/§4 sources.*
- **Pattern (b) — in-process registry keyed by userId, push on write.** Module-level
  `Map<userId, Set<ReadableStreamDefaultController>>` (or an `EventEmitter`); actions that insert
  notifications enqueue directly into open controllers.
  Pros: near-zero idle cost; instant delivery; no query load from streams; sync better-sqlite3 is
  actually convenient — the write path is already on the main thread, so there is no ordering/
  concurrency machinery to fight. Cons: single-process assumption (true today: one
  `react-router-serve` process; breaks under multi-replica deployment or cluster workers —
  unverified whether any Cadence deploy does this); registry resets on restart and in dev on HMR
  (§3); every disconnect must remove its controller (listen on `request.signal` abort / stream
  `cancel()`), or connections leak; cross-route imports of a shared module must resolve to one
  instance (Vite dev module graph usually guarantees this — unverified here). *Trade-offs reasoned.*
- **Pattern (c) — other realistic options:**
  - **SSE as a wake signal only**: stream events carry just `{type, id}`; client calls
    `revalidate()` / refetches the loader for the affected resource. Fits framework mode (loaders
    stay the single data path, no auth re-check needed in the stream beyond identity, and the
    "stale identity on open stream" problem of §4 shrinks since data never flows through the
    stream). Cost: extra round-trips per event. *Reasoned.*
  - **Client-driven reconnect-per-poll**: `EventSource.close()` after N seconds and reopen — turns
    streaming into authenticated long-polling, sidesteps proxy idle timeouts, staleness windows
    bounded by N. *Reasoned.*
  - **Long-polling instead of SSE**: same fetch-handler mechanics; not covered further (outside
    the ticket's question).
  - **Watching the SQLite file** (e.g. WAL-size trick) to detect writes: fragile, no primary
    source endorsement found; noted only to dismiss. *Unverified / discouraged.*
- Replay-on-reconnect (`Last-Event-ID`, §5) needs a durable per-user event cursor. With (a) the
  DB *is* the replay buffer (query rows newer than the id). With (b), an in-memory ring buffer
  bounded per user is the alternative — lost on restart, so ids must still be comparable against
  DB state. This interacts directly with the delivery-semantics ticket. *Reasoned.*

### 7. Connection-holding: Node/react-router-serve timeouts and shutdown

- **react-router-serve sets no timeout configuration at all** — `cli.js` is read in full (133
  lines); no `keepAliveTimeout`, `requestTimeout`, or `server.setTimeout` anywhere. Node defaults
  apply. *Verified (source).*
- **Node defaults (Node http docs, <https://nodejs.org/docs/latest-v22.x/api/http.html>):**
  - `server.requestTimeout` default **300000** ms: "Sets the timeout value … for *receiving the
    entire request* from the client. If the timeout expires, the server responds with status 408
    without forwarding the request to the request listener and then closes the connection."
    Whether it also caps the duration of an already-received request's *response* (i.e. a >5-min
    SSE stream) is **not settled by the doc wording** — untested here (§ Unanswered).
  - `server.headersTimeout` default **60000** ms: parser wait for complete headers — irrelevant to
    a mid-stream connection.
  - `server.keepAliveTimeout`: "inactivity … after it has finished writing the last response" —
    applies **between** requests, not during an active stream. On Node v26.13.1 the observed
    response header was `Keep-Alive: timeout=5` (5 s, both in the temp-dir wire test and against
    the live Cadence `react-router-serve`); Node's docs on `main` now document a 65 s default with
    the change landing in v27 (PR nodejs/node#62782) — so the value is Node-version-dependent.
    Cadence's Docker deploys' Node version: unverified.
  - `server.setTimeout` default **0 (no timeout)** since v13 — Node does not idle-kill open
    sockets, so an SSE connection with no heartbeat stays open indefinitely *on the Node side*;
    intermediate proxies are what break it (§5).
- **Graceful shutdown holds on open streams.** `cli.js:128-130`: on `SIGTERM`/`SIGINT` it calls
  `server?.close(console.error)` — no `options.timeout`, no `closeAllConnections()`. Node's
  `server.close()` "Stops the server from accepting new connections"; idle connections close, but
  a stream that never goes idle keeps the process alive until it ends (the "close once they go
  idle" behavior is newer; on Node ≤26 the docs describe closing *idle* connections — v19 changelog
  entry). Practical consequence: Ctrl+C / container stop waits on every open EventSource (Docker
  gives ~10 s before SIGKILL, cutting streams abruptly). The bounded-lifetime pattern (§4.4) makes
  restarts clean, since clients auto-reconnect. *Verified (source + Node docs); exact kill timing:
  reasoned.*
- `morgan("tiny")` (`cli.js:121`) logs when the response finishes, so an SSE request logs only at
  stream end — an observability wrinkle, not a correctness one. *Verified (source); morgan timing:
  documented behavior of its `on-finished` approach — low-stakes, untested.*
- Express 5's `res` is a thin `http.ServerResponse` wrapper; `Connection: keep-alive` is Node's
  HTTP/1.1 default (observed on the wire in the tests above). No app-level keep-alive handling
  exists in the repo. *Verified (observed).*

## Recommended reading of the evidence

1. **The stack supports SSE out of the box, in both dev and prod, and nobody had to know.**
   `react-router-serve` 8.3.0 gzips everything, but its Express handler is explicitly
   SSE-aware (`flushHeaders` + per-chunk `res.flush()`), which I confirmed at the byte level on
   the wire. Vite dev has no compression in the path at all. There is no framework-mode
   serialization or buffering to fight: a resource route (no default export) returning
   `new Response(stream, { headers: { "Content-Type": "text/event-stream" } })` streams straight
   to the client.
2. **Cadence's cookie-session auth is the *only* auth shape EventSource allows, and it fits** —
   same-origin cookies flow automatically; the session identity is snapshotted at connect and
   frozen for the stream's life; disconnect detection is provided (`request.signal` abort).
3. **The hard edges are semantic, not transport:** the browser reconnects forever by default,
   stops forever on any non-200 (including a 401 kill), replays via `Last-Event-ID` only if the
   server assigns ids, needs a comment-line heartbeat to survive the first proxy (nginx 60 s),
   is capped at 6 connections per browser+domain over HTTP/1.1 (which is what dev and bare
   `react-router-serve` speak), and — on a user switch through DevUI — **an open stream keeps
   the old identity** until something reconnects it, because `<Form>` switches don't reload the
   document.
4. **Fan-out is a single-process, synchronous-DB design problem**, not an RR problem: polling vs
   an in-process per-user registry vs wake-signal+revalidate. better-sqlite3's sync API neither
   blocks idle streams nor forbids push; it just means every query (from any handler) briefly
   owns the main thread that flushes all streams.
5. **Lifecycle:** streams keep the Node process open on shutdown (no timeouts or forced closes
   configured by react-router-serve), so bounded stream lifetime with automatic client reconnect
   is the pattern that makes deploys boring.

## Decision inputs for the delivery-semantics ticket

Not a decision — the trade-off surface the evidence exposes:

- **At-least-once replay vs fire-and-forget:** emitting `id:` per event buys reconnect replay via
  `Last-Event-ID` (spec-verified), but requires the server to resolve "events after id X for
  user U" from *somewhere durable* — with (a)-polling that's the DB (natural replay window);
  with (b)-registry it's either a bounded in-memory buffer (lost on restart/dev-HMR) or falling
  back to a DB refetch on reconnect.
- **Auth expiry UX:** returning 401 when the stream opens **permanently stops** EventSource
  (non-200 → fail-the-connection). If the product wants "keep trying", the server must stream and
  signal auth-expiry *as an event*, or the client must explicitly re-`new EventSource`.
- **Identity-change latency:** DevUI `<Form>` switch does not reconnect an open stream. Any
  "notifications for the current user" semantics must pick a staleness bound: client keying on
  loader user (immediate, requires wiring), URL-`userId` check at reconnect (bounded by reconnect
  frequency), or bounded stream lifetime (bounded by lifetime).
- **Fan-out cost profile:** (a) constant background query load, zero coupling, restart-proof;
  (b) instant, near-zero idle cost, but stateful in-process (single replica only), with mandatory
  per-connection cleanup on the abort signal and HMR-restart behavior in dev; (c) wake-signal +
  revalidate reuses the existing loader stack at the price of a second round-trip per event and
  no in-stream payload guarantees.
- **Heartbeat interval** must be below the shortest proxy timeout in any real deployment
  (nginx default 60 s; unknown for the course's hosting) — the heartbeat choice constrains, and is
  constrained by, the reconnect/replay policy.
- **Max concurrent streams per user:** 6 per browser+domain on HTTP/1.1 means at most one stream
  per tab comfortably (tabs share the pool) — argues for one multiplexed application-level stream
  per page rather than per-widget streams, unless HTTP/2 termination is added up front.
- **Deploy/restart semantics:** open streams block graceful shutdown under the stock
  `react-router-serve` handler; bounded lifetimes (clients reconnect on their own) reconcile this.

## Unanswered / needs verification

- **`requestTimeout` (300 s) vs an active long-lived response**: docs wording points at request
  receipt, but I did not run a >5-minute stream against `react-router-serve` to prove an active
  SSE response survives past 300 s. Needs a timed test.
- **Per-browser reconnect specifics**: exact default reconnect delay ("region of a few seconds")
  and backoff behavior in Chrome/Safari/Firefox — spec says implementation-defined; not tested.
- **HTTP/2 availability**: whether any Cadence deploy path terminates HTTP/2 (changing the 6-stream
  browser limit to a negotiated ~100) — hosting topology unknown; Node's own http2 server default
  `maxConcurrentStreams` not checked.
- **Dev-mode specifics not run live**: the HMR-resets-in-memory-registry claim and an end-to-end
  EventSource test through `npm run dev` (no SSE route exists in the app yet; my wire test used
  the production-branch chain replicated from 8.3.0 sources, plus a live non-SSE check against
  `react-router-serve`).
- **`react-router-serve` future versions**: 8.5.x changelog entries (HEAD fd-leak fix #15634, etc.)
  suggest streaming behavior gets attention; whether anything SSE-relevant changed post-8.3.0 was
  not diffed release by release.
- **Whether react-router auto-sets `Cache-Control`** on resource-route responses: found none in
  the adapters read; did not exhaustively read `server-runtime`-equivalent code.
- **morgan behavior with never-finishing responses**: inferred it logs at stream end; not tested.
- **Node version drift of `keepAliveTimeout`** (5 s observed on v26.13.1 locally; 65 s documented
  for v27): the Node version used in the Docker template (`create-react-router` default template)
  was not pinned down.

## Source index

| Topic | Primary sources |
| --- | --- |
| Resource routes | <https://reactrouter.com/how-to/resource-routes>; `remix-run/react-router@main` `docs/how-to/resource-routes.md`, `integration/resource-routes-test.ts`, `packages/react-router/CHANGELOG.md` (v7.1.4, v8.5.2 entries) |
| serve internals | `node_modules/@react-router/serve/dist/cli.js` (L17-21, 111-127, 128-130); `@react-router/serve/package.json`; `@react-router/express/dist/index.js` (L41-53, 55-71); `@react-router/node/dist/index.js` (L107-136); `@remix-run/node-fetch-server/dist/lib/request-listener.js` (L169-176, 222-283); `packages/react-router-express/CHANGELOG.md` (2.1.0 flushHeaders) |
| compression | `node_modules/compression/index.js` (L92-97, 175-200, 295-320); <https://github.com/expressjs/compression> README; `node_modules/compressible` (runtime check) |
| Vite dev | `node_modules/@react-router/dev/dist/vite.js` (L37-41, 1649-1666, 1716-1727); vitejs/vite#12157 |
| Cadence auth | `app/lib/session.ts`; `app/routes/api.switch-user.ts`; `app/components/dev-ui.tsx`; `app/db/index.ts`; `vite.config.ts`; `react-router.config.ts` |
| EventSource/SSE | HTML spec <https://html.spec.whatwg.org/multipage/server-sent-events.html>; MDN <https://developer.mozilla.org/en-US/docs/Web/API/EventSource> and …/Server-sent_events/Using_server-sent_events |
| Node/timeouts | <https://nodejs.org/docs/latest-v22.x/api/http.html> (`requestTimeout`, `headersTimeout`, `keepAliveTimeout`, `setTimeout`, `close`) |
| nginx | <https://nginx.org/en/docs/http/ngx_http_proxy_module.html> (`proxy_read_timeout`, `X-Accel-Buffering`) |
| better-sqlite3 | `node_modules/better-sqlite3/README.md` (lines 7, 62) |
