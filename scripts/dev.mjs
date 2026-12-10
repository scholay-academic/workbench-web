// Starts a built engine with its served door on the panel in dist/, on a fresh data folder of its own, and prints
// the address to open. The engine is the one named by SCHOLAY_ENGINE (engine.mjs of a built engine). Its data
// folder, projects folder and library folder are made new in the system's temporary folder, never the live ones;
// a sample project is made there through the engine's own operation, so there is something to show.
// Ctrl+C stops the engine and removes the folder (unless --keep).
//
//   SCHOLAY_ENGINE=/path/to/engine.mjs npm run dev [-- --port 41234] [--keep] [--empty]
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const enginePath = process.env.SCHOLAY_ENGINE;
if (!enginePath || !fs.existsSync(enginePath)) {
  console.error("Name a built engine: SCHOLAY_ENGINE=/path/to/engine.mjs npm run dev");
  process.exit(1);
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scholay-panel-dev-"));
const data = path.join(dir, "data");
const projects = path.join(dir, "projects");
const library = path.join(dir, "library");
const engineArgs = ["--experimental-sqlite", "--no-warnings", enginePath, data, "--serve", "--static", path.join(root, "dist")];
if (value("--port")) engineArgs.push("--port", value("--port"));

const child = spawn(process.execPath, engineArgs, {
  env: { ...process.env, SCHOLAY_PROJECTS_ROOT: projects, SCHOLAY_LIBRARY_ROOT: library },
  stdio: ["ignore", "pipe", "inherit"],
});
child.stdout.on("data", (b) => process.stdout.write(`engine: ${b}`));

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  const done = () => {
    if (!flag("--keep")) fs.rmSync(dir, { recursive: true, force: true });
    else console.log(`Kept ${dir}`);
    process.exit(code);
  };
  if (child.exitCode !== null) return done();
  child.once("exit", done);
  child.kill("SIGTERM");
}
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
child.on("exit", (code) => {
  if (!stopping) {
    console.error(`The engine stopped (${code}).`);
    stop(1);
  }
});

const lockFile = path.join(data, "serve.json");
let lock = null;
for (let i = 0; i < 150 && !lock; i++) {
  await new Promise((r) => setTimeout(r, 100));
  try {
    const l = JSON.parse(fs.readFileSync(lockFile, "utf8"));
    if (l.pid === child.pid) lock = l;
  } catch {
    // Not yet written.
  }
}
if (!lock) {
  console.error("The engine did not open its served door.");
  stop(1);
} else {
  if (!flag("--empty")) {
    // A client of the engine like any other: the operation, with the door's token in the header.
    const res = await fetch(new URL("rpc", lock.url), {
      method: "POST",
      headers: { Authorization: `Bearer ${lock.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "projects.create", params: { name: "Sample project", folder: path.join(projects, "Sample project") } }),
    });
    const answer = await res.json();
    if (answer.error) console.error(`The sample project was not made: ${answer.error.message}`);
  }
  console.log(`
The panel: ${lock.url}
Its session token (also in ${lockFile}):
  ${lock.token}
Data folder: ${data} (removed on Ctrl+C${flag("--keep") ? ", kept with --keep" : ""})
Ctrl+C stops the engine.`);
}
