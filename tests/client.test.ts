import assert from "node:assert/strict";
import { test } from "node:test";
import { EngineConnection, type Transport } from "@scholay-workbench/protocol";
import { Engine, addressOfPage, sessionTokenStore, type Connector, type EngineState, type ProbeResult, type TokenStore } from "../src/client/engine.ts";

/** A transport whose other end is a test's engine: it sees what the client sends and answers with `reply`. */
function fakeTransport(engine: (m: any, reply: (m: unknown) => void) => void) {
  let onMessage: (text: string) => void = () => undefined;
  let onClose: () => void = () => undefined;
  const sent: any[] = [];
  const transport: Transport = {
    send: (text) => {
      const m = JSON.parse(text);
      sent.push(m);
      queueMicrotask(() => engine(m, (r) => onMessage(JSON.stringify(r))));
    },
    onMessage: (l) => (onMessage = l),
    onClose: (l) => (onClose = l),
    close: () => onClose(),
  };
  return { transport, sent, push: (m: unknown) => onMessage(JSON.stringify(m)), drop: () => onClose() };
}

function memoryTokens(token: string | null = "secret"): TokenStore & { value: string | null } {
  const s = { value: token, get: () => s.value, set: (t: string) => void (s.value = t), clear: () => void (s.value = null) };
  return s;
}

/** Timers a test runs by hand. */
function manualTimers() {
  const due: { fn: () => void; ms: number }[] = [];
  return {
    due,
    setTimer: (fn: () => void, ms: number) => {
      const h = { fn, ms };
      due.push(h);
      return h;
    },
    clearTimer: (h: unknown) => {
      const i = due.indexOf(h as any);
      if (i >= 0) due.splice(i, 1);
    },
    runNext: () => due.shift()?.fn(),
  };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

/** A connector over fake transports through the protocol's own client, so initialize and host requests are the real ones. */
function fakeDoor(o: { refuse?: () => boolean } = {}) {
  const doors: ReturnType<typeof fakeTransport>[] = [];
  const tokens: string[] = [];
  const connect: Connector = async (_url, { token, host, name }) => {
    tokens.push(token);
    if (o.refuse?.()) throw new Error("Could not open ws://x/rpc");
    const door = fakeTransport((m, reply) => {
      if (!("method" in m)) return; // an answer to a host request
      if (m.method === "initialize") reply({ jsonrpc: "2.0", id: m.id, result: { engine: { version: "0.1.0", name }, host: m.params.host, connection: `c${doors.length}`, key: `k${doors.length}` } });
      else if (m.method === "projects.list") reply({ jsonrpc: "2.0", id: m.id, result: [{ id: "p1", name: "One" }] });
      else reply({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: "There is no such project", data: { code: "not_found" } } });
    });
    doors.push(door);
    const client = new EngineConnection(door.transport, host);
    const init = await client.initialize({ name });
    return { client, engine: init.engine, connection: init.connection, key: init.key };
  };
  return { connect, doors, tokens };
}

test("connects with the stored token, calls by name and hears events", async () => {
  const door = fakeDoor();
  const engine = new Engine({ address: { rpc: "ws://x/rpc", http: "http://x/" }, tokens: memoryTokens(), host: {}, connect: door.connect, probe: async () => "up" });
  const states: EngineState[] = [];
  engine.onState((s) => states.push(s));
  const events: string[] = [];
  engine.onEvent((e) => events.push(e.type));
  engine.start();
  await tick();
  await tick();
  assert.equal(engine.state, "open");
  assert.deepEqual(states, ["connecting", "open"]);
  assert.equal(door.tokens[0], "secret");
  assert.equal(engine.info.version, "0.1.0");
  assert.equal(engine.connectionId, "c1");
  assert.equal(engine.connectionKey, "k1");
  assert.deepEqual(await engine.call("projects.list"), [{ id: "p1", name: "One" }]);
  await assert.rejects(engine.call("project.summary", { projectId: "nope" }), (e: any) => e.code === "not_found" && e.message === "There is no such project");
  door.doors[0].push({ jsonrpc: "2.0", method: "event", params: { type: "projects/changed" } });
  assert.deepEqual(events, ["projects/changed"]);
});

test("answers the engine's host requests with the handlers it was given", async () => {
  const door = fakeDoor();
  const asked: unknown[] = [];
  const engine = new Engine({
    address: { rpc: "ws://x/rpc", http: "http://x/" },
    tokens: memoryTokens(),
    host: { confirm: (p) => (asked.push(p), true) },
    connect: door.connect,
  });
  engine.start();
  await tick();
  await tick();
  const init = door.doors[0].sent.find((m) => m.method === "initialize");
  assert.deepEqual(init.params.host, ["confirm"]);
  door.doors[0].push({ jsonrpc: "2.0", id: 99, method: "host/confirm", params: { message: "Remove {name}?", vars: { name: "x" } } });
  await tick();
  assert.deepEqual(asked, [{ message: "Remove {name}?", vars: { name: "x" } }]);
  assert.deepEqual(door.doors[0].sent.find((m) => m.id === 99 && "result" in m), { jsonrpc: "2.0", id: 99, result: true });
  door.doors[0].push({ jsonrpc: "2.0", id: 100, method: "host/reveal", params: { path: "/x" } });
  await tick();
  assert.equal(door.doors[0].sent.find((m) => m.id === 100).error.code, -32601);
});

test("connects again after the connection drops, and keeps its listeners", async () => {
  const door = fakeDoor();
  const timers = manualTimers();
  const engine = new Engine({ address: { rpc: "ws://x/rpc", http: "http://x/" }, tokens: memoryTokens(), host: {}, connect: door.connect, probe: async () => "up", delays: [100, 200], ...timers });
  const opens: boolean[] = [];
  engine.onOpen((again) => opens.push(again));
  const events: string[] = [];
  engine.onEvent((e) => events.push(e.type));
  engine.start();
  await tick();
  await tick();
  const pending = engine.call("never.answered.by.this.fake");
  door.doors[0].drop();
  await assert.rejects(pending, (e: any) => e.code === "unavailable");
  assert.equal(engine.state, "down");
  await assert.rejects(engine.call("projects.list"), (e: any) => e.code === "unavailable");
  assert.equal(timers.due[0].ms, 100);
  timers.runNext();
  await tick();
  await tick();
  assert.equal(engine.state, "open");
  assert.deepEqual(opens, [false, true]);
  door.doors[1].push({ jsonrpc: "2.0", method: "event", params: { type: "engine/notice", message: "hello" } });
  assert.deepEqual(events, ["engine/notice"]);
});

test("waits longer after each failed attempt, and tries at once when asked", async () => {
  let refuse = true;
  const door = fakeDoor({ refuse: () => refuse });
  const timers = manualTimers();
  const engine = new Engine({ address: { rpc: "ws://x/rpc", http: "http://x/" }, tokens: memoryTokens(), host: {}, connect: door.connect, probe: async () => "down", delays: [100, 200], ...timers });
  engine.start();
  await tick();
  assert.equal(engine.state, "down");
  assert.equal(engine.lastError, "Could not open ws://x/rpc");
  timers.runNext();
  await tick();
  assert.equal(timers.due[0].ms, 200);
  timers.runNext();
  await tick();
  assert.equal(timers.due[0].ms, 200, "the last wait repeats");
  refuse = false;
  engine.retryNow();
  await tick();
  await tick();
  assert.equal(engine.state, "open");
  assert.equal(timers.due.length, 0);
});

test("asks for a token when there is none, or when the door refuses the one kept", async () => {
  const tokens = memoryTokens(null);
  let refuse = true;
  const door = fakeDoor({ refuse: () => refuse });
  const probed: [string, ProbeResult][] = [];
  const engine = new Engine({
    address: { rpc: "ws://x/rpc", http: "http://x/" },
    tokens,
    host: {},
    connect: door.connect,
    probe: async (_a, token) => {
      const r: ProbeResult = token === "fresh" ? "up" : "token";
      probed.push([token, r]);
      return r;
    },
  });
  engine.start();
  await tick();
  assert.equal(engine.state, "needs-token");
  assert.equal(door.tokens.length, 0, "nothing is tried without a token");
  engine.giveToken("  stale  ");
  await tick();
  await tick();
  assert.equal(engine.state, "needs-token");
  assert.deepEqual(probed, [["stale", "token"]]);
  assert.equal(tokens.value, null, "a refused token is not kept");
  refuse = false;
  engine.giveToken("fresh");
  await tick();
  await tick();
  assert.equal(engine.state, "open");
  assert.equal(tokens.value, "fresh");
});

test("stop ends the connection and tries no more", async () => {
  const door = fakeDoor();
  const timers = manualTimers();
  const engine = new Engine({ address: { rpc: "ws://x/rpc", http: "http://x/" }, tokens: memoryTokens(), host: {}, connect: door.connect, ...timers });
  engine.start();
  await tick();
  await tick();
  engine.stop();
  assert.equal(engine.state, "stopped");
  assert.equal(timers.due.length, 0);
  await assert.rejects(engine.call("projects.list"), (e: any) => e.code === "unavailable");
});

test("the token is kept in session storage under the door's key", () => {
  const kept = new Map<string, string>();
  const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  const s = sessionTokenStore(storage);
  assert.equal(s.get(), null);
  s.set("abc");
  assert.equal(kept.get("scholay.sessionToken"), "abc");
  assert.equal(s.get(), "abc");
  s.clear();
  assert.equal(s.get(), null);
});

test("the door's address is the page's own, never with a token in it", () => {
  assert.deepEqual(addressOfPage({ protocol: "http:", host: "127.0.0.1:41234" }), { rpc: "ws://127.0.0.1:41234/rpc", http: "http://127.0.0.1:41234/" });
  assert.deepEqual(addressOfPage({ protocol: "https:", host: "localhost:8443" }), { rpc: "wss://localhost:8443/rpc", http: "https://localhost:8443/" });
});
