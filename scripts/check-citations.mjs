// The Citations and Template pages against a real engine, in a headless Chrome of the script's own: no fake.
//
// Starts the built engine named by SCHOLAY_ENGINE with its served door on the panel in dist/ (run `npm run build`
// first), on a fresh data folder, projects folder and library folder in the system's temporary folder; seeds a
// sample through the engine's own operations (records, a project's scope, two accepted versions of a chapter that
// cite them); drives the pages; stops the engine and Chrome and removes the folder. Chrome is the one named by CHROME
// (default: Google Chrome on macOS), started with a --user-data-dir of its own in that folder, never a person's
// profile. Prints PASS or FAIL per check, and exits 1 on a failure.
//
//   npm run build && SCHOLAY_ENGINE=/path/to/engine.mjs node scripts/check-citations.mjs [--shots <folder>]
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const enginePath = process.env.SCHOLAY_ENGINE;
const chromePath = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const shots = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : null;
if (!enginePath || !fs.existsSync(enginePath)) {
  console.error("Name a built engine: SCHOLAY_ENGINE=/path/to/engine.mjs node scripts/check-citations.mjs");
  process.exit(2);
}
if (!fs.existsSync(path.join(root, "dist", "index.html"))) {
  console.error("Build the panel first: npm run build");
  process.exit(2);
}
if (!fs.existsSync(chromePath)) {
  console.error("Name a Chrome or Chromium: CHROME=/path/to/chrome");
  process.exit(2);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scholay-check-citations-"));
const results = [];
const ok = (name, v) => results.push(`${v ? "PASS" : "FAIL"} ${name}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = s.address().port;
      s.close(() => resolve(port));
    });
  });

// The engine.
const data = path.join(dir, "data");
const engine = spawn(process.execPath, ["--experimental-sqlite", "--no-warnings", enginePath, data, "--serve", "--static", path.join(root, "dist")], {
  env: { ...process.env, SCHOLAY_PROJECTS_ROOT: path.join(dir, "projects"), SCHOLAY_LIBRARY_ROOT: path.join(dir, "library"), SCHOLAY_IDLE_MS: "600000" },
  stdio: ["ignore", "ignore", "pipe"],
});
// What the engine says on stderr, printed only on a failure (an inherited stream would keep a caller's pipe open).
let engineLog = "";
engine.stderr.on("data", (b) => (engineLog = (engineLog + b).slice(-4000)));
let lock;
for (let i = 0; i < 150 && !lock; i++) {
  await sleep(100);
  try {
    const l = JSON.parse(fs.readFileSync(path.join(data, "serve.json"), "utf8"));
    if (l.pid === engine.pid) lock = l;
  } catch {
    // Not written yet.
  }
}
let chrome;
const stop = async () => {
  chrome?.kill();
  if (engine.exitCode === null) {
    const gone = new Promise((r) => engine.once("exit", r));
    engine.kill("SIGTERM");
    await Promise.race([gone, sleep(5000)]);
    if (engine.exitCode === null) engine.kill("SIGKILL");
  }
  if (chrome) await sleep(300);
  fs.rmSync(dir, { recursive: true, force: true });
};
if (!lock) {
  await stop();
  console.error("The engine did not open its served door");
  process.exit(1);
}
let rpcId = 0;
const call = async (method, params = {}) => {
  const r = await (await fetch(new URL("rpc", lock.url), { method: "POST", headers: { Authorization: `Bearer ${lock.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) })).json();
  if (r.error) throw new Error(`${method}: ${JSON.stringify(r.error)}`);
  return r.result;
};

// The sample, through the engine's operations.
let projectId;
try {
  const record = async (citekey, title, authors) => (await call("library.save", { item: { title, authors, doi: "", citekey, keywords: "", annotation: "", metadata: {} } })).item.id;
  const smith = await record("smith2020", "Social memory in river towns", "Smith, Ann");
  const jones = await record("jones2019", "Heritage and the market", "Jones, Bo");
  const lee = await record("lee2021", "Interviews in the field", "Lee, Cy");
  await record("oral2015", "A method for oral history", "Ono, Di");
  const project = await call("projects.create", { name: "Citations sample", genre: "thesis" });
  projectId = project.id;
  await call("scope.add", { projectId, ids: [smith, jones, lee] });
  await call("scope.setRole", { projectId, ids: [smith, jones, lee], role: "consulted" });
  const folder = (await call("projects.list")).find((p) => p.id === projectId).root;
  // Two versions written as a person writes in the project folder, each taken in by manuscript.record (an agent's
  // proposal could not cite works the library lacks; a person's own writing can, and the check then says so).
  {
    const ch = (await call("manuscript.overview", { projectId })).chapters[0];
    const file = path.join(folder, ch.path);
    const yamlPath = path.join(folder, "manuscript", "manuscript.yaml");
    fs.writeFileSync(yamlPath, fs.readFileSync(yamlPath, "utf8") + "bibliography:\n  - references.bib\n");
    fs.writeFileSync(path.join(folder, "manuscript", "references.bib"), "@book{doe2018,\n  title = {Rivers and their people},\n  author = {Doe, Jane},\n  year = {2018}\n}\n");
    const text = "# Introduction\n\nRiver towns keep their memory in ritual [@smith2020, p. 12]. Markets reshape heritage [@jones2019].\n\nOlder accounts describe the same towns [@doe2018]. A lost report is cited here [@ghost2000].\n\n## Method\n\nThe interviews follow a common pattern [@smith2020].\n";
    fs.writeFileSync(file, text);
    if (!(await call("manuscript.record", { projectId })).adopted) throw new Error("The first version was not taken in");
    fs.writeFileSync(file, text.replace("Markets reshape heritage [@jones2019].", "Fieldwork shows how markets reshape heritage [@lee2021]."));
    if (!(await call("manuscript.record", { projectId })).adopted) throw new Error("The second version was not taken in");
  }
} catch (e) {
  await stop();
  console.error("Seeding the sample failed: " + e.message);
  process.exit(1);
}

// Chrome, of its own.
const cdpPort = await freePort();
chrome = spawn(chromePath, ["--headless=new", `--user-data-dir=${path.join(dir, "chrome")}`, `--remote-debugging-port=${cdpPort}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--window-size=1280,900", "--lang=en-US", "about:blank"], { stdio: "ignore" });
const b = await attach(cdpPort).catch(async (e) => {
  await stop();
  console.error("Could not drive Chrome: " + e.message);
  process.exit(1);
});
const text = (sel) => b.evaluate(`[...document.querySelectorAll(${JSON.stringify(sel)})].map(e => e.textContent)`);
const shot = async (name) => shots && (fs.mkdirSync(shots, { recursive: true }), b.shot(path.join(shots, `${name}.png`)));
const sections = () => text(".scholay-cite-section > summary");
const metaStarting = (s) => `[...document.querySelectorAll('.scholay-cite-row .scholay-meta')].some(m => m.textContent.startsWith(${JSON.stringify(s)}))`;
const openMenuOf = (key, keyboard) =>
  b.evaluate(`(() => { const row = [...document.querySelectorAll('.scholay-cite-row')].find(r => r.querySelector('.scholay-meta')?.textContent.startsWith('@${key}')); const btn = row.querySelector('.scholay-cite-more'); btn.focus(); const r = btn.getBoundingClientRect(); btn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: ${keyboard ? 0 : 1}, clientX: ${keyboard ? 0 : "r.left"}, clientY: ${keyboard ? 0 : "r.bottom"} })); return true; })()`);

try {
  await b.send("Page.navigate", { url: lock.url });
  await b.waitFor(`document.querySelector('form[action="/session"]') !== null`);
  const status = await b.evaluate(`(async () => { sessionStorage.setItem('scholay.sessionToken', ${JSON.stringify(lock.token)}); return (await fetch('/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: ${JSON.stringify(lock.token)} }) })).status; })()`);
  ok("signed in through POST /session", status === 204);
  await b.send("Page.reload", {});
  await b.waitFor(`document.querySelector('.scholay-app') !== null`);

  // The check.
  await b.evaluate(`location.hash = '#/citations?project=${projectId}'`);
  await b.waitFor(`document.querySelector('.scholay-cite-section') !== null`);
  ok("Citations: the check's three lists", JSON.stringify(await sections()) === JSON.stringify(["Cited and found (2)", "Cited with no record (2)", "In this project but not cited (1)"]));
  const metas = await text(".scholay-cite-row .scholay-meta");
  ok("Citations: a found work's facts", metas.includes("@smith2020 · cited 2 times · consulted · matched by key · no file: a reference only"));
  ok("Citations: a work with no bibliography entry says so", metas.includes("@ghost2000 · cited 1 time · not in the bibliography file"));
  await shot("1-check");

  // A choice applied through citations.apply, then undone through library.undo.
  await b.evaluate(`(() => { const row = [...document.querySelectorAll('.scholay-cite-row')].find(r => r.querySelector('.scholay-title')?.textContent === 'Interviews in the field'); const s = row.querySelector('select'); s.value = 'cite'; s.dispatchEvent(new Event('change')); return true; })()`);
  ok("Citations: the apply button counts the choice", (await text(".scholay-cite-bar .mod-cta"))[0] === "Apply 1 choice");
  await b.evaluate(`document.querySelector('.scholay-cite-bar .mod-cta').click()`);
  await b.waitFor(`[...document.querySelectorAll('.notice')].some(n => n.textContent.startsWith('1 set as cited'))`);
  ok("Citations: no confirmation was asked of the person", (await b.evaluate(`document.querySelector('dialog.modal') === null`)) === true);
  await b.waitFor(metaStarting("@lee2021 · cited 1 time · matched by key"));
  ok("Citations: the applied work is cited in this project", true);
  await b.evaluate(`[...document.querySelectorAll('.scholay-page-head-actions > button')].find(x => x.textContent === 'Undo the last change').click()`);
  await b.waitFor(metaStarting("@lee2021 · cited 1 time · consulted"));
  ok("Citations: Undo takes it back (library.undo)", true);

  // A record from the bibliography entry (citations.addRecords).
  await b.evaluate(`[...document.querySelectorAll('.scholay-cite-all')].find(x => x.textContent.startsWith('Make a record')).click()`);
  await b.waitFor(`document.querySelectorAll('.scholay-cite-section > summary')[1]?.textContent === 'Cited with no record (1)'`);
  ok("Citations: a record made from the bibliography entry", JSON.stringify(await sections()) === JSON.stringify(["Cited and found (3)", "Cited with no record (1)", "In this project but not cited (1)"]));

  // Pairing through the picker (citations.candidates, citations.choose).
  await b.evaluate(`[...document.querySelectorAll('.scholay-cite-side button')].find(x => x.textContent === 'Pair with a record…').click()`);
  await b.waitFor(`document.querySelector('.scholay-suggest .suggestion-item') !== null`);
  ok("Picker: only the field shows, the title is for screen readers", await b.evaluate(`getComputedStyle(document.querySelector('dialog.modal .modal-title')).width === '1px'`));
  await b.evaluate(`(() => { const i = document.querySelector('.scholay-suggest input'); i.value = 'zzzz'; i.dispatchEvent(new Event('input')); return true; })()`);
  await sleep(300);
  await b.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await b.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await sleep(100);
  ok("Picker: one Escape closes it with text typed", await b.evaluate(`document.querySelector('dialog.modal') === null`));
  await b.evaluate(`[...document.querySelectorAll('.scholay-cite-side button')].find(x => x.textContent === 'Pair with a record…').click()`);
  await b.waitFor(`document.querySelector('.scholay-suggest .suggestion-item') !== null`);
  await b.evaluate(`(() => { const i = document.querySelector('.scholay-suggest input'); i.value = 'oral'; i.dispatchEvent(new Event('input')); return true; })()`);
  await b.waitFor(`document.querySelectorAll('.scholay-suggest .suggestion-item').length === 1 && document.querySelector('.scholay-suggest .suggestion-item .scholay-title').textContent === 'A method for oral history'`);
  ok("Picker: the chosen option is announced", await b.evaluate(`document.querySelector('.scholay-suggest input').getAttribute('aria-activedescendant') === document.querySelector('.scholay-suggest [aria-selected=true]').id`));
  await shot("2-picker");
  await b.evaluate(`document.querySelector('.scholay-suggest input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))`);
  await b.waitFor(`[...document.querySelectorAll('.scholay-cite-row .scholay-meta')].some(m => m.textContent.startsWith('@ghost2000') && m.textContent.includes('paired by you'))`);
  ok("Citations: paired by the person (citations.choose)", true);

  // The menu: from the keyboard it sits under its button; leaving the page closes it; it takes back the pairing.
  await openMenuOf("ghost2000", true);
  await b.waitFor(`document.querySelector('.menu') !== null`);
  const placed = await b.evaluate(`(() => { const m = document.querySelector('.menu').getBoundingClientRect(); const row = [...document.querySelectorAll('.scholay-cite-row')].find(r => r.querySelector('.scholay-meta')?.textContent.startsWith('@ghost2000')); const t = row.querySelector('.scholay-cite-more').getBoundingClientRect(); return Math.abs(m.top - t.bottom) < 8 && m.left > 8; })()`);
  ok("Menu: opened from the keyboard, it sits under its button", placed);
  ok("Menu: the plugin's three answers", JSON.stringify(await text(".menu .menu-item")) === JSON.stringify(["Pair with a record…", "None of the library's", "Take back my pairing"]));
  await shot("3-menu");
  await b.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await b.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await sleep(100);
  ok("Menu: Escape closes it and gives focus back to its button", await b.evaluate(`document.querySelector('.menu') === null && document.activeElement?.classList.contains('scholay-cite-more')`));
  await openMenuOf("ghost2000", false);
  await b.waitFor(`document.querySelector('.menu') !== null`);
  await b.evaluate(`location.hash = '#/template?project=${projectId}'`);
  await b.waitFor(`document.querySelector('.scholay-template-facts') !== null`);
  ok("Menu: leaving the page closes it", await b.evaluate(`document.querySelector('.menu') === null`));
  await b.evaluate(`location.hash = '#/citations?project=${projectId}'`);
  await b.waitFor(`document.querySelector('.scholay-cite-more.is-chosen') !== null`);
  await openMenuOf("ghost2000", false);
  await b.waitFor(`document.querySelector('.menu') !== null`);
  await b.evaluate(`[...document.querySelectorAll('.menu .menu-item')].find(x => x.textContent === 'Take back my pairing').click()`);
  await b.waitFor(`document.querySelectorAll('.scholay-cite-section > summary')[1]?.textContent === 'Cited with no record (1)'`);
  ok("Menu: the pairing taken back", true);

  // The map, now and at the second version against the first.
  await b.evaluate(`[...document.querySelectorAll('.scholay-segmented button')].find(x => x.textContent === 'Map').click()`);
  await b.waitFor(`document.querySelector('.scholay-cite-sentence') !== null`);
  ok("Map: the address keeps the tab", (await b.evaluate(`location.hash`)).includes("tab=map"));
  ok("Map: citing sentences with their works as chips", (await text(".scholay-cite-chip")).includes("Social memory in river towns"));
  await b.evaluate(`(() => { const s = document.querySelector('.scholay-toolbar select'); s.value = s.options[1].value; s.dispatchEvent(new Event('change')); return true; })()`);
  await b.waitFor(`document.querySelector('.scholay-proposal') !== null`);
  ok("Map: the version against the one before says what is no longer cited", (await text(".scholay-proposal .scholay-warning")).includes("No longer cited: Heritage and the market"));
  ok("Map: a reworded sentence is marked", (await text(".scholay-cite-sentence.is-fresh .scholay-chip")).includes("new or reworded"));
  ok("Map: the address keeps the version", (await b.evaluate(`location.hash`)).includes("row="));
  await shot("4-map");
  await b.evaluate(`document.querySelector('.scholay-cite-chip').click()`);
  await b.waitFor(`[...document.querySelectorAll('.notice')].some(n => n.textContent === 'The record has no file to open')`);
  ok("Map: a chip asks citations.at and says the record has no file", true);

  // Template.
  await b.evaluate(`location.hash = '#/template?project=${projectId}'`);
  await b.waitFor(`document.querySelector('.scholay-template-facts') !== null`);
  ok("Template: the head names the template", (await text(".scholay-page-head-title"))[0].startsWith("Template"));
  ok("Template: the facts as marks", (await text(".scholay-fact")).some((f) => f.startsWith("Citations: ")));
  await shot("5-template");
  const row = await b.evaluate(`(() => { const r = document.querySelector('.scholay-param-row:not(.is-source)'); const line = r.querySelector('.scholay-param-line')?.textContent; r.click(); return line; })()`);
  await b.waitFor(`document.querySelector('dialog.modal .scholay-source-line') !== null`);
  ok("Template: a row opens its source (template.source)" + (row ? " at its line" : ""), row ? await b.evaluate(`document.querySelector('dialog.modal .scholay-source-line.is-here')?.textContent.trim().startsWith(${JSON.stringify(row)})`) : true);
  await shot("6-template-source");
  await b.evaluate(`document.querySelector('dialog.modal .modal-close-button').click()`);
  ok("no errors in the console", !b.logs.some((l) => l.startsWith("error") || l.startsWith("exception")));
  if (b.logs.length) results.push("LOGS " + b.logs.join("\n"));
} catch (e) {
  results.push("FAIL " + e.message);
  try {
    await shot("fail");
    results.push("AT " + (await b.evaluate(`location.href + ' | ' + document.querySelector('.scholay-app-main')?.innerText.slice(0, 600)`)));
    results.push("LOGS " + b.logs.join("\n"));
  } catch {
    // The browser is gone.
  }
} finally {
  b.close();
  await stop();
}
if (results.some((r) => r.startsWith("FAIL")) && engineLog) results.push("ENGINE " + engineLog);
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);

/** A small Chrome DevTools Protocol client for the headless Chrome started above. */
async function attach(port) {
  let targets;
  for (let i = 0; i < 75 && !targets; i++) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    } catch {
      await sleep(200);
    }
  }
  const page = targets.find((t) => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  let id = 0;
  const waiting = new Map();
  const logs = [];
  ws.addEventListener("message", (m) => {
    const d = JSON.parse(m.data);
    if (d.id && waiting.has(d.id)) {
      waiting.get(d.id)(d);
      waiting.delete(d.id);
    }
    if (d.method === "Runtime.consoleAPICalled") logs.push(d.params.type + ": " + d.params.args.map((a) => a.value ?? a.description).join(" "));
    if (d.method === "Runtime.exceptionThrown") logs.push("exception: " + (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text));
  });
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const i = ++id;
      waiting.set(i, resolve);
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  await send("Runtime.enable");
  await send("Page.enable");
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
    return r.result?.result?.value;
  };
  const waitFor = async (expression, ms = 10000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await evaluate(expression).catch(() => false)) return true;
      await sleep(150);
    }
    throw new Error(`timed out: ${expression}`);
  };
  const shot = async (file) => {
    const r = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(file, Buffer.from(r.result.data, "base64"));
  };
  return { send, evaluate, waitFor, shot, logs, close: () => ws.close() };
}
