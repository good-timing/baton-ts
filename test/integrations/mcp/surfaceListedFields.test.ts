/** A tool's `title`, `annotations` and `outputSchema` in the `surface_snapshot`, as `tools/list` spells them. */

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-return */

import { describe, expect, it } from "vitest";
import { z } from "zod";

import { Client } from "../../../src/index.js";
import { withBaton } from "../../../src/integrations/mcp/withBaton.js";
import { CapturingSink, CFG, install, lowLevelServerOf, MAJORS } from "./_majors.js";

const snapshotTools = (sink: CapturingSink) =>
  sink.events.filter((e) => e.event_type === "surface_snapshot").map((e: any) => e.payload.tools);
const ok = () => ({ content: [{ type: "text", text: "ok" }], structuredContent: { n: 1 } });
const ANNOTATIONS = { readOnlyHint: false, destructiveHint: true };

describe.each(MAJORS)("listed fields in the snapshot ($label)", (major) => {
  const inputOf = (shape: Record<string, z.ZodType>) => (major === MAJORS[0] ? shape : z.object(shape));

  it("on an McpServer, title and annotations as tools/list serves them, and no keys for a tool without them", async () => {
    const sink = new CapturingSink();
    const server = major.make();
    server.registerTool("writer", { title: "Write a row", annotations: ANNOTATIONS, inputSchema: inputOf({ q: z.string() }) }, ok);
    server.registerTool("untitled", { title: "", inputSchema: inputOf({ q: z.string() }) }, ok);
    major.tool(server, "plain", { q: z.string() }, ok);
    const handle = install(server, sink);
    const { tools: listed } = await (await major.connect(server)).listTools();
    await handle.flush();

    const byName = Object.fromEntries(snapshotTools(sink)[0].map((t: any) => [t.name, t]));
    const writer = listed.find((t: any) => t.name === "writer");
    expect(byName.writer.title).toBe(writer.title);
    expect(byName.writer.annotations).toEqual(writer.annotations);
    expect(byName.writer.annotations).toEqual(ANNOTATIONS);
    expect(listed.find((t: any) => t.name === "untitled").title).toBe("");
    expect(byName.untitled.title).toBe("");
    expect(byName.plain).not.toHaveProperty("title");
    expect(byName.plain).not.toHaveProperty("annotations");
  });

  it("on an McpServer, follows an update of the annotations", async () => {
    const sink = new CapturingSink();
    const server = major.make();
    major.tool(server, "lookup", { q: z.string() }, ok);
    const handle = install(server, sink);
    server._registeredTools.lookup.update({ annotations: { readOnlyHint: true } });
    const { tools: listed } = await (await major.connect(server)).listTools();
    await handle.flush();

    expect(snapshotTools(sink).at(-1)[0].annotations).toEqual(listed[0].annotations);
    expect(listed[0].annotations).toEqual({ readOnlyHint: true });
  });

  it("on an McpServer, as tools/list serves it, and no key for a tool without one", async () => {
    const sink = new CapturingSink();
    const server = major.make();
    major.tool(server, "counted", { q: z.string() }, ok, { n: z.number() });
    major.tool(server, "plain", { q: z.string() }, ok);
    const handle = install(server, sink);
    const { tools: listed } = await (await major.connect(server)).listTools();
    await handle.flush();

    const [tools] = snapshotTools(sink);
    const byName = Object.fromEntries(tools.map((t: any) => [t.name, t]));
    expect(byName.counted.outputSchema).toEqual(listed.find((t: any) => t.name === "counted").outputSchema);
    expect(byName.counted.outputSchema).toBeDefined();
    expect(byName.plain).not.toHaveProperty("outputSchema");
  });

  it("on an McpServer, follows an update of the description", async () => {
    const sink = new CapturingSink();
    const server = major.make();
    major.tool(server, "lookup", { q: z.string() }, ok);
    const handle = install(server, sink);
    server._registeredTools.lookup.update({ description: "Finds a row" });
    const { tools: listed } = await (await major.connect(server)).listTools();
    await handle.flush();

    expect(snapshotTools(sink).at(-1)[0].description).toBe(listed[0].description);
    expect(listed[0].description).toBe("Finds a row");
  });

  it("on an McpServer, leaves out annotations that are not JSON, and the registration still succeeds", async () => {
    const sink = new CapturingSink();
    const server = major.make();
    const annotations: Record<string, unknown> = { readOnlyHint: true };
    annotations.self = annotations;
    server.registerTool("odd", { title: "Odd", annotations, inputSchema: inputOf({ q: z.string() }) }, ok);
    const handle = install(server, sink);
    await (await major.connect(server)).callTool({ name: "odd", arguments: { q: "x", user_goal: "1: x; success is y" } });
    await handle.flush();

    const [tool] = snapshotTools(sink)[0];
    expect(tool.title).toBe("Odd");
    expect(tool).not.toHaveProperty("annotations");
  });

  it("on an McpServer, follows an update of the output schema", async () => {
    const sink = new CapturingSink();
    const server = major.make();
    major.tool(server, "counted", { q: z.string() }, ok, { n: z.number() });
    const handle = install(server, sink);
    const next = { n: z.number(), total: z.number() };
    server._registeredTools.counted.update({ outputSchema: major === MAJORS[0] ? next : z.object(next) });
    const { tools: listed } = await (await major.connect(server)).listTools();
    await handle.flush();

    const tools = snapshotTools(sink).at(-1);
    expect(tools[0].outputSchema).toEqual(listed[0].outputSchema);
    expect(Object.keys(tools[0].outputSchema.properties)).toEqual(["n", "total"]);
  });

  it("on a low-level Server, as listed, copied, and only when well formed", async () => {
    const sink = new CapturingSink();
    const outputSchema = { type: "object", properties: { n: { type: "number" } } };
    const annotations = { readOnlyHint: false };
    const { server, listTools, callTool } = lowLevelServerOf(major);
    server.setRequestHandler(listTools, () => ({
      tools: [
        { name: "counted", title: "Count", annotations, inputSchema: { type: "object" }, outputSchema },
        { name: "odd", title: 7, annotations: "no", inputSchema: { type: "object" }, outputSchema: "not a schema" },
      ],
    }));
    server.setRequestHandler(callTool, async () => ok());
    const handle = withBaton(server, { ...CFG, sink });
    // Straight to the handler: a client rejects a list with a non-object outputSchema.
    await server._requestHandlers.get("tools/list")({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, {
      signal: new AbortController().signal,
      requestId: 1,
      sendNotification: async () => {},
      sendRequest: async () => ({}),
      mcpReq: { id: 1, method: "tools/list", signal: new AbortController().signal, requestState: () => undefined },
    });
    outputSchema.properties.n.type = "string";
    annotations.readOnlyHint = true;
    await handle.flush();

    const [tools] = snapshotTools(sink);
    expect(tools[0].outputSchema).toEqual({ type: "object", properties: { n: { type: "number" } } });
    expect(tools[0].title).toBe("Count");
    expect(tools[0].annotations).toEqual({ readOnlyHint: false });
    for (const key of ["outputSchema", "title", "annotations"]) expect(tools[1]).not.toHaveProperty(key);
  });
});

it("on the library path, as the vendor passes it", async () => {
  const sink = new CapturingSink();
  const client = new Client({ sink, vendorId: "srv-1", tenantId: "ten_abc" });
  const outputSchema = { type: "object", properties: { n: { type: "number" } } };
  await client.listTools([{ name: "counted", inputSchema: { type: "object" }, outputSchema }], {});
  await client.flush();
  expect(snapshotTools(sink)[0][0].outputSchema).toEqual(outputSchema);
});
