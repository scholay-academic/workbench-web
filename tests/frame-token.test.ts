/**
 * The frame and the engine link together when the door refuses the token kept and a host gives a fresh one behind the
 * token form (docs/embedding.md, "The token"): the frame must give way to the app once the connection opens. The
 * engine is the panel's own `Engine` over the protocol's real client; only the WebSocket under it is a fake that
 * refuses every token but the current one. scripts/check-embedding.mjs checks the same against a real engine in
 * Chromium.
 */
import "./support/dom.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { EngineConnection } from "@scholay-workbench/protocol";
import { Engine } from "../src/client/engine.ts";
import { askHostOnRefusal } from "../src/client/embed.ts";
import { Frame } from "../src/shell/frame.ts";
import { settle, tick } from "./support/dom.ts";

function fakeDoor(current: { token: string }) {
  const tried: string[] = [];
  const connect = async (_url: string, o: { token: string; name?: string }) => {
    tried.push(o.token);
    if (o.token !== current.token) throw new Error("refused");
    let recv: (t: string) => void = () => undefined;
    const answer = (m: any) => {
      if (m.id === undefined) return;
      const result = m.method === "initialize" ? { engine: { version: "test" }, host: [], connection: "c-1" } : m.method === "projects.list" || m.method === "projects.cards" ? [] : null;
      recv(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
    };
    const transport = { send: (text: string) => queueMicrotask(() => answer(JSON.parse(text))), onMessage: (l: (t: string) => void) => void (recv = l), onClose: () => undefined, close: () => undefined };
    const client = new EngineConnection(transport);
    const init = await client.initialize({ name: o.name ?? "panel" });
    return { client, engine: init.engine, connection: init.connection };
  };
  return { tried, connect, probe: async (_a: unknown, token: string) => (token === current.token ? ("up" as const) : ("token" as const)) };
}

test("a host's fresh token given behind the token form: the frame draws the app again once the connection opens", async () => {
  const current = { token: "after-restart" };
  const door = fakeDoor(current);
  const kept = { v: "before-restart" as string | null };
  const tokens = { get: () => kept.v, set: (t: string) => void (kept.v = t), clear: () => void (kept.v = null) };
  const root = document.createElement("div");
  document.body.append(root);
  const engine = new Engine({ address: { rpc: "ws://127.0.0.1:1/rpc", http: "http://127.0.0.1:1/" }, tokens, host: {}, delays: [1], connect: door.connect as any, probe: door.probe as any });
  let asked = 0;
  // Slow enough that the form is drawn before the host answers, as with a host that asks its main process.
  askHostOnRefusal(engine, tokens.get(), async () => (asked++, await tick(5), current.token));
  new Frame(root, engine);
  engine.start();
  for (let i = 0; i < 50 && engine.state !== "open"; i++) await tick(2);
  await settle();
  assert.equal(engine.state, "open");
  assert.deepEqual(door.tried, ["before-restart", "after-restart"]);
  assert.equal(asked, 1);
  assert.ok(!root.querySelector(".scholay-token"), "the token form gave way");
  assert.ok(root.querySelector(".scholay-app-side"), "the sidebar is drawn");
  assert.ok(root.querySelector(".scholay-app-page"), "the page area is drawn");
  assert.ok(root.querySelector(".scholay-nav-head"), "the sidebar's project head is drawn");
  engine.stop();
  root.remove();
});

test("a token the host gives again after it was refused leaves the token form, with its error", async () => {
  const current = { token: "fresh" };
  const door = fakeDoor(current);
  const kept = { v: "stale" as string | null };
  const tokens = { get: () => kept.v, set: (t: string) => void (kept.v = t), clear: () => void (kept.v = null) };
  const root = document.createElement("div");
  document.body.append(root);
  const engine = new Engine({ address: { rpc: "ws://127.0.0.1:1/rpc", http: "http://127.0.0.1:1/" }, tokens, host: {}, delays: [1], connect: door.connect as any, probe: door.probe as any });
  askHostOnRefusal(engine, tokens.get(), async () => "stale");
  new Frame(root, engine);
  engine.start();
  await tick(20);
  await settle();
  assert.equal(engine.state, "needs-token");
  assert.ok(root.querySelector(".scholay-token"));
  assert.ok(root.querySelector(".scholay-token .scholay-error"));
  engine.stop();
  root.remove();
});
