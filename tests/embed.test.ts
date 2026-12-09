/**
 * The host interface (docs/embedding.md): which function answers each host request, and that a host's function is
 * told which request of the engine it answers. The last tests go through the protocol's own `connectWebSocket` and
 * client over a fake WebSocket, so the dispatch the request tap relies on is the protocol's real one.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { HostHandlers } from "@scholay-workbench/protocol";
import { connectWebSocket } from "@scholay-workbench/protocol/websocket";
import { hostNames, pageHost, RequestTap, selectHost, type HostRequest } from "../src/client/embed.ts";

function browserFake() {
  const handlers: HostHandlers = {};
  for (const n of hostNames) handlers[n] = () => `browser:${n}`;
  return handlers;
}

test("without window.scholayHost every host function is the browser's, and no token function", () => {
  const c = selectHost({ host: pageHost({}), browser: browserFake(), tap: new RequestTap(), connection: () => "" });
  assert.deepEqual(Object.keys(c.handlers).sort(), [...hostNames].sort());
  for (const n of hostNames) assert.equal(c.from[n], "browser");
  assert.equal(c.token, null);
});

test("a host's functions replace the browser's one by one; a member that is not a function is ignored", async () => {
  const seen: [string, unknown, HostRequest][] = [];
  const host = {
    pickFiles: (p: unknown, r: HostRequest) => (seen.push(["pickFiles", p, r]), ["/a.pdf"]),
    reveal: (p: unknown, r: HostRequest) => (seen.push(["reveal", p, r]), true),
    open: "not a function",
    confirm: null,
  };
  const c = selectHost({ host: pageHost({ scholayHost: host }), browser: browserFake(), tap: new RequestTap(), connection: () => "c-9" });
  assert.deepEqual(c.from, { pickFiles: "host", pickSavePath: "browser", confirm: "browser", open: "browser", reveal: "host", openVault: "browser" });
  assert.deepEqual(await c.handlers.pickFiles({ multiple: true }), ["/a.pdf"]);
  assert.equal(await c.handlers.open({ path: "/x" }), "browser:open");
  // Called outside the engine's dispatch: no request id, but the name and the connection.
  assert.deepEqual(seen, [["pickFiles", { multiple: true }, { id: null, name: "pickFiles", connection: "c-9" }]]);
});

test("pageHost takes only an object", () => {
  assert.equal(pageHost({ scholayHost: "x" }), null);
  assert.equal(pageHost({ scholayHost: 1 }), null);
  assert.equal(pageHost(undefined), null);
  const h = {};
  assert.equal(pageHost({ scholayHost: h }), h);
});

test("the host's session token: trimmed; empty, not a string or a throw is none", async () => {
  const of = (sessionToken: unknown) => selectHost({ host: { sessionToken } as any, browser: {}, tap: new RequestTap(), connection: () => "" }).token;
  assert.equal(await of(() => "  abc \n")!(), "abc");
  assert.equal(await of(async () => "def")!(), "def");
  assert.equal(await of(() => "")!(), null);
  assert.equal(await of(() => 42)!(), null);
  assert.equal(
    await of(() => {
      throw new Error("no");
    })!(),
    null,
  );
  assert.equal(of("token in a field"), null);
});

test("the tap names a host request only while it is dispatched, and only to a function of that name", () => {
  const tap = new RequestTap();
  let during: unknown = "unset";
  tap.pass(JSON.stringify({ jsonrpc: "2.0", id: 5, method: "host/confirm", params: {} }), () => (during = tap.current));
  assert.deepEqual(during, { id: 5, name: "confirm" });
  assert.equal(tap.current, null);
  tap.pass(JSON.stringify({ jsonrpc: "2.0", method: "event", params: { type: "host/x" } }), () => (during = tap.current));
  assert.equal(during, null, "an event is not a host request");
  tap.pass("{not json host/", () => (during = tap.current));
  assert.equal(during, null);
  // A handler of another name is not told this request's id.
  const got: HostRequest[] = [];
  const c = selectHost({ host: { reveal: (_p: unknown, r: HostRequest) => void got.push(r) }, browser: {}, tap, connection: () => "c" });
  tap.pass(JSON.stringify({ jsonrpc: "2.0", id: 6, method: "host/confirm", params: {} }), () => void c.handlers.reveal({}));
  assert.deepEqual(got, [{ id: null, name: "reveal", connection: "c" }]);
});

/** A WebSocket whose other end is a test's engine: it opens, answers initialize, and lets the test send. */
function fakeSocketClass(onSent: (m: any, push: (m: unknown) => void) => void) {
  const sockets: any[] = [];
  class FakeSocket {
    readyState = 0;
    protocol = "scholay-rpc";
    private listeners = new Map<string, ((e: any) => void)[]>();
    constructor(
      public url: string,
      public protocols?: string | string[],
    ) {
      sockets.push(this);
      queueMicrotask(() => {
        this.readyState = 1;
        this.emit("open", {});
      });
    }
    addEventListener(type: string, l: (e: any) => void) {
      this.listeners.set(type, [...(this.listeners.get(type) ?? []), l]);
    }
    emit(type: string, e: any) {
      for (const l of this.listeners.get(type) ?? []) l(e);
    }
    push(m: unknown) {
      this.emit("message", { data: JSON.stringify(m) });
    }
    send(text: string) {
      const m = JSON.parse(text);
      queueMicrotask(() => onSent(m, (r) => this.push(r)));
    }
    close() {
      this.readyState = 3;
      this.emit("close", {});
    }
  }
  return { FakeSocket, sockets };
}

test("through the protocol's client, a host's function is told the engine's request id, name and connection", async () => {
  const answers: any[] = [];
  const { FakeSocket, sockets } = fakeSocketClass((m, push) => {
    if (m.method === "initialize") push({ jsonrpc: "2.0", id: m.id, result: { engine: {}, protocol: "1.0.0", host: m.params.host, connection: "conn-1" } });
    else if (!m.method) answers.push(m);
  });
  const tap = new RequestTap();
  let connection = "";
  const calls: [unknown, HostRequest][] = [];
  const chosen = selectHost({
    host: {
      reveal: (p: unknown, r: HostRequest) => (calls.push([p, r]), true),
      pickFiles: async (p: unknown, r: HostRequest) => (calls.push([p, r]), ["/x/a.pdf"]),
    },
    browser: browserFake(),
    tap,
    connection: () => connection,
  });
  const r = await connectWebSocket("ws://127.0.0.1:1/rpc", { token: "t", host: chosen.handlers, name: "panel", WebSocket: tap.webSocket(FakeSocket as any) });
  connection = r.connection;
  assert.equal(connection, "conn-1");
  assert.deepEqual(sockets[0].protocols, ["scholay-rpc", "scholay-token.t"], "the token travels as the subprotocol, as before");

  sockets[0].push({ jsonrpc: "2.0", id: "e-41", method: "host/reveal", params: { path: "/x/a.pdf" } });
  sockets[0].push({ jsonrpc: "2.0", id: 42, method: "host/pickFiles", params: { multiple: false } });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(calls, [
    [{ path: "/x/a.pdf" }, { id: "e-41", name: "reveal", connection: "conn-1" }],
    [{ multiple: false }, { id: 42, name: "pickFiles", connection: "conn-1" }],
  ]);
  assert.deepEqual(answers, [
    { jsonrpc: "2.0", id: "e-41", result: true },
    { jsonrpc: "2.0", id: 42, result: ["/x/a.pdf"] },
  ]);
  assert.equal(tap.current, null);
  r.client.close();
});

test("a refused token: the host is asked for a fresh one, given once, and the same token is not tried again", async () => {
  const { Engine } = await import("../src/client/engine.ts");
  const { askHostOnRefusal } = await import("../src/client/embed.ts");
  const { EngineConnection } = await import("@scholay-workbench/protocol");
  let current = "new-1";
  const tried: string[] = [];
  const value = { v: "old" as string | null };
  const tokens = { get: () => value.v, set: (t: string) => void (value.v = t), clear: () => void (value.v = null) };
  const engine = new Engine({
    address: { rpc: "ws://127.0.0.1:1/rpc", http: "http://127.0.0.1:1/" },
    tokens,
    host: {},
    delays: [1],
    connect: async (_url, o) => {
      tried.push(o.token);
      if (o.token !== current) throw new Error("refused");
      const transport = { send: (text: string) => queueMicrotask(() => { const m = JSON.parse(text); if (m.method === "initialize") recv(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { engine: {}, host: [], connection: "c" } })); }), onMessage: (l: (t: string) => void) => void (recv = l), onClose: () => undefined, close: () => undefined };
      let recv: (t: string) => void = () => undefined;
      const client = new EngineConnection(transport);
      const init = await client.initialize({ name: o.name });
      return { client, engine: init.engine, connection: init.connection };
    },
    probe: async (_a, token) => (token === current ? "up" : "token"),
  });
  let asked = 0;
  askHostOnRefusal(engine, tokens.get(), async () => (asked++, current));
  engine.start();
  for (let i = 0; i < 20 && engine.state !== "open"; i++) await new Promise((r) => setTimeout(r, 2));
  assert.equal(engine.state, "open");
  assert.deepEqual(tried, ["old", "new-1"]);
  assert.equal(asked, 1);

  // The host gives the same token again after it was refused: the form stays.
  const second = new Engine({ address: { rpc: "ws://x/rpc", http: "http://x/" }, tokens: { get: () => "same", set: () => undefined, clear: () => undefined }, host: {}, connect: async () => { throw new Error("refused"); }, probe: async () => "token" });
  let asked2 = 0;
  askHostOnRefusal(second, "same", async () => (asked2++, "same"));
  second.start();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(second.state, "needs-token");
  assert.equal(asked2, 1);
  engine.stop();
  second.stop();
});
