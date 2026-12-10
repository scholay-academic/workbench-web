/**
 * The client against a real engine's served door: no fake. Runs when SCHOLAY_ENGINE names a built engine
 * (engine.mjs); skipped otherwise. Every engine it starts has a fresh data folder, projects folder and library
 * folder in the system's temporary folder, and is stopped at the end.
 *
 *   SCHOLAY_ENGINE=/path/to/engine.mjs npm test
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { Engine, httpProbe, type EngineState, type TokenStore } from "../src/client/engine.ts";

const enginePath = process.env.SCHOLAY_ENGINE;
const skip = !enginePath ? "SCHOLAY_ENGINE is not set" : false;

const started: ChildProcess[] = [];
after(() => {
  for (const p of started) if (p.exitCode === null) p.kill("SIGTERM");
});

async function freePort() {
  return new Promise<number>((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(port));
    });
  });
}

async function startEngine(dir: string, port: number) {
  const data = path.join(dir, "data");
  const child = spawn(process.execPath, ["--experimental-sqlite", "--no-warnings", enginePath!, data, "--serve", "--port", String(port)], {
    env: { ...process.env, SCHOLAY_PROJECTS_ROOT: path.join(dir, "projects"), SCHOLAY_LIBRARY_ROOT: path.join(dir, "library"), SCHOLAY_IDLE_MS: "600000" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  started.push(child);
  const lock = path.join(data, "serve.json");
  for (let i = 0; i < 100; i++) {
    if (fs.existsSync(lock)) {
      try {
        const s = JSON.parse(fs.readFileSync(lock, "utf8"));
        if (s.pid === child.pid) return { child, token: s.token as string };
      } catch {
        // Being written.
      }
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill();
  throw new Error("The engine did not open its served door");
}

async function stopEngine(child: ChildProcess) {
  if (child.exitCode !== null) return;
  const gone = new Promise((r) => child.once("exit", r));
  child.kill("SIGTERM");
  await gone;
}

function until(engine: Engine, state: EngineState, ms = 15_000) {
  if (engine.state === state) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Still ${engine.state}, not ${state}`)), ms);
    const off = engine.onState((s) => {
      if (s !== state) return;
      clearTimeout(timer);
      off();
      resolve();
    });
  });
}

test("the client works against a real engine's served door, and through its restart", { skip }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scholay-panel-"));
  const port = await freePort();
  const address = { rpc: `ws://127.0.0.1:${port}/rpc`, http: `http://127.0.0.1:${port}/` };
  let { child, token } = await startEngine(dir, port);
  let kept: string | null = "not the token";
  const tokens: TokenStore = { get: () => kept, set: (t) => void (kept = t), clear: () => void (kept = null) };
  const picked: unknown[] = [];
  const sample = path.join(dir, "sample.txt");
  fs.writeFileSync(sample, "A sample file for the library.\n");
  const host = {
    confirm: () => true,
    pickFiles: (p: unknown) => {
      picked.push(p);
      return [sample];
    },
  };
  const engine = new Engine({ address, tokens, host, name: "panel test", delays: [200] });
  try {
    assert.equal(await httpProbe(address, "not the token"), "token");
    assert.equal(await httpProbe(address, token), "up");

    engine.start();
    await until(engine, "needs-token");
    assert.equal(kept, null, "the refused token is dropped");
    engine.giveToken(token);
    await until(engine, "open");
    assert.equal(typeof engine.info.version, "string");

    const heard: string[] = [];
    engine.onEvent((e) => heard.push(e.type));
    const folder = path.join(dir, "projects", "First");
    const p = await engine.call<{ id: string; root: string }>("projects.create", { name: "First", folder });
    assert.equal(p.root, folder);
    const list = await engine.call<{ id: string; name: string }[]>("projects.list");
    assert.deepEqual(list.map((x) => x.name), ["First"]);
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(heard.includes("projects/changed"), heard.join(", "));
    // A host request from the engine, answered by this client: library.import without files asks for them.
    const imported = await engine.call<{ items?: unknown[] } | null>("library.import", {});
    assert.deepEqual(picked, [{ multiple: true }]);
    assert.ok(imported, "the file was imported");
    await assert.rejects(engine.call("project.summary", { projectId: "no such id" }), (e: any) => e.code === "not_found");

    // The engine stops: the client waits; it comes back with a fresh token, which the person gives again.
    await stopEngine(child);
    await until(engine, "down");
    ({ child, token } = await startEngine(dir, port));
    await until(engine, "needs-token");
    engine.giveToken(token);
    await until(engine, "open");
    assert.deepEqual((await engine.call<{ name: string }[]>("projects.list")).map((x) => x.name), ["First"]);
  } finally {
    engine.stop();
    await stopEngine(child);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
