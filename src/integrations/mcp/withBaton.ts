/**
 * `withBaton` — the vendor's MCP integration entry point for the official
 * `@modelcontextprotocol/sdk`'s high-level `McpServer` — and the v2
 * packages' (`@modelcontextprotocol/server`), which are a different class of
 * the same name. `withBaton` takes the structural {@link SupportedMcpServer}
 * both satisfy and branches on the internals where the two majors differ:
 * where dispatch is intercepted (see {@link wrapIfNeeded}), how the intent
 * params are built (`schemaCompat.injectGoalParamsV2`), and where the call's
 * `_meta` lives (`mcpTypes.extraMeta`). Both are declared as OPTIONAL
 * peerDependencies and neither is imported — at runtime or as a type — so a
 * vendor installs whichever one they build on and nothing else.
 *
 * ```typescript
 * import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"; // or "@modelcontextprotocol/server"
 * import { withBaton } from "@goodtiming/baton-sdk";
 *
 * const server = new McpServer({ name: "your-vendor-mcp", version: "1.0.0" });
 * const handle = withBaton(server, {
 *   vendorId: "your-vendor",
 *   vendorDisplayName: "Your Vendor",
 *   consentToken: "...",
 * });
 * ```
 *
 * Wraps every tool call to emit `tool_call_start` → call → `tool_call_end` /
 * `tool_call_error` — the latter on FAILURE, which MCP expresses two ways
 * (SPEC §11.4.3): the vendor handler throws, or it returns a result carrying
 * MCP's error flag on a 200. Reading only the first is what this package did,
 * and what §6.1's own wording told it to. Injects server `instructions`
 * (SPEC §5.1.2), registers
 * the `<vendor>_annotate` tool under `reportMode: "on"` (SPEC §5.1.1), injects
 * a `user_goal` intent param on every wrapped tool's schema (SPEC §11.4.1
 * `call_intent`/`intent_source`), and captures a `surface_snapshot`
 * of the vendor-true surface. Every payload leaving here runs through the
 * configured scrubber, which defaults to the shipped ruleset (`src/scrub.ts`).
 * On a low-level `Server`, which has no tool registry, the same is done at its
 * `tools/list` and `tools/call` handlers: see `installLowLevelToolSeams`.
 *
 * Interception mechanism: `McpServer` has no middleware API (unlike the
 * standalone `fastmcp` library's `Middleware`/`CallNext`), so this patches
 * tool registration directly — the same shape Python's
 * `baton.integrations.mcp` adapter uses against the official `mcp` SDK, for
 * the same reason. Two passes, both required:
 *
 * 1. **Retroactive** — sweeps `server`'s already-registered tools (reaching
 *    into the private `_registeredTools` map, mirroring Python's
 *    `_registry.py` reaching into `_tool_manager._tools` — a documented,
 *    single swap point for an upstream rename PR, not an accident).
 * 2. **Prospective** — patches `registerTool` so every tool registered
 *    *after* `withBaton(server, ...)` runs is wrapped too.
 *
 * Together these make call ordering irrelevant — `withBaton` can run before
 * or after the vendor's own `registerTool` calls. Relying on only one pass
 * (as a naive `registerTool`-only patch would) silently drops capture for
 * tools registered on the other side of the ordering. The annotation tool
 * itself is excluded from this wrapping — it emits its own `annotation`
 * event instead of `tool_call_*`, same as the Python middleware's skip.
 *
 * Each wired entry's `.update()`/`.remove()` (mcp.js mutates the SAME
 * `RegisteredTool` object in place for both) are also patched: an
 * unpatched `.update()` replacing `paramsSchema`/`callback` would silently
 * wipe injected params and swap back to the vendor's raw, unwrapped
 * handler with no re-sweep able to detect it (the entry object identity
 * never changes); an unpatched `.remove()` would leave a phantom tool in
 * the surface snapshot forever.
 *
 * v2 makes the `.update()` patch carry more: there `remove()` IS
 * `update({name: null})` and `disable()`/`enable()` are `update({enabled})`,
 * all three routed through the entry's `update` *property* — so the patch
 * has to branch on which update it received rather than look only for
 * `paramsSchema`. It also supports renaming via `update({name})`, which 1.x
 * technically allowed and this module used to document as an unreconciled
 * gap; the surface snapshot, the param registry and the wrapper's own
 * `tool_name` now all follow a rename.
 *
 * Instructions injection reaches into `server.server`'s private
 * `_instructions` field — unlike Python's FastMCP (a read-only property
 * with a private-attribute fallback), the official TS SDK's `Server` has no
 * settable `instructions` at all post-construction, so there's no
 * "preferred" public path to fall back from here. `buildServerMeta` (the
 * `surface_snapshot` vendor-true baseline) MUST run before this assignment
 * — otherwise the snapshot would capture Baton's own instructions text
 * instead of the vendor's.
 */

import * as asyncHooks from "node:async_hooks";
import { uuid7 } from "../../uuid7.js";
import {
  type Event,
  PromptGetEndEventSchema,
  PromptGetErrorEventSchema,
  PromptGetStartEventSchema,
  PromptListEndEventSchema,
  PromptListErrorEventSchema,
  PromptListStartEventSchema,
  ResourceListEndEventSchema,
  ResourceListErrorEventSchema,
  ResourceListStartEventSchema,
  ResourceReadEndEventSchema,
  ResourceReadErrorEventSchema,
  ResourceReadStartEventSchema,
  SurfaceSnapshotEventSchema,
  ToolCallEndEventSchema,
  ToolCallErrorEventSchema,
  ToolCallStartEventSchema,
  ToolListEndEventSchema,
  ToolListErrorEventSchema,
  ToolListStartEventSchema,
} from "../../events.js";
import { boundedSinkCall, offTheCall, StdoutSink, type Sink } from "../../sinks.js";
import {
  type AnnotationTool,
  buildAnnotationTool,
  annotationInputJsonSchema,
  callAnnotationTool,
  registerAnnotationTool,
  TOOL_NAME_PARAM_NAME,
} from "./annotation.js";
import { Scrubber } from "../../scrub.js";
import { scrubOrNull } from "./safeScrub.js";
import { roundMetaCoordinates } from "../../metaCoordinates.js";
import {
  resolveInstallConfig,
  resolveTenantId,
  withServerDisplayName,
  type BatonConfig,
  type ResolvedBatonConfig,
} from "./config.js";
import { captureDisabled, DisabledSink, logDisabled, logUnconfigured } from "../../optout.js";
import { capCodePoints, isBlank } from "../../_text.js";
import { printable, stderrLine, warn } from "../../warn.js";
import { isRecord, jsonObjectCopy } from "../../_object.js";
import { emit } from "./emit.js";
import {
  ERROR_BODY_MAX_CODE_POINTS,
  endResultFields,
  errorText,
  errorTypeOf,
  type FailureKind,
  scrubbedErrorBody,
  messageOf,
  type InputValidation,
  OUTPUT_SCHEMA_MISMATCH,
  requestSideFailureFields,
  requestSideFailureKind,
  type ResultCaptureMode,
  type ToolEntryFacts,
  resultDerivedFields,
  returnedErrorFields,
  isErrorResult,
  TOOL_ERROR_TYPE,
  WITHHELD,
} from "./errorResult.js";
import { isInputRequired, resumesPausedCall } from "./inputRequired.js";
import { BatonHandle } from "./handle.js";
import {
  deriveAnnotationToolName,
  resolveAnnotationToolName,
  usableServerName,
} from "./annotationName.js";
import {
  buildReportPointer,
  buildServerInstructions,
  declaresParam,
  INTENT_INSTRUCTIONS,
  INTENT_SOURCE_PARAM,
  instructionsSuffixServed,
  servedAgentText,
  mayDeclareParam,
  RETIRED_PARAM_NAMES,
  requiredParamNames,
  removeSubagentClause,
  unknownToolText,
  USER_GOAL_PARAM_NAME,
  writeOurs,
} from "./llmText.js";
import {
  extraMeta,
  isThenable,
  observeTransport,
  type Extra,
} from "./mcpTypes.js";
import { observeClient } from "./clientObserved.js";
import { resolveSessionId, type ResolvedSession } from "./sessionResolution.js";
import {
  type ResolvePrincipalHook,
  type ResolvedCaller,
  callerEnvelope,
  resolveCaller,
} from "./principalResolution.js";
import { type CaptureSettings, candidateNeedsConsole, mayHide } from "./captureSettings.js";
import { PerCallerSurface } from "./perCaller.js";
import { ServerCounter, SessionCounter } from "./sessionCounter.js";
import {
  advertiseIntentParamsRequired,
  withToolInputSchema,
  injectGoalParams,
  injectGoalParamsV2,
  toolInputJsonSchema,
  toolOutputJsonSchema,
  type IntentParamDispositions,
  type IntentParamMode,
  DEFAULT_INTENT_PARAM_MODE,
  goalTextsServed,
  takesUserGoalJson,
  withUserGoalJson,
  standardInputJsonSchema,
  EMPTY_OBJECT_JSON_SCHEMA,
} from "./schemaCompat.js";
import { PROCESS_DROPS } from "../../drops.js";
import { assembleSurface, buildServerMeta, buildSeamAugmentations, isWholeList, SentSurfaces, surfaceHash } from "./surface.js";

type AnyArgs = unknown[];
type AnyHandler = (...args: AnyArgs) => unknown;
type TaggedHandler = AnyHandler & { [BATON_WRAPPED]?: boolean };

interface WrapContext {
  sink: Sink;
  counter: SessionCounter;
  tenantId: string;
  vendorId: string;
  consentToken: string;
  fallbackSessionId: string;
  /** The wrapped MCP server, kept for one read: the `initialize` handshake
   * it cached, which is where every client shipping today declares its name
   * and the only place either peer exposes it. Read lazily per call — the
   * handshake has not happened yet when `withBaton` runs. */
  server: SupportedServer;
  scrubber: (value: unknown) => unknown;
  annotationToolName: string;
  /** The report tool's names, read live; `undefined` when it is off. */
  reportNames: () => { vendorDisplayName: string; annotationToolName: string } | undefined;
  intentParamMode: IntentParamMode;
  /** The config's `resultCaptureMode` (SPEC §11.4), validated once at the
   * config door. A call runs under the one `openCall` returns, which Console
   * settings can change. */
  configResultCaptureMode: ResultCaptureMode;
  paramRegistry: Map<string, IntentParamDispositions>;
  /** Vendor-true JSON Schema for the surface snapshot, in whatever spelling
   * THIS server actually puts on the wire. */
  vendorToolJsonSchema: (name: string, inputSchema: unknown) => Record<string, unknown>;
  /** A registered tool's title, annotations and `outputSchema`, as this server lists them. */
  vendorListedFields: (entry: unknown) => ListedFields;
  /** Drop v2's per-tool JSON-Schema memo after we mutate `inputSchema`. */
  bustSchemaMemo: (name: string) => void;
  /** Tool `name` declares its own `user_goal`: take the subagent sentence
   * out of the instructions, or it sends the turn number into the vendor's
   * argument. */
  dropSubagentClause: (name: string) => void;
  servedInstructions: () => unknown;
  /** The vendor's per-request identity resolver, or `undefined`. Resolved
   * ONCE at install and shared by the tool-call and annotation paths — two
   * resolutions could disagree, and an annotation naming a different actor
   * than the call it describes is worse than one naming nobody. */
  resolvePrincipal: ResolvePrincipalHook | undefined;
  /** Under `settings: "console"`; shared by every server one `createBaton` wraps. */
  captureSettings: CaptureSettings | undefined;
  perCaller: PerCallerSurface | undefined;
  surfaceState: SurfaceState;
  emitSurface: (
    sessionId: string,
    digest: string,
    snapshot: Record<string, unknown>,
  ) => Promise<void>;
}

// `_registeredTools`, `RegisteredTool.handler`/`.executor`,
// `server.server._instructions`, `server.server._serverInfo` and
// `server.server._requestHandlers` (with the `setRequestHandler` that fills
// it, for the `tools/list` seam) are internal
// to the official SDK — 1.x and v2 alike — and not part of either public
// `.d.ts` surface. Reaching into them is deliberate (see module docstring),
// the same way Python's `_registry.py` does, and isolated to this one module
// so a future SDK internals change has exactly one place to update. Each
// reach-in is declared on a named local shape (`internals` in `install`,
// the small casts in `wrapIfNeeded`/`captureAndInject`) rather than an
// `any`, so a rename upstream lands as a compile error here.

const BATON_WRAPPED = Symbol("batonWrapped");
const wired = new WeakSet<object>();

/**
 * What the OUTER `tools/call` seam saw once the request handler was done with
 * it — the only thing the outer tells the inner.
 *
 * Both majors convert a thrown vendor handler into a returned `isError`
 * INSIDE their `tools/call` handler, so `raised` here is NOT the vendor's
 * raise: it is a failure the SDK threw out of the handler entirely, which on
 * v2 is how an unknown or disabled tool arrives
 * (`mcp-DXXb3Vv3.mjs:1394-1397`, both outside that handler's own `try`).
 */
type OuterOutcome = { failed: boolean } & (
  | {
      /** `tools/call` THREW. Its own member rather than `err !== undefined`,
       * because `throw undefined` is legal and must not read as a return. */
      raised: true;
      /** The value thrown out of `tools/call`. */
      err: unknown;
    }
  | {
      raised: false;
      /** What `tools/call` returned. On a failure this is the SDK's own error
       * envelope — `createToolError`'s on both majors — not the vendor's
       * value. */
      result: unknown;
    }
);

/** `tools/call` came back cleanly. A constant because it is the initial value
 * AND the outcome handed to a flush that is not the outer's to judge — two
 * sites, and a fifth member on `OuterOutcome` must not reach only one. */
const CLEAN_OUTCOME: OuterOutcome = { failed: false, raised: false, result: undefined };

/**
 * The per-call hand-off between Baton's two seams (SPEC §11.4.3's
 * `failure_kind`).
 *
 * ⚠ **`innerFired` is the discriminator for REQUEST-side vs result-side, and
 * it is the one the withholding rule needs too** — which is why the slot
 * carries no second field for it. `false` means the vendor's handler never ran, so the failure is
 * REQUEST-side and nothing on the payload is derived from a result (`"off"`
 * withholds nothing). `true` plus a failure at the outer means the handler
 * returned and something above it rejected what came back, so the failure is
 * RESULT-side and `"off"` withholds it. The hand-off and the provenance rule
 * are one mechanism; measured 2026-10-01 on both majors.
 *
 * ⚠ **It is not, however, the ONLY fact the settle reads, and an earlier
 * version of this paragraph said it was.** `settleCall` reads
 * `flushTerminal !== null` FIRST, so the real state space has three members —
 * inner unreached, inner reached but parked nothing (`openCall` threw), inner
 * reached and parked — and the third is subdivided by WHICH lane parked. That
 * last fact travels as the choice between `parkFailure`, `parkSuccess` and
 * `parkPause` rather than as a field, which is what let the claim read as true.
 *
 * ⚠ **`flushTerminal` exists because two terminal events on one `call_id`
 * would break pairing** (SPEC §11.5.4 tier 1). The inner has already decided
 * which terminal event this call deserves by the time the outer learns the
 * call failed, so it PARKS that decision as a closure instead of emitting it,
 * and the outer flushes or replaces it. Parking a closure and not a built
 * event is deliberate: `counter.next` and `captured_at` must run at FLUSH, or
 * a replaced `tool_call_end` leaves an allocated sequence number behind and
 * the session's numbering gains a hole no consumer can explain.
 */
interface CallSlot {
  /** Set at the TOP of `batonWrap`, before anything that can throw.
   *
   * ⚠ The placement agrees with both majors by construction, not by luck:
   * each runs `validateToolInput` OUTSIDE the executor this wraps
   * (`mcp.js:125`, `mcp-DXXb3Vv3.mjs:1399`), so a rejected argument cannot
   * reach here and mark the flag. `test/integrations/mcp/aboveTool.test.ts`
   * pins that per major — a placement one line lower would still pass the
   * happy path and silently relabel every `invalid_argument`. */
  innerFired: boolean;
  /** The inner's parked terminal event, or `null` when the inner never got
   * far enough to decide on one (its own prelude threw — nothing to flush,
   * and NOT a request-side failure). */
  flushTerminal: ((outcome: OuterOutcome) => Promise<void>) | null;
  /** Baton's intent params, taken off the request by the seam before the
   * host's input check or any vendor code sees them (SPEC §5.1.2). */
  stripped: StrippedParams;
  /** The tool they were taken from: only its wrapper may take them, so a tool
   * Baton did not wrap cannot pass them to one it runs in-process. */
  strippedFor: string | null;
  /** Set by the probe on `validateToolInput`; stays `"unseen"` when the call
   * was refused before the SDK validated it. */
  validation: InputValidation;
  /** The caller, when the seam resolved it to check for a hidden tool, so
   * the vendor's hook runs once per call. */
  caller?: ResolvedCaller;
  /** How a low-level Server's call treats `user_goal` on a tool it has not listed. */
  unlisted?: Unlisted;
  /** A report call's arguments, which the SDK does not hand the report tool. */
  arguments?: unknown;
}

const INTENT_PARAM_NAMES = [USER_GOAL_PARAM_NAME, ...RETIRED_PARAM_NAMES] as const;
type MutableStrippedParams = Partial<Record<(typeof INTENT_PARAM_NAMES)[number], string | null>>;
type StrippedParams = Readonly<MutableStrippedParams>;

/** Module-scoped rather than per-install, which is safe for one reason worth
 * naming: a slot is only ever read inside the dynamic extent of the dispatch
 * that created it, and `AsyncLocalStorage` nests — a tool whose handler calls
 * a second seamed server in-process enters that server's slot first, so the
 * inner wrapper there reads its own, not ours. Nothing is shared BETWEEN
 * calls, so there is no per-install state to keep. */
const callSlots = new asyncHooks.AsyncLocalStorage<CallSlot>();

interface CapturedSurface {
  snapshot: Record<string, unknown>;
  digest: string;
}

/** A tool's `tools/list` fields the snapshot keeps when the tool has them. */
interface ListedFields {
  title?: string;
  annotations?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
}

function listedFieldsOf(tool: { title?: unknown; annotations?: unknown; outputSchema?: unknown }): ListedFields {
  const { title, annotations, outputSchema } = tool;
  return {
    ...(typeof title === "string" ? { title } : {}),
    ...(isRecord(annotations) ? { annotations } : {}),
    ...(isRecord(outputSchema) ? { outputSchema } : {}),
  };
}

/** Tracks the vendor-true (pre-injection) tool surface for this install, for
 * `surface_snapshot` capture. Sent at `tools/list`, and at a tool call for a
 * client that never lists. An McpServer's tools come from its registry; a
 * low-level Server's only from the lists it serves. */
class SurfaceState {
  /** Every tool this install has seen, keyed by its CURRENT name. `disabled`
   * is tracked alongside rather than pruned, so re-enabling costs nothing and
   * — crucially — never needs a re-capture, which would re-read Baton's own
   * injected schema as if it were vendor-true. */
  private readonly rawTools = new Map<
    string,
    { disabled: boolean; tool: Record<string, unknown> }
  >();
  dirty = false;
  servedOverlayId: string | null = null;
  private listed = false;
  /** `null` when this version of the surface could not be captured. */
  private captured: CapturedSurface | null | undefined;
  /** The surface each low-level request was served, keyed by the request,
   * which every seam passes on as it came. Kept apart from the current
   * surface, which another listing can change before this one's end is sent:
   * `surfaceAtList.test.ts`, "gives two listings that finish together each its own hash". */
  private readonly listedSurfaces = new WeakMap<object, CapturedSurface>();

  constructor(
    private readonly serverMeta: ReturnType<typeof buildServerMeta>,
    readonly sentSurfaces: SentSurfaces,
    private readonly fromRegistry: boolean,
  ) {}

  get hasSurface(): boolean {
    return this.fromRegistry || this.listed;
  }

  /** A low-level Server served `request` its whole list, which then is the
   * surface: `surfaceAtList.test.ts`, "snapshots each list as served". */
  servedList(request: object, names: ReadonlySet<string>): void {
    this.listed = true;
    for (const name of [...this.rawTools.keys()]) {
      if (!names.has(name)) this.pruneTool(name);
    }
    const surface = this.capture();
    if (surface !== null) this.listedSurfaces.set(request, surface);
  }

  /** The surface a `tools/list` request was served, when it got the whole list. */
  surfaceListed(request: Record<string, unknown>, served: unknown): CapturedSurface | null {
    const listed = this.listedSurfaces.get(request);
    if (listed !== undefined) return listed;
    const cursor = isRecord(request.params) ? request.params.cursor : undefined;
    const whole = isWholeList(cursor, isRecord(served) ? served.nextCursor : undefined);
    return this.fromRegistry && whole ? this.capture() : null;
  }

  /** The surface as it stands, and its hash; built once per change, so a
   * surface that cannot be hashed is reported once, not on every request. */
  capture(): CapturedSurface | null {
    if (this.captured !== undefined) return this.captured;
    try {
      const snapshot = this.buildSnapshot();
      this.captured = { snapshot, digest: surfaceHash(snapshot) };
    } catch (err) {
      stderrLine(`baton: surface snapshot capture failed: ${printable(err)}`);
      this.captured = null;
    }
    return this.captured;
  }

  private changed(): void {
    this.dirty = true;
    this.captured = undefined;
  }

  /** `inputSchemaJson` is already converted — by `ctx.vendorToolJsonSchema`,
   * which picks the spelling THIS SDK major puts on the wire. */
  noteTool(
    name: string,
    inputSchemaJson: Record<string, unknown>,
    description: string | undefined,
    listed: ListedFields = {},
  ): void {
    const before = this.rawTools.get(name);
    // A low-level Server's tools are noted on every list it serves.
    if (before !== undefined && before.tool.description === (description ?? null)) {
      const sameInput = before.tool.inputSchema === inputSchemaJson || JSON.stringify(before.tool.inputSchema) === JSON.stringify(inputSchemaJson);
      if (sameInput && JSON.stringify(listedFieldsOf(before.tool)) === JSON.stringify(listed)) return;
    }
    const tool: Record<string, unknown> = { name, description: description ?? null, inputSchema: inputSchemaJson };
    if (listed.title !== undefined) tool.title = listed.title;
    // Copied, since a queued snapshot outlives the vendor's objects.
    for (const key of ["annotations", "outputSchema"] as const) {
      const copy = jsonObjectCopy(listed[key]);
      if (copy !== undefined) tool[key] = copy;
    }
    this.rawTools.set(name, { disabled: before?.disabled ?? false, tool });
    this.changed();
  }

  setListedFields(name: string, listed: ListedFields): void {
    const tool = this.rawTools.get(name)?.tool;
    if (tool === undefined) return;
    const description = typeof tool.description === "string" ? tool.description : undefined;
    this.noteTool(name, tool.inputSchema as Record<string, unknown>, description, listed);
  }

  pruneTool(name: string): void {
    if (this.rawTools.delete(name)) this.changed();
  }

  /** Follow a `update({name})` rename, keeping the snapshot keyed the way
   * `tools/list` now renders it. */
  renameTool(from: string, to: string): void {
    const entry = this.rawTools.get(from);
    if (!entry) return;
    this.rawTools.delete(from);
    this.rawTools.set(to, { ...entry, tool: { ...entry.tool, name: to } });
    this.changed();
  }

  /** Both majors filter `tools/list` on `tool.enabled`, so a disabled tool is
   * not part of the surface a client sees and must not be part of the one we
   * hash. Leaving it in is the same phantom-tool defect the `.remove()` patch
   * exists to prevent, reached through `disable()` instead. */
  setToolEnabled(name: string, enabled: boolean): void {
    const entry = this.rawTools.get(name);
    if (!entry || entry.disabled === !enabled) return;
    entry.disabled = !enabled;
    this.changed();
  }

  private buildSnapshot(): Record<string, unknown> {
    const names = [...this.rawTools.keys()].sort().filter((n) => !this.rawTools.get(n)!.disabled);
    return assembleSurface(
      this.serverMeta,
      names.map((n) => this.rawTools.get(n)!.tool),
    );
  }
}

/**
 * `error_body` for either failure shape (SPEC §11.4.3), so the two legs cannot
 * drift apart on the one rule they share.
 *
 * ⚠ **Scrub, THEN cut.** A PII value straddling the boundary must reach the
 * scrubber whole; cutting first hands it a fragment no pattern matches, and
 * the surviving half ships unredacted. ⚠ **Cut by CODE POINT** —
 * `capCodePoints` carries that reasoning, and Python's `[:2000]` counts code
 * points, so this is also what makes the two producers agree on what the cap
 * means in the one payload `emitterConformance.test.ts` compares
 * field-for-field.
 */
function errorBody(ctx: WrapContext, text: string): string {
  return scrubbedErrorBody(ctx.scrubber, text);
}

/** The envelope members every event shares, resolved off one MCP request —
 * everything except `principal` and `organization`, which are deliberately not in here.
 *
 * Split out of `openCall` so the lifecycle seams (SPEC §11.4.4, §11.4.5) can
 * build an envelope without the parts that are specific to a tool call: the
 * intent-param strip and the `call_id`. `principal` and `organization` are the caller's to
 * resolve, because the hook's input differs between a call and a listing.
 *
 * Returns the PARTS rather than an assembled `common` so each caller spells its
 * own literal, which keeps `openCall` reading as one object.
 *
 * Not for key order: Zod v4 emits output keys in SHAPE order, so
 * `envelopeShape` fixes the wire order however a caller spells its literal. */
async function resolveEnvelopeParts(
  ctx: WrapContext,
  extra: Extra,
): Promise<ResolvedSession & { scrubbedMeta: unknown }> {
  // Coordinates are coarsened before the vendor's scrubber, so a vendor
  // scrubber still gets the rule. `_meta` only; params and results keep full
  // precision. The annotation tool does the same.
  const meta = extraMeta(extra);
  const scrubbedMeta = scrubOrNull(ctx.scrubber, meta ? roundMetaCoordinates(meta) : null, "_meta");
  const session = await resolveSessionId(ctx.fallbackSessionId, extra);
  return { ...session, scrubbedMeta };
}

/**
 * Open a tool call: resolve everything the envelope needs, strip Baton's
 * injected intent params out of `params` IN PLACE, and emit the opening
 * `tool_call_start`, unless the request resumes a paused call.
 *
 * ⚠ **Extracted so BOTH seams open a call the same way.** The inner executor
 * wrapper opens a call that reached the vendor's handler; the outer
 * `tools/call` seam opens one the SDK rejected before the handler ran (SPEC
 * §11.4.3's three request-side `failure_kind`s), and those events must carry
 * the same identity, the same `principal`, the same stripped `params` and the
 * same `call_id` discipline. Two copies of this would be two chances for one
 * of them to drift.
 *
 * Returns what the TERMINAL event needs and nothing more: the envelope, with
 * this call's `call_id` in it, and the session the counter is keyed on.
 */
async function openCall(
  ctx: WrapContext,
  toolName: string,
  extra: Extra,
  params: Record<string, unknown>,
  /** What the seam took off the request. Passed in, not read from
   * `callSlots`: the request-side path runs outside its own slot. */
  stripped: StrippedParams,
  unlisted: Unlisted = "warn",
  resolved?: ResolvedCaller,
): Promise<{ common: Record<string, unknown>; session: ResolvedSession; resultCaptureMode: ResultCaptureMode }> {
  // Snapshot BEFORE tool_call_start, from inside openCall so every caller inherits the order.
  await maybeEmitSurfaceSnapshot(ctx);
  const { scrubbedMeta, ...session } = await resolveEnvelopeParts(ctx, extra);

  // The seam has usually stripped them already. Strip IN PLACE for a server it
  // could not reach: `params` is the SAME object forwarded to the vendor
  // handler, and the captured `params` must equal the vendor-visible arguments.
  const dispositions = ctx.paramRegistry.get(toolName);
  const rawIntent =
    stripped[USER_GOAL_PARAM_NAME] ??
    extractGoalParam(params, USER_GOAL_PARAM_NAME, toolName, dispositions, unlisted);
  const scrubbedIntent = scrubOrNull(ctx.scrubber, rawIntent, USER_GOAL_PARAM_NAME);
  const [scrubbedExpected = null, scrubbedWorkflow = null] = RETIRED_PARAM_NAMES.map((name) =>
    dispositions === undefined || dispositions[name] === "native" || unlisted === "leave" || unlisted === "goalOnly"
      ? null
      : scrubOrNull(ctx.scrubber, stripped[name] ?? popText(params, name), name),
  );

  // Resolved AFTER the intent-param strip, so the hook's `arguments` are
  // exactly what the vendor's own handler receives — Baton's injected
  // params are never a caller's input and must not look like one.
  const client = observeClient(extra, ctx);
  const caller =
    resolved ??
    (await resolveCaller(ctx.resolvePrincipal, { extra, toolName, arguments: params }, ctx.captureSettings, client));
  const resultCaptureMode = caller.settings?.resultCaptureMode ?? ctx.configResultCaptureMode;

  const common = {
    tenant_id: ctx.tenantId,
    vendor_id: ctx.vendorId,
    session_id: session.sessionId,
    consent_token: ctx.consentToken,
    // Every `...common` site is an event of this call, so `call_id` rides in
    // it. `surface_snapshot` is deliberately not among them: it describes the
    // SERVER and is captured outside any call, so it has no caller, transport
    // or client to name.
    ...callerEnvelope(caller),
    transport_observed: observeTransport(extra),
    session_id_origin: session.origin,
    client_observed: client,
    runtime_meta: scrubbedMeta,
    call_id: uuid7(),
  };

  if (resumesPausedCall(extra)) return { common, session, resultCaptureMode };
  await emit(ctx.sink, () =>
    ToolCallStartEventSchema.parse({
      ...common,
      sequence_number: ctx.counter.nextFor(session),
      captured_at: new Date().toISOString(),
      payload: {
        tool_name: toolName,
        // eslint-disable-next-line no-restricted-syntax -- inside the emit() build thunk: a throw drops the event, which is correct for params
        params: ctx.scrubber(params),
        call_intent: scrubbedIntent,
        call_expected: scrubbedExpected,
        call_workflow: scrubbedWorkflow,
        intent_source: scrubbedIntent !== null ? INTENT_SOURCE_PARAM : null,
      },
    }),
  );
  return { common, session, resultCaptureMode };
}

/** `nameRef` is read on every call, not captured: v2's `update({name})`
 * renames a tool in place, keeping the same entry object AND the same
 * executor, so a wrapper that closed over the registration-time string would
 * keep emitting events under the old `tool_name` and keep missing its own
 * param-registry entry — which downgrades the strip to the cold-registry
 * path and puts a warning on the vendor's stderr for every call. */
function batonWrap(
  nameRef: { current: string },
  original: AnyHandler,
  ctx: WrapContext,
  unlisted: Unlisted = "warn",
  /** The caller the low-level seam already resolved for this call. */
  resolved?: ResolvedCaller,
): AnyHandler {
  return async (...callArgs: AnyArgs): Promise<unknown> => {
    const toolName = nameRef.current;
    // ⚠ FIRST, ahead of every await below. The flag's whole job is to say the
    // vendor's handler was REACHED, and a line of this prelude that threw
    // after a later assignment would leave the outer seam reporting a
    // request-side failure about a call that got this far. See `CallSlot`.
    const slot = callSlots.getStore();
    if (slot) slot.innerFired = true;

    const extra = callArgs[callArgs.length - 1] as Extra;
    // 1.x calls a schema-less tool as `(extra)`; v2 always calls its
    // executor `(args, ctx)` and passes `args === undefined` for one. Both
    // land on `{}` here — and the ORIGINAL `callArgs` is what gets
    // delegated, so the arity fork stays inside the callee either way.
    const params = ((callArgs.length > 1 ? callArgs[0] : undefined) ?? {}) as Record<
      string,
      unknown
    >;
    // Handed over once: a tool this handler calls in-process shares the slot.
    const ours = slot?.strippedFor === toolName ? slot : undefined;
    if (slot) slot.strippedFor = null;
    const { common, session, resultCaptureMode } = await openCall(
      ctx,
      toolName,
      extra,
      params,
      ours?.stripped ?? {},
      unlisted,
      ours?.caller ?? resolved,
    );

    /** Emit this call's terminal event, or PARK it for the outer `tools/call`
     * seam when one is running (see `CallSlot`). `replacement` is passed by
     * the SUCCESS lane alone: it is the only terminal event the outer may
     * overwrite, because a parked FAILURE is already the vendor's own code
     * speaking — it raised, or it returned the flag — and SPEC §11.4.3's two
     * shapes own it. Relabelling that as `output_schema_mismatch` would blame
     * our conversion for the vendor's failure. */
    const terminate = async (
      build: (() => Event) | null,
      replacement: ((outcome: OuterOutcome) => Event) | null,
    ): Promise<void> => {
      if (!slot) {
        // No outer seam: a direct executor call, a low-level Server, or a
        // server whose internals this package could not reach. Emit exactly as it always has — and
        // SPEC §11.4.3 agrees that is the right degradation, since "a
        // producer with only one seam cannot emit `failure_kind` correctly
        // and MUST omit it".
        if (build !== null) await emit(ctx.sink, build);
        return;
      }
      // ⚠ **A parked terminal already here belongs to an EARLIER-completING
      // call in this same dispatch, and flushing it now is what keeps it from
      // being dropped.** The slot holds one decision, and parking without
      // this would overwrite it: a `tool_call_start` with no terminal, which
      // SPEC §11.5.4 leaves permanently unpaired. Two shapes reach it, one
      // probed and one read:
      //
      //   - a vendor handler that invokes a SIBLING tool's wrapped executor
      //     in-process — the inner call completes first, so the outer's park
      //     lands second and used to erase it;
      //   - v2's legacy `inputRequired` shim, which loops
      //     `await handler(request, ctxNext)` inside ONE dispatch
      //     (`mcp-DXXb3Vv3.mjs:602`), so every paused round parks a terminal
      //     only a failure sends, and the next round supersedes it.
      //
      // The earlier one is flushed UNREPLACED, which is the correct reading
      // rather than a convenience: the outer's outcome describes the call
      // `tools/call` itself dispatched, and that call is always the LAST to
      // decide, because its own `await` encloses everything it called.
      // Relabelling an inner call's success `output_schema_mismatch` would
      // blame whichever round happened to finish first.
      const earlier = slot.flushTerminal;
      if (earlier !== null) await earlier(CLEAN_OUTCOME);
      slot.flushTerminal = async (outcome) => {
        // The choice is made INSIDE the thunk, so either branch allocates its
        // sequence number at flush — the property `CallSlot` exists to keep.
        if (replacement !== null && outcome.failed) await emit(ctx.sink, () => replacement(outcome));
        else if (build !== null) await emit(ctx.sink, build);
      };
    };

    /** Park a terminal event the outer seam may NOT overwrite — the vendor's
     * own code spoke, by raising or by returning the flag, and SPEC §11.4.3's
     * two shapes own it. */
    const parkFailure = (build: () => Event): Promise<void> => terminate(build, null);

    /** Park the SUCCESS terminal, with what to emit instead if the outer seam
     * saw the call fail anyway.
     *
     * ⚠ Two functions rather than one optional parameter, so "only the success
     * lane is replaceable" is a thing the type system enforces instead of a
     * paragraph a future caller can skip. The invariant used to live only in
     * `terminate`'s docstring, where adding a replacement to the `isError`
     * lane would have compiled, passed every test, and relabelled the
     * vendor's own exception as our conversion's. */
    const parkSuccess = (
      build: () => Event,
      replacement: (outcome: OuterOutcome) => Event,
    ): Promise<void> => terminate(build, replacement);

    /** Park a paused round: it sends nothing unless the SDK then fails the call. */
    const parkPause = (replacement: (outcome: OuterOutcome) => Event): Promise<void> =>
      terminate(null, replacement);

    const startedAt = performance.now();
    let result: unknown;
    try {
      result = await original(...callArgs);
    } catch (err) {
      const durationMs = Math.round(performance.now() - startedAt);
      await parkFailure(() =>
        ToolCallErrorEventSchema.parse({
          ...common,
          sequence_number: ctx.counter.nextFor(session),
          captured_at: new Date().toISOString(),
          payload: {
            tool_name: toolName,
            error_type: errorTypeOf(err),
            // SPEC §11.4.3(1): the MCP SDK has no tool-error class to mark a
            // raised message public, so under "off" every one is withheld.
            ...resultDerivedFields(
              resultCaptureMode,
              () => messageOf(err),
              null,
              (text) => errorBody(ctx, text),
              ctx.scrubber,
            ),
            duration_ms: durationMs,
            // Explicit, though the field is `.optional()` and this is its
            // absent value. The schema is deliberately not an emitter (see
            // `ToolCallErrorPayloadSchema`), so if this leg stayed silent the
            // key would be missing. Each of the two failure shapes declares
            // which it is, the same reason Python's emitter made the parameter
            // positional-without-default.
            //
            // ⚠ Guarded by `errorResult.test.ts`'s `toContain("result")`, NOT by
            // the cross-SDK key-set check — measured by removing this line. Why,
            // at one site: `endResultFields` in `errorResult.ts`. SPEC §11.4.3
            // states the same void rationale and wants the same amendment.
            result: null,
          },
        }),
      );
      throw err;
    }

    const durationMs = Math.round(performance.now() - startedAt);

    // The handler returned and the outer seam then saw the call fail: on the
    // success lane what failed is the producer's own conversion of the output
    // (SPEC §11.4.3's `output_schema_mismatch`), and after a pause it is the
    // SDK's handling of the input request. The stream would otherwise file the
    // caller's failure as a success, or not at all.
    const failedAbove = (outcome: OuterOutcome, failureKind?: string): Event =>
      ToolCallErrorEventSchema.parse({
        ...common,
        sequence_number: ctx.counter.nextFor(session),
        captured_at: new Date().toISOString(),
        payload: {
          tool_name: toolName,
          // The lane the OUTER came back on, not this one's: on 2.x the
          // conversion failure is converted to a returned `isError` inside
          // `tools/call` (`mcp-DXXb3Vv3.mjs:1402`), so `"tool_error"` is
          // right there. A pause the SDK rejects on 2026-07-28 raises, so
          // both lanes are reachable.
          error_type: outcome.raised ? errorTypeOf(outcome.err) : TOOL_ERROR_TYPE,
          // ⚠ The INNER's measurement — the vendor's handler duration —
          // not the outer's. Every other leg means the same thing by this
          // member, and widening it here for one failure kind would make
          // `duration_ms` mean two things in one column.
          duration_ms: durationMs,
          // Omitted, not null, when undetermined: SPEC §11.4.3 says MUST OMIT.
          ...(failureKind === undefined ? {} : { failure_kind: failureKind }),
          // ⚠ **WITHHELD under `"off"`, unlike the three request-side
          // kinds.** The message quotes the value the tool returned
          // ("`'not-an-int'` is not of type `integer`"), so it is
          // result-derived by provenance and goes — which leaves
          // `failure_kind` as the ONLY surviving signal for an
          // `output_schema_mismatch` under `"off"`, and is the measurement
          // that justified putting the member on the wire at all.
          //
          // ⚠ `result` is what the CLIENT received — the SDK's own error
          // envelope — not the vendor's rejected return value. §11.4.3
          // asks for the envelope that holds the flag and the reason, and
          // this package's own invariant is that it agrees with the
          // caller. Recording the rejected output TOO would need a member
          // nothing on the wire has; the loss is deliberate and worth
          // knowing when debugging one of these.
          ...resultDerivedFields(
            resultCaptureMode,
            () => (outcome.raised ? messageOf(outcome.err) : errorText(outcome.result)),
            // ⚠ `null` on the `raised` lane, never `undefined`, and the
            // union is what forces the branch rather than a comment: the
            // scrubber would answer `undefined` and DROP the key, where the
            // sibling raise lane a few lines up declares `result: null`
            // explicitly, for the reason `ToolCallErrorPayloadSchema`
            // records. One shape for "no result object existed", not two.
            outcome.raised ? null : outcome.result ?? null,
            (text) => errorBody(ctx, text),
            ctx.scrubber,
          ),
        },
      });

    if (isInputRequired(result)) {
      await parkPause(failedAbove);
      return result;
    }

    // The OTHER failure shape (SPEC §11.4.3): the handler returned normally
    // and the result carries MCP's error flag, which rides a 200 rather than a
    // JSON-RPC error. It arrives here rather than through the catch above, and
    // filing it as `tool_call_end` is filing a failure as a success.
    if (isErrorResult(result)) {
      await parkFailure(() =>
        ToolCallErrorEventSchema.parse({
          ...common,
          sequence_number: ctx.counter.nextFor(session),
          captured_at: new Date().toISOString(),
          payload: {
            tool_name: toolName,
            error_type: TOOL_ERROR_TYPE,
            duration_ms: durationMs,
            // Both remaining members are unwrapped FROM the result on this
            // shape, so one projection decides them together and owns the
            // scrubber call. `error_type` is NOT result-derived and is passed
            // regardless: the call still failed (SPEC §11.2.6).
            //
            // ⚠ Under `"full"` `result` is the whole envelope, and on this
            // producer that is the same shape `tool_call_end.result` records —
            // which is NOT what Python's contrast says.
            // `ToolCallErrorPayloadSchema` in `events.ts` holds that claim and
            // names the test that enforces it.
            ...returnedErrorFields(
              resultCaptureMode,
              result,
              (text) => errorBody(ctx, text),
              ctx.scrubber,
            ),
          },
        }),
      );
      // Returned, never thrown. The vendor chose to report this failure as a
      // value, and §11.2 says a sensor does not change what the caller sees.
      return result;
    }

    await parkSuccess(
      () =>
        ToolCallEndEventSchema.parse({
          ...common,
          sequence_number: ctx.counter.nextFor(session),
          captured_at: new Date().toISOString(),
          payload: {
            tool_name: toolName,
            duration_ms: durationMs,
            ...endResultFields(resultCaptureMode, result, ctx.scrubber),
          },
        }),
      (outcome) => failedAbove(outcome, OUTPUT_SCHEMA_MISMATCH),
    );

    return result;
  };
}

/** What a call to a tool Baton did not add `user_goal` to does with it: strip
 * it with the cold-registry warning, strip it quietly (the caller has warned,
 * or the tool does not exist), or, on a low-level Server, strip only
 * `user_goal` and leave the retired names, or leave them all. */
type Unlisted = "warn" | "quiet" | "goalOnly" | "leave";

/** Pop an injected goal param from `args` in place; return its value.
 * `"native"` (the tool already declares this name itself) forwards the
 * caller's own value untouched — never stripped, never reported as intent.
 * A tool with no entry is handled as `unlisted` says. */
function extractGoalParam(
  args: Record<string, unknown>,
  paramName: string,
  toolName: string,
  dispositions: IntentParamDispositions | undefined,
  unlisted: Unlisted,
): string | null {
  if (!(paramName in args)) return null;
  const disposition = dispositions ? dispositions[paramName] : undefined;
  if (disposition === "native") return null;
  if (disposition === undefined && unlisted === "leave") return null;
  if (disposition === undefined && unlisted === "warn") {
    stderrLine(
      `baton: stripping ${paramName} from unlisted tool ${JSON.stringify(toolName)} (cold registry)`,
    );
  }
  return popText(args, paramName);
}

function popText(args: Record<string, unknown>, paramName: string): string | null {
  if (!(paramName in args)) return null;
  const raw = args[paramName];
  delete args[paramName];
  return typeof raw === "string" && !isBlank(raw) ? raw : null;
}

/** Take Baton's intent params off a `tools/call` request, before the host's
 * input check and before a tool Baton did not wrap (a 1.x task tool) sees them.
 * Only from a tool Baton injected into: on any other, a value is the vendor's. */
function stripIntentParams(
  params: { name?: unknown; arguments?: unknown } | undefined,
  ctx: WrapContext,
): StrippedParams {
  const toolName = params?.name;
  const args = params?.arguments;
  if (typeof toolName !== "string") return {};
  if (toolName === ctx.annotationToolName) return {};
  if (typeof args !== "object" || args === null || Array.isArray(args)) return {};
  const dispositions = ctx.paramRegistry.get(toolName);
  const stripped: MutableStrippedParams = {};
  for (const name of INTENT_PARAM_NAMES) {
    if (dispositions === undefined || dispositions[name] === "native" || !(name in args)) continue;
    stripped[name] = popText(args as Record<string, unknown>, name);
  }
  return stripped;
}

/** Fail-open surface_snapshot capture at a tool call: after any change to
 * the surface, it sends unless `sendSurface` already has. */
async function maybeEmitSurfaceSnapshot(ctx: WrapContext): Promise<void> {
  if (!ctx.surfaceState.hasSurface) return;
  const overlayId = ctx.perCaller?.serverOverlay?.id ?? null;
  if (overlayId !== ctx.surfaceState.servedOverlayId) {
    ctx.surfaceState.servedOverlayId = overlayId;
    ctx.surfaceState.dirty = true;
  }
  if (!ctx.surfaceState.dirty) return;
  ctx.surfaceState.dirty = false;
  const surface = ctx.surfaceState.capture();
  if (surface !== null) await sendSurface(ctx, surface);
}

/** Send the snapshot unless its hash is among the last `SENT_SURFACES_CAP`
 * sent, and return the hash. The write only queues, so a snapshot counts as
 * sent once queued; a sink that later fails to write it counts it `write_failed`. */
async function sendSurface(ctx: WrapContext, { snapshot, digest }: CapturedSurface): Promise<string> {
  const overlayId = ctx.perCaller?.serverOverlay?.id ?? null;
  const sent = ctx.surfaceState.sentSurfaces;
  if (sent.wasSent(digest, overlayId)) return digest;
  // Reserved before the write, so two servers sharing `sentSurfaces` cannot both
  // send it: `createBaton.test.ts`, "when the first requests arrive together".
  sent.mark(digest, overlayId);
  const seam = buildSeamAugmentations({
    injectedToolNames: ctx.annotationToolName ? [ctx.annotationToolName] : [],
    intentParamNames: [USER_GOAL_PARAM_NAME],
    intentParamMode: ctx.intentParamMode,
    requiredParamNames: requiredParamNames(ctx.intentParamMode),
    instructionsSuffix: instructionsSuffixServed(ctx.annotationToolName, ctx.servedInstructions()),
    agentText: servedAgentText({
      reportNames: ctx.reportNames(),
      intentParamMode: ctx.intentParamMode,
      ...goalTextsServed(snapshot.tools),
      serverOverlay: ctx.perCaller?.serverOverlay,
    }),
  });
  // SPEC §11.4.2: present only from a producer that applies overlays.
  if (ctx.captureSettings !== undefined) seam.server_overlay = overlayId;
  await ctx.emitSurface(ctx.fallbackSessionId, digest, { ...snapshot, seam_augmentations: seam });
  return digest;
}

/** Send the surface one `tools/list` request was served, and name its hash
 * on that request's `tool_list_end`. A paged list gets none. */
async function listedSurfaceFields(ctx: WrapContext, request: unknown, served: unknown): Promise<Record<string, unknown>> {
  try {
    const surface = isRecord(request) ? ctx.surfaceState.surfaceListed(request, served) : null;
    return surface === null ? {} : { surface_hash: await sendSurface(ctx, surface) };
  } catch (err) {
    stderrLine(`baton: surface snapshot capture failed: ${printable(err)}`);
    return {};
  }
}

function declaredIntentParams(vendorSchema: unknown): IntentParamDispositions {
  const declared: IntentParamDispositions = {};
  for (const name of INTENT_PARAM_NAMES) {
    if (declaresParam(vendorSchema, name)) declared[name] = "native";
  }
  return declared;
}

/** Capture the entry's CURRENT `inputSchema` as vendor-true and splice in
 * the goal params. Only safe to call when `inputSchema` is known-fresh
 * (vendor-true, not already carrying a prior injection) — i.e. at first
 * processing, or right after a `.update()` call that itself supplied a new
 * `paramsSchema` (mcp.js replaces `inputSchema` wholesale in that case, so
 * whatever was captured/injected before is gone regardless of what this
 * function does). Calling it on an entry whose schema is STILL Baton's own
 * previously-injected version would misread `user_goal` as the vendor's own
 * field (`"native"` disposition) and silently stop
 * stripping/capturing them — callers must gate on that, not call this
 * unconditionally on every `.update()`. */
function captureAndInject(name: string, entry: unknown, ctx: WrapContext): void {
  if (!entry || typeof entry !== "object") return;
  const mutable = entry as { inputSchema?: unknown; description?: string; executor?: unknown };
  const vendorSchema = ctx.vendorToolJsonSchema(name, mutable.inputSchema);
  ctx.surfaceState.noteTool(name, vendorSchema, mutable.description, ctx.vendorListedFields(entry));
  // From the JSON schema: a v2 schema that is not zod gets no injection, but
  // its `user_goal` still counts.
  if (declaresParam(vendorSchema, USER_GOAL_PARAM_NAME)) ctx.dropSubagentClause(name);
  const isV2 = typeof mutable.executor === "function";
  try {
    const { schema, dispositions } = isV2
      ? injectGoalParamsV2(mutable.inputSchema, ctx.intentParamMode)
      : injectGoalParams(mutable.inputSchema, ctx.intentParamMode);
    if (Object.keys(dispositions).length > 0) {
      // Assigned directly rather than via `entry.update({paramsSchema})`,
      // which would route back through our OWN patched update and re-read
      // Baton's just-injected schema as if it were vendor-true — flipping
      // every injected param's disposition to "native" and silently
      // stopping the strip. The memo bust below is what `update` would have
      // done for us.
      mutable.inputSchema = schema;
      ctx.bustSchemaMemo(name);
      ctx.paramRegistry.set(name, dispositions);
    } else {
      // A schema that could not be extended still has its own names to keep.
      const declared = declaredIntentParams(vendorSchema);
      if (Object.keys(declared).length > 0) ctx.paramRegistry.set(name, declared);
      else ctx.paramRegistry.delete(name);
    }
  } catch {
    // Fail open — a schema this module can't handle just skips injection
    // for this tool; capture/wrap of the tool itself is unaffected.
  }
}

/** The two request-handler internals the request seams reach, shared by both
 * majors' `Protocol`: the per-method dispatch map, and the setter that fills
 * it. Typed `unknown` and checked at install, so a server laid out
 * differently gets no seam rather than a crash. */
interface RequestHandlerInternals {
  _requestHandlers?: unknown;
  setRequestHandler?: unknown;
}

const TOOLS_LIST_METHOD = "tools/list";
const TOOLS_LIST_SEAM = Symbol("batonToolsListSeam");
const TOOLS_CALL_METHOD = "tools/call";
const TOOLS_CALL_SEAM = Symbol("batonToolsCallSeam");
type SeamedHandler = AnyHandler & { [tag: symbol]: boolean | undefined };

/**
 * Install a seam around ONE JSON-RPC method's request handler.
 *
 * Both majors dispatch requests through `server.server._requestHandlers`, a
 * `Map` keyed by method and read per request (1.x `shared/protocol.js`
 * `_onrequest`; v2 `Protocol._onrequest`), and both `McpServer`s install
 * their tool handlers lazily, on the first `registerTool` (v2 also eagerly,
 * when constructed with a `tools` capability). So both orders are covered: a
 * handler already in the map is wrapped now, and `setRequestHandler` is
 * patched so one set later is wrapped as it lands. Keyed on the map entry
 * rather than on the setter's arguments, because the majors spell the method
 * differently (a zod schema on 1.x, a string on v2) and both land in the same
 * map.
 *
 * ⚠ **Shared by both seams, which is what makes installing two of them
 * safe.** Each one patches `setRequestHandler`, so the second install must
 * reach the first's patch rather than the pristine setter — which it does,
 * because the setter is read at install time, after the earlier patch has
 * landed. That composition held when this was one hand-written function per
 * seam too; one helper makes it structural rather than a property of the call
 * order in `install`.
 *
 * ⚠ A server whose internals do not have this shape gets no seam at all.
 * What that costs differs per seam and is stated at each call site.
 */
function installRequestSeam(
  lowLevel: RequestHandlerInternals,
  method: string,
  seamTag: symbol,
  wrap: (handler: AnyHandler) => AnyHandler,
): void {
  if (!takesRequestSeams(lowLevel)) return;
  const handlers = lowLevel._requestHandlers as Map<string, unknown>;
  const setRequestHandler = lowLevel.setRequestHandler as AnyHandler;

  const wrapCurrent = (): void => {
    const handler = handlers.get(method) as SeamedHandler | undefined;
    if (typeof handler !== "function" || handler[seamTag]) return;
    const seamed = wrap(handler) as SeamedHandler;
    // Two seams may wrap one method. Without the inner seam's tag on the
    // outer handler, the inner seam would wrap again on the next
    // `setRequestHandler`: "each seam applies once" in `toolList.test.ts`.
    for (const tag of Object.getOwnPropertySymbols(handler)) seamed[tag] = handler[tag];
    seamed[seamTag] = true;
    handlers.set(method, seamed);
  };

  wrapCurrent();
  lowLevel.setRequestHandler = (...args: AnyArgs): unknown => {
    const registered = setRequestHandler.apply(lowLevel, args);
    wrapCurrent();
    return registered;
  };
}

function takesRequestSeams(lowLevel: RequestHandlerInternals): boolean {
  return lowLevel._requestHandlers instanceof Map && typeof lowLevel.setRequestHandler === "function";
}

/**
 * The `tools/list` RESPONSE seam, which is what lets a name be advertised as
 * required without the validator enforcing it (see
 * `schemaCompat.buildIntentFields` for why zod cannot). Two sets of names:
 * `requiredParamNames` on each tool Baton injected them into, under
 * `intentParamMode: "required"`, and `tool_name` on the annotate tool, in
 * every mode (SPEC §5.1.1).
 *
 * On an McpServer the annotate tool lists Baton's own rendering of its
 * schema, as a low-level Server's list already does: the SDK holds none, see
 * `registerAnnotationTool`.
 *
 * ⚠ Fail-open, twice. A throw from the transform is logged and the SDK's own
 * result goes out, with the report tool's schema if that much was done,
 * because a vendor's `tools/list` may never break on Baton's account. And a
 * server with no reachable handler map gets no seam, which costs the
 * advertisement and nothing else: the report tool then registers with its schema.
 */
function installToolsListSeam(lowLevel: RequestHandlerInternals, ctx: WrapContext, listsOwnReportTool: boolean): void {
  const names = [...requiredParamNames(ctx.intentParamMode), TOOL_NAME_PARAM_NAME];
  const isInjected = (toolName: string, paramName: string): boolean =>
    toolName === ctx.annotationToolName
      ? paramName === TOOL_NAME_PARAM_NAME
      : ctx.paramRegistry.get(toolName)?.[paramName] === "injected";
  const advertise = (result: unknown): unknown => {
    let served = result;
    try {
      if (!listsOwnReportTool && ctx.annotationToolName !== "") {
        served = withToolInputSchema(result, ctx.annotationToolName, annotationInputJsonSchema(lowLevelMajor(lowLevel)));
      }
      return advertiseIntentParamsRequired(served, names, isInjected);
    } catch (err) {
      stderrLine(
        `baton: tools/list advertisement failed; serving the list without it: ${String(err)}`,
      );
      return served;
    }
  };

  installRequestSeam(lowLevel, TOOLS_LIST_METHOD, TOOLS_LIST_SEAM, (handler) => (...args) => {
    const out = handler(...args);
    return isThenable(out) ? out.then(advertise) : advertise(out);
  });
}

type LowLevelInternals = {
  _instructions?: string;
  _serverInfo?: { name?: unknown };
} & RequestHandlerInternals;

const LOW_LEVEL_LIST_SEAM = Symbol("batonLowLevelListSeam");
const LOW_LEVEL_CALL_SEAM = Symbol("batonLowLevelCallSeam");
const LOW_LEVEL_HANDSHAKE_SEAM = Symbol("batonLowLevelHandshakeSeam");
const SETTINGS_SEAM = Symbol("batonSettingsSeam");

/** What one Baton knows of a low-level `Server`'s tools, shared by every
 * server it wraps, so a server made per request knows the tools another one
 * served. `given` is the `tools` option until it is read, once, into `givenTools`. */
interface KnownTools {
  given: BatonConfig["tools"];
  givenTools: ToolInfo[];
  served: Map<string, ToolInfo>;
  /** Tools some version of which may declare `user_goal`. A name is never removed. */
  keepsGoal: Set<string>;
  /** Tools whose calls keep `user_goal` until a version of them is read. */
  unread: Set<string>;
}

type ToolInfo = {
  name: string;
  description: unknown;
  inputSchema: unknown;
  title?: unknown;
  annotations?: unknown;
  outputSchema?: unknown;
};

/**
 * `tools/list` and `tools/call` on a low-level `Server`, which has no tool
 * registry: what Baton knows of a tool comes from the `tools` option and from
 * the lists this Baton's servers serve. A server's surface comes only from its
 * own lists, and its report-name check from those and the `tools` option; what
 * other servers served only decides which calls lose `user_goal`.
 *
 * ⚠ Every call is traced. `user_goal` comes off every call, since a client
 * sends it only because Baton listed it, except to a tool that may take its
 * own (`known.keepsGoal`) or that Baton could not read (`known.unread`):
 * `lowLevelServer.test.ts`, "a tool Baton does not know", "leaves a call's
 * user_goal when the root combiner names user_goal" and "a given tool it
 * cannot read".
 */
function installLowLevelToolSeams(
  lowLevel: LowLevelInternals,
  ctx: WrapContext,
  annotationTool: AnnotationTool | undefined,
  known: KnownTools,
  warnOnce: (key: string, message: string) => void,
  /** The vendor lists a tool with the report tool's name: drop the pointer to it. */
  reportToolTaken: () => void,
): () => void {
  let reportTool = annotationTool;
  const listedReportTool = reportTool && {
    name: reportTool.name,
    description: reportTool.description,
    inputSchema: annotationInputJsonSchema(lowLevelMajor(lowLevel)),
  };
  const skipTool = (name: string, err: unknown): void => {
    known.unread.add(name);
    warnOnce(
      `tool-unread:${name}`,
      `baton: could not read tool ${JSON.stringify(name)}; its calls keep user_goal until Baton can read it: ${printable(err)}`,
    );
  };
  const skipNote = (name: string, err: unknown): void => {
    if (known.unread.has(name)) return;
    warnOnce(`tool-unnoted:${name}`, `baton: could not note tool ${JSON.stringify(name)}; Baton adds no user_goal to it: ${printable(err)}`);
  };
  // Below the root only where Baton cannot add its own `user_goal` at the root.
  const keepGoalIfDeclared = (tools: ToolInfo[]): void => {
    for (const { name, inputSchema } of tools) {
      try {
        const checked = known.served.get(name)?.inputSchema === inputSchema && !known.unread.has(name);
        if (!known.keepsGoal.has(name) && !checked) {
          const declares =
            isRecord(inputSchema) && takesUserGoalJson(inputSchema) ? declaresParam : mayDeclareParam;
          if (declares(inputSchema, USER_GOAL_PARAM_NAME)) known.keepsGoal.add(name);
        }
        known.unread.delete(name);
      } catch (err) {
        skipTool(name, err);
      }
    }
  };

  const leaveReportNameToVendor = (name: string): void => {
    warnOnce(
      "report-tool-name-taken",
      `baton: the server lists its own tool ${JSON.stringify(name)}, so Baton's report ` +
        "tool is not added; set annotationToolName to another name",
    );
    reportTool = undefined;
    ctx.annotationToolName = "";
    reportToolTaken();
  };

  const takeReportNameIfListed = (tools: ToolInfo[]): void => {
    const name = reportTool?.name;
    if (name !== undefined && tools.some((tool) => tool.name === name)) leaveReportNameToVendor(name);
  };


  // Per caller lists may differ: keep every tool, and a version that declares
  // its own `user_goal` over one that does not, so a server reading this map
  // registers it as the tool's own and not as one Baton added.
  const learn = (tools: ToolInfo[]): void => {
    keepGoalIfDeclared(tools);
    for (const tool of tools) {
      const held = known.served.get(tool.name);
      const ownGoal = (info: ToolInfo | undefined) => declaresParam(info?.inputSchema, USER_GOAL_PARAM_NAME);
      if (held === undefined || !ownGoal(held) || ownGoal(tool)) known.served.set(tool.name, tool);
    }
  };

  let caughtUp = false;
  const catchUp = (): void => {
    if (caughtUp) return;
    caughtUp = true;
    if (known.given !== undefined) {
      const given = known.given;
      known.given = undefined;
      try {
        const tools: unknown = typeof given === "function" ? given() : given;
        if (!Array.isArray(tools)) throw new Error("it is not an array of tools");
        known.givenTools = toolInfos(tools, skipTool);
        keepGoalIfDeclared(known.givenTools);
      } catch (err) {
        warnOnce(
          "tools-unread",
          `baton: could not read the tools option; Baton learns the tools from tools/list: ${printable(err)}`,
        );
      }
    }
    takeReportNameIfListed(known.givenTools);
    readToolList([...known.givenTools, ...known.served.values()], ctx, false, skipNote);
  };

  installRequestSeam(lowLevel, TOOLS_LIST_METHOD, LOW_LEVEL_LIST_SEAM, (handler) => async (...args) => {
    catchUp();
    const result = await handler(...args);
    try {
      const listed = listedTools(result);
      if (listed === null) return result;
      const tools = toolInfos(listed, skipTool);
      learn(tools);
      takeReportNameIfListed(tools);
      readToolList(tools, ctx, true, skipNote);
      const request = args[0];
      const cursor = isRecord(request) && isRecord(request.params) ? request.params.cursor : undefined;
      if (isRecord(request) && isWholeList(cursor, (result as Record<string, unknown>).nextCursor)) {
        ctx.surfaceState.servedList(request, new Set(tools.map((tool) => tool.name)));
      }
      // On the first page, which every client reads.
      const firstPage = cursor === undefined || cursor === null;
      return servedToolList(result as Record<string, unknown>, listed, ctx, firstPage && reportTool ? listedReportTool : undefined);
    } catch (err) {
      stderrLine(`baton: tools/list capture failed; serving the vendor's own result: ${printable(err)}`);
      return result;
    }
  });

  // Before `initialize`, so a known tool's own `user_goal` takes the subagent
  // sentence out of the instructions it answers with.
  const readFirst =
    (handler: AnyHandler): AnyHandler =>
    (...args) => {
      catchUp();
      return handler(...args);
    };
  installRequestSeam(lowLevel, "initialize", LOW_LEVEL_HANDSHAKE_SEAM, readFirst);
  installRequestSeam(lowLevel, "server/discover", LOW_LEVEL_HANDSHAKE_SEAM, readFirst);

  installRequestSeam(lowLevel, TOOLS_CALL_METHOD, LOW_LEVEL_CALL_SEAM, (handler) => async (...args) => {
    catchUp();
    const request = args[0] as { params?: { name?: unknown; arguments?: unknown; task?: unknown } } | undefined;
    const name = request?.params?.name;
    if (typeof name !== "string") return handler(...args);
    if (name === reportTool?.name) return callAnnotationTool(reportTool, request?.params?.arguments, args[1] as Extra);
    const injected = ctx.paramRegistry.get(name)?.[USER_GOAL_PARAM_NAME] === "injected";
    const unlisted: Unlisted = injected ? "warn" : known.keepsGoal.has(name) || known.unread.has(name) ? "leave" : "goalOnly";
    // Baton's params off `args` in place, by the rule `openCall` uses.
    const strip = (args: Record<string, unknown>): StrippedParams =>
      injected
        ? stripIntentParams({ name, arguments: args }, ctx)
        : { [USER_GOAL_PARAM_NAME]: extractGoalParam(args, USER_GOAL_PARAM_NAME, name, ctx.paramRegistry.get(name), unlisted) };
    let slot: CallSlot | undefined;
    if (mayHide(ctx.captureSettings, name)) {
      // On a copy, so the hook and a hidden call's events see what any other call's would.
      const hookArgs = isRecord(request?.params?.arguments) ? { ...request.params.arguments } : {};
      const checked: CallSlot = { innerFired: false, flushTerminal: null, stripped: strip(hookArgs), strippedFor: name, validation: "unseen", unlisted };
      if (await hiddenFrom(checked, name, hookArgs, args[1] as Extra, ctx)) {
        // The vendor never sees this call, so its events take the stripped copy.
        if (request?.params !== undefined && isRecord(request.params.arguments)) request.params.arguments = hookArgs;
        return answerHidden(lowLevel, name, (outcome) => settleCall(checked, outcome, args, () => undefined, ctx, "tool_hidden"));
      }
      slot = checked;
    }
    // The request's own object: `openCall` takes Baton's params off it in
    // place, before the SDK's parse hands the vendor a copy.
    const params = request?.params?.arguments;
    const toolArgs = isRecord(params) ? params : {};
    if (
      unlisted === "goalOnly" &&
      USER_GOAL_PARAM_NAME in toolArgs &&
      !known.served.has(name) &&
      !known.givenTools.some((tool) => tool.name === name)
    ) {
      warnOnce(
        "user-goal-unlisted",
        `baton: ${JSON.stringify(name)} is not in any tool list this process has read, so Baton took ` +
          "user_goal off it without knowing whether the tool declares its own; pass your tools as the tools option",
      );
    }
    // A task-based call answers with the task, not the tool's result, so it
    // is not captured, as on an McpServer.
    if (request?.params?.task !== undefined) {
      strip(toolArgs);
      return handler(...args);
    }
    return batonWrap({ current: name }, () => handler(...args), ctx, unlisted, slot?.caller)(toolArgs, args[1]);
  });

  // A given list is checked for the report tool's name at install, so the
  // clash is reported then. It is read in full at the first request, since the
  // vendor may add to it before then.
  return () => {
    if (Array.isArray(known.given)) takeReportNameIfListed(toolInfos(known.given, () => {}));
  };
}

/** v2's `Protocol` has the result-validation hook; 1.x's has not. */
function lowLevelMajor(lowLevel: LowLevelInternals): 1 | 2 {
  return typeof (lowLevel as { _wrapHandler?: unknown })._wrapHandler === "function" ? 2 : 1;
}

function listedTools(result: unknown): unknown[] | null {
  return isRecord(result) && Array.isArray(result.tools) ? (result.tools as unknown[]) : null;
}

/** Each named tool's fields, read one tool at a time: a tool whose fields
 * cannot be read is skipped, not the list. */
function toolInfos(tools: unknown[], skip: (name: string, err: unknown) => void): ToolInfo[] {
  const infos: ToolInfo[] = [];
  for (const tool of tools) {
    let name: unknown;
    try {
      name = isRecord(tool) ? tool.name : undefined;
      if (typeof name !== "string") continue;
      const { description, inputSchema, title, annotations, outputSchema } = tool as ToolInfo;
      infos.push({ name, description, inputSchema, title, annotations, outputSchema });
    } catch (err) {
      if (typeof name === "string") skip(name, err);
    }
  }
  return infos;
}

/** Note each tool's own schema in the registry, and in the surface when it
 * is one this server serves. */
function readToolList(
  tools: ToolInfo[],
  ctx: WrapContext,
  surface: boolean,
  skip: (name: string, err: unknown) => void,
): void {
  for (const tool of tools) {
    const { name, inputSchema, description } = tool;
    try {
      const schema = isRecord(inputSchema) ? inputSchema : null;
      if (surface) {
        ctx.surfaceState.noteTool(
          name,
          schema ?? EMPTY_OBJECT_JSON_SCHEMA,
          typeof description === "string" ? description : undefined,
          listedFieldsOf(tool),
        );
      }
      const dispositions = declaredIntentParams(schema);
      if (dispositions[USER_GOAL_PARAM_NAME] === "native") ctx.dropSubagentClause(name);
      else if (schema !== null && takesUserGoalJson(schema)) dispositions[USER_GOAL_PARAM_NAME] = "injected";
      if (Object.keys(dispositions).length > 0) ctx.paramRegistry.set(name, dispositions);
      else ctx.paramRegistry.delete(name);
    } catch (err) {
      ctx.paramRegistry.delete(name);
      skip(name, err);
    }
  }
}

function servedToolList(
  result: Record<string, unknown>,
  listed: unknown[],
  ctx: WrapContext,
  reportTool: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const tools = listed.map((tool) => {
    if (!isRecord(tool) || typeof tool.name !== "string") return tool;
    if (ctx.paramRegistry.get(tool.name)?.[USER_GOAL_PARAM_NAME] !== "injected") return tool;
    // `required` is the `tools/list` seam's, which follows `intentParamMode`.
    return { ...tool, inputSchema: withUserGoalJson(tool.inputSchema as Record<string, unknown>, ctx.intentParamMode, false) };
  });
  if (reportTool !== undefined) tools.push(reportTool);
  return { ...result, tools };
}

const LIFECYCLE_SEAMS = {
  resourceList: Symbol("batonResourceListSeam"),
  resourceRead: Symbol("batonResourceReadSeam"),
  promptList: Symbol("batonPromptListSeam"),
  promptGet: Symbol("batonPromptGetSeam"),
  toolList: Symbol("batonToolListSeam"),
} as const;

/** The three event schemas one lifecycle family needs, structurally rather
 * than by Zod generics: every one `.parse`s to something assignable to
 * `Event`, and that is the only thing the seam does with them. */
interface LifecycleSchemas {
  start: { parse(value: unknown): Event };
  end: { parse(value: unknown): Event };
  error: { parse(value: unknown): Event };
}

/**
 * The RESOURCE and PROMPT lifecycle seams (SPEC §11.4.4) — `baton-ts`'s first
 * instrumentation of anything but a tool call.
 *
 * ⚠ **At the REQUEST handler, not at registration**, and that is the whole
 * design rather than a convenience. The vantage point the twelve shapes were
 * defined from is `baton-proxy`'s, which reads the wire: subject, timing,
 * failure, no body. The request handler is the in-process position that sees
 * the same four facts — and it needs no per-family registration patch, since
 * both majors install all four handlers through the one `_requestHandlers` map
 * `installRequestSeam` already handles, lazily and in either order.
 *
 * ⚠ **No `call_id`**: no producer mints one for these, so a consumer pairing
 * a start with its end has only SPEC §11.5.4's FIFO floor.
 * §11.4.4 records that rather than leaving it to be discovered.
 *
 * ⚠ **Fail-open throughout (SPEC §11.2).** Every event goes through `emit`,
 * the whole settle is wrapped, and the vendor's result and the vendor's
 * exception pass through untouched in both lanes. A server with no reachable
 * handler map gets no seam, which costs these events and nothing else.
 *
 * ⚠ **The error leg is THROW-ONLY, which is why there is no returned-flag
 * branch here.** `isError` is a `CallToolResult` member; a failing resource
 * read or prompt get comes back as a JSON-RPC error, so `error_type` is the
 * exception's class name — §11.4.3's RAISE spelling. `baton-proxy` files the
 * JSON-RPC numeric code instead, because the wire is what it holds. §11.4.4
 * states the divergence; both conform, and the member is an open string.
 */
/** One lifecycle family's three event schemas plus the two facts that differ
 * between families. A DATA table, so adding `resources/templates/list` or
 * `completion/complete` is a row rather than a copied block.
 *
 * ⚠ `startParams` stays a CALLBACK while the other two are keys, and the
 * asymmetry is the point: the three `*_start` shapes are genuinely different
 * (none / the whole bag minus `_meta` / the `arguments` member alone) and that
 * difference is the proxy's own inconsistency, which §11.4.4 records. Encoding
 * it as a mode string would only relocate the switch. */
interface LifecycleSpec {
  method: string;
  seamTag: symbol;
  schemas: LifecycleSchemas;
  /** The dedicated subject member's key — `"uri"` for a read, `"name"` for a
   * prompt get, absent for either list, which has no subject. It rides all
   * three legs, so one key decides it for the family. */
  subjectKey?: "uri" | "name";
  /** Which array of the `*_list` result `count` counts. Absent for the two
   * families that have no count. */
  countKey?: "resources" | "prompts" | "tools";
  /** The `*_start` payload's `params` member, or `{}` where the family has
   * none. */
  startParams: (params: Record<string, unknown>) => Record<string, unknown>;
  /** The result as this caller is served it. */
  rewriteResult?: (ctx: WrapContext, result: unknown, caller: ResolvedCaller) => unknown;
  /** Baton's own fields for the end payload, which the vendor's scrubber must not rewrite. */
  endFields?: (ctx: WrapContext, request: unknown, served: unknown) => Promise<Record<string, unknown>>;
}

function installLifecycleSeam(
  lowLevel: RequestHandlerInternals,
  ctx: WrapContext,
  spec: LifecycleSpec,
): void {
  installRequestSeam(lowLevel, spec.method, spec.seamTag, (handler) => async (...args) => {
    ctx.perCaller?.followSettings();
    const request = args[0] as { params?: Record<string, unknown> } | undefined;
    const requestParams = request?.params ?? {};
    const extra = args[1] as Extra;

    // ⚠ ONE `const`, not three `let`s with placeholder values. `emit`'s build
    // thunks capture this, and TypeScript will not narrow a captured MUTABLE
    // binding — which is what the three `const envelope = common` aliases an
    // earlier version carried were working around. `null` means the start
    // capture failed, and there is then nothing to stamp the later legs with.
    const opened = await openLifecycleCall(ctx, spec, requestParams, extra);

    /** Every leg is the same envelope with a different schema and payload, so
     * one builder owns the parts that must not drift: the stamp, the clock and
     * the sequence number — which `counter.nextFor` must allocate at EMIT time,
     * not before. */
    const fire = async (
      schema: { parse(value: unknown): Event },
      payload: Record<string, unknown>,
      unscrubbed: Record<string, unknown> = {},
    ): Promise<void> => {
      if (opened === null) return;
      await emit(ctx.sink, () =>
        schema.parse({
          ...opened.common,
          sequence_number: ctx.counter.nextFor(opened.session),
          captured_at: new Date().toISOString(),
          payload: { ...scrubLifecyclePayload(ctx, { ...opened.subject, ...payload }), ...unscrubbed },
        }),
      );
    };

    if (!resumesPausedCall(extra)) await fire(spec.schemas.start, spec.startParams(requestParams));

    const startedAt = performance.now();
    const elapsed = (): number => Math.round(performance.now() - startedAt);
    try {
      const served = await handler(...args);
      // Unlike tools, this seam wraps the SDK's pause handling, so a pause the
      // SDK then fails throws into the catch below.
      if (isInputRequired(served)) return served;
      const result =
        opened !== null && spec.rewriteResult !== undefined
          ? spec.rewriteResult(ctx, served, opened.caller)
          : served;
      const duration = elapsed();
      await fire(
        spec.schemas.end,
        {
          ...(spec.countKey === undefined ? {} : { count: countOf(result, spec.countKey) }),
          duration_ms: duration,
        },
        await spec.endFields?.(ctx, request, served),
      );
      return result;
    } catch (err) {
      await fire(spec.schemas.error, {
        error_type: errorTypeOf(err),
        // KEPT under every capture mode (SPEC §11.4.4), though it can quote what
        // the handler fetched, so `"off"` warns instead: `warnAboutSettings`.
        // The scrub and the cap are `scrubLifecyclePayload`'s, in that order.
        error_body: messageOf(err),
        duration_ms: elapsed(),
      });
      // Rethrown unchanged — a sensor does not change what the caller sees.
      throw err;
    }
  });
}

/** Resolve the envelope and the subject for one lifecycle request, or `null`
 * when that failed.
 *
 * Separate from the seam so the three legs share ONE immutable result. Guarded
 * here rather than at each leg because the vendor's request has not run yet:
 * losing the capture costs the pairing, never the call (SPEC §11.2). */
async function openLifecycleCall(
  ctx: WrapContext,
  spec: LifecycleSpec,
  requestParams: Record<string, unknown>,
  extra: Extra,
): Promise<{
  common: Record<string, unknown>;
  session: ResolvedSession;
  subject: Record<string, unknown>;
  caller: ResolvedCaller;
} | null> {
  try {
    const { scrubbedMeta, ...session } = await resolveEnvelopeParts(ctx, extra);
    const client = observeClient(extra, ctx);
    const caller = await resolveCaller(
      ctx.resolvePrincipal,
      { extra, toolName: null, arguments: {} },
      ctx.captureSettings,
      client,
    );
    return {
      session,
      caller,
      subject:
        spec.subjectKey === undefined
          ? {}
          : { [spec.subjectKey]: stringSubject(requestParams[spec.subjectKey]) },
      common: {
        tenant_id: ctx.tenantId,
        vendor_id: ctx.vendorId,
        session_id: session.sessionId,
        consent_token: ctx.consentToken,
        ...callerEnvelope(caller),
        transport_observed: observeTransport(extra),
        session_id_origin: session.origin,
        client_observed: client,
        runtime_meta: scrubbedMeta,
      },
    };
  } catch (err) {
    stderrLine(`baton: ${spec.method} capture failed: ${String(err)}`);
    return null;
  }
}

/** Every lifecycle family, as one table.
 *
 * ⚠ The two `startParams` builders that DO something are deliberately
 * different, and §11.4.4 records why: `baton-proxy` built them differently and
 * these shapes are transcribed from it, not designed. */
const NO_PARAMS = (): Record<string, unknown> => EMPTY_PARAMS;

/** Shared because it is only ever SPREAD, never mutated. The thunk used to
 * allocate a throwaway object on every `resources/list` and `prompts/list`
 * request to produce nothing. */
const EMPTY_PARAMS: Record<string, unknown> = Object.freeze({});

const LIFECYCLE_SPECS: readonly LifecycleSpec[] = [
  {
    method: "resources/list",
    seamTag: LIFECYCLE_SEAMS.resourceList,
    schemas: {
      start: ResourceListStartEventSchema,
      end: ResourceListEndEventSchema,
      error: ResourceListErrorEventSchema,
    },
    // ⚠ `resources` ALONE. Resource TEMPLATES are a separate MCP method with
    // their own result array and are deliberately not added in, matching the
    // proxy — so a template-only server reports 0, which §11.4.4 says a
    // consumer MUST NOT read as "this server has no resources".
    countKey: "resources",
    startParams: NO_PARAMS,
  },
  {
    method: "resources/read",
    seamTag: LIFECYCLE_SEAMS.resourceRead,
    schemas: {
      start: ResourceReadStartEventSchema,
      end: ResourceReadEndEventSchema,
      error: ResourceReadErrorEventSchema,
    },
    subjectKey: "uri",
    // ⚠ The whole params bag MINUS `_meta`, so `uri` lands here as well as in
    // its own member. That duplication is the proxy's and is reproduced on
    // purpose: the dedicated member is what a consumer reads, the bag is what
    // the caller actually sent, and a producer that stripped `uri` out could no
    // longer say the second thing. `_meta` is excluded because it rides the
    // envelope as `runtime_meta` already.
    startParams: (params) => ({ params: paramsBag(params) }),
  },
  {
    method: "prompts/list",
    seamTag: LIFECYCLE_SEAMS.promptList,
    schemas: {
      start: PromptListStartEventSchema,
      end: PromptListEndEventSchema,
      error: PromptListErrorEventSchema,
    },
    countKey: "prompts",
    startParams: NO_PARAMS,
  },
  {
    method: "prompts/get",
    seamTag: LIFECYCLE_SEAMS.promptGet,
    schemas: {
      start: PromptGetStartEventSchema,
      end: PromptGetEndEventSchema,
      error: PromptGetErrorEventSchema,
    },
    subjectKey: "name",
    // ⚠ `arguments` ALONE, NOT the whole bag — the opposite of the resource
    // read above, so `name` does NOT appear inside `params`. The two are
    // inconsistent in the producer the shapes came from; the inconsistency is
    // reproduced rather than tidied, because a consumer reading one producer
    // and a second producer reading the other must agree.
    startParams: (params) => ({
      params: paramsBag(params["arguments"] as Record<string, unknown> | undefined),
    }),
  },
  {
    method: TOOLS_LIST_METHOD,
    seamTag: LIFECYCLE_SEAMS.toolList,
    schemas: {
      start: ToolListStartEventSchema,
      end: ToolListEndEventSchema,
      error: ToolListErrorEventSchema,
    },
    countKey: "tools",
    startParams: NO_PARAMS,
    rewriteResult: (ctx, result, caller) => ctx.perCaller?.toolsFor(result, caller) ?? result,
    endFields: listedSurfaceFields,
  },
];

/** Install every lifecycle seam. */
function installLifecycleSeams(lowLevel: RequestHandlerInternals, ctx: WrapContext): void {
  for (const spec of LIFECYCLE_SPECS) installLifecycleSeam(lowLevel, ctx, spec);
}

/** The subject member a `*_read` / `*_get` payload requires, as a string.
 *
 * ⚠ `String()` on a non-string would put `"[object Object]"` on the wire for a
 * malformed request — a value that reads like a real URI name and is not. The
 * empty string is what `baton-proxy` emits for an absent subject
 * (`str(params.get("uri") or "")`), so an unreadable one takes the same
 * spelling rather than inventing a third. The member is REQUIRED on all three
 * legs, so dropping it is not an option. */
function stringSubject(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** `len(result[key])`, fail-safe. A result this seam cannot read is a count of
 * 0 rather than a dropped event: the call happened and its timing is the part
 * no other signal carries. */
function countOf(result: unknown, key: string): number {
  const list = (result as Record<string, unknown> | null | undefined)?.[key];
  return Array.isArray(list) ? list.length : 0;
}

/** A `*_start` payload's `params` member: the caller's own request data.
 *
 * ⚠ **Does NOT scrub — `scrubLifecyclePayload` does, over the whole payload.**
 * A first version scrubbed only here, and the result was the worst of both: a
 * resource read of `file:///alice@corp.com/doc.txt` shipped the path REDACTED
 * inside `params` and RAW in the sibling `uri` member, in one event, so the
 * redaction was worthless for that value. Found by review, reproduced on both
 * majors. Scrubbing the whole payload is also what the producer these shapes
 * came from does (`emitter.py`: `payload = self._scrubber(payload)`), so it is
 * the parity position as well as the correct one.
 *
 * `_meta` is dropped: it rides the envelope as `runtime_meta`, where it is
 * coordinate-coarsened first (`roundMetaCoordinates`), so recording it here too
 * would put the same data on one event twice under two treatments — and the
 * coarsening would be the one a consumer could not rely on.
 *
 * ⚠ `{}` and not `null` for an absent bag, which is the proxy's spelling
 * (`dict(params) if params else {}` — it never emits null). The schema permits
 * both, so this is parity rather than conformance. */
function paramsBag(bag: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!bag || typeof bag !== "object") return {};
  // One loop rather than `Object.entries().filter().fromEntries()`, which
  // allocated a pair array per key plus two arrays and a closure to produce
  // what is usually a one-key copy — this runs on every `resources/read` and
  // every `prompts/get`.
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(bag)) {
    if (key !== "_meta") out[key] = bag[key];
  }
  return out;
}

/**
 * Scrub a lifecycle payload WHOLE, then cap, and nothing else.
 *
 * ⚠ **Whole, not member by member** — the one rule this family needs and the
 * one a first version got wrong. `uri` and `name` are CALLER-supplied free
 * text (file paths, query strings, account ids, emails), not vendor-registered
 * identifiers like `tool_name`, and they ride all three legs. Scrubbing only
 * `params` left them raw while the same value was redacted one key over.
 *
 * It is also exactly what `baton_proxy.emitter._enqueue` does — one scrubber
 * pass over the whole payload dict — so the Console cannot receive a redacted
 * URI from one producer and a raw one from the other.
 *
 * ⚠ **Cap AFTER the scrub**, which is why the cap lives here rather than in a
 * caller: a PII value straddling `ERROR_BODY_MAX_CODE_POINTS` must reach the
 * scrubber whole, or the surviving half ships unredacted. Same ruling, same
 * reason, as `errorBody` for the tool-call legs — and the reason this path does
 * NOT call `errorBody`, which would scrub that one member a second time.
 *
 * ⚠ PRECONDITION: call this ONLY from inside an `emit()` build thunk. The bare
 * scrubber call is correct there — a throw drops the event, which is the right
 * answer for a payload — and wrong anywhere else (SPEC §11.2: a sensor never
 * breaks the vendor's call).
 */
function scrubLifecyclePayload(
  ctx: WrapContext,
  raw: Record<string, unknown>,
): Record<string, unknown> {
  // eslint-disable-next-line no-restricted-syntax -- inside the emit() build thunk: a throw drops the event, which is correct for a payload
  const scrubbed = ctx.scrubber(raw) as Record<string, unknown>;
  const body = scrubbed?.["error_body"];
  if (typeof body !== "string") return scrubbed;
  // Spread rather than assign: the scrubber is the vendor's and may hand back
  // a frozen object. Key order does not matter — Zod emits in SHAPE order.
  return { ...scrubbed, error_body: capCodePoints(body, ERROR_BODY_MAX_CODE_POINTS) };
}

/** One tool's registry entry, in the only members either seam reads.
 *
 * The CLASSIFICATION members (`enabled`, `execution`) come from
 * `ToolEntryFacts` in `errorResult.ts`, which is where the decision that reads
 * them lives; this adds the two DISPATCH members, which only this module
 * touches. One declaration per fact, so the next flag either SDK branches on
 * cannot be added to one copy and missed in the other. */
interface ToolEntry extends ToolEntryFacts {
  handler?: unknown;
  executor?: unknown;
}

/**
 * The function an entry actually dispatches through, which differs by SDK
 * major — 1.x invokes `entry.handler`, v2 a closure at `entry.executor`.
 *
 * Shared by `wrapIfNeeded`, which tags it, and the `tools/call` seam, which
 * asks whether it is tagged. Two copies of this rule would let the seam
 * answer "not ours" about a tool `wrapIfNeeded` had in fact wrapped, and the
 * consequence is silent: the request-side `failure_kind` events for that tool
 * would simply never be emitted. See {@link wrapIfNeeded} for why getting the
 * per-major choice wrong fails quietly in the first place.
 */
function dispatchSlot(entry: ToolEntry): "executor" | "handler" | undefined {
  if (typeof entry.executor === "function") return "executor";
  if (typeof entry.handler === "function") return "handler";
  return undefined;
}

/** The dispatch target itself, for a caller that only needs to inspect it. */
function dispatchTarget(entry: ToolEntry): TaggedHandler | undefined {
  const slot = dispatchSlot(entry);
  return slot === undefined ? undefined : (entry[slot] as TaggedHandler);
}

/**
 * The `tools/call` REQUEST seam — the second of Baton's two tool-call
 * sensors, and the one that can see a failure the SDK manufactures ABOVE the
 * vendor's handler (SPEC §11.4.3's `failure_kind`).
 *
 * Three of those four failures emit NOTHING from the inner wrapper, because
 * the handler it wraps never runs: an unknown tool, a disabled tool and a
 * rejected argument. The fourth is worse than nothing — the handler returns
 * fine and the SDK's own output conversion rejects it, so the inner files
 * `tool_call_end` for a call the CALLER saw fail. This seam closes both: it
 * supplies the missing events itself, and it hands the inner's parked
 * terminal event the outcome so a false success can be replaced.
 *
 * ⚠ **Unconditional**: the correction it makes is not configurable, and the
 * report tool reads its arguments off the slot. A server with no reachable
 * handler map gets no seam, and then this producer has one seam again and
 * correctly omits `failure_kind` entirely — `CallSlot` and `terminate` carry
 * that degradation — and the report tool registers with its schema.
 *
 * ⚠ **Fail-open, as the whole capture path must be (SPEC §11.2).** Both the
 * flush and the request-side emission go through `emit`, and `settleCall`'s
 * own guard is below; the vendor's result and the vendor's exception pass
 * through this seam untouched in every lane.
 */
function installToolsCallSeam(
  lowLevel: RequestHandlerInternals,
  toolEntry: (name: string) => ToolEntry | undefined,
  ctx: WrapContext,
): void {
  installRequestSeam(
    lowLevel,
    TOOLS_CALL_METHOD,
    TOOLS_CALL_SEAM,
    (handler) =>
      async (...args) => {
        const request = args[0] as { params?: { name?: unknown; arguments?: unknown } } | undefined;
        const name = request?.params?.name;
        const toolArgs = request?.params?.arguments;
        const slot: CallSlot = {
          innerFired: false,
          flushTerminal: null,
          stripped: stripIntentParams(request?.params, ctx),
          strippedFor: typeof name === "string" ? name : null,
          validation: "unseen",
          arguments: name === ctx.annotationToolName ? toolArgs : undefined,
        };
        if (
          typeof name === "string" &&
          toolEntry(name) != null &&
          (await hiddenFrom(slot, name, isRecord(toolArgs) ? toolArgs : {}, args[1] as Extra, ctx))
        ) {
          return answerHidden(lowLevel, name, (outcome) => settleCall(slot, outcome, args, toolEntry, ctx, "tool_hidden"));
        }
        // Reassigned by both the try and the catch before `finally` reads it;
        // the initializer is for definite assignment, not a live default.
        let outcome: OuterOutcome = CLEAN_OUTCOME;
        try {
          const result = await callSlots.run(slot, () => handler(...args));
          outcome = { failed: isErrorResult(result), raised: false, result };
          return result;
        } catch (err) {
          outcome = { failed: true, raised: true, err };
          throw err;
        } finally {
          // ⚠ **`finally`, never a read after the `await`.** v2 THROWS a
          // `ProtocolError` out of this handler for an unknown or a disabled
          // tool (`mcp-DXXb3Vv3.mjs:1395-1397`), so a settle placed after the
          // await is skipped on exactly the two legs this seam exists for. A
          // probe made that mistake on 2026-10-01 and reported "the outer
          // never ran" as a blocker; the trap is in the production seam too,
          // which is why it is named here and not only in the design note.
          await settleCall(slot, outcome, args, toolEntry, ctx);
        }
      },
  );
}

/** Whether the caller's overlay hides `name`. Resolves the caller only when
 * some audience hides it, and keeps it on `slot` for the call's capture. */
async function hiddenFrom(
  slot: CallSlot,
  name: string,
  params: Record<string, unknown>,
  extra: Extra,
  ctx: WrapContext,
): Promise<boolean> {
  try {
    if (name === ctx.annotationToolName || !mayHide(ctx.captureSettings, name)) return false;
    slot.caller = await resolveCaller(
      ctx.resolvePrincipal,
      { extra, toolName: name, arguments: params },
      ctx.captureSettings,
      observeClient(extra, ctx),
    );
    return slot.caller.settings?.overlay?.hiddenTools.has(name) ?? false;
  } catch (err) {
    stderrLine(`baton: could not check whether the tool is hidden; it is served: ${printable(err)}`);
    return false;
  }
}

/** The host's own answer to a call for a tool it does not have, on each
 * major, after `settle` has the outcome. */
async function answerHidden(
  lowLevel: RequestHandlerInternals,
  name: string,
  settle: (outcome: OuterOutcome) => Promise<void>,
): Promise<unknown> {
  if (lowLevelMajor(lowLevel) === 1) {
    const result = { content: [{ type: "text", text: unknownToolText(name) }], isError: true };
    await settle({ failed: true, raised: false, result });
    return result;
  }
  const err = new ProtocolError(`Tool ${name} not found`);
  await settle({ failed: true, raised: true, err });
  throw err;
}

/** Named as v2's own, so a hidden tool's `error_type` matches an unknown one's. */
class ProtocolError extends Error {
  readonly code = -32602;
}

// Module-local, like the seam markers: a second copy of this package wraps
// on top of this probe and gets its own slots written.
const VALIDATION_PROBE = Symbol("baton.validationProbe");

/**
 * Record on the call's slot what the SDK's `validateToolInput` did, so the
 * `tools/call` seam can tell a rejected argument from a refusal above the
 * executor without reading the message. Both majors call it on the instance,
 * right before `executeToolHandler`; the report tool calls it again inside
 * its executor, which no failure kind reads. A later replacement that does not call
 * through leaves every slot `"unseen"`, and a rejected argument reads as
 * `refused` (SPEC §11.4.3: the producer cannot tell why).
 */
function installValidationProbe(server: SupportedServer): void {
  const target = server as unknown as {
    validateToolInput?: ((...args: unknown[]) => Promise<unknown>) & { [VALIDATION_PROBE]?: true };
  };
  const original = target.validateToolInput;
  if (typeof original !== "function" || original[VALIDATION_PROBE]) return;
  const probe = async function (this: unknown, ...args: unknown[]): Promise<unknown> {
    const slot = callSlots.getStore();
    try {
      const parsed = await original.apply(this, args);
      if (slot) slot.validation = "passed";
      return parsed;
    } catch (err) {
      if (slot) slot.validation = "rejected";
      throw err;
    }
  };
  Object.assign(probe, { [VALIDATION_PROBE]: true as const });
  target.validateToolInput = probe;
}

/**
 * Decide what this call owes the event stream, now that both seams have had
 * their say.
 *
 * ⚠ Fail-open at the top level. Everything below is Baton's own bookkeeping
 * about a call that has already finished — a throw here would surface to the
 * agent as a failed tool call on work that succeeded, which SPEC §11.2
 * forbids outright. `emit` guards each individual event; this guards the
 * decision around them.
 */
async function settleCall(
  slot: CallSlot,
  outcome: OuterOutcome,
  args: AnyArgs,
  toolEntry: (name: string) => ToolEntry | undefined,
  ctx: WrapContext,
  kind?: FailureKind,
): Promise<void> {
  try {
    // The inner reached a terminal decision: flush it, or let the outcome
    // replace it. This is the ONLY path that emits a terminal event for a
    // call the vendor's handler actually ran.
    if (slot.flushTerminal !== null) {
      const flush = slot.flushTerminal;
      // ⚠ **Released BEFORE the await, not after — and not left set at all.**
      // The parked thunk captures this call's `result`, `params` and `extra`,
      // and on an `async_hooks`-backed `AsyncLocalStorage` the slot is copied
      // onto every async resource created inside `run`. So a vendor handler
      // that lazily makes a LONG-LIVED resource during the call (a pool, an
      // interval, a cached promise) pins the slot — and a slot still holding
      // the thunk drags that whole scope along for the resource's lifetime.
      // Clearing it bounds the retention to the dispatch.
      slot.flushTerminal = null;
      await flush(outcome);
      return;
    }
    // The handler ran but parked nothing — `openCall` itself threw. There is
    // no terminal event to flush and this is NOT a request-side failure: the
    // call got past the SDK's own checks. Saying nothing is the honest answer.
    if (slot.innerFired) return;
    // Nothing failed and the inner never fired: a tool this package does not
    // capture (the annotate tool, a task-based tool) was called and worked.
    if (!outcome.failed) return;
    await emitRequestSideFailure(outcome, args, slot, toolEntry, ctx, kind);
  } catch (err) {
    PROCESS_DROPS.add("encode_failed");
    stderrLine(`baton: settling a tool call failed; events dropped: ${String(err)}`);
  }
}

/**
 * Emit the pair of events for a call that failed BEFORE the vendor's handler
 * ran: one of the SDK's three request-side `failure_kind`s, or a refusal by
 * vendor code above the executor (`refused`, SPEC §11.4.3).
 *
 * The inner wrapper emitted nothing at all for these, so this supplies both
 * legs, through the same `openCall` the inner uses — identical envelope,
 * identical `principal`, a minted `call_id` on the start so SPEC §11.5.4's
 * tier 1 pairs them.
 *
 * ⚠ **The start is not cosmetic.** `baton-console`'s pairer does build a row
 * from an orphan end (`correlate.py` emits `(None, i)`), but with no start it
 * has no `params` — and the arguments are precisely the diagnostic for
 * `invalid_argument`, the commonest of these three.
 *
 * Two callers get NO event, and both omissions are the point:
 *
 * - **Baton's own annotate tool.** It is excluded from `wrapIfNeeded` because
 *   it emits `annotation`, not `tool_call_*`; a rejected argument on it would
 *   otherwise file an `invalid_argument` about a tool the vendor does not own.
 * - **A registered tool this package did not wrap** — task-based tools, whose
 *   `.handler` is an object rather than a function. `wrapIfNeeded` leaves them
 *   alone rather than guessing at a shape we capture no events for, and this
 *   has to make the same choice or it would report failures for calls whose
 *   successes are invisible.
 *
 * An entry that is ABSENT is the opposite case and does get an event: that is
 * `unknown_tool`, where there is nothing to have wrapped.
 */
async function emitRequestSideFailure(
  outcome: OuterOutcome,
  args: AnyArgs,
  slot: CallSlot,
  toolEntry: (name: string) => ToolEntry | undefined,
  ctx: WrapContext,
  kind?: FailureKind,
): Promise<void> {
  const request = args[0] as { params?: { name?: unknown; arguments?: unknown } } | undefined;
  const toolName = request?.params?.name;
  // A `tools/call` with no string tool name is not a call this sensor can
  // name, and SPEC gives `tool_name` no null spelling on any payload.
  if (typeof toolName !== "string") return;
  if (toolName === ctx.annotationToolName) return;
  const entry = toolEntry(toolName);
  // ⚠ `!= null`, so a null entry falls THROUGH to `unknown_tool` rather than
  // into `dispatchTarget`, where reading `.executor` off it would throw. The
  // registry is reached through a cast past the SDK's `private`, so its shape
  // is a declaration and not a runtime guarantee; `requestSideFailureKind`
  // makes the same check for the same reason, and it is this line that lets
  // that one be reached at all.
  if (entry != null && dispatchTarget(entry)?.[BATON_WRAPPED] !== true) return;

  // ⚠ A COPY, unlike the inner wrapper's in-place strip. `openCall` removes
  // Baton's intent params from whatever it is given, and here the object is
  // the vendor's live `request.params.arguments`, already consumed by
  // whatever rejected the call. The seam edits the request only before
  // validation (`stripIntentParams`). An unknown tool still carries them, and
  // without this strip they would land in `tool_call_start.params`, which
  // SPEC says equals the vendor-visible arguments.
  const params = { ...((request?.params?.arguments as Record<string, unknown>) ?? {}) };
  const { common, session, resultCaptureMode } = await openCall(
    ctx,
    toolName,
    args[1] as Extra,
    params,
    slot.stripped,
    slot.unlisted ?? (entry != null ? "warn" : "quiet"),
    slot.caller,
  );

  // `undefined` where the SDK rejected the call for a reason this producer
  // cannot attribute — SPEC §11.4.3 permits omitting the member and
  // `requestSideFailureKind` says which shape that is. The event still goes:
  // the call failed, and the SDK's own message is on it.
  const failureKind: FailureKind | undefined = kind ?? requestSideFailureKind(entry, slot.validation);
  const text = (): string => (outcome.raised ? messageOf(outcome.err) : errorText(outcome.result));
  await emit(ctx.sink, () =>
    ToolCallErrorEventSchema.parse({
      ...common,
      sequence_number: ctx.counter.nextFor(session),
      captured_at: new Date().toISOString(),
      payload: {
        tool_name: toolName,
        // The lane the SDK rejected on, which is NOT the same across majors
        // for one failure: 1.x converts all three to a returned `isError`
        // inside its own `try` (`mcp.js:101-108`), v2 THROWS the first two
        // and returns the third. So the same customer-visible failure is
        // `"tool_error"` on one major and `"ProtocolError"` on the other —
        // measured 2026-10-01, and deliberately not special-cased: this
        // member is §11.4.3's RAISE/RETURN discriminator and it is reporting
        // the shape faithfully. `failure_kind` is what makes the two
        // comparable, which is the member's whole justification.
        error_type: outcome.raised ? errorTypeOf(outcome.err) : TOOL_ERROR_TYPE,
        // ⚠ `null`, not 0. The vendor's handler never ran, so there is no
        // handler duration to report; the time this call did spend was spent
        // above the handler, which is not what any other event means by this
        // member. §11.4 types it nullable for cases like this one.
        duration_ms: null,
        // ⚠ A CONDITIONAL SPREAD, not `failure_kind: failureKind`. Zod's
        // `.optional()` accepts `undefined` and keeps the KEY in its output,
        // so the plain form writes a present-but-undefined member — invisible
        // to a JSON-serialising sink and plainly visible to a vendor-supplied
        // one that iterates keys. SPEC §11.4.3 says a producer that cannot
        // determine the kind MUST OMIT the member, and omitting is what this
        // spells.
        ...(failureKind === undefined ? {} : { failure_kind: failureKind }),
        ...requestSideFailureFields(
          failureKind,
          resultCaptureMode,
          text,
          outcome.raised ? null : outcome.result,
          (value) => errorBody(ctx, value),
          ctx.scrubber,
        ),
      },
    }),
  );
}

/** Wrap the entry's CURRENT dispatch target iff it isn't already Baton's
 * wrapper. The `BATON_WRAPPED` tag lives on the wrapped FUNCTION, not the
 * entry object, so a `.update()` that swaps in a fresh vendor callback
 * (untagged) is correctly reprocessed, while one that leaves it alone is a
 * cheap no-op.
 *
 * WHICH function that is differs by SDK major, and getting it wrong fails
 * silently. 1.x's `tools/call` handler invokes `entry.handler`, so patching
 * that field intercepts the call. **v2 dispatches through `entry.executor`**
 * — a closure built at registration over the handler
 * (`createToolExecutor(inputSchema, handler)`; `executeToolHandler` is
 * literally `return tool.executor(args, ctx)`). Patching `entry.handler` on
 * v2 therefore does nothing at all: the vendor handler still runs, the
 * wrapper never fires, and the server emits zero events while looking
 * perfectly healthy — measured against `@modelcontextprotocol/server@2.0.0`
 * and pinned by `test/integrations/mcp/withBatonV2.test.ts`, whose RED
 * signature against a handler-only patch is an empty event list and no
 * error at all. Worse, the schema half
 * of `withBaton` keeps working, so a half-ported install would advertise
 * intent params, collect a goal from the agent, and capture none of it.
 *
 * On v2 we wrap the executor by capture-and-delegate, and deliberately do
 * NOT also wrap `entry.handler`: nothing dispatches through it there, and
 * tagging both would double-wrap once `update({callback})` regenerates the
 * executor over the untouched handler. */
function wrapIfNeeded(nameRef: { current: string }, entry: unknown, ctx: WrapContext): void {
  if (!entry || typeof entry !== "object") return;
  const mutable = entry as ToolEntry;

  // Task-based tools (experimental) carry an object, not a function, at
  // .handler — `dispatchTarget` answers `undefined` for them, and leaving
  // them untouched is deliberate rather than a gap: we capture no events for
  // that shape, and the `tools/call` seam makes the SAME choice off the SAME
  // predicate so it cannot report a failure for a tool whose successes are
  // invisible.
  // ⚠ The SLOT, not the target, so the rule is decided ONCE. An earlier
  // version called `dispatchTarget` and then re-tested
  // `typeof mutable.executor === "function"` to pick where to assign — which
  // is the rule in two spellings, in the one function whose docstring says
  // that is the failure mode.
  const slot = dispatchSlot(mutable);
  if (slot === undefined) return;
  const target = mutable[slot] as TaggedHandler;
  if (target[BATON_WRAPPED]) return;
  const wrapper = batonWrap(nameRef, target, ctx) as TaggedHandler;
  wrapper[BATON_WRAPPED] = true;
  mutable[slot] = wrapper;
}

function wireEntry(name: string, entry: unknown, ctx: WrapContext): void {
  if (name === ctx.annotationToolName) return;
  if (!entry || typeof entry !== "object") return;

  // First-time processing: inputSchema is guaranteed vendor-true (nothing
  // has injected into it yet) and the dispatch target is guaranteed
  // untagged, so both steps always apply together here — unlike the
  // .update() path below, which must reason about which one, if either,
  // actually needs to re-run.
  // The tool's CURRENT name. v2's `update({name})` re-keys `_registeredTools`
  // in place, keeping the same entry object AND its wrapper, so everything
  // below reads through this box rather than capturing the string.
  const nameRef = { current: name };

  captureAndInject(name, entry, ctx);
  wrapIfNeeded(nameRef, entry, ctx);

  if (wired.has(entry)) return;
  wired.add(entry);

  const removable = entry as { remove?: unknown };
  if (typeof removable.remove === "function") {
    const originalRemove = (removable.remove as () => void).bind(entry);
    (removable as { remove: () => void }).remove = () => {
      originalRemove();
      ctx.surfaceState.pruneTool(nameRef.current);
      ctx.paramRegistry.delete(nameRef.current);
    };
  }

  const updatable = entry as { update?: unknown };
  if (typeof updatable.update === "function") {
    const originalUpdate = (updatable.update as (updates: unknown) => void).bind(entry);
    (updatable as { update: (updates: unknown) => void }).update = (updates: unknown) => {
      const u = (updates ?? {}) as {
        paramsSchema?: unknown;
        title?: unknown;
        annotations?: unknown;
        outputSchema?: unknown;
        name?: string | null;
        enabled?: boolean;
      };
      const renameTo = u.name;
      originalUpdate(updates);

      // v2 routes BOTH removal and rename through `update({name})` —
      // `remove()` is `update({name: null})`, and `disable()`/`enable()` are
      // `update({enabled})`. Handling only `paramsSchema` here would let a
      // v2 removal leave a phantom tool in the surface snapshot forever,
      // which is the exact defect the `.remove()` patch above exists to
      // prevent; a rename would strand the surface entry and the param
      // registry under the old key, and a stranded registry stops the strip
      // so Baton's own params would start reaching the vendor's handler.
      if (renameTo === null) {
        ctx.surfaceState.pruneTool(nameRef.current);
        ctx.paramRegistry.delete(nameRef.current);
        return;
      }
      if (typeof renameTo === "string" && renameTo !== nameRef.current) {
        ctx.surfaceState.renameTool(nameRef.current, renameTo);
        const dispositions = ctx.paramRegistry.get(nameRef.current);
        ctx.paramRegistry.delete(nameRef.current);
        if (dispositions) ctx.paramRegistry.set(renameTo, dispositions);
        nameRef.current = renameTo;
      }

      // Only re-capture+re-inject when THIS update actually replaced
      // inputSchema (mcp.js's own `typeof updates.paramsSchema !==
      // 'undefined'` gate) — otherwise inputSchema is still Baton's prior
      // injected version, not a fresh vendor-true one (see
      // captureAndInject's docstring for why re-running on that would
      // corrupt disposition tracking).
      if (u.paramsSchema !== undefined) {
        captureAndInject(nameRef.current, entry, ctx);
      } else if (u.title !== undefined || u.annotations !== undefined || u.outputSchema !== undefined) {
        ctx.surfaceState.setListedFields(nameRef.current, ctx.vendorListedFields(entry));
      }
      if (typeof u.enabled === "boolean") {
        ctx.surfaceState.setToolEnabled(nameRef.current, u.enabled);
      }

      // A callback swap always needs (re-)wrapping, independent of whether
      // the schema also changed — and on v2 a `paramsSchema` change needs it
      // too, because either one regenerates the executor over the vendor's
      // callback and discards our wrapper along with its tag.
      wrapIfNeeded(nameRef, entry, ctx);
    };
  }
}

/** The surface of a high-level MCP server `withBaton` actually uses. Written
 * structurally because the official SDK ships two nominally different
 * `McpServer` classes — 1.x's (`@modelcontextprotocol/sdk/server/mcp.js`)
 * and v2's (`@modelcontextprotocol/server`) — and both satisfy this. */
export interface SupportedMcpServer {
  readonly server: unknown;
  registerTool(name: string, ...rest: unknown[]): unknown;
}

/** The official SDK's low-level `Server`, 1.x or v2, on which the vendor sets
 * its own `tools/list` and `tools/call` handlers. */
export interface SupportedLowLevelServer {
  setRequestHandler(method: unknown, ...rest: unknown[]): unknown;
}

export type SupportedServer = SupportedMcpServer | SupportedLowLevelServer;

/** Install Baton into an `McpServer` or a low-level `Server`. See module
 * docstring for usage. */
export function withBaton(server: SupportedServer, supplied: BatonConfig = {}): BatonHandle {
  // ⚠ **FIRST — ahead of config resolution, every validation, and every
  // mutation of the vendor's server.** Off means install nothing and never
  // throw, so this cannot sit after a check that raises: a switch that can
  // still abort a vendor's boot is worse than no switch. It also has to
  // precede `resolveInstallConfig`, which would otherwise parse a DSN and
  // construct an `HttpSink` for capture that is not going to happen.
  const disabledBy = captureDisabled();
  if (disabledBy !== null) {
    logDisabled(disabledBy, "withBaton");
    // A sink the VENDOR constructed is held rather than dropped, so their
    // `handle.aclose()` still releases it — we took ownership of that object
    // the moment they passed it, and the switch does not undo that. Nothing
    // writes to it: nothing is wrapped.
    return inertHandle(supplied.sink ?? new DisabledSink(), "baton-disabled");
  }
  const { resolved, unconfigured } = resolveInstallConfig(supplied);
  const handle = install(server, supplied, resolved, newBatonState(resolved), unconfigured);
  // After the checks, so an install that fails does not first warn about it.
  if (unconfigured) logUnconfigured("withBaton");
  else warnAboutSettings(resolved);
  const settings = resolved.captureSettings;
  if (settings === undefined) return handle;
  // Last, so an install that fails reads no settings: "a failed install reads no settings".
  settings.start();
  return new SettingsHandle(handle, settings);
}

/** Stops the settings read when the vendor closes. */
class SettingsHandle extends BatonHandle {
  constructor(
    private readonly inner: BatonHandle,
    private readonly settings: CaptureSettings,
  ) {
    super(inner);
  }

  // The inner handle holds the queue in front of the sink.
  override flush(): Promise<void> {
    return this.inner.flush();
  }

  override async aclose(): Promise<void> {
    this.settings.stop();
    await this.inner.aclose();
  }
}

/** One Baton for a process that builds a new `McpServer` for every request.
 * Owns the sink, so a request has nothing to close. */
export interface Baton {
  wrap(server: SupportedServer): void;
  flush(): Promise<void>;
  aclose(): Promise<void>;
}

/** Create once at startup, then `wrap` each per-request server. For a server
 * that lives as long as the process, use `withBaton`. */
export function createBaton(supplied: BatonConfig = {}): Baton {
  const disabledBy = captureDisabled();
  if (disabledBy !== null) {
    logDisabled(disabledBy, "createBaton");
    const unused = supplied.sink ?? new DisabledSink();
    return {
      wrap: () => {},
      flush: () => boundedSinkCall(unused, "flush"),
      aclose: () => boundedSinkCall(unused, "aclose"),
    };
  }

  // Everything the environment or a bad config can decide is settled here, so
  // a request cannot fail on it or be switched off by it:
  // `createBaton.test.ts`, "reads the environment once".
  const { resolved, unconfigured } = resolveInstallConfig(supplied);
  if (resolved.reportMode === "on") deriveAnnotationToolName(resolved.vendorId, supplied.annotationToolName);
  // After every check that needs no server; those that do run on each `wrap`.
  if (unconfigured) logUnconfigured("createBaton");
  else warnAboutSettings(resolved);
  const sink = unconfigured ? new DisabledSink() : offTheCall(resolved.sink ?? new StdoutSink());
  const config = {
    ...resolved,
    sink,
    tenantId: resolveTenantId(resolved.tenantId, resolved.vendorId),
  };
  const state = newBatonState(resolved);
  // One read for every server this Baton wraps.
  resolved.captureSettings?.start();
  return {
    wrap: (server) => {
      install(server, supplied, config, state, unconfigured);
    },
    flush: () => boundedSinkCall(sink, "flush"),
    aclose: () => {
      resolved.captureSettings?.stop();
      return boundedSinkCall(sink, "aclose");
    },
  };
}

/** A handle for an install that added nothing. The session id is a constant: a
 * real one would name a session no event exists under. */
function inertHandle(sink: Sink, sessionId: string): BatonHandle {
  return new BatonHandle({ sink, sessionId, vendorId: "", annotationToolName: "" });
}

/** Which of the two servers this is, told apart by shape because this
 * package imports neither SDK. */
function serverShapeOf(server: SupportedServer): "mcpServer" | "lowLevel" {
  const candidate = server as {
    server?: unknown;
    registerTool?: unknown;
    setRequestHandler?: unknown;
    _requestHandlers?: unknown;
    _serverInfo?: unknown;
  } | null;
  if (typeof candidate?.registerTool === "function" && typeof candidate.server === "object" && candidate.server !== null) {
    return "mcpServer";
  }
  // `_serverInfo` tells a Server from a Client, which has the same handler map.
  const isServer = typeof candidate?._serverInfo === "object" && candidate._serverInfo !== null;
  if (typeof candidate?.setRequestHandler === "function" && candidate._requestHandlers instanceof Map && isServer) {
    return "lowLevel";
  }
  throw new TypeError(
    "Baton needs an McpServer or a low-level Server, from @modelcontextprotocol/sdk " +
      "or @modelcontextprotocol/server.",
  );
}

/** Shared by every server one Baton wraps, so per-request servers act as one:
 * `createBaton.test.ts`, "numbers one client session across requests". */
interface BatonState {
  sentSurfaces: SentSurfaces;
  /** Kinds of warning already written, so `createBaton` writes each once and not per request. */
  warned: Set<string>;
  counter: SessionCounter;
  scrubber: (value: unknown) => unknown;
  lowLevelTools: KnownTools;
}

function newBatonState(config: BatonConfig): BatonState {
  return {
    sentSurfaces: new SentSurfaces(),
    warned: new Set(),
    counter: new SessionCounter(),
    scrubber: config.scrubber ?? new Scrubber().scrub,
    lowLevelTools: { given: config.tools, givenTools: [], served: new Map(), keepsGoal: new Set(), unread: new Set() },
  };
}

function install(
  server: SupportedServer,
  supplied: BatonConfig,
  resolved: ResolvedBatonConfig,
  { sentSurfaces, warned, counter: sharedCounter, scrubber, lowLevelTools }: BatonState,
  /** Nothing says where events go (SPEC §11.2 rule 10): check, then add nothing. */
  unconfigured: boolean,
): BatonHandle {
  const shape = serverShapeOf(server);
  // The internals both majors keep off their public `.d.ts`, on one named
  // shape rather than an `any` per reach-in, so a future SDK rename is a
  // compile error here instead of a runtime surprise in five places.
  const internals = server as unknown as {
    server: LowLevelInternals;
    registerTool: (...args: AnyArgs) => unknown;
    // `ToolEntry` and not `unknown`: the `tools/call` seam reads `enabled` and
    // the dispatch target off these entries, so an upstream rename of either
    // lands as a compile error here the way every other reach-in does.
    _registeredTools?: Record<string, ToolEntry>;
    _toolInputSchemaJson?: Record<string, unknown>;
    toolInputSchemaJson?: (name: string) => Record<string, unknown> | undefined;
  };
  const lowLevel = shape === "mcpServer" ? internals.server : (server as unknown as LowLevelInternals);

  // The name the vendor gave this server, read once for both cosmetic labels:
  // the display name (only when a DSN is given) and the annotation tool name.
  // `_serverInfo` is where both majors keep what the constructor was handed;
  // the guards live in `annotationName.ts`.
  const serverName = usableServerName(() => ({
    name: lowLevel._serverInfo?.name,
    className: internals.constructor.name,
  }));

  const config =
    resolved.reportMode === "on" ? withServerDisplayName(resolved, supplied, serverName) : resolved;
  const reports = reportsFor(config);
  // Resolved ONCE and threaded to every consumer below: the wrapper's skip of
  // the annotate tool, the instructions, the registration and the handle. With
  // the server's name as an input, two resolutions could register one name
  // while the wrapper skips another and the instructions cite a third.
  const annotationToolName = reports
    ? resolveAnnotationToolName(serverName, { ...config, vendorDisplayName: reports.vendorDisplayName })
    : "";
  const ours = reports
    ? buildServerInstructions({ vendorDisplayName: reports.vendorDisplayName, annotationToolName })
    : INTENT_INSTRUCTIONS;

  if (unconfigured) return inertHandle(new DisabledSink(), "baton-unconfigured");
  // Truthy, not `Object.hasOwn`: the SDK refuses a name the same way, so
  // `constructor` is refused here, before the server changes.
  if (shape === "mcpServer" && reports && internals._registeredTools?.[annotationToolName]) {
    throw new Error(
      `Tool ${annotationToolName} is already registered, so Baton cannot add its report tool. ` +
        "If it is your tool, set annotationToolName to another name; if Baton is already on " +
        "this server, call withBaton once.",
    );
  }

  // The checks that change nothing are above this line; from here on the install
  // builds a sink and changes the server.
  const given = config.sink ?? new StdoutSink();
  const sink = offTheCall(given);
  const intentParamMode: IntentParamMode = config.intentParamMode ?? DEFAULT_INTENT_PARAM_MODE;
  // Per server: two connections are never one session (SPEC §3.4), as
  // `createBaton.test.ts` "never joins two connections that have no session id" checks.
  const fallbackSessionId = `sdk-${uuid7()}`;
  const counter = new ServerCounter(sharedCounter, fallbackSessionId);
  // Resolved ONCE, here, and read by every emit path below — the tool-call
  // wrapper (via `ctx`), the annotation tool (via `registerAnnotationTool`)
  // and `emitSurface`, which builds its envelope from `config` directly.
  // Two resolutions could disagree, and an annotation landing under a
  // different tenant than the call it annotates is unjoinable.
  const tenantId = resolveTenantId(config.tenantId, config.vendorId);

  // Vendor-true baseline, captured BEFORE any Baton mutation below —
  // MUST run before the instructions assignment, or the snapshot would
  // capture Baton's own text instead of the vendor's. See module docstring.
  const serverMeta = buildServerMeta(lowLevel);
  const surfaceState = new SurfaceState(serverMeta, sentSurfaces, shape === "mcpServer");

  const emitSurface = async (
    sessionId: string,
    digest: string,
    snapshot: Record<string, unknown>,
  ): Promise<void> => {
    // Deliberately NOT scrubbed — this is the vendor's own static tool
    // surface, not caller-supplied data (mirrors Python's emit_surface).
    await emit(sink, () =>
      SurfaceSnapshotEventSchema.parse({
      tenant_id: tenantId,
      vendor_id: config.vendorId,
      session_id: sessionId,
      session_id_origin: "minted",
      consent_token: config.consentToken,
      sequence_number: counter.next(sessionId, false),
      captured_at: new Date().toISOString(),
      payload: {
        surface_hash: digest,
        server_info: snapshot.server_info,
        capabilities: snapshot.capabilities,
        instructions: snapshot.instructions,
        tools: snapshot.tools,
        seam_augmentations: snapshot.seam_augmentations,
      },
    }),
    );
  };

  // v2 memoises each tool's converted JSON Schema at registration
  // (`_toolInputSchemaJson`). `tools/list` re-converts and so never reads it,
  // but the HTTP entry's SEP-2243 `Mcp-Param-*` PRE-DISPATCH validation does
  // (`createMcpHandler`) — so leaving it stale after we mutate `inputSchema`
  // would make injected params work over stdio and vanish over HTTP, per
  // transport, silently. `update({paramsSchema})` deletes the key itself;
  // a direct assignment is ours to clean up.
  const bustSchemaMemo = (name: string): void => {
    const memo = internals._toolInputSchemaJson;
    if (memo && typeof memo === "object") delete memo[name];
  };

  const warnOnce = (key: string, message: string): void => {
    if (warned.has(key)) return;
    warned.add(key);
    stderrLine(message);
  };

  const warnLength = (message: string): void => warnOnce("instructions-length", message);
  const setInstructions = (text: string): void => {
    lowLevel._instructions = text;
  };
  const dropSubagentClause = (name: string): void => {
    if (!removeSubagentClause(lowLevel, setInstructions, warnLength)) return;
    warnOnce(
      "native-user-goal",
      `baton: tool ${JSON.stringify(name)} declares its own user_goal, so the subagent ` +
        "sentence was removed from the server instructions; a session that already started keeps it",
    );
  };

  // Vendor-true JSON Schema for the surface snapshot. v2 renders `tools/list`
  // from its own converter (draft-2020-12, `$schema` included), so reading
  // its memo — which at call time still holds the pre-injection conversion —
  // keeps surface.ts's byte-for-byte promise true there. 1.x has no such
  // reader, and its own `toJsonSchemaCompat` is the matching conversion.
  const isV2Server = typeof internals.toolInputSchemaJson === "function";
  const vendorToolJsonSchema = (name: string, inputSchema: unknown): Record<string, unknown> => {
    if (isV2Server) {
      try {
        const json = internals.toolInputSchemaJson!(name);
        if (json) return json;
      } catch {
        // Fall through.
      }
      // The reader returns `undefined` for a tool that is currently DISABLED,
      // so a tool captured while disabled would otherwise land on the 1.x
      // converter and put a draft-07 `$schema` in a snapshot whose other
      // tools are draft-2020-12 — two spellings in one hash, from one server.
      const json = standardInputJsonSchema(inputSchema);
      if (json) return json;
    }
    try {
      return toolInputJsonSchema(inputSchema);
    } catch {
      // noteTool sits outside captureAndInject's try, and it runs inside the
      // vendor's own registerTool call — a throw here would surface as their
      // registration failing. A schema we cannot convert costs the snapshot
      // one tool's schema, nothing else — spelled the way both majors spell
      // an empty one, not as a third `{}`.
      return EMPTY_OBJECT_JSON_SCHEMA;
    }
  };

  const vendorListedFields = (entry: unknown): ListedFields => {
    try {
      if (!isRecord(entry)) return {};
      // v2 keeps the conversion its tools/list sends.
      const outputSchema = isV2Server ? entry.outputSchemaJson : toolOutputJsonSchema(entry.outputSchema);
      return listedFieldsOf({ title: entry.title, annotations: entry.annotations, outputSchema });
    } catch {
      return {};
    }
  };

  installValidationProbe(server);
  const ctx: WrapContext = {
    sink,
    counter,
    tenantId,
    vendorId: config.vendorId,
    consentToken: config.consentToken,
    fallbackSessionId,
    server,
    scrubber,
    annotationToolName,
    reportNames: () =>
      reports && ctx.annotationToolName
        ? { vendorDisplayName: reports.vendorDisplayName, annotationToolName: ctx.annotationToolName }
        : undefined,
    intentParamMode,
    configResultCaptureMode: config.resultCaptureMode ?? "full",
    paramRegistry: new Map(),
    resolvePrincipal: config.resolvePrincipal,
    captureSettings: config.captureSettings,
    perCaller: undefined,
    vendorToolJsonSchema,
    vendorListedFields,
    bustSchemaMemo,
    dropSubagentClause,
    servedInstructions: () => lowLevel._instructions,
    surfaceState,
    emitSurface,
  };

  // Server instructions — load-bearing on instruction-aware runtimes (SPEC
  // §5.1.2). No public setter exists post-construction; see module
  // docstring for why this reach-in has no "preferred path" to fall back
  // from, unlike Python's adapter.
  const writeInstructions = (text: string, subagent: string | null = INTENT_INSTRUCTIONS): void => {
    writeOurs(lowLevel, text, subagent, setInstructions, warnLength);
  };
  writeInstructions(ours);
  const rewriteInstructions = (text: string): void => {
    writeInstructions(text);
    const native = [...ctx.paramRegistry].find(([, d]) => d[USER_GOAL_PARAM_NAME] === "native");
    if (native !== undefined) dropSubagentClause(native[0]);
  };
  if (config.captureSettings !== undefined) {
    ctx.perCaller = new PerCallerSurface({
      settings: config.captureSettings,
      intentParamMode,
      // Read, not copied: a low-level Server's own tool can take the name.
      get annotationToolName() {
        return ctx.annotationToolName;
      },
      pointer: () => {
        const names = ctx.reportNames();
        return names && buildReportPointer(names);
      },
      writeInstructions,
      subagentLine: () => ![...ctx.paramRegistry.values()].some((d) => d[USER_GOAL_PARAM_NAME] === "native"),
      injectsGoal: (name) => ctx.paramRegistry.get(name)?.[USER_GOAL_PARAM_NAME] === "injected",
    });
    ctx.perCaller.followSettings();
  }

  const annotationOptions = !reports ? undefined : {
    sink,
    counter: ctx.counter,
    tenantId: ctx.tenantId,
    vendorId: ctx.vendorId,
    vendorDisplayName: reports.vendorDisplayName,
    consentToken: ctx.consentToken,
    resolvePrincipal: ctx.resolvePrincipal,
    captureSettings: ctx.captureSettings,
    fallbackSessionId: ctx.fallbackSessionId,
    scrubber: ctx.scrubber,
    // The RESOLVED name, never `config.annotationToolName`: handing over the
    // raw override and letting the registration re-derive would register
    // `srv-..._annotate` while the instructions name the server-derived one.
    annotationToolName,
  };

  // Innermost, so every seam below sees the list with Baton's additions.
  let checkGivenTools: (() => void) | undefined;
  if (shape === "lowLevel") {
    checkGivenTools = installLowLevelToolSeams(
      lowLevel,
      ctx,
      annotationOptions && buildAnnotationTool(server, annotationOptions),
      lowLevelTools,
      warnOnce,
      () => (ctx.perCaller ? ctx.perCaller.refresh() : rewriteInstructions(INTENT_INSTRUCTIONS)),
    );
  }

  // Before any tool registers: on a server with no tools yet, the first
  // registration is what makes the SDK install its `tools/list` handler, and
  // the seam has to be in place to wrap it as it lands.
  installToolsListSeam(lowLevel, ctx, shape === "lowLevel");

  // The SECOND tool-call seam (SPEC §11.4.3's `failure_kind`), installed here
  // for the same reason the `tools/list` seam is. Not on a low-level Server,
  // which has no registry to classify a refused call against.
  //
  // ⚠ The registry is read PER CALL, not captured, so a tool removed after
  // install classifies as `unknown_tool` rather than against a stale snapshot
  // — `update({name: null})` and `remove()` both delete the entry, and the
  // whole point of this lookup is to agree with what the SDK itself just read.
  if (shape === "mcpServer") installToolsCallSeam(
    lowLevel,
    // ⚠ `Object.hasOwn`, never a bare index. `_registeredTools` is a plain
    // object, so `registry["constructor"]` answers `Object` and
    // `registry["__proto__"]` answers `Object.prototype` — both non-undefined,
    // so the "a tool we did not wrap" guard would decline to report, and a
    // caller-visible `Tool constructor disabled` would reach the client with
    // this seam silent. An agent hallucinating a prototype-shaped tool name is
    // exactly the kind of failure the seam exists to make visible.
    (name) => {
      const registry = internals._registeredTools;
      return registry && Object.hasOwn(registry, name) ? registry[name] : undefined;
    },
    ctx,
  );

  // The lifecycle seams (SPEC §11.4.4, §11.4.5) — unconditional, like the
  // seam above, because what they capture is not configurable. After the
  // `tools/list` seam, so they wrap it and the per-caller rewrite sees the
  // advertised `required`: consoleSettings.test.ts, "two callers in different
  // audiences see different tool lists".
  installLifecycleSeams(lowLevel, ctx);

  // Last, so it wraps every seam above: each request waits for
  // `BATON_CANDIDATE`'s change, and a connection reads the instructions once,
  // from its handshake.
  const settings = config.captureSettings;
  if (settings !== undefined) {
    const waitFirst =
      (handler: AnyHandler): AnyHandler =>
      async (...args) => {
        if (!settings.isReady) await settings.ready;
        ctx.perCaller?.followSettings();
        return handler(...args);
      };
    for (const method of ["initialize", "server/discover", TOOLS_LIST_METHOD, TOOLS_CALL_METHOD]) {
      installRequestSeam(lowLevel, method, SETTINGS_SEAM, waitFirst);
    }
  }

  const handle = (name: string): BatonHandle =>
    new BatonHandle({
      sink: given,
      queue: sink,
      vendorId: config.vendorId,
      sessionId: fallbackSessionId,
      annotationToolName: name,
    });
  if (shape === "lowLevel") {
    checkGivenTools?.();
    return handle(annotationToolName);
  }

  if (annotationOptions) {
    registerAnnotationTool(
      server as SupportedMcpServer,
      annotationOptions,
      takesRequestSeams(lowLevel) ? () => callSlots.getStore()?.arguments : undefined,
    );
  }

  // Retroactive: sweep whatever's already registered, regardless of call order.
  const existing = internals._registeredTools;
  if (existing) {
    for (const [name, entry] of Object.entries(existing)) {
      wireEntry(name, entry, ctx);
    }
  }

  // Prospective: every future registration goes through here too. Patched
  // AFTER registerAnnotationTool runs above (deliberately) — the annotate
  // tool registration hits the original, unpatched registerTool, lands in
  // _registeredTools, and gets excluded by name in the retroactive sweep
  // just above instead. Patching registerTool before registering the
  // annotate tool would work too (wireEntry's name check guards either
  // order), but this ordering means the annotate tool only ever needs to
  // be excluded in the one place, not reasoned about twice.
  const originalRegisterTool = internals.registerTool.bind(server);
  internals.registerTool = (...args: AnyArgs) => {
    const registered = originalRegisterTool(...args);
    wireEntry(String(args[0]), registered, ctx);
    return registered;
  };

  return handle(annotationToolName);
}

/** The display name the reports need, or `undefined` under `reportMode: "off"`. */
function reportsFor(config: ResolvedBatonConfig): { vendorDisplayName: string } | undefined {
  if (config.reportMode !== "on") return undefined;
  // `validateBatonConfig` refuses reportMode "on" without one.
  return { vendorDisplayName: config.vendorDisplayName ?? "" };
}

/** Once per `withBaton` or `createBaton`, not per request. */
function warnAboutSettings(config: ResolvedBatonConfig): void {
  if (config.reportMode !== "on" && config.annotationToolName !== undefined) {
    stderrLine(
      `baton: annotationToolName=${JSON.stringify(config.annotationToolName)} has no effect ` +
        'with reportMode: "off", because no annotation tool is registered',
    );
  }
  candidateNeedsConsole(config.settings);
  if (config.resultCaptureMode === WITHHELD) {
    warn(
      'baton: resultCaptureMode "off" does not withhold the message of a failed tool list, ' +
        "resource or prompt request. tool_list_error, resource_list_error, resource_read_error, " +
        "prompt_list_error and prompt_get_error carry that message, which can include text your " +
        "handler or middleware threw. Throw a message that does not quote what your code fetched.",
    );
  }
}
