# @goodtiming/baton-sdk

**Stable from 1.0.** This package follows [semver](https://semver.org). [What is public](#what-is-public) lists the public API and what in it is experimental. The wire format only grows: nothing is removed or changes meaning, except what SPEC marks experimental ([SPEC §13](https://github.com/good-timing/baton-spec/blob/main/SPEC.md#stability-from-10)).

MCP standardizes how agents discover and call your tools. It does not capture *why* a call happened or whether it helped the user. Baton instruments those interactions on the vendor side by wrapping your MCP server. It captures intent, the tool calls, expected outcomes and observed outcomes, plus friction signals, and hands each one to a sink.

**The docs are at [goodtiming.ai/docs.html#typescript](https://goodtiming.ai/docs.html#typescript)**: the configuration reference, what this package captures, and what is not here yet. This page is the short version. The [Python SDK](https://pypi.org/project/baton-sdk/) takes the same DSN and emits the same events.

## Install

```sh
npm install @goodtiming/baton-sdk
```

Node 20+. Both major versions of the official MCP TypeScript SDK are supported, and both are **optional** peer dependencies: `@modelcontextprotocol/sdk` **1.29+** or `@modelcontextprotocol/server` 2.x. You install whichever one your server already uses and nothing else. The 1.x floor is `^1.29.0`; an older 1.x will not satisfy the peer range.

## Quickstart

```typescript
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { withBaton } from "@goodtiming/baton-sdk";
import { z } from "zod";

const server = new McpServer({ name: "your-vendor-mcp", version: "1.0.0" });
const handle = withBaton(server, {
  dsn: "https://baton_pk_...@baton.goodtiming.ai/ten_.../your-vendor",
});

// register tools before or after withBaton; both are captured
server.registerTool("lookup", { inputSchema: { name: z.string() } }, async ({ name }) => {
  /* ... */
});
```

Copy the DSN from **/account**. It packs four values: the collector to send to, your workspace, this server, and the key that binds them. The SDK unpacks them and builds the sink itself.

**Installing changes what your server advertises.** Each tool handler is wrapped, one sentence is added below your server's own `instructions`, and a `user_goal` parameter is added to every tool's schema and stripped again before your handler sees it. With `reportMode: "on"`, an annotation tool is also registered, named from your server's own name (slugged, `<server-name>_annotate`, so `your-vendor-mcp_annotate` here), and the added text tells the agent when to report a problem with it. [What gets injected](https://goodtiming.ai/docs.html#injected-tools).

With no DSN, no `vendorId`, no `tenantId` and no sink, `withBaton` warns once and installs nothing: your server starts as usual and nothing is recorded. A setting with a value that is not valid still throws, and so does a `tenantId` or sink without a `vendorId`. With a `vendorId` and no DSN or sink, events go to `StdoutSink`, which writes to stderr, so a stdio server's stdout stays clean and nothing goes over the network.

**If you distribute your server, put the DSN in your source.** A stdio server runs on your user's machine, spawned by their MCP client. The official client SDKs pass it a fixed six-variable allowlist (`HOME`, `LOGNAME`, `PATH`, `SHELL`, `TERM`, `USER`), plus whatever that user wrote in their own client config. Nothing from your `.env` is in either list, so a server configured that way captures nothing while appearing to work.

For a hosted server, where the process starts from your own environment, set `BATON_DSN` and call `withBaton(server)` with no config. An explicit `dsn` wins over `BATON_DSN`, and both win over every other `BATON_*` variable. That ordering matters when you **re-onboard** a server: the new DSN beats the old install's leftover `.env`, rather than filing your events under the previous server's name.

Sending to your own collector instead, or trying the package before you have a key, means naming the parts rather than passing a DSN: [Without a DSN](https://goodtiming.ai/docs.html#without-dsn). That section's examples are Python. The config field names carry over as camelCase, and `HttpSink` takes its options as an object: `new HttpSink(url, { apiKey })`. Its timeouts do **not** carry over. Python's `request_timeout_seconds` / `backoff_base_seconds` / `backoff_max_seconds` / `circuit_breaker_reset_seconds` / `shutdown_flush_timeout_seconds` are `requestTimeoutMs` / `backoffBaseMs` / `backoffMaxMs` / `circuitBreakerResetMs` / `shutdownFlushTimeoutMs` here, in milliseconds rather than seconds.

## A low-level Server

`withBaton` and `createBaton().wrap` also take the official SDK's low-level `Server`, 1.x or 2.x, on which you set the `tools/list` and `tools/call` handlers yourself. Set them before or after `withBaton`.

- Baton adds `user_goal` to the tools your `tools/list` handler returns, and the report tool under `reportMode: "on"`. It takes `user_goal` off a call before your handler sees it, and sends the same events as on an `McpServer`.
- Baton knows your tools from the lists your servers serve; with `createBaton`, what one server served is known to the next. A tool that declares its own `user_goal` keeps it.
- A tool whose root schema has `$ref`, `oneOf`, `anyOf` or `allOf` gets no `user_goal`. If an agent sends `user_goal` to it anyway, Baton takes it off, unless the schema may take `user_goal` somewhere: as a property or a required name at any depth, or behind a `$ref` to another document. With `createBaton`, once any server has listed a version of the tool that may take it, every server leaves it.
- A process that has served no list yet does not know your tools, as in a worker that just started. Baton still takes `user_goal` off their calls, because an agent sends it only after Baton listed it, and warns once. A tool that declares its own `user_goal` would lose it there. Pass your tool list as `tools` so every process knows them from its first request:

  ```ts
  withBaton(server, { dsn: process.env.BATON_DSN, tools: TOOLS }); // or tools: () => TOOLS
  ```

  Baton reads `tools` once per `withBaton` or `createBaton`, and never calls your `tools/list` handler itself. It also needs `tools` to leave its subagent sentence out of the instructions when a tool declares its own `user_goal`. The snapshot of your tools comes from the lists you serve, never from `tools`, so a server sends none until it has served its whole list in one page.
- If your list has a tool with the report tool's name, yours is kept, Baton's report tool is not added, and the instructions stop naming it; the handle's `annotationToolName` still does. Until Baton has seen that list, a call to that name reaches Baton's report tool, so pass `tools` or set `annotationToolName` to another name.
- Baton has no tool registry to check a call against here, so `failure_kind` is never `unknown_tool`, `invalid_argument` or `output_schema_mismatch`. Such a failure is recorded as an error with no `failure_kind`.

## A server per request

A stateless HTTP server builds a new `McpServer` for every request. Create one Baton at startup and wrap each server with it:

```ts
import { createBaton } from "@goodtiming/baton-sdk";

const baton = createBaton(); // reads BATON_DSN, like withBaton

app.post("/mcp", async (req, res) => {
  const server = buildServer();
  baton.wrap(server);
  // connect a transport and handle the request as before
});
```

Call `await baton.aclose()` in your own shutdown path, after the HTTP server stops taking requests. It sends what is still buffered, and returns soon after `shutdownFlushTimeoutMs` (3 seconds by default) even if the collector does not answer.

`createBaton` takes the same config as `withBaton`. The Baton owns the sink, so there is nothing to close per request. Calling `withBaton` per request instead builds a new sink each time and re-sends the tool surface on every request.

What a stateless server costs, with either function:

- **Every request is its own session**, unless the client sends an `mcp-session-id` header: then its requests share that session, and `createBaton` numbers them in order across requests. Without one, a stateless server has no session id, and the SDK does not invent a join between two requests. To see one person's requests together, return a principal from `resolvePrincipal` ([Who is calling](#who-is-calling)): the Console lists sessions by person. If your HTTP handler has already authenticated the request, hand the user to the hook as `authInfo`. On `@modelcontextprotocol/sdk` 1.x that is `req.auth`, shown here; on `@modelcontextprotocol/server` 2.x pass `{ authInfo }` when you hand the request to the transport:

  ```js
  const baton = createBaton({
    resolvePrincipal: (ctx) => {
      const user = ctx.authInfo?.extra;
      return typeof user?.userId === "string" ? { principalId: user.userId } : null;
    },
  });

  app.post("/mcp", async (req, res) => {
    const user = await authenticate(req); // your own check
    req.auth = { token: "", clientId: "my-server", scopes: [], extra: { userId: user.id } };
    const server = buildServer();
    baton.wrap(server);
    // connect a transport and handle the request as before
  });
  ```

  Without that header, signals that need several calls in one session, such as a retry loop, do not fire across requests.
- **The client is named from its `User-Agent`.** A client states its name in the `initialize` handshake, and a per-request server never sees the handshake of the call it is serving. Each event still carries the request's `User-Agent` header in `client_observed`, and your dashboard names the client from that.

## Cloudflare Workers

Baton runs on Workers with the `nodejs_compat` flag, in a plain `fetch` handler or in a Durable Object such as an `McpAgent` session.

- **Call `withBaton` or `createBaton` inside a handler, a Durable Object's constructor or its `init()`, never at module scope.** A Worker refuses timers and random values while its modules load, and Baton needs both.
- **Baton sends each event as soon as it is written**, with no batching or retry timer, because a Worker may drop a timer its request left behind and a pending one keeps a Durable Object awake. After a failed send, the first write after the backoff retries it. In a Durable Object, a send in progress keeps the object alive. In a plain `fetch` handler, hand the send to the runtime so it outlives the response:

  ```ts
  let baton: Baton | undefined;

  export default {
    async fetch(request, env, ctx) {
      baton ??= createBaton({ dsn: env.BATON_DSN });
      const server = buildServer();
      baton.wrap(server);
      const response = await handle(server, request);
      ctx.waitUntil(baton.flush());
      return response;
    },
  };
  ```

- **`settings: "console"` is not supported on Workers yet**, for `withBaton`, `createBaton` or `Client`. Baton warns once and the capture values in your config apply. The report tool it turns on stays on.
- **A tool that only computes can show a duration of 0 ms.** A Worker's clock moves only across I/O.
- **In tests, Baton may still send events after a test ends.** If a test puts back the real `fetch` afterwards, those sends go to your DSN's host. Leave `fetch` stubbed, or give Baton no `dsn` in tests.

## Without MCP: the library API

Use `Client` when agents reach you through something other than an MCP server: a REST API, a skill, or a tool loop in your own agent. It sends the same events `withBaton` sends.

Put it in the one place every tool call passes through, such as a middleware or a dispatcher. Then every tool is covered by one `trace()`:

```ts
import { Client } from "@goodtiming/baton-sdk";

const baton = new Client({ dsn: process.env.BATON_DSN });

app.use((req, res, next) =>
  baton.session(
    { sessionId: req.get("x-conversation-id"), principal: { principalId: req.user.id }, headers: req.headers },
    () => baton.trace({ toolName: req.path, params: req.body }, () => next()),
  ),
);
```

- **`session(options, fn)`** gives every `trace()` and `annotate()` inside `fn` the same session, principal, client and turn, including after `await`. Its options are `sessionId`, `principal`, `clientInfo`, `headers`, `turnId` and `meta`, all optional. Without a `sessionId` the block makes one up. Pass the same `turnId` to every block that serves one user request.
- **`trace(options, fn)`** runs `fn` as one tool call and returns what it returns. If `fn` returns a promise, the call ends when the promise settles, and `trace()` returns a new native Promise of the same value. Its `then` is called once, so a lazy query builder is not run twice, but its own methods are not on what comes back. A throw or rejection is recorded and passed on unchanged. The options are `toolName`, `intent`, `expectedOutcome`, `workflow`, `params` and `consentToken`. The callback's return value is the recorded result unless `fn` calls `trace.observed(...)`.
- **`wrap(toolName, fn)`** returns `fn` traced on every call, for code with no single place to put `trace()`. A single plain-object argument is recorded as `params`.
- **`annotate(...)`** and `trace.annotate(...)` send a report your code relays from the agent.

`INTENT_PARAMS` holds the name and wording of the one param `withBaton` adds to MCP tools. Use them to ask for the same values in your own API, then pass the answers to `trace()`.

### Serving MCP yourself

If your server answers MCP's JSON-RPC with its own code, with no `McpServer` or `Server` for `withBaton` to wrap, put your handling in one function from a message to its answer, and pass each message through `serve()`. This is experimental.

```ts
import { Client } from "@goodtiming/baton-sdk";

const baton = new Client({                    // once, at startup
  dsn: process.env.BATON_DSN,
  settings: "console",
  vendorDisplayName: "Acme",
  tools: YOUR_TOOLS,                          // optional, see below
});

async function dispatch(message) {            // your existing handling
  // initialize, tools/list, tools/call, the rest
  return { jsonrpc: "2.0", id: message.id, result };
}

// in your handler, after your own auth:
const answer = await baton.serve(message, dispatch, {
  principal: {
    principalId: user.id,
    organization: { organizationId: user.companyId, labels: [user.plan] },
  },
  headers: req.headers,
});
```

`serve()` calls `dispatch` once and adds what `withBaton` adds:

- `initialize`: Baton's paragraphs go below your `instructions`.
- `tools/list`: each tool gets the `user_goal` param, and the report tool is added (with `settings: "console"`; set `reportMode` to choose yourself). A snapshot of your own tools is sent once per change.
- `tools/call`: `user_goal` is removed before your code sees the call, and the call is recorded with its result or error. Baton answers calls to the report tool itself, and a call to a tool the caller's Console settings hide, with the answer the MCP SDK gives for a tool it does not have.
- Anything else goes to `dispatch` as it came.

`serve()` always returns a Promise; `dispatch` may return its answer or a Promise of it. If anything in Baton's own work fails, you get your own answer back unchanged, and `dispatch` still runs only once. What `dispatch` throws comes back to you unchanged. With `BATON_DISABLED=1`, `serve()` just calls `dispatch`.

`principal` is who is calling. On a stateless server each request is its own session, so it is also what groups one person's calls. The labels on it are what the Console's audiences match, so you can, for example, turn results off for your enterprise customers without a code change. `headers` and `sessionId` are as on `session()`.

**Pass `tools`** (your full tool list, or a plain function that returns it) if you run more than one process, or if one of your tools has its own `user_goal` param or the report tool's name. Each process otherwise learns your tools from the lists it serves, and until it has served one, it removes `user_goal` from every call.

**Moving from the hand-wired setup below?** Remove all of it: `INTENT_INSTRUCTIONS` or `tool.instructions` in your instructions, `listTools(...)` and the report tool in `tools/list`, and `session(...)`, `trace(...)` and the report-tool branch in `tools/call`. Left in, every call is recorded twice. `serve()` writes an error to stderr when it sees `trace()` in a tool call or `listTools()` in a tool list.

#### Without `serve()`

- **`await listTools(tools, { serverInfo, capabilities, instructions })`** returns your `tools/list` entries with `user_goal` added to each `inputSchema`, exactly as `withBaton` adds it. It also sends a `surface_snapshot` of the tools you passed, once for each distinct surface. Pass your tools before anything else is added to them, and your own `initialize` values. Your list is not changed.
- **`session({ meta })`** takes the request's `_meta`. It is sent as `runtime_meta`, and a client declaration in it wins over `clientInfo`.
- **`INTENT_INSTRUCTIONS`** is the sentence to add to your server's instructions.

Capture never throws into your code. Only the constructor throws, on a bad config. Call `await baton.aclose()` at shutdown.

### Agent reports on your own API

`withBaton` gives agents a report tool, so an agent can tell you when a call went wrong or no tool covers what the user asked. On your own API, offer the same tool with `reportTool`. It has the name, description and input schema `withBaton` registers on a server with that name, so an agent reads the same words.

```ts
import { reportTool } from "@goodtiming/baton-sdk";

const tool = reportTool({ vendorDisplayName: "Acme" });
// Offer tool.name, tool.description and tool.inputSchema to the agent.
// Serving MCP yourself? Send tool.instructions in place of INTENT_INSTRUCTIONS.

// When the agent calls it:
const options = tool.annotateArgs(args);
if (options === null) return { ok: false, error: tool.refusal };
await baton.annotate(options);
return { ok: true };
```

`annotateArgs` returns `null` when the agent sent no `what_happened`. Send `tool.refusal` back and nothing to Baton, because a call with no account is not a report. Call it inside the same `session(...)` block as the calls it is about, or use `await trace.annotate(options)` for one traced call.

## PII scrubbing

**On by default**, a rule-for-rule port of the Python SDK's ruleset: email, `Bearer` values, `sk-*` and `AKIA*` keys, JWTs, phone numbers, Luhn-checked card numbers, plus force-redaction on sensitive field names. Pass `identityScrub` to opt out, or supply your own `(value: unknown) => unknown`.

**It is pattern matching, not a guarantee.** `{"name": "Jane Doe"}` passes through untouched. Decide what your server puts in tool params and results on that basis. [What it does and does not catch](https://goodtiming.ai/docs.html#pii).

**The scrubber is not the only lever.** If some tool results cannot be recorded at all, `resultCaptureMode` below withholds them outright rather than transforming them.

## Who is calling

**Nothing is captured about the person behind a call unless you say how to find them.** Pass `resolvePrincipal`: it receives the request's headers, `_meta`, tool name, arguments and validated `authInfo`, and returns a `Principal`, an `Organization` or `null`. Two ready-made hooks cover OAuth:

```typescript
import { withBaton, principalFromOAuthEmail } from "@goodtiming/baton-sdk";

withBaton(server, {
  dsn: "https://baton_pk_...@baton.goodtiming.ai/ten_.../your-vendor",
  resolvePrincipal: principalFromOAuthEmail, // or principalFromOAuthSub
});
```

`principalFromOAuthEmail` keys on the token's `email` claim (the whole address); `principalFromOAuthSub` on its subject. Each returns `null` when the claim is missing, so they compose: `(ctx) => principalFromOAuthEmail(ctx) ?? principalFromOAuthSub(ctx)`. Set `displayName` on the returned `Principal` to choose what your dashboard shows for a person; it is sent as-is. The email hook sets it to the part before `@`.

⚠ **They read the claims from `authInfo.extra`.** The MCP SDK's `AuthInfo` has no `claims` field, so these hooks expect your token verifier to put the decoded JWT claims (`sub`, `iss`, `email`) at the top level of `extra`. If yours keeps them elsewhere, write the three-line hook that reads them from there. A token exists only on HTTP with auth configured; on stdio, write a hook that names the user from whatever you authenticated them with.

The hook runs on every tool call, every `tools/list` request and every resource and prompt request (list, read, get), before your handler. On a request that is not a tool call `toolName` is `null` and `arguments` is empty, so a hook that names the person from the headers or `authInfo` needs no change. If it has not answered after 5 seconds, the SDK stops waiting and that request is sent without a principal. That covers an async hook waiting on a slow lookup. A hook that blocks synchronously cannot be interrupted, so keep the work in it async.

The id is sent exactly as your hook returns it, so the hook decides what is safe to send. To send a pseudonym instead, hash the id inside your hook and return `form: "hashed"` with it.

If your users belong to your customers' companies, return the company too. Each event then carries it:

```ts
{ principalId: "u_123", organization: { organizationId: "org_acme", displayName: "Acme" } }
```

If you know only the company, for example from an org-wide API key, return `{ organizationId: ... }` alone. A company is never counted as a person. It has its own `form`, so you can hash one id and not the other. The library API takes the same values in `client.session({ principal })`. If you pass only a company there, also pass your own `sessionId`: without a person, Baton cannot join that block's calls to the next one.

## Not capturing responses at all

`resultCaptureMode: "off"` and nothing **derived from what your tool returns** leaves your process — not the result, and not the reason text on a failure, whether your handler returns it or throws it. Requests are unaffected: `params` are captured either way.

```ts
withBaton(server, { dsn, resultCaptureMode: "off" });
```

Each affected event says so, in its own field (`result_capture: "off"`), rather than leaving a reader to guess from what is missing. That is the difference between the two levers: a scrubber TRANSFORMS a value that still crosses the network, this DECLARES that nothing crosses.

**What is still captured, and it is deliberate:** the tool name, the duration, and whether the call failed — so failure detection, pairing and timing all keep working. The message of an error your handler **throws** is withheld too: thrown messages often echo the data a call was handling.

**What it does not withhold:** the message of a failed tool list, resource or prompt request. `tool_list_error`, `resource_list_error`, `resource_read_error`, `prompt_list_error` and `prompt_get_error` keep it under `"off"`, so `withBaton` and `createBaton` print a warning saying so when you set the mode (see [Tool listings](#tool-listings) and [Resources and prompts](#resources-and-prompts)).

**What it costs you:** anything that needs to read a response body. A call that returns `200` with a useless body can no longer be detected, and those calls sit outside the denominator of body-level analysis rather than counting as passes or failures.

## Settings from the Console

**Change what is captured without a redeploy.** With `settings: "console"`, the SDK reads the settings saved on the Console's Capture page, and each caller gets the settings of the first audience that matches it. An audience can match on the caller's labels, the app it runs in (such as `claude-code`), a share of your callers, or several of these, and then all of them must match.

```ts
withBaton(server, { dsn, settings: "console" });
```

On a hosted server, `BATON_DSN` in the environment works here too. Pass `{ settings: "console" }` without a `dsn`. There is no environment variable for `settings` itself, so turning it on is a change to your code.

Three things can differ by audience.

| Setting | What it changes | When it applies |
|---|---|---|
| `results` | Whether results and error messages are sent, as `resultCaptureMode` does | The next call |
| `goal` | Whether the `user_goal` Baton adds is required or optional. A tool that declares its own `user_goal` keeps it as it is. | The next `tools/list` |
| `reports` | Whether the caller sees the report tool. A report from a caller with reports off, such as one from an older tool list, is still recorded. | The next `tools/list` |

The SDK reads the settings every 60 seconds, in the background: a read never delays startup or a call. Set `settingsRefreshMs` to change how often, down to 15000. The one exception is `BATON_CANDIDATE`, a test change for the whole process: a connection's handshake, tool lists and tool calls wait up to 5 seconds for it at startup. Until the first read succeeds, and while nothing is saved, the values in your config apply. Once settings are read, each event says which ones it ran under, in `capture`. One `createBaton` reads them once for every server it wraps.

`reportMode` is `"on"` by default here, so the Console decides who sees the report tool. Set `reportMode: "off"` to keep it off for everyone. The report sentence in your server's instructions stays while any audience has reports on. A client reads the instructions when it connects, so a change reaches new connections only.

On the library path, pass `settings: "console"` to `Client`; the caller is the `principal` you pass to `serve()` or `session()`, and it is matched on every call.

Labels come from your `resolvePrincipal` hook, as `labels` on the `Principal` or the `Organization` it returns. Up to 20 per caller, sent on every event, so send only names you are happy for Baton to see. A share of callers is picked by the principal's id, so the same person always lands in the same group. A caller with no principal is never in a share, even with a company: to target a company, give it a label.

## Failures your handler never saw

A wrapper around your tool executor only sees calls that reach it. Three kinds
never do — the MCP SDK rejects them above your handler — and a fourth used to be
recorded as a success:

| what happened | what you get |
|---|---|
| no tool by that name | `tool_call_error`, `failure_kind: "unknown_tool"` |
| the tool exists and you disabled it | `tool_call_error`, `failure_kind: "tool_disabled"` |
| the arguments failed your schema | `tool_call_error`, `failure_kind: "invalid_argument"` |
| your output schema rejected what the tool returned | `tool_call_error`, `failure_kind: "output_schema_mismatch"` |

The first three emitted **nothing at all** before `0.5.0`, and the fourth emitted
`tool_call_end` — a success, for a call your caller saw fail. `failure_kind` names
which one it was, so nothing downstream has to pattern-match the message.

⚠ **A tool declaring `execution.taskSupport` gets a `tool_call_error` with NO
`failure_kind`, and the failures it can hit are not in that table.** On 1.x a
tool declaring `"required"` or `"optional"` is rejected before argument
validation if it was not registered as a task tool, and a `"required"` one is
rejected when called without task augmentation; an `"optional"` task tool called
without one goes to automatic polling instead, which is not a failure at all.
This package omits the member for either declared value rather than guessing,
because it cannot distinguish those rejections from a rejected argument without
mislabelling every ordinary tool on that peer — 1.x stamps `taskSupport` on all
of them. The event still carries the SDK's own message. A consumer reading
`failure_kind` must handle its absence, which SPEC §11.4.3 requires anyway.

**Why a separate field and not `error_type`.** `error_type` reports the SHAPE the
SDK handed us, and the two MCP majors disagree about it for the same failure: 1.x
converts an unknown tool into a returned error flag (`"tool_error"`), v2 throws
(`"ProtocolError"`). Both are accurate about what happened at the protocol level,
and neither tells you a tool was missing. `failure_kind` is the same on both.

**`failure_kind` survives `resultCaptureMode: "off"`.** It is this package's
judgement about the shape of a failure, not anything derived from what your tool
returned — so for the first three the SDK's own message is kept too, and for the
fourth the message is withheld and the named kind is the only signal left.

## Resources and prompts

`registerResource` and `registerPrompt` are instrumented as well as tools, at the
request level: `resources/list`, `resources/read`, `prompts/list` and
`prompts/get` each emit a start and then an end or an error — twelve event types.

**No SUCCESSFUL read or get captures a body.** Not a read's content, not a
prompt's rendered messages. A resource URI and a prompt name ARE captured, and
both go through the scrubber whole — they are text your caller supplied, so they
can carry paths, query strings and account identifiers.

⚠ **A FAILING one captures the message your code threw, and
`resultCaptureMode: "off"` does not withhold it.** These twelve events never
carry the `result_capture` marker — the rule is that nothing on them is derived
from a result — so a failing read's `error_body` is kept in both modes and the
wire says nothing either way. A tool's thrown message is withheld under
`"off"`; a resource or prompt read's is not, and no marker says so. If your read fails
with `could not parse ${body.slice(0, 200)}`, that content leaves your process
under a mode you set to stop exactly that. Throw a message that names the
resource, not its contents.

These events carry the principal your `resolvePrincipal` hook returns
([Who is calling](#who-is-calling)).

## Tool listings

Every `tools/list` request emits a `tool_list_start` and then a
`tool_list_end` or a `tool_list_error`. A client that connects, lists your
tools and calls none is still recorded. The end event carries how many tools
that response held and how long it took. No tool name, description or schema
is on these events. They carry the principal your `resolvePrincipal` hook
returns ([Who is calling](#who-is-calling)).

A failed listing's `tool_list_error` carries the message that was thrown, and
`resultCaptureMode: "off"` does not withhold it. That message can be your own
text, from a `tools/list` handler you set on the server.

## Turning capture off entirely

Not the same thing as **Not capturing responses at all**: that one keeps the signal and drops the response bodies, this one emits nothing at all. It also belongs to a different person — `resultCaptureMode` is set by whoever WRAPS the server, in code; this is set by whoever RUNS it, in the environment.

`BATON_DISABLED=1` in the environment of the process running the server, and the SDK installs nothing at all. [The long version](https://goodtiming.ai/docs.html#off-switch).

Checking it worked: `handle.sink` is still an object, so finding one there is not a sign the switch failed. It is the sink you passed if you passed one, and a `DisabledSink` otherwise. Either way nothing writes to it, because nothing is wrapped.

## What is not here yet

None of it blocks the quickstart above.

- **Task-based tools are not wrapped.** A 1.x tool registered with an object at `.handler` rather than a function produces no `tool_call_*` events at all, and nothing reports that. It still advertises `user_goal`, which Baton removes from the call before your handler sees it, wherever it can reach the server's `tools/call` handler. Tools on the same server registered the ordinary way are unaffected. ⚠ **The request-level seam above does not rescue this one**: it reports only on tools this package wrapped, so a task-based tool emits nothing even for a rejected argument, where an unknown tool now emits a `tool_call_error`.
- Intent parameters need a Zod schema. On the 2.x SDK a tool registered with a non-Zod standard schema is still wrapped and still emits `tool_call_*`; it just advertises no intent parameters.
- `resources/templates/list` sends no events.
- v2's `createMcpHandler` is tested only for calls that pause for input. A server built per request by your own code is supported: see [A server per request](#a-server-per-request).

## What is public

The public API is the exports of `@goodtiming/baton-sdk`, its only entry point.

These are **experimental** and may change in a minor release: `EventSchema`, and `ClientReportEvent` with `ClientReportPayload`. [SPEC §13](https://github.com/good-timing/baton-spec/blob/main/SPEC.md#stability-from-10) lists what is experimental on the wire.

The event types are built with zod. `EventSchema` may change with a zod major; the event types may not, so 1.x moves to a new zod major only if they stay the same.

## Wire compatibility

Events from this package must be JSON-identical in shape to the Python SDK's, so a collector never branches on which SDK produced one. Both are checked against [baton-spec](https://github.com/good-timing/baton-spec), a neutral schema repo: every event type is validated against the shared JSON Schema, and this package's emitter is diffed field-by-field against captured Python output for the same scenario.

Keeping that submodule current is load-bearing for contributors: a stale pin makes these tests pass loudly and prove nothing. See [`CONTRIBUTING.md`](https://github.com/good-timing/baton-ts/blob/main/CONTRIBUTING.md).

## More

| | |
|---|---|
| [goodtiming.ai/docs.html#typescript](https://goodtiming.ai/docs.html#typescript) | The docs: configuration, what it captures, the Console |
| [`SPEC.md`](https://github.com/good-timing/baton-spec/blob/main/SPEC.md) | The wire protocol, in `baton-spec`. Applies here too |
| [`baton`'s design rules](https://github.com/good-timing/baton/blob/main/AGENTS.md#design-rules) | Why the SDK is thin. Read before architectural changes |
| [`CHANGELOG.md`](https://github.com/good-timing/baton-ts/blob/main/CHANGELOG.md) | What has shipped |

Apache-2.0.
