# Changelog

## 1.3.4: a failing collector no longer keeps a Durable Object awake

### Fixed

- **On Cloudflare Workers, a failing collector no longer keeps your Durable
  Object awake.** After a failed send, `HttpSink` armed a retry timer, and
  while the collector kept failing it retried back to back until the circuit
  opened, then every 30 seconds for as long as events waited. A pending timer
  keeps a Durable Object running, and billed. On Workers no retry timer is
  armed now. The first write after the backoff retries what failed, and a
  write during the backoff waits for it. So each write costs at most one
  pass of retries while the collector is down, and none once the circuit is
  open. Events still waiting when the Durable Object is evicted are lost, as
  before. Off Workers nothing changes, even with `flushIntervalMs: 0`.

## 1.3.3: tool titles and annotations in the surface snapshot

### Added

- **The surface snapshot keeps each tool's `title` and `annotations`**, as
  your `tools/list` serves them, on an `McpServer` and a low-level `Server`,
  so the Console can tell a read-only tool from one that may write. The
  library path already passed them through. A tool without them is
  unchanged. A server whose tools have a title or annotations sends one new
  surface hash after the upgrade.

### Fixed

- **An McpServer tool's `update({ description })` reaches the surface
  snapshot.** The snapshot kept the old description until the input schema
  changed too.

## 1.3.2: the surface snapshot at tools/list, with outputSchema

### Added

- **The surface snapshot carries each tool's `outputSchema`**, as your
  `tools/list` serves it, on an `McpServer`, a low-level `Server` and the
  library path. A tool without one has no key. A server with output schemas
  sends one new surface hash after the upgrade.

### Changed

- **The surface snapshot is sent when a client lists your tools**, not only
  at its first call, and it describes the list your server served. Each
  `tool_list_end` carries the snapshot's `surface_hash` (SPEC §11.4.5), so the
  Console can tell which list a session saw when lists differ by user.
- **On a low-level `Server`, the `tools` option no longer feeds the
  snapshot.** A catalog whose descriptions differ from your served list sent
  a different surface after each restart. `tools` still decides which calls
  keep `user_goal` and finds a clash with the report tool's name. A server
  sends no snapshot until it has served its whole list in one page, so one
  that pages its list sends none.

## 1.3.1: the tool list with zod 4.2 to 4.4.2

### Fixed

- **`tools/list` no longer fails when your zod is 4.2.0 to 4.4.2** and the
  report tool is on. With those versions npm installs a second zod for Baton,
  and the SDK read the report tool's schema with yours, which threw. This hit
  both SDK majors, and `settings: "console"` turns the report tool on. On an
  `McpServer`, Baton now gives the SDK the report tool without a schema and
  lists the schema itself, as it does on a low-level `Server`. The SDK still
  checks the report's arguments, so a bad call gets the same error as before.

## 1.3.0: serve(), and Console settings on the library path

### Added

- **`client.serve(message, dispatch, options)`** (experimental, SPEC §5.6),
  for a server that answers MCP with its own code. It calls your `dispatch`
  once and adds what `withBaton` adds: Baton's instructions on `initialize`,
  `user_goal` and the report tool on `tools/list`, and a traced
  `tools/call` with `user_goal` removed. Baton answers the report tool, and
  a tool the caller's Console settings hide. Python's `serve()` does the same.
- **`Client` takes `settings`, `settingsRefreshMs`, `reportMode`,
  `vendorDisplayName` and `tools`**, as `withBaton` and Python's `Client` do.
  With `settings: "console"`, `trace()`, `annotate()` and `serve()` run each
  call under its caller's Console settings, and each event says which ones
  in `capture`. Test changes work here too: `BATON_CANDIDATE`, and the
  `Baton-Candidate` and `Baton-Task` headers passed in `headers`.
- **An error when old wiring is left inside `serve()`**: `trace()` in a tool
  call or `listTools()` in a tool list is recorded twice, so `serve()` says so
  once on stderr.

### Changed

- **Under results off, `trace()` withholds a thrown message.** The error
  event's `error_body` is empty and it carries `result_capture: "off"`, as
  on `withBaton` and in Python. A message you pass to `trace.observed()` by
  name is still sent.

### Notes

- On Cloudflare Workers, `Client` drops `settings: "console"` with the same
  warning `withBaton` gives.

## 1.2.2: agent_text, and your instructions kept intact

### Added

- **`seam_augmentations.agent_text`** in the surface snapshot (experimental,
  SPEC §11.4.2): the Baton text the agent was shown, piece by piece, and
  whether your settings changed it. Python already sends it.

### Fixed

- **Baton's paragraph in the server instructions is written once.** If you
  add text to the instructions after install, before or after Baton's
  paragraph, Baton no longer adds its paragraph a second time. Instructions
  of your own that quote Baton's sentence are left as they are.
- **A key typed in capitals is hidden in DSN errors**, as one in lower case
  already was.
- **The length limit names Baton's report sentence.** Its error says the
  limit is on Baton's own sentence, not on your instructions.
- **An empty `user_goal` in a report is sent as `null`**, as Python sends it.
- **The report tool takes `null`** for `what_happened`,
  `suggested_improvement` and `context`, as Python's does. An agent that
  sends `null` no longer has its report refused by validation.
- **On a low-level `Server`, a report-tool name clash warns at install.**
  With `tools` given as an array, a tool with the report tool's name is found
  then, not at the first request. The array is still read in full at the
  first request, so tools you add before then are seen.
- **`reportTool()` refuses a blank `vendorDisplayName`.**

### Notes

- Your own tests should call `handle.flush()` (or `flush()` on what
  `createBaton()` returns) before they read your sink, because events reach
  it after the call returns.

## 1.2.1: the test run's task id

### Added

- **The test run's task id** (experimental, SPEC §2.6). Beside a test
  change, a request's `Baton-Task: <id>` header, or `BATON_TASK=<id>` for the
  whole process, puts the id on events as `capture.task`. It is sent only
  with `capture.candidate`, and from the same place: the header's task goes
  with the header's change, the variable's with the variable's. An id that
  is not 1 to 128 characters from `A-Za-z0-9_.:-` is dropped without a
  warning.

## 1.2.0: overlays and test changes by id

### Added

- **Overlays** (experimental, SPEC §2.6). With `settings: "console"`, the
  settings document can hold overlays. An audience's overlay changes that
  audience's tool list: it adds to or replaces tool and param descriptions,
  hides tools and params, marks a param required (shown to the agent only; a
  call without it still runs), and changes Baton's `user_goal` and report
  tool text, including the refusal. `server_overlay` adds text to the server
  instructions and changes Baton's sentences there, for connections that
  start after it loads. An overlay that can't be read is not applied, with
  one warning; a bad action is skipped on its own. The surface snapshot
  names the server overlay in `seam_augmentations.server_overlay`.
- **`failure_kind: "tool_hidden"`** (SPEC §11.4.3). A call to a tool the
  caller's overlay hides gets the same answer as a call to a tool the server
  doesn't have, and its event records `tool_hidden`.
- **Test changes by id** (experimental, SPEC §2.6). With
  `settings: "console"`, a request's `Baton-Candidate: <id>` header (HTTP
  only), or `BATON_CANDIDATE=<id>` for the whole process, serves a test
  change the Console stores under that id. Only a test key can fetch one: a
  production key gets one warning and today's settings. The variable's
  change is fetched at startup, and the first connection waits up to 5 s
  for it, so it reaches the server instructions on stdio too. A header's
  change is fetched in the background the first time its id is seen, and
  requests get today's settings until it arrives. A header's change does
  not change the server instructions, which go out once per connection;
  test a `server_overlay` change with the variable. Baton never refuses to
  start over a change: one it cannot load, or a variable set without
  Console settings, is reported and today's settings apply. Events served
  under a change carry `capture.candidate`.
- Both are for `withBaton` and `createBaton`. The library path has no
  Console settings yet.

### Fixed

- **Each connection's handshake applies the latest settings.** Before, a
  connection that started after new settings arrived, and before any tool
  call, got the instructions of the settings before them.

- **A test key (`baton_tk_`) is never repeated in an error.** A DSN with a
  test key in the wrong place, or a bare test key, is refused with the key
  replaced, as for `baton_pk_` and `baton_sk_` keys. A test key gets no
  warning.
- **An older key with no type letters (`baton_` and 43 characters) is never
  repeated in an error either.** These keys were issued before `baton_pk_` and
  `baton_sk_` and still work. A server named `baton_<something>` is still
  accepted and is not mistaken for a key.

## 1.1.1: Workers test runners and the report tool schema

### Fixed

- **Cloudflare Workers test runners.** Baton loads where `node:fs` lacks
  `appendFileSync` and the like, as in `@cloudflare/vitest-pool-workers`.
  Where `process` has no `stderr` or `on`, as in a test that replaces
  `process`, Baton's warnings, and a default `StdoutSink`'s events, go to
  `console.warn`, and a failure Baton caught can no longer become an error
  on `tools/list` or a tool call.
- **The report tool's `context` schema.** Its values are listed as `true`
  rather than `{}`, which some MCP clients refuse. On an `McpServer` the
  report tool now lists Baton's own rendering of its schema, as on a
  low-level `Server`, so a vendor's older zod no longer changes it.
- **A report tool name already taken on an `McpServer`.** `withBaton` now
  throws before it changes the server, so a vendor that catches the error
  and serves on keeps its own tool and instructions as they were.

## 1.1.0: the low-level Server

### Added

- **The low-level `Server`.** `withBaton` and `createBaton().wrap` take the
  official SDK's low-level `Server`, 1.x or 2.x, on which the vendor sets its
  own `tools/list` and `tools/call` handlers. Baton adds `user_goal` and the
  report tool to the vendor's tool list, follows Console settings per caller,
  takes `user_goal` off a call, and sends the same events as on an
  `McpServer`. Baton knows the tools from the lists its servers serve, and
  from the new `tools` option, read once. Every call is traced. `user_goal`
  comes off every call, since an agent sends it only because Baton listed it,
  except to a tool that declares its own, or whose root `$ref` or combiner may
  take it at any depth or behind a `$ref` to another document. Baton
  never runs the vendor's `tools/list` handler itself. `failure_kind` is
  never `unknown_tool`, `invalid_argument` or `output_schema_mismatch` on this
  server, because Baton has no registry to check a call against. Exported
  types: `SupportedServer`, `SupportedLowLevelServer`.

### Changed

- **`@modelcontextprotocol/sdk` 1.29 is supported.** The peer range is now
  `^1.29.0`. The suite passes on 1.29.0, and the SDK files this package reads
  (`server/mcp.js`, `shared/protocol.js`) are the same in 1.29.0 and 1.30.0.
  On 1.29, an `invalid_argument` event's `error_body` holds only the first
  validation message, because 1.29 reports only that one.
- **No `user_goal` on a tool whose root schema has `$ref`, `oneOf`, `anyOf`
  or `allOf`.** A property beside one is not seen by the subschema's
  `additionalProperties: false`, so clients could refuse the call. This also
  applies to the library's `listTools`. On a low-level `Server`, Baton still
  takes `user_goal` off such a tool's call, unless its schema may take
  `user_goal`, and leaves `expected_result` and `overall_task`.

### Fixed

- **Cloudflare Workers.** The package now loads in a Worker: it no longer
  makes a random value while its modules load, which a Worker refuses. Events
  are now sent from a Worker: Baton called the global `fetch` as a method,
  which a Worker refuses with "Illegal invocation", so nothing was sent.
  Loading broke in 0.6.2; sending never worked in a Worker. Baton's warnings
  now print on Workers, which print nothing for `process.emitWarning`. On Workers, `HttpSink` now sends each event as soon as it is
  written (`flushIntervalMs` defaults to 0 there), because a Worker may drop
  a timer its request left behind. `settings: "console"` is not supported on
  Workers yet: Baton warns once and the config's capture values apply; the
  report tool it turns on stays on. Checked with
  `wrangler dev` on SDK 1.29.0 in a plain `fetch` handler and in an
  `McpAgent` Durable Object. See "Cloudflare Workers" in the README.

## 1.0.1: a share samples people only

### Changed

- **Console settings and labels are stable.** `settings` and
  `settingsRefreshMs`, `labels` on `Principal` and `Organization`, and the
  events' `labels` and `capture` (with `CaptureObserved`) now follow semver.
  `EventSchema` and `ClientReportEvent` stay experimental.
- **A share samples people only.** A caller with no principal never lands in
  an audience's `share`, even with an organization; target a company with a
  label (SPEC §2.6).

## 1.0.0: the public API, sinks off the call, Console settings and the report tool

**Stable from 1.0.** This package follows semver: a breaking change to the
public API (README) is a new major. The wire format only grows (SPEC §13).
Experimental items may change in a minor.

### The report tool on your own API

- **`reportTool({ vendorDisplayName, name })`** returns the annotation tool
  `withBaton` registers on a server of that name: its `name`, `description`,
  `inputSchema`, `refusal` text and `reportMode: "on"` `instructions`. Its
  `annotateArgs(args)` turns the agent's arguments into `annotate()`
  options, or returns `null` when there is no `what_happened`. For a vendor
  offering the report tool through its own API (SPEC §5.6). Python's
  `report_tool()` is its twin.

### The public API for 1.0

**Breaking.** These exports are removed. Nothing on the wire changes.

- **44 zod schemas.** A schema's type is zod's, so exporting them would tie
  this package's API to zod's major. To check an event at runtime, use
  `EventSchema.parse` (or `safeParse`) and narrow on `event_type`. The event
  types all stay. The 44:
  `AnnotationEventSchema`, `AnnotationPayloadSchema`,
  `ClientReportEventSchema`, `ClientReportPayloadSchema`, `EventTypeSchema`,
  `PrincipalWireSchema`, `PromptGetEndEventSchema`,
  `PromptGetEndPayloadSchema`, `PromptGetErrorEventSchema`,
  `PromptGetErrorPayloadSchema`, `PromptGetStartEventSchema`,
  `PromptGetStartPayloadSchema`, `PromptListEndEventSchema`,
  `PromptListEndPayloadSchema`, `PromptListErrorEventSchema`,
  `PromptListErrorPayloadSchema`, `PromptListStartEventSchema`,
  `PromptListStartPayloadSchema`, `ResourceListEndEventSchema`,
  `ResourceListEndPayloadSchema`, `ResourceListErrorEventSchema`,
  `ResourceListErrorPayloadSchema`, `ResourceListStartEventSchema`,
  `ResourceListStartPayloadSchema`, `ResourceReadEndEventSchema`,
  `ResourceReadEndPayloadSchema`, `ResourceReadErrorEventSchema`,
  `ResourceReadErrorPayloadSchema`, `ResourceReadStartEventSchema`,
  `ResourceReadStartPayloadSchema`, `SurfaceSnapshotEventSchema`,
  `SurfaceSnapshotPayloadSchema`, `ToolCallEndEventSchema`,
  `ToolCallEndPayloadSchema`, `ToolCallErrorEventSchema`,
  `ToolCallErrorPayloadSchema`, `ToolCallStartEventSchema`,
  `ToolCallStartPayloadSchema`, `ToolListEndEventSchema`,
  `ToolListEndPayloadSchema`, `ToolListErrorEventSchema`,
  `ToolListErrorPayloadSchema`, `ToolListStartEventSchema`,
  `ToolListStartPayloadSchema`.
- **`EventSchema` stays and is experimental:** it may change with a zod major.
- **`safeWrite`, `DEPTH_LIMIT`, `DEPTH_MARKER`, `DEFAULT_CONSENT_TOKEN`,
  `PRINCIPAL_FORM_HASHED`, `PRINCIPAL_FORM_RAW`, `PRINCIPAL_SOURCE_ASSERTED`.**
  They are internal, and `baton-sdk` does not export them. A principal's `form`
  is still typed `PrincipalForm` (`"raw"` or `"hashed"`).

### Sinks are written off the vendor's call

Before, `StdoutSink`, `FileSink`, `MultiSink` and a vendor's own sink were
awaited inside each tool call, so a slow or stuck sink slowed the vendor.
Now every sink but `HttpSink` (which already queued) sits behind a queue,
as in the Go SDK. The tool call only adds the event to the queue. Nothing on
the wire changes, and the `Sink` interface is the same.

- The queue holds 1000 events. When it is full, the oldest is dropped and
  counted `buffer_full`, with one warning (SPEC §11.2 rule 3).
- A sink that throws loses that event, counted `write_failed`, with one
  warning; the next event is still written.
- The queue holds a JSON copy of each event, so a params or result object
  the vendor changes after the call is written as it was, as a sink writing
  JSON would write it. An event JSON cannot hold, such as one with a
  `BigInt`, is dropped and counted `encode_failed`, with one warning.
- `flush()` waits for the events recorded before it. `aclose()` writes what
  waits, still taking events recorded meanwhile, then closes the sink. What
  close has no time for is counted `unsent_at_close`. Both keep SPEC §11.2
  rule 7's time limit.
- `FileSink` writes with async file calls instead of `writeSync`, so a slow
  disk no longer stops the event loop.
- A `surface_snapshot` counts as sent once it is queued. A sink that then
  fails to write it counts it `write_failed`; it is not sent again.
- At `process.exit()` with no `aclose()`, a `StdoutSink` on stdout or stderr
  and a `FileSink` get every event still queued, written at once. For any
  other sink or stream those events may be lost, and Baton says how many on
  stderr. Call `aclose()` first.
- Each install or client has its own queue. An `HttpSink`, or a subclass
  that keeps its `write`, gets no queue: it already has one.
- `BatonHandle.sink` is still the sink you passed. Flush and close through
  `handle.flush()` and `handle.aclose()`: the sink's own `flush()` and
  `aclose()` skip the events still queued.
- The queue writes one event at a time for each install or client the sink
  is given to, as in the Go SDK. A slow sink caps
  how fast events are written. A write that never ends holds every event
  behind it. Neither slows the vendor; the queue's bound drops the oldest
  events instead.
- **Known gap:** the copy is made inside the tool call, and a JSON sink
  encodes the event again when it writes, so a large result is encoded
  twice; only the copy is in the call's time.
- **Known gap:** A sink given to several installs or clients gets one queue
  for each. Closing one closes the sink, and the others' queued events are
  then dropped and counted.
- **Known gap:** an `HttpSink` inside a `MultiSink` is behind two queues,
  each with its own bound of 1000.
- **Known gap:** on Linux, Node writes to stderr synchronously when it is a
  pipe. If the pipe is full, `StdoutSink` still pauses the event loop while
  the queue writes to it, though no longer inside a tool call.

### Console settings and labels

These are **experimental** and may change in a minor release. They match
`baton-sdk` 0.9.6.

- **Labels on callers.** `labels` on a `Principal` or an `Organization` takes
  up to 20 names, sent on every event the caller makes as `labels` (SPEC
  §11.4). Send only names you are happy for Baton to see. The library API's
  `client.session({ principal })` sends them too.
- **Capture settings from the Console.** With `settings: "console"` the SDK
  reads the settings saved on the Console's Capture page every
  `settingsRefreshMs` (60000 by default, at least 15000), and they can differ
  by label, client or a share of callers (SPEC §2.6). `results` applies to the
  next call. `goal` and `reports` apply to the next `tools/list`, where a
  caller with reports off does not see the report tool. Each event says which
  settings it ran under in `capture`. Until the first read succeeds, and when
  nothing is saved, the config's own values apply. A read never delays startup
  or a call. One `createBaton()` reads once for all its servers. Needs a DSN.
- **`reportMode` is `"on"` by default with `settings: "console"`.** It stays
  `"off"` by default otherwise. Set `reportMode: "off"` for no report tool. The
  Console then cannot turn reports on.
- **The `CaptureObserved` type**, the events' `capture` member.

## 0.6.8: the off warning names tool_list_error

- **The `resultCaptureMode: "off"` warning names `tool_list_error`** (SPEC
  §11.4.4, §11.4.5). Your own `tools/list` handler can throw, and its message
  is sent as it is, the same as for a failed resource or prompt request.
  Nothing on the wire changes. This matches `baton-sdk` and the Go SDK.

## 0.6.7: the session counter is bounded

- **The session counter is bounded, and an observed session is numbered by
  the clock too** (SPEC §11.2 rule 5). The counter keeps at most 4096
  sessions and forgets the least recently used one. An observed session
  (`session_id_origin: "observed"`) gets the larger of its previous number
  plus one and the clock in microseconds, so its numbers still rise after it
  is forgotten. A minted session still counts 1, 2, 3. A per-call session is
  numbered by the clock, as before. **Consumer consequence:** an observed
  session's numbers are clock values; their order is kept. This matches the
  Go SDK.
- **`unsent_at_close` is an estimate** (SPEC §11.2 rule 8). The code does not
  change: `HttpSink` still counts the events waiting or being sent when close
  runs out of time.

## 0.6.6: result capture "off" warns about resource and prompt errors

- **`resultCaptureMode: "off"` now warns that the resource and prompt error
  events keep their message** (SPEC §11.4.4, §11.2 item 6). `withBaton` and
  `createBaton` print one Node warning naming `resource_list_error`,
  `resource_read_error`, `prompt_list_error` and `prompt_get_error`. The
  README says the same. Nothing on the wire changes. This matches
  `baton-sdk`. `withBaton` now prints its settings notices, this one and the
  `annotationToolName` one, only after the install succeeds.

## 0.6.5: with no DSN, your server starts

- **`user_goal` is removed from a tool call before the SDK checks its
  arguments, as SPEC §5.1.2 says, and so never reaches a 1.x task-based
  tool.** Such a tool (registered with an object at `.handler`) is not
  wrapped, but it still advertised `user_goal`, and the value used to reach
  its handler, because only the wrapper removed it. The `tools/call` handler
  now removes it, as it already did `expected_result` and `overall_task`.
  The wrapper still removes it on a server whose `tools/call` handler Baton
  cannot reach. A `user_goal` that is not a string is now dropped rather than
  failing the call, as the retired names already were. This matches
  `baton-sdk`.
- **A loss report that a failed batch kept is sent again unchanged** (SPEC
  §11.4.7). The retry carries the same `client_report` event, with the same
  `event_id`. Before, each retry built a new report, so the collector could
  store two.
- **When the first waiting event fits a batch only without the loss report,
  the report goes first, alone, and the event goes next** (SPEC §11.4.7).
  Before, the event went and the report waited, so a steady run of events
  near 1 MiB could hold the report back for good.
- **With nothing that says where events go, `withBaton` and `createBaton`
  warn once and install nothing, instead of throwing (SPEC §11.2 rule 10).**
  That is: no `dsn`, no `BATON_DSN`, no `vendorId`, no `tenantId` and no
  sink. `BATON_TENANT_ID` alone does not count, so a stale one cannot stop a
  server. The server starts as usual, nothing is
  wrapped or added, and `aclose()` resolves. This is Sentry's rule for a
  missing DSN: a server a customer runs must not fail to start over an unset
  variable. A setting whose value is not valid still throws, as before. With
  a `vendorId` and no DSN, events still go to stderr. The library `Client` is
  unchanged. This matches `baton-sdk` and the Go SDK. A low-level `Server`
  now gets a clear `TypeError` naming the high-level `McpServer`, configured
  or not, where it used to crash reading a missing property.

- **`createBaton` numbers a client's session in order across requests.**
  Each `wrap` made its own sequence counter, so when a client sent the same
  `mcp-session-id` to per-request servers, every request numbered that
  session from 1 again, and numbers repeated within one `session_id`
  (SPEC §11.2 rule 5). One counter and one default scrubber now serve every
  server a Baton wraps. Off HTTP, a server with no session id of its own
  still gets its own session, so two connections are never joined into one.
  The counter keeps one small entry per client session id for the life of
  the process; on stateless HTTP that id is whatever header the client
  sends.

## 0.6.4: events are sent in batches

- **`HttpSink` sends events in batches.** It posts up to 100 events in one
  request to `POST {url}/v0/events/batch` (SPEC §2.5), instead of one event
  per request. A batch goes when 100 events are waiting, when the next event
  would take the body over 1 MiB, or 5 seconds after the oldest waiting event
  was written. After a batch goes, what is left waits its own turn. `flush()`
  and `aclose()` still send at once. So an event can now reach the collector
  up to 5 seconds later than before, and a process that calls `process.exit()`
  without `aclose()` can leave up to 5 seconds of events unsent (it says how
  many on stderr). The new `flushIntervalMs` option changes the 5 seconds. A
  collector that answers 413 gets the batch again in two halves. An event that
  alone is over 1 MiB is never sent; it is counted as refused. A collector
  that answers a 429 with `Retry-After` (whole seconds, from 1 to 60) gets
  nothing more until that time has passed, not even at close. The sink does
  not follow redirects. An older collector with no batch endpoint answers 404
  or 405: the sink then sends one event per request to `POST {url}/v0/events`
  for the rest of the process, and loses nothing. Loss reports
  (`client_report`) now go inside the next batch, so there is only ever one
  request at a time.

- **`HttpSink` memory no longer grows with each write while the collector is
  slow or down.** Each `write()` queued its own send pass behind the one
  under way, and a queued pass held memory until it ran. With the collector
  hung or refusing, a pass takes seconds, so a busy server gained about 1 KB
  per event for as long as the outage lasted, beyond the 1,000-event buffer.
  Writes now share the one pass waiting to start. Found by the new speed and
  load run (`npm run bench`). The Python and Go SDKs did not have this.

## 0.6.3: a paused call is one call; a write after close is counted as after_close

- **An event written to a closed sink is dropped and counted as
  `after_close`, with one warning per sink, as SPEC §11.2 rules 7 and 8 say.**
  `StdoutSink`, `FileSink` and `HttpSink` now reject a write after `aclose()`
  with the new exported `SinkClosedError`, and `safeWrite` and the surface
  snapshot paths count it as `after_close`. A vendor's own sink can throw
  `SinkClosedError` to get the same. A `MultiSink` whose sinks are all closed
  rejects with it too. Before, a tool call after `handle.aclose()` counted each
  event as `write_failed` and wrote a stderr line for each one, and on the
  `withBaton` path each later call retried the surface snapshot and wrote
  another line. The call itself was never affected. This matches `baton-sdk`
  and the Go SDK.

- **A tool call, prompt get or resource read that pauses for input is one
  call.** On `@modelcontextprotocol/server` 2.x a handler can return
  `inputRequired(...)` and resume in a later round, either as separate
  requests from a 2026-07-28 client or inside one request through the
  server's shim for 2025 clients. Each round used to be recorded as its own
  call, so one call showed up as two or more, and the pause was recorded as
  a successful call whose result was the input request. Now a paused round
  sends no end event and a resumed round sends no start, as the Python and
  Go SDKs do for tool calls. If the SDK then fails the call, for example
  because the client cannot answer the input request, the error is sent as
  the call's terminal event. As there, a tool call's start and end carry
  different `call_id`s, because each round mints its own.

## 0.6.2: every lost event counted and reported; blank is Unicode White_Space

- **Blank means empty after removing Unicode `White_Space`, as SPEC §11.4
  says, everywhere a wire value is checked or stripped:** a principal or
  organization id, an OAuth `sub` or `email`, a session or turn id, the
  `mcp-session-id` header, an intent, an annotation's account, the vendor's
  instructions, an error result's text, a DSN and `BATON_DISABLED`. Before,
  ids and claims also lost `U+001C`–`U+001F`, as Python's old `str.strip()`
  did, and the rest used `.trim()`, which also removes `U+FEFF` and keeps
  `U+0085`. So a value made of `U+001C`–`U+001F` or `U+FEFF` is no longer
  blank, one made of `U+0085` is, and `BATON_DISABLED="0\uFEFF"` no longer
  reads as `0`. A DSN that starts with a byte-order mark (`U+FEFF`), as one
  read from a file saved with a BOM may, now fails to parse; remove the mark
  before passing it in. This matches `baton-sdk` on `main` and the Go SDK. A
  server name is still read the way the Console reads it.
- **`HttpSink` warns about unsent events when the vendor calls
  `process.exit()`.** That call skips `beforeExit`, so the sink's exit pass
  never ran and the events were lost without a word. Now the sink writes
  "baton: process exiting with N unsent event(s)." and any unreported
  refusal count straight to stderr at Node's `exit`. Nothing can be sent at
  that point, so the events are still lost, but the loss is visible.
- **`HttpSink` warns about refused events at most once a minute per HTTP
  status, and escapes the collector's text.** The first refusal with a status
  warns as before. Later ones with that status within a minute are only
  counted, and the next warning says how many there were, such as "3 more
  refused since the last such warning". `aclose()`, or the exit hook when the
  vendor never calls it, warns with the count still unreported. A refusal
  with a new status, such as a 401 after a 422, warns at once. Before, every
  refused event warned, so a collector refusing every event flooded the log.
  Backslashes and control, format, and line- and paragraph-separator
  characters in the collector's message, such as a newline or a terminal
  colour code, are logged as `\u{hex}`.
- **The SDK counts every event it does not deliver, by reason:**
  `buffer_full`, `refused`, `encode_failed`, `write_failed`, `after_close`
  and `unsent_at_close`. The counts are internal for now. After a loss, the
  first event `HttpSink` delivers warns with what was lost, at most once a
  minute, such as "delivering again; 3 event(s) lost before this:
  buffer_full 1, refused 2." A run that loses nothing warns about nothing new.
- **`HttpSink` sends a `client_report` event (SPEC §11.4.7) with this
  process's lost-event counts by reason.** It is sent only after a delivery,
  only when the counts changed, at most once a minute, and never at close or
  exit. A healthy run sends none. It goes beside the event queue, so it never
  delays an event or a close, and a lost report is not counted. A collector
  that answers it with 400 or 422 gets no more reports from that sink.
  `ClientReportEventSchema` and `ClientReportPayloadSchema` are exported.
- **`createBaton` remembers the last 256 surfaces sent across its servers,
  and `withBaton` the last 256 of its server, as the library `Client` and
  `baton-sdk` do.** One seen again counts as recent, and the least recent is
  forgotten first. Before, they remembered 1,024 and forgot all of them at
  once when full, so every surface was sent again.
- **The scrubber's whitespace is SPEC §7's fixed set: space, tab, LF, CR, FF
  and U+00A0.** A phone number or `Bearer` token split by one of these is
  still redacted. One split by other whitespace, such as U+2003, U+3000 or a
  vertical tab, no longer is: JS `\s` matched those too. This matches
  `baton-sdk`, which made the same change. Digits (0-9) and word boundaries
  (ASCII) were already the fixed sets here.
- **`flush()` and `aclose()` have a time limit and never reject, for any
  sink (SPEC §11.2 rule 7).** This holds for `BatonHandle`, `createBaton` and
  the library `Client`. Before, they waited with no limit, so a collector that
  never answered, or a sink of the vendor's own that hung, held the vendor's
  shutdown. The limit is `HttpSink`'s `shutdownFlushTimeoutMs` (default 3
  seconds), or 3 seconds for any other sink, plus a quarter second. The
  library `Client` waits for in-flight events within that same limit, then
  hands `HttpSink` the time left, so its unsent count is still reported.
  Time a sink of the vendor's takes on a write, alone or beside `HttpSink` in
  a `MultiSink`, is taken from that budget; a write that never settles is
  waited on once. `aclose()` after a `flush()` that gave up gives the stuck
  drain the time left before stopping it. A
  `shutdownFlushTimeoutMs` that is not a number from 0 to 2^31 - 1 ms is
  replaced by 3000, with a warning. `flush()` leaves the drain running when
  time runs out; `aclose()` then stops it, aborting the request in progress
  and any retry, so nothing Baton began keeps the process alive. Events left
  unsent at close are reported in one warning, whatever stopped them. A sink
  whose methods return no promise is handled. A second `aclose()` on an
  `HttpSink` or a `Client` waits for the first. While a drain that an earlier
  `flush()` gave up on is still stalled, a later `flush()` returns at once;
  the first to do so in each stall warns how many events wait to be sent.
- **The scrubber no longer sends plain objects and arrays nested 10 or more
  levels deep unscrubbed.** One at the depth limit is replaced by
  `"[REDACTED:depth-limit]"` (exported as `DEPTH_MARKER`), counted under
  `depth_limit`, and warned about once per scrubber, without the value. A
  plain value at the limit is scrubbed as usual. This matches `baton-sdk`
  0.8.21 and SPEC §7's depth rule.
- **`HttpSink` drops an event it cannot encode and keeps sending the rest.**
  Before, an event holding a value `JSON.stringify` rejects (a `BigInt`, a
  cycle) stayed at the head of the buffer: nothing after it was sent,
  `flush()` and `aclose()` rejected, and the rejection could go unhandled. It
  now warns once per event, naming only its type, as `baton-sdk` does.
- **`requestTimeoutMs` is applied.** It was accepted and never read, so a
  collector that never answered held the sink forever. Each request now
  aborts after it (default 1000 ms) and is retried like a network error.
- **On HTTP with no session to read, each request is its own session (SPEC
  §3.4 rung 5).** When neither the transport nor the `mcp-session-id` header
  names a session and an HTTP request is behind the call, the SDK mints a new
  `sdk-<uuid7>` id for that request, with `session_id_origin: "minted"` and a
  `sequence_number` from the clock (§5.6 rule 3). A tool call's start and its
  end or error share the id. Before, `withBaton` used the install's id, so a
  long-lived server that took a new stateless transport per request put every
  caller in one session; `createBaton` already split requests, but numbered
  each from 1. stdio and in-memory are unchanged. This matches `baton-sdk`
  0.8.21.
- **The flush at process exit stops after 3 seconds.** When the process
  exits without `aclose()`, `HttpSink` gives each buffered event one attempt
  within `shutdownFlushTimeoutMs` (default 3000) in total, then warns how many
  events were left unsent. Before, it retried with no limit and could hold the
  process open. This matches `baton-sdk`'s `shutdown_flush_timeout_seconds`.
  (SPEC §11.2.)
- **Under `resultCaptureMode: "off"`, a message thrown by a tool is
  withheld.** `error_body` is `""` and `result_capture` is `"off"`;
  `error_type` and `duration_ms` are still sent. Before, every thrown message
  was sent. SPEC §11.4.3(1) keeps a raised message only when the vendor marked
  it public, and the MCP SDK has no class to mark it with.
- **A call refused above the tool, when the SDK could not check the
  arguments, is labelled `failure_kind: "refused"`.** Before, it guessed
  `invalid_argument`. SPEC §11.4.3: a producer that knows the handler never
  ran, but not why, sends `refused`.
- **`client.listTools(tools, { serverInfo, capabilities, instructions })`**,
  for a vendor serving MCP itself, as in `baton-sdk` 0.8.23. It returns the
  vendor's own `tools/list` entries with `user_goal` added as `withBaton` adds
  it, and sends a `surface_snapshot` of the tools as passed,
  once per distinct surface. It does not wait for the send; `flush()` does.
  The last 256 surfaces are remembered. A failed send is tried again on the
  next call. (SPEC §5.6.)
- **`client.session({ meta })`** takes the request's `_meta`. It is sent as
  `runtime_meta`, coordinates rounded and scrubbed, beside the vendor's
  `turnId`. A client declaration in it wins over `clientInfo`.
- **`FileSink` and `MultiSink`**, as in the Python SDK. `FileSink(path)`
  appends JSONL and creates the file on the first write. `MultiSink([...])`
  sends every event to each sink, tries them all when one fails, and rethrows
  one failure as it is or several as an `AggregateError`. Its `flush()` and
  `aclose()` get the longest shutdown budget of its sinks.
- **`HttpSink` logs a refused event.** A 4xx is still dropped without a retry,
  but it is now logged with the status and the first 500 characters of the
  collector's reply, read within `requestTimeoutMs`. Before, nothing was
  logged.
- **A DSN with a tab inside its key is refused**, as the Python SDK refuses a
  tab anywhere in a DSN.

## 0.6.1: organization; a call refused above the tool is labelled "refused"

- **A call refused before the tool runs is labelled `failure_kind:
  "refused"`**, as the Python SDK labels it, when something other than the
  SDK's own argument check stopped it, such as a wrapper on the `tools/call`
  handler or an override of `executeToolHandler`. Before, it was labelled
  `invalid_argument`. A refusal's `error_body` and `result` are withheld under
  `resultCaptureMode: "off"`. (SPEC §11.4.3.)
- **`organization`: the company or workspace the caller belongs to.** A
  `resolvePrincipal` hook can return `{ principalId, organization: {
  organizationId, displayName } }`, or `{ organizationId }` alone when it
  knows only the company. `withBaton` sends it as a new optional envelope
  member beside `principal`. Either one is dropped alone when unusable. The
  library API's `client.session({ principal })` takes the same values. Each
  problem with what the hook returned is now warned about once. (SPEC §11.4,
  §11.5.1, §13.) The baton-spec pin moves past the proactive removal, whose
  vectors no longer open with a note.

## 0.5.8: one numbered `user_goal`; reports are opt-in

The Python SDK's 0.8.22 and 0.8.23. The baton-spec pin moves to bf26c5a.

- **`withBaton` adds one param, `user_goal`, written as `'<n>: <what this call
  is for>; success is <what its result should show>'`.** `n` numbers the
  user's message, so the Console can tell the turns apart (SPEC §11.5.1 rule
  2). `expected_result` and `overall_task` are no longer added, and the
  annotation tool no longer takes them. A client holding a tool list from
  before may still send them: they are removed before your tool's schema
  checks the call, so a strict schema does not refuse it, and they are
  recorded as `call_expected` and `call_workflow`. A tool that declares one of
  them itself keeps it. The subagent sentence names `user_goal`.
  `INTENT_PARAMS` has one entry, and `INTENT_INSTRUCTIONS` is exported for a
  vendor serving MCP itself.
- **The annotation tool is off by default.** The new `reportMode` turns it on.
  `"off"` (the default) registers no tool, and Baton's server instructions are
  `INTENT_INSTRUCTIONS` alone, the sentence that passes the message number to
  subagents. `"on"` registers the tool and serves the Python SDK's text,
  byte for byte: the instructions are one sentence pointing at the tool, and
  the tool's description holds when to report, how to keep going after a
  report, and the fields. To keep receiving agent reports, set
  `reportMode: "on"`.
- **`vendorDisplayName` is needed only with `reportMode: "on"`.**
  `annotationToolName` has no effect without it, and warns.
- **Breaking: `intentParamMode: "off"` is refused.** With it, nothing would
  capture what the user is trying to do. The Python SDK accepts it only beside
  proactive reports, which this SDK does not have. Use `"required"` (the
  default) or `"optional"`.
- **`withBaton` keeps your server instructions.** It used to write over them.
  Its own text now goes below yours, after a blank line, and it warns when the
  two together pass the ~2,087 characters Claude Code keeps, once per
  `createBaton` rather than per request. A second install replaces Baton's
  paragraph instead of adding another.
- **A tool that declares its own `user_goal` removes the subagent sentence**,
  so the agent does not put the turn number in your argument. The surface
  snapshot's `seam_augmentations.instructions_suffix` is `false` when that
  leaves none of Baton's text, including after that tool is removed. A v2 tool
  whose schema is not zod keeps its own `user_goal` too.

## 0.5.7: the library API

- **`Client`, for agents that reach you without MCP (SPEC §5.6).** It sends
  the same events as `withBaton`, with `transport_observed: "library"`.
  `client.session(options, fn)` gives every call inside `fn` one session,
  principal, client and turn. `client.trace(options, fn)` records `fn` as one
  tool call, sync or async; a throw is recorded and passed on unchanged.
  `client.wrap(toolName, fn)` traces a function on every call. The names
  follow the Python SDK's `Client`, in camelCase.
- **Differences from Python's `Client`.** One client covers sync and async
  code. A trace's result is the callback's return value unless
  `trace.observed()` is called. A callback that returns a promise or other
  thenable gets a new native Promise back. A closed client drops events
  instead of throwing.
- **`INTENT_PARAMS`** exports the three injected params' names and wording,
  for a vendor adding them to its own API.

## 0.5.6: a call's intent rides only the call

Install this only against a collector that reads a call's intent from the
call (SPEC §11.4). A collector that reads intent only from notes shows none
for sessions whose agent writes no note.

- **`withBaton` no longer copies a call's intent into a note.** It sent one
  `annotation` per session built from the first call's injected params
  (`intent_source: "injected_param"`). That intent already rides every
  `tool_call_start` as `call_intent`, `call_expected` and `call_workflow`. A
  note the agent writes through the annotation tool is unchanged.
- **`intent_source` leaves the annotation payload.** Only the copied note set
  it. The field stays on `tool_call_start`. The baton-spec pin moves to
  f4e1754. A consumer that validates with the exported
  `AnnotationPayloadSchema` now refuses an older producer's annotation that
  carries it.

## 0.5.5: every event says where its session id came from

Install this only against a collector that already accepts `session_id_origin`.
A collector that refuses unknown envelope fields refuses every event.

- **Every event says where its `session_id` came from (SPEC §11.4).** The new
  envelope field `session_id_origin` is `"observed"` when the id is the one
  the transport reported, and `"minted"` when it is the id this package made
  at install. A collector uses `"minted"` on an HTTP request to recognise a
  stateless server and join one person's calls into turns. Up to 0.5.4 a
  collector could only infer this from the `sdk-` prefix of the id, and SPEC
  allows that for those versions only.
- **A stateless transport no longer hides the client's session id.** When
  the transport reports no session id, the `mcp-session-id` request header is
  read instead, as SPEC §3.4 defines the rung. Before, such a call went out
  under the install-time id.

## 0.5.4: reports in the agent's own words; resource and prompt events carry the person

**Breaking, for agents.** Install this only against a collector that already
tells a report from a note by `what_happened` (SPEC §11.4). An older
collector stores the report but reads it as a note, so no report count
includes it. Nothing in your code has to change.

- **An agent reports a problem in its own words; it no longer picks a
  category.** The annotation tool takes `what_happened` (what it asked for,
  what came back, why that was unusable) and `tool_name` (the tool that went
  wrong, or the word `none` when no tool exists for the request). The
  `signal_type` parameter and its eight values are gone from the tool, its
  description and the server instructions. The collector assigns the group
  (SPEC §11.5.5). The `annotation` event gains `what_happened`; `signal_type`
  is always null.
- **A call with no `what_happened` is refused.** The tool answers
  `{"ok": false, "error": ...}` and sends no event, as the Python SDK does by
  default. Until now this package took such a call and sent it as a note.
  The note sent for the first tool call that carries a `user_goal` is
  unchanged.
- **The tool description no longer mentions a note.** Two field lines said
  "omit on a proactive", which reads as if a note before a call were
  allowed.
- **The instructions no longer say "call … again".** No earlier call exists
  for the word to point at.
- **The refusal says what to do next.** An agent with a failed call or a
  missing tool is told to call again and say `what_happened`. Any other
  agent is told not to re-send. The text is the same in `baton-sdk`,
  `baton-proxy` and `baton-ts`.
- **A missing tool is reported once per user request.** The instructions say
  so; an agent looping over a single-item tool used to file once per call.
- `tool_name` on an annotation has three states: a name, `none` (or `""`)
  for "no tool exists", and null for not stated. The SDK sends what it was
  given.
- **The annotation tool lists `tool_name` as required** in its advertised
  schema, under every `intentParamMode`. A report that leaves it out is still
  taken. Without the listing, agents with no tool to name left the field out.
- `what_happened` and `tool_name` go through your `scrubber`, like the other
  annotation text.
- **Resource and prompt events carry the person.** Until now they carried
  none. `resolvePrincipal` now
  also runs on every `resources/list`, `resources/read`, `prompts/list` and
  `prompts/get` request, once per request, and its answer is on both events
  of that request. As on a `tools/list` request, `toolName` is `null` and
  `arguments` is empty. A hook that reads the headers or `authInfo` needs no
  change.

## 0.5.3: a server built per request, the client as observed, and tool listings

Two edits may be needed. A server that builds an `McpServer` per request
should move from `withBaton` to `createBaton` (below); until it does it
still builds a sink and re-sends its tool surface on every request. A
`resolvePrincipal` hook that uses `toolName` as a string must handle `null`
(below). Two more things change without any edit:

- **What an agent is shown.** `tools/list` now lists all three intent params
  as required, and the server instructions gain one sentence.
- **What is sent.** Three new event types record each `tools/list` request.
  A collector must accept them before it receives events from this version.
  The hosted Console does.

### Added

- **`createBaton(config)` for a server built per request.** A stateless HTTP
  server makes a new `McpServer` for every request. Wrapping each one with
  `withBaton` built a new `HttpSink` per request, each adding a `beforeExit`
  listener, and sent a `surface_snapshot` on every request. `createBaton`
  is made once; `baton.wrap(server)` shares one sink and sends each surface
  once per process. `baton.flush()` and `baton.aclose()` replace the handle's.
  See "A server per request" in the README. `withBaton` takes and returns
  what it did before.

  Session ids are unchanged: each request is still its own session, which is
  what the Python SDK sends from a stateless server.

- **`client_observed` on every event that has a caller.** It carries what
  the client said about itself, uninterpreted: `info` is the `name` and
  `version` it declared, and `headers` holds the request's `user-agent` and
  `x-anthropic-client` when there is an HTTP request. No other header is ever
  copied. Values pass through your scrubber. It is `null` when there is
  nothing to carry.

- **Tool listings are recorded.** Every `tools/list` request now emits a
  `tool_list_start` and then a `tool_list_end` or a `tool_list_error`, so a
  client that lists your tools and calls none is no longer invisible. The end
  event carries the number of tools in that response and the time it took; no
  tool name, description or schema is sent. **A collector that keeps a closed
  list of event types must add these three before it receives events from
  this version.** The hosted Console has.

  The three events carry the principal your `resolvePrincipal` hook returns,
  so a listing is tied to a person as a tool call is. The hook is asked once
  per `tools/list` request.

### Changed

- **The SDK no longer names the client: `agent_runtime` is always
  `"unknown"`.** It used to hold the name the client declared, or
  `claude-code` when a `claudecode/*` key was present. The collector now
  names the client from `client_observed` and `runtime_meta`, so a new client
  needs no SDK release, and a server built per request, which never sees the
  handshake, is named from the `User-Agent`. **A collector must read
  `client_observed` before it receives events from this version**, or every
  client shows as unknown. The hosted Console does.

- **`expected_result` and `overall_task` are advertised as required too.**
  Under the default `intentParamMode: "required"`, `tools/list` now lists all
  three intent params in each wrapped tool's `required`, as the Python SDK
  does, and each description opens "REQUIRED.". None is enforced: a call that
  omits them still reaches your handler. `surface_snapshot` reports the names
  in `seam_augmentations.intent_param.required_names`.
- **`overall_task` asks for the turn number.** Its description now asks the
  agent to start the label with the number of the user's current message
  ("3: prepare campaign approval"), which the Console reads to cut turns. The
  server instructions end with one sentence telling a delegating agent to
  pass that number to its subagents. The sentence is left out under
  `intentParamMode: "off"`, and on a server where one of your tools declares
  its own `overall_task`.
- **`call_id` is required on the three tool-call events.** The event schemas
  for `tool_call_start`, `tool_call_end` and `tool_call_error` now refuse an
  event without one, as the shared schema does. `withBaton` has always sent
  it; this only affects code that builds these events by hand.
- **`resolvePrincipal` also runs on a `tools/list` request, with
  `toolName: null`.** `PrincipalResolutionContext.toolName` is now
  `string | null`, and `arguments` is empty on a listing. A hook that reads
  only the headers or `authInfo` needs no change. A hook that uses `toolName`
  as a string must handle `null`.
- **`resolvePrincipal` has 5 seconds to answer.** A hook that has not answered
  by then is given up on, and the call is sent without a principal. Before,
  a hook waiting on a lookup that never returned held the tool call open for
  as long as it waited. This bounds an async hook. A hook that blocks
  synchronously still cannot be interrupted.

### Fixed

- **The CommonJS build loads under Jest.** `dist/index.cjs` required `uuid`,
  which ships only as ESM since v12, so a CommonJS test runner failed with
  `SyntaxError: Unexpected token 'export'` on any file that imported the SDK.
  The server itself ran, because Node 22 can `require()` an ES module. The SDK
  now makes its own UUIDv7 and has no `uuid` dependency. Ids stay version 7
  and still sort by creation time.

## 0.5.2: the hook states the principal, and the SDK sends it as given

⚠ **This is a BREAKING release on a patch number.** A `^0.5.0` range adopts
it without an edit. Read the two BREAKING sections below before upgrading if
you set `principalIdMode` or `principalIdHmacKey`, or import `hashPrincipalId`.

### Changed (BREAKING)

- **`resolvePrincipal` decides everything about the value.** `Principal` gains
  an optional `form` (`"raw"` by default; `"hashed"` when the hook derived a
  pseudonym itself). The SDK puts `principalId`, `form` and `displayName` on
  the wire as returned, with `source: "asserted"`. An unregistered `form` is
  sent as `"raw"`. A `principalId` that is blank, not a string, or holds a lone
  surrogate or U+0000 yields no `principal`. The wire shape is unchanged.
  `PrincipalForm` is exported.

### Removed (BREAKING)

- **`principalIdMode`, `principalIdHmacKey` and the
  `BATON_PRINCIPAL_ID_HMAC_KEY` read.** Nothing in the SDK hashes or holds a
  key. A vendor who must not send real identities hashes inside the hook and
  returns `form: "hashed"`.
- **`hashPrincipalId`, `PrincipalIdMode` and `Principal.issuer`.** The sub hook
  returns the subject alone.

### Changed

- **The tie-break between the two names now matches Python 0.8.5.** When a
  server's name is too long for the readable display name and the readable
  tool name to both fit under the instructions cap, the tool name keeps its
  readable form and the display name falls back to the DSN segment. The
  display name is now checked beside the tool name the ladder proposes (the
  explicit one, else the server-derived candidate, else `{vendorId}_annotate`)
  rather than beside the fallback, so the tool name is always the one the
  tool-name rule gives beside the segment, and the display name can never make
  an install throw.

  ⚠ 0.3.4 through 0.5.1 made the opposite choice, so some long names change
  on upgrade. Both cases need a `dsn` and neither `vendorDisplayName` nor
  `annotationToolName`; an install with an explicit tool name is unchanged.

  - **The tool is renamed.** A server name of 85 to 95 characters that slugs
    to the full 30 registered `srv-..._annotate` with the server's name as
    display name, and now registers its readable `{slug}_annotate` with the
    DSN segment as display name. The band starts later for a shorter slug
    (91 for a 20-character one).
  - **The display name changes, the tool name does not.** A server name of 96
    to 102 characters whose slug is shorter than the DSN segment (mostly
    punctuation or non-ASCII) showed the segment as display name and now shows
    the server's name.

  These bands are for the 12-character `srv-` segment; a segment of another
  length moves them.

## 0.5.1: the vendor's hook can name a person, and two OAuth hooks ship ready-made

### Added

- **`principalFromOAuthSub` and `principalFromOAuthEmail` — ready-made
  `resolvePrincipal` hooks.** Both read the validated token's claims from
  `authInfo.extra` and return `null` when their claim is absent, so they
  compose with `??`. The sub hook keys on `(sub, iss)`; the email hook on the
  WHOLE address with no issuer (an address is unique on its own, and an issuer
  URL change must not split a person), returning the part before the last `@`
  as `Principal.displayName`, which IS sent (below). Neither consults
  `email_verified`. They agree digest-for-digest with `baton-sdk`'s
  `principal_from_oauth_sub` / `principal_from_oauth_email`.

  ⚠ **`authInfo.extra` is a convention, not a contract.** MCP's `AuthInfo` has
  no `claims` member, so the hooks expect a verifier to spread the decoded JWT
  claims into `extra`. A verifier that keeps them elsewhere gets `null`.
- **`PrincipalResolutionContext.authInfo`** — the validated access token for the
  call, read from `extra.authInfo` on SDK 1.x and `ctx.http.authInfo` on v2, or
  `null` on stdio and unauthenticated requests. `AuthInfo` is exported.
- **`principal.display_name` on the wire** (SPEC §11.4, §13) — what a page
  shows for the principal. Your hook sets `Principal.displayName` and it is
  sent VERBATIM in every mode, hashed included, and never through your
  scrubber: you choose what is safe to show. A non-string, blank (only Unicode
  whitespace), over-128-code-point, lone-surrogate or NUL-bearing name is
  dropped on its own; the id still ships. A principal with no name is unchanged on the wire.
  ⚠ **The email hook sends the local part** — `alice` for `alice@acme.com` —
  even when ids are hashed; write your own hook if you don't want that.
  ⚠ Needs a collector that accepts the member: a strict one rejects the event.

Nothing changes for an install with no `resolvePrincipal`: this SDK never read
the token itself, and SPEC §11.4 now says no producer does.

## 0.5.0: results can be withheld, and the failures above your handler stop being invisible

### Added

- **`BatonConfig.resultCaptureMode`** — `"off"` withholds everything derived
  from what a tool returns (`result` on both tool-call events, and `error_body`
  on the returned-failure shape, where that text is unwrapped from the result)
  and marks each affected event `result_capture: "off"` per SPEC §11.4.
  Requests are unaffected. The message of an error the handler THROWS is kept:
  it is not result-derived (§11.4.3). What survives, what it costs, and the
  reviewer-facing caveats are in the README section "Not capturing responses at
  all" — not repeated here, so the two cannot drift.

  ⚠ **This package OMITS `result_capture` when capturing, where `baton-sdk`
  sends `null`.** Both conformant: SPEC §11.4 makes absent and null equivalent
  and requires a consumer to read the VALUE, never test for the key. Same axis
  `result` already differs on between `baton-sdk` and `baton-proxy` (§11.4.3).

- **`ResultCaptureMode`** is exported, so the field above has a nameable type.
  Without it a vendor had to write `BatonConfig["resultCaptureMode"]` — the
  rolled-up `dist/index.d.ts` declared the type but did not export it.

- **A second tool-call seam, on `tools/call`, and SPEC §11.4.3's
  `failure_kind` on `tool_call_error`.** This package wraps the tool EXECUTOR,
  so a failure either MCP SDK manufactures above the vendor's handler was
  invisible to it. Three emitted nothing at all — an unknown tool, a tool the
  vendor disabled, and a rejected argument — and a fourth was worse than
  nothing: when the SDK's own output-schema validation rejected what the
  handler returned, this package filed `tool_call_end` for a call the CALLER
  saw fail. All four now file `tool_call_error` carrying the kind the producer
  named: `unknown_tool`, `tool_disabled`, `invalid_argument`,
  `output_schema_mismatch`.

  The two seams hand off on one fact — whether the inner wrapper ran — which
  is also what decides the withholding rule, so there is no second signal.
  Under `resultCaptureMode: "off"` the three request-side kinds KEEP their
  `error_body` (a validator's rejection describes the request, not a result)
  while `output_schema_mismatch` withholds it (the message quotes what the
  tool returned), which leaves `failure_kind` as the only surviving signal for
  that failure in that mode.

  ⚠ **`error_type` differs per major for one failure, and that is correct
  rather than a gap.** 1.x converts all three request-side rejections into a
  returned `isError`, so it is `"tool_error"`; `@modelcontextprotocol/server`
  2.x throws for an unknown or disabled tool, so it is `"ProtocolError"`.
  §11.4.3 makes that member the RAISE/RETURN discriminator and it is reporting
  the shape faithfully — `failure_kind` is what makes the two comparable.

- **The resource and prompt lifecycles — twelve event types (SPEC §11.4.4),
  this package's first instrumentation of anything but a tool call.**
  `resource_list_{start,end,error}`, `resource_read_{start,end,error}`,
  `prompt_list_{start,end,error}`, `prompt_get_{start,end,error}`. Installed as
  four seams on the `tools`-adjacent request handlers rather than as
  registration patches, which is the position that sees what the proxy's wire
  sensor sees: subject, timing, failure.

  ⚠ **No payload carries a RESULT BODY.** A read records its URI and its timing,
  never the content; a prompt get records the name, never the rendered messages.
  So `result_capture` does not appear on any of the twelve and a producer MUST
  NOT add it — nothing on them is derived from a result.

  ⚠ **The six `*_error` legs DO carry the message the vendor's code threw, and
  `resultCaptureMode: "off"` does not withhold it** — measured on both majors,
  `baton-internal/spikes/response_capture_canary_1002`. Same provenance rule as a
  thrown tool error, which is also kept: the text is the vendor's own code
  speaking, not anything a resource returned. The difference a consumer should
  know is that a tool's withheld body is MARKED and this family cannot be, since
  the clause above forbids the member — so a read that quotes fetched content in
  its failure message egresses it with nothing on the wire saying so. Unruled,
  and recorded rather than left to be discovered.

  ⚠ **The shapes were set by `baton-proxy`, which shipped first, and two of its
  inconsistencies are reproduced on purpose**: `resource_read_start.params` is
  the request bag minus `_meta`, so `uri` appears there as well as in its own
  member, while `prompt_get_start.params` is the `arguments` member alone, so
  `name` does not. Tidying either would let this producer drift from the one
  the Console was built against.

  ⚠ **No `principal` and no `call_id` on these types** — parity with that
  producer, and because the vendor's `resolvePrincipal` hook is tool-shaped. A
  consumer pairing a start with its end has only SPEC §11.5.4's FIFO floor.

  ⚠ **`error_type` is the exception's class name**, not a JSON-RPC code: the
  error leg here is throw-only, since the `isError` flag is a `CallToolResult`
  member and a failing read arrives as a JSON-RPC error. The proxy files the
  numeric code because the wire is what it holds; both conform.

### Changed

- The `baton-spec` pin moves to `db27f3f`, which is what makes `result_capture`
  legal on the wire: both tool-call payload definitions are
  `additionalProperties: false`, so the schema had to learn the member before
  any producer could send it. It then moves to **`4f9491f`**, which does the
  same for `failure_kind`, and then to **`d21e232`**, which adds the twelve
  lifecycle types — 5 `oneOf` branches become 17. Every pre-existing
  definition is byte-identical across all three bumps.

- `test/conformance.test.ts` now validates a MAXIMALLY-populated payload of each
  type against the pinned schema, and asserts each fixture's key set equals its
  Zod schema's. Optional members were previously never schema-checked, so the
  pin could be reverted with the whole suite still green.

## 0.4.1: a hashed principal is the bare hash

**BREAKING — `principal.id` stops carrying a tag.** A hashed value was
`h1:<hex>` and is now `<hex>`. No member is added or removed: `principal` keeps
`id` + `source` + `form`, all three required. SPEC §11.4 and the §13 entry for
`0.8.11`.

⚠ **A PATCH number carrying a breaking wire change, against SPEC §13's own rule
that pre-1.0 breakage rides a minor** — deliberate and noted rather than
silently done, matching the Python side, which shipped this as `0.8.11` and
0.8.1 / 0.8.6 / 0.8.10 before it. Chosen (Ujwal, 2026-09-29) for one version
number across the family; there are no customers on this format.

⚠ **This is the FIRST deviation in this package, and it costs the protection
0.4.0 bought.** That release took a MINOR precisely so `^0.3` would not admit
it, and said so. A patch does not work that way: **`@goodtiming/baton-sdk@^0.4`
DOES admit 0.4.1**, so a consumer on that range picks up a breaking value change
with no signal. A consumer that needs the tagged spelling must pin the exact
version, `0.4.0`. The same warning appears in SPEC §13 for 0.8.10, for the same
reason.

**Why, and it is not a grouping fix.** Nothing groups better: the tag only ever
changed when the digest changed, so keying on the whole string and keying on the
bare hash gave the same answer in every case the contract permitted — a
production sweep on 2026-09-29 found zero principals split by a tag. It went
because the object exists to keep a fact *about* a value out of the value, and
this tag was the last survivor of the encoding 0.4.0 dismantled; and because a
consumer's correctness rested on three producers honouring a comment saying not
to repurpose the tag, where now there is no tag to repurpose.

- **BREAKING — `HASH_SCHEME` is no longer exported**, and `hashPrincipalId`'s
  `scheme` option is removed rather than deprecated. Both named a prefix that no
  longer exists. ⚠ **A vendor recomputing a pseudonym with its own copy gets a
  tagged value from the old code and a bare one from this release** — the same
  comparison break consumers see, reached from the producer side.

- ⚠ **Consumer consequence — a value change on an existing member.** A consumer
  comparing whole `principal.id` strings across this upgrade sees one actor
  become two, for **every** hashed principal (0.4.0's relabel hit only the
  vendor-asserted ones). Stripping a leading `h<n>:` before comparing is
  unaffected. **No backfill**: stored events keep their tag, so both spellings of
  one digest coexist in a collector permanently and must not read as two people.

- ⚠ **No ordering constraint.** Nothing is added to the envelope, so a collector
  with a closed schema has nothing new to reject and does not have to deploy
  first — unlike 0.4.0. ⚠ **That makes the range-pin gap above the only warning
  a consumer gets**: there is no 422, no failed deploy and no log line, just ids
  that stop matching the stored ones.

- ⚠ **Rotation is now an unmarked discontinuity, and this is the deliberate
  cost.** Nothing records which key produced a digest, so cutting the HMAC secret
  replaces a tenant's whole population with no marker anywhere. A
  `principal.key_generation` member was built and dropped: it could not have
  re-joined a person across the boundary — the raw value is never stored and no
  consumer can match new digests to old — so it would have labelled a
  discontinuity it could not repair, and nothing read it.

**The parity corpus was regenerated and proves the digest did NOT move.**
`test/identityVectors.json` comes from Python's `hash_principal_id`, and the
`plain ascii` hex is byte-identical to what the tagged corpus carried — so the
tag's removal is a relabel across the language boundary, not a recomputation. The
`scheme is a label, not message bytes` case is gone with the option it exercised.

## 0.4.0: the principal becomes an object, and a returned error flag becomes a failure

Two breaking changes under one number. ⚠ **A MINOR bump, per SPEC §13's own
rule that pre-1.0 breakage rides a minor** — stated because the Python side
shipped the same two changes as PATCHES (0.8.6, 0.8.10) and recorded each as a
deviation. This one is not a deviation, so `@goodtiming/baton-sdk@^0.3` does
NOT admit it, which is the protection the rule exists to give.

- **BREAKING — `principal_id` becomes `principal: {id, source, form}`.** All
  three members are required together, so a producer emits the whole object or
  omits it, and no conformant event carries an id whose classification a
  consumer has to guess. `source` is where the identity came from, `form` is
  whether the value is a pseudonym or real text.

  The scheme prefix had been carrying both facts in one string, and `"raw"`
  mode — which emits no prefix at all — dropped both. A consumer could not
  recover them, so this is a wire problem rather than a read-model one. Both
  members now ride every mode.

  **Read `form` to classify, never the value's shape.** A real OIDC subject
  (`mailto:`, `acct:`, `urn:`, `https:`) reads as a scheme-tagged pseudonym to
  anything testing for "letters then a colon". And per `SPEC §11.4`, trust a
  principal as verified only where `source` is exactly `"attested"`, and treat
  anything but `form: "hashed"` as personal data — stated that way round so an
  unregistered value fails safe. Both value sets are open; tolerate an unknown
  value rather than reject the event.

- **`v1:` is retired; every hashed principal is tagged `h1:`.** The tag was
  never part of the HMAC message, so it only ever differed from `h1:` by
  label — the regenerated parity corpus proves it moved no digest, all sixteen
  shared cases byte-identical. What the tag records now is the HMAC **key
  generation** and nothing else; `h2:` remains reserved for a rotation, which
  is the one event that can move a digest.

  **A vendor recomputing a pseudonym must stop passing `scheme`.** It now
  defaults to `HASH_SCHEME`, matching Python.

  Note that `principal.id` is the whole string including the tag, so the
  emitted id for a given person does change (`v1:<hex>` to `h1:<hex>`) even
  though the hex does not. Nothing needs migrating: the only thing that ever
  produced a `v1:` value on this SDK was a configured `resolvePrincipal` hook,
  and no install has one — the onboarding recipe ships neither a hook nor an
  HMAC key, so every install to date emits `principal: null`.

- **This SDK still has no attested rung, and that is `source`'s job to say.**
  Every principal it emits carries `source: "asserted"`: `AuthInfo` exposes no
  `claims`, so a subject's location would be a guess. ⚠ Do not read the `h1:`
  prefix as an attestation — it is the key generation and is identical on both
  provenances, and `SPEC §11.4` forbids presenting an asserted principal as
  verified.

- `principalIdFor` is now `principalFor` and returns the wire object.
  **Newly exported:** `PrincipalWireSchema`, `PRINCIPAL_FORM_HASHED` /
  `PRINCIPAL_FORM_RAW`, `PRINCIPAL_SOURCE_ASSERTED`, and `HASH_SCHEME` — which was previously withheld on purpose, because
  `hashPrincipalId`'s `scheme` had no default and naming the tag invited a
  vendor to pass the wrong one. It defaults correctly now, so the constant and
  the default cannot disagree. `principalFor` itself is **not** exported: it is
  the single construction site for the wire object, and handing it out would
  let a caller assemble a partial `principal` by hand.

- **BEHAVIOUR — a tool that RETURNS an error result now emits
  `tool_call_error`, where it used to emit `tool_call_end`.** MCP files a
  failed `tools/call` as a 200 whose `CallToolResult` sets `isError`; a
  JSON-RPC error means a protocol fault. This package classified on thrown
  exceptions alone, so every failure a vendor reported as a value was filed as
  a success (SPEC §11.4.3; §6.1's old wording said "on exception", and this
  package copied the spec).

  The caller's result is unchanged: the value is returned, never thrown
  (§11.2). What moves is which event the session carries, and with it any
  Console figure that counts failures.

- **`tool_call_error.result` is now EMITTED, not merely accepted.** `67453eb`
  landed the schema half; this is the producer half. On a returned flag it
  carries the whole result envelope, which keeps the flag and the reason that
  a flat `error_body` string would lose. On a throw it is explicitly `null`,
  which is the shape Python's vector carries.

  ⚠ **`error_body` is capped at 2000 CODE POINTS, not UTF-16 units**, which
  is what Python's `[:2000]` counts — so the two producers agree on what the
  cap means, and a reason whose boundary falls inside a surrogate pair no
  longer ships a lone surrogate. Both failure legs share one cap.

  ⚠ **On this SDK, `tool_call_error.result` and `tool_call_end.result` are the
  same shape** — the object the vendor's handler returned, `{content,
  isError?}`, which neither major converts. Python's two differ (there
  `tool_call_end.result` is the unwrapped content list), and SPEC §11.4.3 keeps
  the envelope era-native on purpose, so a consumer must read the producer's
  shape rather than assume Python's.

  `error_type` is the registered literal `"tool_error"` for the returned shape
  and stays the error's constructor name for a throw. The literal is the same
  one `baton` (Python) and `baton-extmcp` emit, which is what lets a consumer
  compare the three sensors.

- ⚠ **One spelling, `isError`, and no `content` guard — both measured on both
  majors, 2026-09-24.** Python's helper probes `is_error` first because that is
  an attribute name `mcp` 2.x introduced; the TS SDKs have no snake_case era,
  and what this package sees is the vendor's own literal return, passed through
  unconverted by `@modelcontextprotocol/sdk` 1.x and
  `@modelcontextprotocol/server` 2.x alike.

  Python's helper also requires a list-valued `content`, to exclude an object
  that merely carries the attribute. SPEC §11.4.3 required that of every
  producer until 2026-09-24 and now scopes it to the converted-result vantage
  point, because the guard is wrong at this one: a tool returning `{isError: true, rows: 0}` — no
  content at all — reaches the client as `{content: [], isError: true}`. The
  guard would make this sensor miss a failure its own caller can see.

- ⚠ **Not closed: a failure the SDK manufactures above the handler.** Measured
  on both majors — a tool registered with an `outputSchema` whose handler
  returns `content` and no `structuredContent` hands this wrapper a
  success-shaped object, and the SDK's own output validation, which runs after
  the executor, then sends the client `isError: true`. This package still
  emits `tool_call_end` for it. A handler-level wrap cannot see that class at
  all; a wire sensor can. The scope is stated on `isErrorResult` and pinned by
  a test, so the day it changes is visible.

- **`baton-spec` moves to `f1e0280`**, which carries `result` on
  `ToolCallErrorPayload` and a second `tool_call_error` vector for the returned
  shape. The cross-SDK conformance scenario grew the `soft_fail` tool to match
  `generate.py`'s, so both failure shapes are now pinned against a real
  Python-emitted envelope — `error_type` and `error_body` compared, not
  exempted.

## 0.3.7: the envelope says what was underneath the call

- **Every event carries `transport_observed`, recording what the SDK saw
  beneath the call.** An optional nullable string, `SPEC §11.4`: `"http"` when
  a transport request object is reachable — `requestInfo` on the 1.x peer,
  `http.req` on 2.x — `"no-http-request"` when neither is, which is stdio and
  in-memory, and `"read-failed"` if reading the carrier throws. Emitted on both
  majors.

  It exists because `SPEC §3.4`'s session ladder ends in a process-wide
  fallback id, and that terminus is correct on one deployment shape and wrong
  on another — the two are identical on the wire. `no-http-request` is the only
  value that licenses a consumer to group on that fallback.

  **The value set is open**: tolerate an unregistered value rather than reject
  the event, and key any grouping rule on `no-http-request` positively, never
  on "not http". The value is read from the request object and never from
  `extraHeaders`, which returns `null` both when no HTTP request is in flight
  and when a header it was handed could not be appended — that fold would hand
  out the grouping licence because a header was malformed, merging two
  strangers.

  This function never returns `null`. A `null` on the envelope means the SDK
  did not look, which is the library path with no MCP transport at all; every
  caller here is inside a live MCP call.

  **Consumer consequence:** additive and optional, so nothing has to change. A
  collector with a closed envelope schema must accept the field before
  upgrading. The Python SDK emits the same field from 0.8.9, and additionally
  emits nothing at all where a tool is called programmatically.

- **Coordinates in `_meta` are rounded to 1 decimal before they reach
  `runtime_meta`.** Any `latitude` or `longitude` key (case-insensitive, exact,
  at any depth) holding a number or a plain decimal string is rounded in its
  own type; other values are left alone. So ChatGPT's `openai/userLocation`
  arrives at roughly 11 km instead of metres, with city, region, country and
  timezone kept. This runs after runtime detection and before your scrubber, so
  it applies with a custom scrubber too. Tool params and results are not
  touched: a tool of yours that takes or returns coordinates is captured at
  full precision. Mirrors Python's `round_meta_coordinates`, including the
  half-to-even tie rule, so the two SDKs store the same digits.

- **README thinned to the npm shape.** The page npm renders is now the short
  version, with the reference material on
  [goodtiming.ai/docs.html#typescript](https://goodtiming.ai/docs.html#typescript).
  Four claims the review caught are corrected, and the gap list gained the one
  that captures nothing: a 1.x task-based tool registered with an object at
  `.handler` emits no `tool_call_*` events and still advertises the intent
  parameters.

## 0.3.6: intent is asked for on every call, never enforced

- **`intentParamMode: "required"` now advertises `user_goal` as required, and
  is the default.** Until now it advertised exactly what `"optional"` did:
  zod cannot express "advertised required, not enforced" (in v4 the two are
  one bit), and this package had no `tools/list` hook to do it on the
  response the way Python does. It has one now. `withBaton` wraps the SDK's
  `tools/list` handler (on both `@modelcontextprotocol/sdk` 1.x and
  `@modelcontextprotocol/server` 2.x) and, for every wrapped tool whose
  `user_goal` Baton injected, appends `user_goal` to that tool's advertised
  `inputSchema.required`. Nothing else in the response changes, and the zod
  schema is never touched: a call that omits `user_goal` still passes
  validation, still runs your handler, and its `tool_call_start` simply
  carries no intent. A tool that declares its own `user_goal` is left alone.
  If the seam ever throws, the SDK's own `tools/list` result is served
  untouched and the failure is logged to stderr.

  Under `"required"`, `user_goal`'s description now leads with "REQUIRED."
  instead of "OPTIONAL.", as Python's does.

  ⚠ **The default changes from `"optional"` to `"required"`** (decided
  2026-09-15). Every agent is now asked for `user_goal` on every wrapped tool;
  none is refused for leaving it out. Set `intentParamMode: "optional"` to
  keep the previous advertisement. `seam_augmentations.intent_param.mode`
  reports `"required"` for installs that take the default, while the
  `surface_hash` is unchanged, because it is computed from your tools and
  never from Baton's additions. Python's default is still `"optional"`.

## 0.3.5: `user_id` is now `principal_id`

- ⚠ **BREAKING — the identity field and everything that configures it are
  renamed, with no aliases.** The value is unchanged: same derivation, same
  `v1:` tag, and every hashed value is byte-identical, because the field name
  was never part of the HMAC.

  | was | now |
  |---|---|
  | envelope `user_id` | `principal_id` |
  | `BatonConfig.resolveUser` | `resolvePrincipal` |
  | `BatonConfig.userIdMode` | `principalIdMode` |
  | `BatonConfig.userIdHmacKey` | `principalIdHmacKey` |
  | `BATON_USER_ID_HMAC_KEY` | `BATON_PRINCIPAL_ID_HMAC_KEY` |
  | `Principal.userId` | `Principal.principalId` |
  | `hashUserId` | `hashPrincipalId` |
  | `ResolveUserHook` / `UserResolutionContext` / `UserIdMode` | `ResolvePrincipalHook` / `PrincipalResolutionContext` / `PrincipalIdMode` |

  **Why.** The field was documented as "which person" and "which customer" at
  once. What a vendor can honestly resolve is often a service account or an
  organisation, and under the old name those looked like misuse.
  `principal_id` is whoever your resolver asserted, at whatever grain that is.
  It is not an agent-run key: one principal commonly covers several concurrent
  runs.

  **What you change.** Rename the config keys; an old key now throws when
  `withBaton` validates its config. Have your hook return `{ principalId }`;
  one still returning `{ userId }` resolves nobody, and the SDK warns once
  when it sees that. Rename the
  environment variable: the old one is **not read**, and when a
  `resolvePrincipal` hook has no key, the install warning names the old
  variable if it is still set, because hashed identity fails open and would
  otherwise just stop appearing.

  **If you run your own collector,** accept `principal_id` before upgrading
  producers, and keep accepting `user_id` as the same field until none remain.
  Python `baton-sdk` 0.8.6 makes the same change.

## 0.3.4: the agent is told your server's name, not its id

- **The annotation tool is named after your server.** `withBaton(server, { dsn })`
  registered `srv-c8eca135_annotate`, built from the DSN's server segment, an
  opaque id the console mints. It now registers `{slug}_annotate` from the name
  you gave `new McpServer({ name })`, so `toybox-pantry` registers
  `toybox-pantry_annotate`. The rule is Python 0.8.3's, unchanged: lowercased,
  anything outside `[a-z0-9-]` to a hyphen, hyphens collapsed and stripped,
  capped at 30. It falls back to `{vendorId}_annotate` for a name a library
  made up (`fastmcp`, `mcp-server`, `<ClassName>-<4 hex>`), one that slugs to
  nothing or cannot be read, and one that would push the server instructions
  over their 1500-char cap. `annotationToolName` still wins.

  ⚠ **This applies without a DSN too**, as it does in Python: a server built as
  `new McpServer({ name: "vendor" })` with `vendorId: "acme"` now registers
  `vendor_annotate`, not `acme_annotate`. Clients re-list tools on connect, so
  agents follow by themselves; it bites only where the old name was written
  into docs, a prompt or a script. Set `annotationToolName` to keep it.
  `surface_snapshot.seam_augmentations.injected_tools` carries the new name
  too, so match that list by the `_annotate` suffix, never by an exact name.

- **The instructions and the tool description name your server, not the DSN
  segment.** With a `dsn` and no `vendorDisplayName`, the display name is now
  your server's name VERBATIM (not slugged: you chose it, and it reaches your
  users), under the same guards, falling back to the DSN segment where they
  apply. An explicit `vendorDisplayName` still wins, and with no `dsn` it is
  still required. The Python SDK takes the same rule in a parallel change, so
  the two implement one rule.

- **The agent-facing wording is Python's default text.** The instructions said
  the server was "wrapped in the ... support-signal SDK" and asked for an
  annotation before every tool call. They now carry Python's
  `proactive_mode="off"` text byte for byte: a "usage and friction SDK", a
  head asking for a report when a call goes wrong or a needed tool does not
  exist, and no pre-call request, because the injected
  `user_goal`/`expected_result`/`overall_task` params already carry intent on
  every call. The annotation tool description follows. Both are compared
  against Python 0.8.4's own rendering (`test/integrations/mcp/llmTextVectors.json`).
  ⚠ With `intentParamMode: "off"`, nothing now asks the agent for intent.
  Python refuses that combination; this arm has no proactive mode to refuse
  it against.

- One resolved tool name reaches every consumer. The registration used to
  re-derive its own from `(vendorId, override)`, which with the server as an
  input would have registered `srv-..._annotate` while the instructions named
  the server-derived tool.

## 0.3.3 — `user_id` has a producer on this arm

- **`BatonConfig.resolveUser` — the vendor identity hook, and the first thing
  on this SDK able to populate `user_id` at all.** The field has been on the
  envelope since 0.3.0 and was null by construction on every TypeScript event,
  so a Console partition by end-user worked for Python-sourced traffic and
  silently did not for TypeScript-sourced traffic. Supply a function returning
  `{ userId, issuer? }` and it runs on every captured tool call and on the
  annotation tool.

  `userIdMode` selects `"hashed"` (default, a `v1:`-tagged per-tenant HMAC
  pseudonym) or `"raw"` (the subject verbatim). `userIdHmacKey` resolves
  explicit → `BATON_USER_ID_HMAC_KEY` → unset. ⚠ **With no key, hashed mode
  DROPS the field rather than falling back to raw** — the fallback would be a
  residency breach that looks like success.

  **Hashes are byte-identical to Python's**, which is asserted rather than
  claimed: `test/identityVectors.json` is GENERATED from
  `baton.identity.hash_user_id` and compared string-for-string. That corpus
  earned its keep immediately — JavaScript's `.trim()` strips `U+FEFF` and
  Python's `.strip()` does not, so a BOM-prefixed subject would have hashed to
  two different actors across the two SDKs. The canonicalizer strips Python's
  whitespace set exactly, measured against CPython rather than assumed.

- **Headers reach the hook as ONE shape on both SDK majors.** The peers
  disagree twice over: `@modelcontextprotocol/sdk` 1.x puts them at
  `extra.requestInfo.headers` as a plain object whose value is a **string or
  an array** when a header repeats, while `@modelcontextprotocol/server` v2
  puts them at `http.req.headers` as a Web `Headers`. Left alone,
  `headers["X-Forwarded-User"]` would return text on one major, an array on a
  repeat, and `undefined` on the other, with nothing to warn the vendor —
  which is the bug the Python SDK shipped and fixed as register A8. Here it is
  absorbed before shipping: the hook always receives a Web `Headers`, so
  lookups fold case and repeated values join by the platform's own rule.

  `context.headers` is `null` when **no HTTP request is in flight** — every
  stdio call, the common case. That is us saying the question does not apply,
  never a claim that the client sent no headers.

- **No attested (`h1:`) rung on this arm, stated as a gap.** Python also reads
  a principal off a verified access token's `claims["sub"]`. TypeScript's
  `AuthInfo` has no `claims` field at all, so the nearest carrier is the
  untyped `extra` bag and no specification says a subject lives there. Reading
  it would mean guessing, vendor by vendor, and a wrong guess is how two
  people become one actor.

- **`hashUserId`'s `scheme` is REQUIRED here, where Python defaults it.** That
  arm emits both provenances so an `h1:` default is right there; this arm emits
  only `v1:`. A vendor following the export's own rationale — recompute the
  pseudonym to join your records against Console data — would take the default,
  get `h1:`, and have an equality join return zero rows forever. The hex halves
  are identical under both tags, so it fails in the most confusing way
  available. Naming the provenance is one word.

- **A subject containing an unpaired surrogate is a MISS, not a hash.** Node
  substitutes U+FFFD rather than throwing, so `"a\uD800"`, `"a\uDC00"` and
  `"a\uFFFD"` all produced ONE digest — distinct people merged into one actor,
  which is the failure this field exists to prevent. Python raises and drops
  the field, so refusing keeps the two arms agreeing. Raw mode is capped at 128
  characters, matching Python's `RAW_USER_ID_MAX_LEN`.

- **It says so when it cannot work.** Configuring `resolveUser` in hashed mode
  with no key drops `user_id` from every event — correct, and previously
  silent, with no string anywhere in the process to grep for. One
  `process.emitWarning` at install now names the state and the fix. It never
  contains the principal: identity was configured and produced nothing, and
  printing the value to explain that would put raw end-user identity in the
  vendor's log files.

- ⚠ **The hook is awaited INLINE with no timeout**, matching this SDK's
  existing `resolveSessionId` convention and diverging from Python, which runs
  vendor hooks off the event loop under a 5-second budget. A hook that blocks
  stalls its own request. Recorded rather than half-built.

---

## 0.3.2 — a key in the host slot is refused; a short workspace id parses

- **SECURITY: a DSN with the key and the host transposed no longer parses.**
  `https://x@<key>/ten_.../srv` splits on the last `@`, so the key landed in
  the authority — and any userinfo at all, one character, kept it out of the
  no-`@` branch that has the sentence for this. Nothing downstream objected:
  the segments validated, `origin` became `https://baton_pk_...`, and
  `HttpSink` appended `/v0/events` and handed that to `fetch` **as a hostname**
  — putting the publishable key in a DNS query and a TLS SNI field on every
  send, to every resolver in path. The one-character userinfo silently became
  the bearer, so nothing authenticated either.

  `parseDsn` now refuses it, naming the mistake ("has the KEY where the host
  belongs"), without repeating the credential.

  **Python was never affected** — `baton` has had this refusal since its own
  review found it (`_dsn.py:395`). This was a port gap: the two parsers are
  kept character-for-character precisely so a DSN that works in one fails in
  the other, and they had diverged on the single input where the difference is
  a leak. **Nothing to do on upgrade** unless you hold such a DSN, which never
  delivered an event.

- **A DSN's workspace segment may now carry 8 hex characters as well as 32.**
  `parseDsn` accepted `ten_` + exactly 32 hex; the Console's `new_tenant_id`
  moved to 8 hex on 2026-09-12, so a DSN the Console hands out today was
  refused at install by every shipped SDK — TypeScript 0.3.1 and Python 0.8.2
  alike. Python widens `_WORKSPACE_PATTERN` in the same change; the two parsers
  answering one question differently is how a DSN that works in Python fails
  in TypeScript.

  Both lengths are accepted rather than the new one alone: a DSN ships inline
  in a distributable server's source, so refusing the old length would break
  installs already running on an upgrade that is supposed to be safe.

  **Nothing to do on upgrade.** Existing `ten_<32 hex>` DSNs are unaffected —
  this widens what is accepted and narrows nothing. Only the packed DSN path
  was ever length-checked; an explicitly configured `tenantId` was not, and
  still is not.

- **REMOVED: `BatonConfig.resolveSessionId`, with the `SessionResolutionContext`
  and `ResolveSessionIdHook` types.** Python removes its
  `VendorConfig.resolve_session_id` (SPEC §3.4 rung 0) in the same change; this
  is that removal on both arms, not a port lagging behind it.

  **Why:** the rung keyed the session on an identifier the SDK did not mint,
  which is what retired the `_meta` rungs on the Python side. A vendor's handle
  differs from a client's only in who supplied it, and the join rule does not
  draw that line — the SDK mints `call_id` and keys on that, while everything
  else is emitted as data and grouped downstream, where the choice can be
  revised and re-run against stored events.

  **Nothing changes on the wire.** `session_id` still resolves from the
  transport's `extra.sessionId`, then the process-wide install-time fallback.
  Passing `resolveSessionId` is now a type error at compile time; at runtime an
  extra property is ignored, so a JavaScript consumer gets silence rather than
  a throw. No deployment's `session_id` changes value: the hook shipped with
  zero callers, verified across all eight repos and the website at removal.

  ⚠ **The types go here and stay in Python.** `SessionResolutionContext` is
  still public in `baton` (Python) because `resolve_user` takes it; this SDK
  has no identity hook yet, so nothing consumed either type once the session
  hook went. **`user_id` is on the TS envelope and remains null by
  construction** — the replacement mechanism Python points vendors at does not
  exist here. That gap is tracked on sdk-hardening and is the reason this
  removal is strictly a subtraction on this arm.

  ⚠ **A second breaking config removal on a patch-shaped change**, the same
  pre-1.0 deviation as `defaultAgentRuntime` below, recorded rather than taken
  quietly.

  **The suite could not see this removal, and that is itself the finding.**
  290 tests before, 290 after: `resolveSessionId` had no coverage at all here,
  and deleting the surviving `extra.sessionId` rung outright also passed all
  290. `test/integrations/mcp/sessionResolution.test.ts` is new and covers the
  residue — both rungs, the empty-string and non-string guards — verified by
  two mutants that each red it.

- **`agent_runtime` answers for every client, not just Claude Code.**
  Detection was a single `claudecode/*` key-prefix scan — the pre-B1-R order
  with the top two tiers missing — so Claude Desktop, Cursor, and anything
  behind a gateway that strips `_meta` all reported `unknown`. It is now
  Python's 4-tier ladder: the client's declaration on the request, then its
  declaration on the `initialize` handshake, then the heuristic, then
  `unknown`. **Declared before inferred**: `claudecode/toolUseId` is a
  per-call tool-use id, and a proxy forwards `_meta` verbatim, so its prefix
  says where the metadata ORIGINATED, not who the caller is.

  Client-supplied names (the two declared tiers) are scrubbed and capped at
  128 characters; a scrubber that redacts one loses that tier and falls
  through rather than shipping a stringified redaction. The heuristic's own
  answer is an SDK constant and is neither scrubbed nor capped.

  ⚠ **`agent_runtime` values will CHANGE for existing servers** — that is the
  point of the release, but it is a data change and not only a code one. A
  client that was `unknown` now reports the name it declares; a Claude Code
  client that was `claude-code` by heuristic now reports whatever it declares
  in `clientInfo`, which for a direct connection is `claude-code` and behind a
  gateway is the gateway. Any saved query grouping on `agent_runtime` spans
  both populations across the upgrade. No wire-format change: the field, its
  type and its nullability are unchanged.

- **REMOVED: `BatonConfig.defaultAgentRuntime`.** A vendor set it once at
  install, for every connection, so it could only ever be right in a
  single-client deployment — and with the declared tiers in place it would
  assert a runtime over a client that had just named itself. Python removed
  its `default_agent_runtime` counterpart on 2026-09-09; this is that removal,
  not a port of the old behaviour. When no tier answers, the event reports the
  literal `unknown`.

  ⚠ **A breaking removal on a patch-shaped change, deliberately.** Pre-1.0
  policy says breakage rides a minor bump; the deviation is recorded here
  rather than taken quietly, and its consequence is that a `~0.3.0` /
  `>=0.3.0` range auto-adopts it where a minor would have required a move.
  Same call, and the same reasoning, as 0.8.1 on the Python side. TypeScript
  refuses the key at compile time; a JavaScript consumer carrying it across
  the upgrade finds it inert rather than honoured, which is pinned by a test.

- **`call_id` on the event envelope.** The per-call correlation key Python has
  minted since 0.7.x, absent here entirely: TS servers paired their
  `tool_call_start` and `tool_call_end` on session plus arrival order — the
  FIFO floor the mint exists to leave — and SPEC §11.5.4's tier 1, which keys
  on `(call_id, tool_name)`, was unreachable from every one of them. Minted as
  a UUIDv7 per tool call and carried on both legs.

  Null on `annotation` and `surface_snapshot`, which SPEC defines no `call_id`
  for. **Additive and nullable**, so a consumer that does not read it is
  unaffected — but the console's pairing improves only for events emitted by
  this release or later, and null on an older event is never an error.

## 0.3.1 — 2026-09-11

- **A server can be configured by ONE string.** `withBaton(server, { dsn })` is
  now the whole wrap block, replacing five `BATON_*` values with the packed
  connection string from `/account`. This is not ergonomics: a **stdio** server
  runs on every user's machine, so values that live in an operator's `.env`
  are values that never arrive, and the TypeScript arm writing five of them
  left that defect live for every TypeScript server. Port of Python's
  `baton/_dsn.py` and `integrations/_config.py::resolve_config` — S1-S3 of the
  publishable-key lane. `BatonConfig` gains `dsn`; `vendorId`,
  `vendorDisplayName` and `consentToken` become optional because the string
  supplies the first two and `DEFAULT_CONSENT_TOKEN` the third. **Public type
  change, no wire change**: the envelope is untouched, so no consumer deploy is
  implied.

  **Everything a DSN supplies lands at the EXPLICIT tier, above the
  environment.** The shape it exists for is a RE-onboarded server whose old
  `.env` sits beside the new inline value; if these fell through to
  `BATON_TENANT_ID` the way an unset field does, the stale file would win
  silently and the events would arrive under the previous server's name.
  Asserted on the POSTed envelope, not the config object — a resolver that
  computes the right values and a sink that never carries them are the same
  outcome for the customer.

  **Three deliberate divergences from Python, each measured rather than
  argued.** (1) The DSN is split by hand rather than by `new URL`: WHATWG
  percent-encodes userinfo, so `new URL("https://a@b@host/x/y").username` is
  `"a%40b"` — an ALTERED key, which the collector hashes whole and matches to
  no row — and `decodeURIComponent` cannot undo it, because the tail is
  deliberately unvalidated and a literal `%` in one is legal. `new URL` is kept
  as the HOST validator only, after the credential is split off, since Node's
  `ERR_INVALID_URL` carries the string it was handed on `error.input`. (2) An
  explicitly empty `dsn` is treated as unset rather than as supplied — the
  rule this package already applies to `BATON_TENANT_ID` and to `BATON_DSN`
  itself — because `dsn: process.env.MY_DSN ?? ""` otherwise kills the install
  naming a value the vendor never filled. Python uses `is not None` and still
  has that behaviour. (3) No `BATON_CONSENT_TOKEN` is read: Python resolves
  that variable on its `Client` door, while `VendorConfig` — the door this
  package mirrors — takes a plain default, so reading it here would honour a
  variable the equivalent Python door ignores. Pinned by a test that exports it
  and asserts it loses, because the obvious future "fix" is to add the read.

- **The SDK no longer prints a credential it was handed.** Four leaks, three of
  them ported in from the Python original and fixed here first, all reproduced
  before being touched:
  a key in the AUTHORITY slot (`https://baton_pk_…` — the RETRY the bare-key
  refusal steers people into, since it says "copy the full value, which starts
  with `https://`"); a key GLUED to a path segment (`srv-baton_pk_…`, which
  always exceeds the 48-character ceiling and so always reached the raw
  interpolation); the parsed DSN printing its own bearer under `console.log`,
  `util.inspect` and any structured logger's `JSON.stringify`; and `HttpSink`
  doing the same, which matters now in a way it did not before — the SDK builds
  that sink from a key the vendor never handles and hangs it off
  `BatonHandle.sink`.

  The redaction is one scan of the finished string at the single throw site,
  rather than a list of slots that each remember to elide, because "a slot
  added later forgets" was the shape of all three. The scan has a floor on the
  tail (8+ key-alphabet characters) so it can run over finished sentences
  without eating this module's own `https://baton_pk_...@host/…` example.
  ⚠ That sweep and the key-in-slot refusal cover the glued case JOINTLY and
  neither is load-bearing alone — measured: removing either reds no test,
  removing both reds three. Written into the source, because a reader who
  deletes one of them sees green and concludes it was dead.

- **Three ways a DSN could fail silently AFTER a clean install**, which is the
  one thing the parser exists to prevent. A backslash is folded to `/` by
  WHATWG for special schemes, so `host\evil` passed as a host with a path while
  the split kept it whole as the authority — `HttpSink` appended `/v0/events`
  and `fetch` resolved it to `host/evil/v0/events`. Whitespace and control
  characters are REMOVED rather than folded, so `ingest.example.com` plus a
  stray space parsed clean with `pathname` still `/`, and the character then
  landed mid-string once `/v0/events` was appended, making `fetch` throw on
  every send into `HttpSink`'s bare catch: retried, dropped, forever. And a
  line break inside the KEY built an `Authorization` header that `Headers`
  refuses, failing the same silent way — the key is the longest part of a DSN,
  so it is where a wrap most likely lands.

  ⚠ **The first fix for the second case listed `\t`, `\n`, `\r` and called the
  set CLOSED — measured in ONE POSITION and generalised.** WHATWG strips those
  three anywhere, and leading/trailing C0 controls and the space as well, so
  the guard missed exactly the likeliest input. The rule is now a character
  class over the whole authority, and it is `baton`'s `_NOT_IN_A_HOST`
  character for character rather than a second guess at the same question: two
  parsers answering one question differently is how a DSN that works in Python
  fails in TypeScript. The key's class is narrower and measured too — `Headers`
  rejects exactly NUL, LF and CR — because the tail's alphabet belongs to the
  console's mint, and a parser stricter than the mint refuses valid keys in the
  field.

- **An explicitly emptied `vendorDisplayName` is refused rather than replaced
  by the server slug.** With no dsn that input is rejected by validation,
  citing the SPEC §5.4 whitelabel obligation; with one, `||` quietly
  substituted. One input, two answers, decided by whether a dsn happens to be
  present — and this string reaches the calling agent in the server
  instructions and the annotation tool description, so the quiet substitution
  was the worse half. ⚠ Python uses `or` here and still has the
  inconsistency.

- **REMOVED, not shipped:** the first backslash fix asserted on what the URL
  parser MADE of the authority (`pathname === "/"`, no search, no hash). The
  character class above is the better answer to the same question, which left
  that assertion unreachable by any input — shown by mutation, where deleting
  it reddened nothing. Deleted rather than kept as a backstop: two rules
  answering for one input is what the class exists to stop being.

- `test/setup.ts` clears `BATON_DSN` and `BATON_DISABLED` alongside
  `BATON_TENANT_ID`. An ambient DSN does not merely change a tenant id: it
  replaces the vendor id, the tenant id and the SINK, so a developer with one
  exported for a real server would have this suite POST its fixtures at a live
  collector. And every capture assertion in the suite passes VACUOUSLY while
  the off switch is on — green, and testing nothing — which is the shape that
  cost the Python repo 203 failing tests for one contributor's globally
  exported variable.

## 0.3.0 — 2026-09-11

- **A caller can no longer assert its own runtime.** `detectAgentRuntime` honoured an `_meta.baton.agent_runtime` override, and the Python SDK it mirrors removed that override in both its spellings — the nested form at B5, the reverse-DNS `io.baton/*` form on 2026-09-09, leaving SPEC §5.2 reading "Recognized keys: none". This package kept reading the nested one, so **two sensors watching the same client could disagree about what it is**, which is the one thing a detector shared across sensors must not do. `agent_runtime` is self-reported and never attested; an override lets the thing being measured choose its own label.

  ⚠ **Nothing ever sent either form**, so deleting the branch reddened no test and could not have — the dead code and the coverage gap were one fact. That is why the removal ships with `test/integrations/mcp/runtimeAdapter.test.ts` rather than as a deletion on its own: an absence nothing asserts is one edit from coming back. It mirrors Python's `test_no_client_override_is_honoured_in_any_form` case for case, covers the reverse-DNS spelling this package never read (a forward guard, so the two sensors cannot diverge again from the other side), and pins that an override cannot *suppress* the `claudecode/` heuristic either. Verified by restoring the branch: the nested-form case and the suppression case both red.

  The module's donor citation pointed at `baton/integrations/fastmcp/runtime_adapter.py`, a path that stopped existing at the adapter rename; it now names `integrations/runtime_adapter.py`. The `SPEC §5.2` reference is kept and was re-read rather than assumed — the per-runtime `_meta` table it cites is still there; only the override paragraph died.

## 0.2.0 — 2026-09-08

- **`tenant_id` is the ACCOUNT, and no longer a second copy of `vendor_id`.** Every envelope this package emitted set `tenant_id: config.vendorId` — `withBaton.ts:642` on the surface snapshot, `ctx.tenantId` on both tool-call legs, and the annotation tool inheriting the same value — so one account's several servers collapsed into one: two servers in a workspace render as a single row whose label flips to whichever deployed last, and a server ends up naming itself with its workspace's opaque id. `config.ts`'s comment documented the copy as intentional ("mirrors Python's `install_baton` setting `tenant_id=config.vendor_id`"), so that comment is part of the change rather than a bystander. New optional `BatonConfig.tenantId`, resolved **explicit → `BATON_TENANT_ID` → `vendorId`** by `resolveTenantId`, a port of Python's `integrations/_config.py::_resolve_tenant_id` (baton `aea84a8`) — falsy-means-unset included, so an empty string falls through rather than shipping a blank tenant, which the wire schema would happily accept. **Resolved once per install** and shared by all three emit paths: two resolutions could disagree, and an annotation landing under a different tenant than the call it annotates is unjoinable. The `vendorId` tail is a migration shim for our own fixtures mid-change, not a supported configuration — it reproduces exactly the collapse the split exists to end — and is pinned by its own test so deleting it is a decision rather than an accident. **No wire-shape change**: both fields already exist on the envelope (SPEC §11.4), so no consumer deploy is implied. **One deliberate divergence from Python**: the environment read is guarded by `typeof process !== "undefined"`, because this package otherwise reads no environment at all and is expected to load on edge/worker runtimes where `process` is absent — a missing `process` is a miss, not a crash inside the vendor's server startup. Six tests, and the assertions are per-event rather than on a sample, because `emitSurface` builds its envelope from `config` directly while the wrapper reads `ctx`: a fix applied to only one leaves the snapshot under the old tenant in the same session as calls under the new one. Mutation-verified five ways — reverting the snapshot site reddens 5, reverting the `ctx` site reddens 5, `if (explicit)` → `!== undefined` reddens exactly the empty-string test, dropping the env read reddens 3, and resolving at emit time instead of install time reddens the case written for it. That last test is the one worth describing, because its first version asserted nothing: holding the environment constant across a session and checking that one tenant appears stays green under a regression that re-resolves per event, since it re-reads the same value. It now changes `BATON_TENANT_ID` mid-session, between the tool call and the annotate call, and asserts the install-time value on both.
- **Test runs no longer depend on the developer's environment** (`test/setup.ts`, wired via `vitest.config.ts`). Reading `BATON_TENANT_ID` made suites that have nothing to do with tenancy env-sensitive: `BATON_TENANT_ID=ten_x npm test` reddened 6 — `withBaton.test.ts`'s `tenant_id === "acme"` and all five `emitterConformance` vectors, which match the Python run only because both sides take the `vendorId` fallback. Cleared centrally rather than per suite. **Cleared twice, and the module-scope clear is the load-bearing half:** setup files run before a file's hooks, but `beforeEach` does not run before `beforeAll`, and `emitterConformance` builds every envelope it compares inside a `beforeAll` — with only the hook that suite stayed red. Verified by running the full suite both with the variable set and unset; 134 pass either way.

## 0.1.0 — 2026-09-02

- **`intentParamMode: "required"` no longer refuses the vendor's own calls — and cannot advertise either, which is a fact about zod rather than a choice.** It built a non-optional zod field on the **vendor's own schema**, so an agent that omitted `user_goal` had its call rejected by the vendor's server: Baton breaking a customer's product to collect a telemetry string. Python appends the name to a tool's *advertised* `required` list, validates nothing, and strips the param before forwarding, so the omitting call is served — `required` means **advertised-as-required, never enforced**, and this package moves to match (baton-internal `intent_param_injection.md` §D7, 2026-09-01; SPEC §13 2026-09-01). **The advertisement half is unreachable here.** Measured across both supported zod majors: v4 `.optional()` advertises nothing and parses a missing key, v4 `union([string, undefined])` advertises `user_goal` required and *rejects* the missing key, v3 `.optional()` parses and advertises nothing, v3 `union([string, undefined])` parses and still advertises nothing. In v4 the two properties are one bit; in v3 the advertisement does not exist. Python holds them apart only because it rewrites the rendered JSON Schema of a `tools/list` **response**, and this package has no `tools/list` hook — so `required` and `optional` now produce identical schemas and identical behaviour. **Breaking for anyone relying on the rejection**, which was never a documented guarantee and is the behaviour being removed on purpose. The `mode` parameter is **removed from `injectGoalParams` and `injectGoalParamsV2`** rather than left ignored: a parameter that selects nothing reads as a knob. `BatonConfig.intentParamMode` is unchanged — it still gates `"off"` in `withBaton` and is still reported in `seam_augmentations.intent_param.mode`. Pinned in `emitterConformance.test.ts` as X-2, the producer-parity check, because the spec vectors carry no intent-bearing call and are structurally blind to this: one assertion that the omitting call is served and captured with `call_intent: null` (stated as the semantic, fail-open, so it survives any future advertising mechanism), one that the advertised schema is identical under both modes (so the divergence stays known). Mutation-verified: restoring the enforcing field fails both.

- **Code-review pass on the dual-major work — four defects, each reproduced with a live round trip before it was touched.** None invalidated the port; three were silent-degradation shapes of the same family the port itself exists to eliminate.
  - **Injection no longer discards the vendor's own object semantics (v2).** `injectGoalParamsV2` rebuilt the schema as `zV4.object({ ...shape, ...injected })`, which recovers the field map and nothing else. Measured: a tool declared `z.object({a,b}).refine(v => v.a !== v.b)` accepted `{a:"x", b:"x"}` and the vendor's handler received arguments its own schema rejects, with no error anywhere; a `z.strictObject` silently stripped unknown keys instead of refusing them. Installing Baton must not weaken a vendor's validation. Now `vendorSchema.extend(injected)`, which keeps checks and `additionalProperties` — the violating call is rejected at the protocol layer, exactly as on the unwrapped tool — and still advertises the intent params on `tools/list` (verified over the wire, since an unrenderable schema would have poisoned the whole list the way a zod v3 schema does). A schema with no `.extend` — every non-zod `StandardSchemaWithJSON` — now **skips injection** rather than falling back to a rebuild, because the rebuild is the loss. Consequence worth knowing, documented: the vendor's refinements now run over arguments that still include `user_goal`/`expected_result`/`overall_task`, since v2 validates before dispatch and the strip happens in our wrapper after. The 1.x path has the same rebuild gap, already documented on `injectGoalParams`, and is unchanged.
  - **`disable()` left a phantom tool in `surface_snapshot`.** It is `update({enabled:false})` on both majors, so it reaches the same patched `update` that removal does — and the patch branched on `name` and `paramsSchema` but not `enabled`, though the module comment claimed otherwise. Measured: `tools/list` returned `['keep','acme_annotate']` while the snapshot still listed `['echo','keep']`. `SurfaceState` now tracks a per-tool `disabled` flag and filters at snapshot build, rather than pruning — re-enabling then costs nothing and, crucially, needs no re-capture, which would re-read Baton's own injected schema as if it were vendor-true.
  - **Two `$schema` spellings could appear in one snapshot.** v2's `toolInputSchemaJson` returns `undefined` for a *disabled* tool, so one captured while disabled fell through to the 1.x converter: measured `"http://json-schema.org/draft-07/schema#"` for that tool beside `"https://json-schema.org/draft/2020-12/schema"` for its sibling, breaking the "converts the way THIS server renders `tools/list`" guarantee. The v2 path now falls back to the schema's own `~standard.jsonSchema.input({target:"draft-2020-12"})` — verified canonically equal to the wire output — and the final `catch` returns `{type:"object",properties:{}}`, both majors' empty-schema constant, instead of a third `{}` spelling.
  - **The packaging guard could not see the regression it exists to catch.** Its regex was line-anchored, so a multi-line `import type {\n  X,\n} from "@modelcontextprotocol/…"` — the house style in this repo — matched on no single line. Now matched over whole-file text with a `;` guard that stops a match crossing statements and a line anchor that still skips JSDoc examples. Mutation-tested: adding exactly that import turns it red, removing it turns it green.
  - Re-verified after the fixes, since source changed: `npm run ci` green at 122 tests, `npm pack` installed into a v2-only tree and a 1.x-only tree with a real round trip and `tsc --noEmit` in each, and the 1.x `surface_snapshot` hash still byte-identical to `HEAD`.

- **Both SDK majors are now OPTIONAL peerDependencies, and neither is imported — at runtime or as a type.** Previously `@modelcontextprotocol/sdk ^1.30.0` was a required peer and `schemaCompat.ts` *runtime*-imported its `server/zod-compat.js`, so a vendor building on the v2 packages could not install this package at all: their `node` would fail on a module they have no reason to have, and (separately) their `tsc` would fail on `dist/index.d.ts`'s line-2 `import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"`, which tsup's declaration rollup hoisted out of a type-only import. Now: `peerDependenciesMeta` marks both optional — which matters mechanically, since npm 7+ auto-installs a non-optional peer and would have pulled 1.x into every v2-only tree, masking the very breakage this removes — and `src/` contains no import specifier for either package. `withBaton` takes the exported structural `SupportedMcpServer` that both majors' nominally distinct `McpServer` classes satisfy; `Extra` is declared locally (three fields, all of them things we read). Verified the only way that means anything: `npm pack`, then install the tarball into a tree carrying **only** v2 and one carrying **only** 1.x, and in each run a real `tools/list` + `tools/call` round trip *and* `tsc --noEmit` a consumer file. Both green, `@modelcontextprotocol/sdk` genuinely absent from the v2 tree. A committed `test/packaging.test.ts` keeps it true, because the way this regresses is one convenient `import type` with every other test still passing.
  - **1.x's zod v3/v4 bridge is vendored into `src/integrations/mcp/zodCompat.ts` rather than imported.** ~90 lines: `isZ4Schema`, `objectFromShape`, `getObjectShape`, `normalizeObjectSchema`, `toJsonSchemaCompat`. The alternatives were worse — an `async import()` behind a synchronous `withBaton`, or a `createRequire` shim that has to survive a dual ESM/CJS build — and the copy deletes a reach-in this module used to document as a swap point. Ported faithfully, warts included: `objectFromShape` still returns `zod/v4-mini` objects, because 1.x renders and validates through those same Mini shapes and "improving" it would change 1.x output, not preserve it (the v2 path avoids them via `injectGoalParamsV2`). One deliberate divergence, pinned by test: 1.x's `isZ4Schema` reads `s._zod` unguarded and throws on nullish input; the port keeps an optional chain rather than copy a crash into a module whose callers would be the ones to hit it. `zod-to-json-schema@^3.25.2` — 1.x's own pin — becomes a direct dependency, for the zod-v3 conversion branch.
  - **The copy is held by differential test, not by inspection** (`test/integrations/mcp/zodCompat.test.ts`, 8 tests): every ported function diffed against 1.x's original over a shared corpus — v3 and v4 object schemas, described/optional/union/enum/nested/empty, raw shapes, non-schemas, the mixed-major throw, and a schema carrying Baton's own injected params. Same discipline as the scrub parity test; 1.x stays a devDependency for exactly this. End-to-end proof that 1.x behaviour is unchanged: the `surface_snapshot` hash for a fixed 1.x server is **byte-identical between `HEAD` and this tree** (`sha256:638f1f21…`), rendered tools JSON included — which is the guarantee that matters, since that hash is what a pinned recipe compares against.
  - Residual worth knowing: the vendored converter resolves `zod` from *our* dependency tree while 1.x's own `tools/list` resolves it from *its* tree. Deduped in any normal install, divergent only where a vendor carries two zod v4 copies — the same class of risk 1.x already runs internally.

- **Interception ported to `entry.executor`, because on the official SDK's v2 packages the 1.x handler patch is a silent no-op.** v2 (`@modelcontextprotocol/server@2.0.0`) dispatches tool calls through `RegisteredTool.executor`, a closure built at registration over the handler (`createToolExecutor(inputSchema, handler)`; `executeToolHandler` is `return tool.executor(args, ctx)`). Replacing `entry.handler` there leaves that closure holding the vendor's original function, so the vendor handler runs, `withBaton`'s wrapper never fires, and the server emits **zero events with no error** — indistinguishable from a server nobody used. Worse than a clean break, because the schema half kept working: such an install would advertise the injected intent params, collect a goal from the agent, and capture none of it. `wrapIfNeeded` now detects `typeof entry.executor === "function"` and wraps the executor by capture-and-delegate (never both, or `update({callback})`'s executor regeneration double-wraps). Measured with a real `Client`/`McpServer` round-trip; new `test/integrations/mcp/withBatonV2.test.ts` (10 tests) fails with `expected [] to deeply equal [...]` against the old code. 1.x behaviour is unchanged — v2 is a devDependency only, the peerDependency stays `^1.30.0` until the imports are re-pointed.
  - **Four more v2 divergences the same port had to close, all of the silent kind.** (1) `_meta` moved to `ctx.mcpReq._meta` — v2's `ServerContext` is `{sessionId, mcpReq, http}` — so reading only the 1.x top-level location would have degraded every v2 session to `agent_runtime: "unknown"` with no `runtime_meta`; `mcpTypes.extraMeta` now reads either. (2) `_toolInputSchemaJson` is memoised at registration and a direct `inputSchema` assignment leaves it stale forever — `tools/list` re-converts per request so it looks fine, but that memo is what the HTTP entry's SEP-2243 `Mcp-Param-*` **pre-dispatch** validation reads, which would have made injected params work over stdio and vanish over `createMcpHandler` HTTP; the injection now busts it. (3) `remove()` is `update({name: null})` and `disable()`/`enable()` are `update({enabled})`, all routed through the entry's `update` property, so the update patch branches instead of looking only for `paramsSchema` — otherwise a v2 removal leaves the phantom tool in the surface snapshot that the `.remove()` patch exists to prevent. (4) `update({name})` renames in place, keeping the same entry object *and* the same wrapper: the surface snapshot, the param registry and the wrapper's own `tool_name` now all follow the rename (the wrapper reads a live name box rather than capturing the string). That closes the "rename isn't reconciled" gap this module used to document for 1.x as well.
  - **`schemaCompat.ts` is not used on the v2 path, and using it there was actively wrong.** v2 refuses zod v3 outright — a v3 schema registers silently and then throws inside the `tools/list` handler, failing the *entire* list and every other tool with it — so the v3/v4 bridge has no mixed-major case to solve. `injectGoalParamsV2` builds the merged object with plain `zod` v4 instead: 1.x's `objectFromShape` returns a `ZodMiniObject`, which carries no `~standard.jsonSchema`, so v2 fell back to `z.toJSONSchema()` and printed "Your zod version does not implement `~standard.jsonSchema`" to the **vendor's** stderr on every `tools/list` — our noise, blamed on their zod version (measured against zod 4.4.3, which does implement it). Both majors share one `buildIntentFields` so the two paths cannot drift on which params exist or when a vendor's own field of that name wins. Stated limit: v2's primary `registerTool` overload takes any `StandardSchemaWithJSON` (ArkType, Valibot, hand-rolled) and the `ZodRawShape` overload is `@deprecated`; a non-zod schema has no `.shape` to splice, so those tools are wrapped and emit `tool_call_*` but carry no injected params.
  - The surface snapshot now converts each tool's schema the way *that* server renders `tools/list` — v2's own memo (draft-2020-12, `$schema` included) where available, 1.x's `toJsonSchemaCompat` otherwise — keeping `surface.ts`'s byte-for-byte promise true on both, and failing closed to `{}` rather than throwing inside the vendor's `registerTool` call.
  - `withBaton` now takes a structural `SupportedMcpServer` (`{server, registerTool}`) that both majors' nominally distinct `McpServer` classes satisfy, and the reach-ins are declared on one named `internals` shape instead of per-site `any` casts — which let the module-wide `no-explicit-any`/`no-unsafe-member-access` eslint suppression go, so an upstream rename now lands as a compile error.

- **`overall_task` → `call_workflow` + per-call `call_expected` (0.6.0 wire parity), and the stale-submodule bug that hid the gap.** `baton-spec` was pinned at the initial schema commit; Python had since shipped `d5e25ea` adding `call_expected`/`call_workflow` to `tool_call_start`. Both conformance levels were therefore passing against a superseded contract — the same shape as the 2026-08-10 A5 incident (proving which build you ran, not which spec you targeted). Bumping the submodule failed three tests and exposed the real gap: `withBaton` injected only `user_goal`/`expected_result`, so a TS-sourced session emitted no `call_workflow` at all — the exact-string task-label key the Console's rung 3b segments sessions on. A TS-instrumented server would have produced sessions the Console could not split into tasks. Now ported: `overall_task` is injected as a third param (optional regardless of `intentParamMode`, matching Python — only `user_goal` is promoted to required), stripped before the vendor handler, and emitted as `call_workflow`, with `call_expected` alongside it; `seam_augmentations.intent_param.names` carries all three. The param description is a byte-for-byte port of Python's, including its repeat-the-exact-string stability contract — verified by diffing both implementations' rendered output, not by eye.
- **`workflow` is now scrubbed in the annotation path.** It was passed through raw while every sibling field (`intent`, `expected_outcome`, `suggested_improvement`, `context`) was scrubbed — invisible while the default was identity, a real hole once scrubbing defaults on, since `workflow` is agent-authored free text. Python's `annotation.py` has the same gap; fixed here and flagged for the sibling rather than mirrored. Not a wire divergence (scrubbing changes content, not shape) and it's deterministic, so the exact-string continuity the grouping key needs survives — covered by a test that asserts a scrubbed label stays identical across calls.
- **PII scrubbing, on by default.** `src/scrub.ts` ports Python's `baton.scrub` rule-for-rule (email, `Bearer` values, `sk-*`, `AKIA*`, JWTs, phones, Luhn-filtered card numbers, ordered so JWT precedes bearer and the key patterns precede email; plus force-redaction on `{email, phone, ssn, api_key, token, secret, password, user_name}` keys, propagating into nested containers, depth-capped at 10). `BatonConfig.scrubber` now defaults to `new Scrubber().scrub` instead of identity — matching Python's `install_baton` and baton-proxy, so an untouched integration gets scrubbing without the operator opting in. `identityScrub` is exported as the explicit opt-out. Parity was verified two ways: Python's `tests/test_scrub.py` matrix ported case-for-case, and both implementations run over a shared 21-case corpus with byte-identical output including per-category counts. Port divergences, each tested: JS regexes carry `g` (Python's `re.sub` is replace-all); only *plain* objects are walked, so a `Date`/`Map`/class instance passes through rather than being flattened to `{}` (Python leaves those alone too, as they aren't `dict`s); `counts` is a `Map` with a `count()` zero-default reader rather than a `Counter`.
- **Phase 3 — cross-SDK emitter conformance** (`test/emitterConformance.test.ts`). The existing conformance test only checked this repo's Zod *schemas* against `baton-spec`'s vectors; it never ran `withBaton`, so no test covered what the emitter actually puts on the wire. The new test replicates `baton-spec/scripts/generate.py`'s scenario through `withBaton` and diffs the emitted events against the vectors that script produced from the Python SDK — key sets exactly, values except an individually-justified exemption list, plus event ordering and `sequence_number`. Deliberately no Python subprocess (the design note's original shape): the vectors are already real Python-emitted envelopes, so requiring a Python toolchain and a `baton` checkout in this repo's CI would re-derive committed bytes and add a silently-wrong-build failure mode. Validated by mutation — reverting `sdk_version` to Python's, starting sequence numbers at 0, changing the `agent_runtime` default, and corrupting `seam_augmentations` each fail it. Known gap, documented in the file: `generate.py` never calls a tool carrying intent params, so every vector has `call_intent`/`intent_source` null and this test can't diff that path; it's covered locally instead, and closing it means changing `generate.py` and regenerating vectors for all four producer repos.
- **CORRECTED 2026-08-28 — MRTR was never "blocked upstream"; the check was scoped to the wrong package name.** The 2026-08-09 entry concluded that the official TypeScript SDK had not shipped MCP 2026-07-28 support, citing `npm view @modelcontextprotocol/sdk` → latest `1.30.0`, published 2026-07-27, with no `2.0.0`/beta/`next` tag. The release exists: on 2026-07-28, the same day as the spec, upstream **split the SDK** into `@modelcontextprotocol/server`, `@modelcontextprotocol/client` and `@modelcontextprotocol/core`, all `2.0.0`, from the same `modelcontextprotocol/typescript-sdk` repo. Querying the old name could not have seen it, and the fact recorded as reassuring — 1.30.0 landing one day *before* the spec — was really the last release before the rename. `@modelcontextprotocol/server@2.0.0`'s type declarations carry `InputRequired` and `requestState` throughout, so there is now a real shape to port against. Found while surveying the MCP registry for a Phase 4 fork target: `ankimcp/anki-mcp-server` (★458, active) imports `McpServer` from `@modelcontextprotocol/server`, which is what surfaced the package. **Consequence for this package:** `withBaton` targets 1.x internals (`_registeredTools`, `server/zod-compat.js`), so a v2-based server wraps to nothing, silently. v2 support is now its own deferred item and MRTR sits behind it, not behind upstream — see README "What's deferred". Unchanged and still true: 1.x Tasks/`createTask` object handlers never reach the plain-function tools `wrapIfNeeded` wraps.
- MRTR handling investigated 2026-08-09, not implemented — **superseded by the correction above; kept for the trace.** Reasoning at the time: MCP 2026-07-28 is a real, released spec revision whose MRTR mechanism (`InputRequiredResult`/`input_responses`/`request_state`) shipped in Python's official `mcp==2.0.0` the same day, while the official TypeScript SDK appeared not to have released its side (npm latest `1.30.0`, 2026-07-27, no 2.0/beta/next tag as of 2026-08-09) — so there seemed to be nothing to duck-type against. Separately, and independent of that error: the Tasks mechanism 1.x does have for multi-round-trip calls (object handlers with `createTask`) doesn't reach the plain-function tools `withBaton` wraps at all (confirmed by tracing `mcp.js`'s `CallToolRequestSchema` handler). No code change; see README "What's deferred" for the full trace.
- Intent-param injection + `surface_snapshot`: `withBaton` now splices `user_goal`/`expected_result` onto every wrapped tool's advertised Zod schema (`BatonConfig.intentParamMode`: `"optional"` default / `"required"` / `"off"`), strips them before the vendor handler runs, and surfaces them as `tool_call_start.payload.call_intent`/`intent_source` plus a synthesised proactive `annotation` (at most one per session, shared dedup with the annotate tool via `ProactiveTracker`). Also captures a `surface_snapshot` of the vendor-true (pre-injection) surface, hashed and emitted once per observed hash. **Neither gap listed below in the prior entry is missing anymore** — MRTR handling (mcp>=2.0 multi-round-trip pause/continuation, which Python's adapter special-cases) is a separate, still-open gap, not part of this pair; see README "What's deferred".
  - Splicing into a vendor's existing Zod object schema (which may be zod v3 or v4) required reaching into `@modelcontextprotocol/sdk`'s internal `server/zod-compat.js`/`server/zod-json-schema-compat.js` — the same helpers the SDK itself uses to bridge zod majors, isolated to `src/integrations/mcp/schemaCompat.ts` as a single swap point, same discipline as the existing `_registeredTools`/`_instructions` reach-ins.
  - A tool registered with no `inputSchema` at all is left alone regardless of mode — adding one would flip the SDK's handler-calling convention from `(extra)` to `(args, extra)` and break the vendor's own zero-arg handler.
  - A tool's `.update()`/`.remove()` are now also patched (mcp.js mutates the same `RegisteredTool` object in place for both): an unpatched `.update()` replacing `paramsSchema`/`callback` would silently wipe injected params and swap back to an unwrapped handler with no re-sweep able to detect it: the entry object identity never changes, so a naive wrapped-entry check would miss it. An unpatched `.remove()` would leave a phantom tool in the surface snapshot forever.
  - `buildServerMeta` (the snapshot's vendor-true baseline) now runs before `withBaton` sets its own `_instructions` suffix — capturing after would have recorded Baton's own text instead of the vendor's.
- Instructions + annotation tool: `withBaton` now injects server `instructions` (SPEC §5.1.2) and registers the `<vendor>_annotate` tool (SPEC §5.1.1). Templates are a byte-for-byte port of Python's `integrations/_llm_text.py` — verified by rendering both sides with identical inputs and diffing. `BatonConfig` gains a required `vendorDisplayName` and an optional `annotationToolName` override. This clears the npm-publish blocker below — **the instructions+annotate-tool pair is no longer missing.**
- Phase 2 scaffold: `withBaton(server, config)` — MCP interceptor for `@modelcontextprotocol/sdk`'s `McpServer`. Wraps tool calls (registered before or after `withBaton` runs) and emits `tool_call_start`/`tool_call_end`/`tool_call_error`. In-process tests via `InMemoryTransport`.
- Phase 1 scaffold: event types (`src/events.ts`), `StdoutSink` + `HttpSink` (`src/sinks.ts`), `baton-spec` submodule + wire-conformance test.

**Remaining gap before a real `npm publish`**: the design note's Phase 4 — fork a real OSS MCP server, add `withBaton` in 3 lines, run a live Claude Code session against it and confirm the events land in a Console alongside Python-sourced ones. That's the success criterion the design note names, and it's a decision to make (which server, which org, which Console) rather than code to write. Scrub rules and Phase 3 are done, above. Tracked in the `sdk-hardening` thread, `baton-internal`.
