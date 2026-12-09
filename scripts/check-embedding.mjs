// The panel as a host loads it (docs/embedding.md), against a real engine, in Playwright's headless Chromium.
//
// 1. A host's window (the desktop application's case): the page the door serves, with `window.scholayHost` put in
//    the page before the panel loads (as a preload would). The token is given only by `scholayHost.sessionToken()`;
//    "Import files…" makes the engine ask the panel's connection for `pickFiles`, which the host's function answers
//    with a file, told the engine's request id, the connection and its key. Before it answers, the host checks the
//    request as a bridge must (docs/embedding.md): this script, standing for the host's main process, asks the engine
//    `host.pending` with the connection and key the page gave, and the host answers only a request listed there, with
//    the params the engine gave; a wrong key is refused by the engine. The host's pickFiles throws the first time: the
//    panel shows the engine's refusal and the import succeeds when tried again. The host gives `confirm` as something
//    that is not a function: removing a record a project draws on asks through the browser's dialog instead. Then
//    the engine is restarted on the same data folder and port, so its door has a fresh token; the door refuses the
//    token kept, `scholayHost.sessionToken()` gives the new one, and the panel's app comes back without a reload.
// 2. The VS Code webview build: the page `webview-html.js` makes, under its content security policy with a nonce,
//    loaded from another origin (http://127.0.0.1:<port>, standing for vscode-webview://<id>) that the engine was
//    told to take with --origin. A script in the page stands for the extension: it answers `acquireVsCodeApi()`'s
//    messages (the door, then host/pickFiles). The panel connects, imports through the bridge, opens the chapter
//    editor (CodeMirror's injected styles under the nonce), and no policy violation is reported. The same page from
//    an origin the engine was not told to take is refused by the door.
//
// This is not VS Code and not Electron: the host and the extension are scripts in the page. What it shows is the
// panel's side of both, the door's Origin check and the policy, in Chromium.
//
//   SCHOLAY_ENGINE=/path/to/engine.mjs SCHOLAY_PLAYWRIGHT=/folder/with/playwright node scripts/check-embedding.mjs [--out <folder>]
//
// The engine gets a fresh data folder, projects folder and library folder in the system's temporary folder, and is
// stopped and the folder removed however the run ends.
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const outArg = args.includes("--out") ? args[args.indexOf("--out") + 1] : undefined;
const enginePath = process.env.SCHOLAY_ENGINE;
if (!enginePath || !fs.existsSync(enginePath)) {
  console.error("Name a built engine: SCHOLAY_ENGINE=/path/to/engine.mjs node scripts/check-embedding.mjs");
  process.exit(1);
}
if (process.env.SCHOLAY_PLAYWRIGHT && !process.env.PLAYWRIGHT_BROWSERS_PATH) {
  const browsers = path.join(path.resolve(process.env.SCHOLAY_PLAYWRIGHT), "browsers");
  if (fs.existsSync(browsers)) process.env.PLAYWRIGHT_BROWSERS_PATH = browsers;
}
let chromium;
try {
  const from = process.env.SCHOLAY_PLAYWRIGHT ? path.join(path.resolve(process.env.SCHOLAY_PLAYWRIGHT), "package.json") : path.join(root, "package.json");
  ({ chromium } = createRequire(from)("playwright"));
} catch {
  console.error("Playwright was not found. Install it in a folder of its own and name it: SCHOLAY_PLAYWRIGHT=/that/folder");
  process.exit(1);
}
if (spawnSync(process.execPath, [path.join(root, "scripts/build.mjs")], { stdio: "inherit" }).status !== 0) process.exit(1);
const { webviewHtml } = await import(pathToFileURL(path.join(root, "dist/webview-html.js")).href);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scholay-panel-embed-"));
const data = path.join(dir, "data");
const out = path.resolve(outArg ?? fs.mkdtempSync(path.join(os.tmpdir(), "scholay-panel-embed-out-")));
fs.mkdirSync(out, { recursive: true });
const results = [];
const ok = (name, pass, detail = "") => {
  results.push(`${pass ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  console.log(results.at(-1));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = s.address().port;
      s.close(() => resolve(port));
    });
  });

function writePdf(file, title) {
  const text = `BT /F1 18 Tf 72 720 Td (${title}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [4 0 R] /Count 1 >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>",
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = Buffer.byteLength(pdf);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  fs.writeFileSync(file, pdf);
}

// ── The "webview" origins: one the engine is told to take, one it is not ──
const webviewPort = await freePort();
const strangerPort = await freePort();
const doorPort = await freePort();
const webviewOrigin = `http://127.0.0.1:${webviewPort}`;

let engineLog = "";
let engine;
const startEngine = () => {
  engine = spawn(
    process.execPath,
    ["--experimental-sqlite", "--no-warnings", enginePath, data, "--serve", "--static", path.join(root, "dist"), "--port", String(doorPort), "--origin", webviewOrigin],
    { env: { ...process.env, SCHOLAY_PROJECTS_ROOT: path.join(dir, "projects"), SCHOLAY_LIBRARY_ROOT: path.join(dir, "library"), SCHOLAY_IDLE_MS: "900000" }, stdio: ["ignore", "pipe", "pipe"] },
  );
  engine.stdout.on("data", (b) => (engineLog += b));
  engine.stderr.on("data", (b) => (engineLog += b));
};
const stopEngine = async () => {
  if (engine.exitCode !== null || engine.signalCode !== null) return;
  const gone = new Promise((r) => engine.once("exit", r));
  engine.kill("SIGTERM");
  await Promise.race([gone, sleep(5000)]);
  if (engine.exitCode === null && engine.signalCode === null) {
    engine.kill("SIGKILL");
    await Promise.race([gone, sleep(2000)]);
  }
};
/** The served door's lock of the engine running now: its address and token. */
const doorOf = async () => {
  for (let i = 0; i < 200; i++) {
    await sleep(100);
    try {
      const l = JSON.parse(fs.readFileSync(path.join(data, "serve.json"), "utf8"));
      if (l.pid === engine.pid) return l;
    } catch {}
  }
  return null;
};
startEngine();
let browser;
const servers = [];
let stopping;
const stop = () => (stopping ??= (async () => {
  await browser?.close().catch(() => {});
  for (const s of servers) s.close();
  await stopEngine();
  ok("engine stopped", engine.exitCode !== null || engine.signalCode !== null, `exit ${engine.exitCode} signal ${engine.signalCode}`);
  fs.writeFileSync(path.join(out, "results.txt"), results.join("\n") + "\n");
  fs.writeFileSync(path.join(out, "engine.log"), engineLog);
  fs.rmSync(dir, { recursive: true, force: true });
  const failed = results.filter((r) => r.startsWith("FAIL")).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed. Screenshots and results: ${out}`);
  return failed;
})());
const abort = (why) => async (e) => {
  ok(why, false, String(e?.stack ?? e ?? "").slice(0, 600));
  try {
    await stop();
  } finally {
    process.exit(1);
  }
};
process.on("SIGINT", abort("interrupted"));
process.on("SIGTERM", abort("terminated"));
process.on("uncaughtException", abort("uncaught exception"));
process.on("unhandledRejection", abort("unhandled rejection"));

let lock = await doorOf();
if (!lock) {
  console.error("The engine opened no served door.\n" + engineLog);
  process.exit((await stop()) ? 1 : 0);
}
ok("engine: served door open, told to take one more origin", true, `${lock.url} + ${webviewOrigin}`);

let rpcId = 0;
const call = async (method, params = {}) => {
  const res = await fetch(new URL("rpc", lock.url), {
    method: "POST",
    headers: { Authorization: `Bearer ${lock.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  const r = await res.json();
  if (r.error) throw new Error(`${method}: ${JSON.stringify(r.error)}`);
  return r.result;
};

// ── Content, through operations: a paper project with a Markdown chapter ──
const project = await call("projects.create", { name: "Embedding check", genre: "paper" });
const projectRoot = (await call("projects.list")).find((p) => p.id === project.id).root;
const chapter = (await call("manuscript.overview", { projectId: project.id })).chapters[0];
fs.writeFileSync(path.join(projectRoot, chapter.path), "# Introduction\n\nA chapter opened in the embedded panel.\n");
const recorded = await call("manuscript.record", { projectId: project.id });
ok("project: a paper with a Markdown chapter, recorded", !!recorded, `${chapter.path} ${JSON.stringify(recorded).slice(0, 200)}`);
const pdfA = path.join(dir, "host-window.pdf");
const pdfB = path.join(dir, "webview.pdf");
writePdf(pdfA, "Picked by the host window");
writePdf(pdfB, "Picked through the webview bridge");
const libraryNames = async () => (await call("library.snapshot")).assets.map((a) => a.name);

const nonce = crypto.randomBytes(18).toString("base64url");
const extensionScript = (port) => `
window.__posted = [];
window.__ran = (window.__ran || 0) + 1;
window.__violations = [];
document.addEventListener("securitypolicyviolation", (e) => window.__violations.push(e.violatedDirective + " " + (e.blockedURI || "inline")));
let given = false;
window.acquireVsCodeApi = () => {
  if (given) throw new Error("acquireVsCodeApi may be called once");
  given = true;
  return {
    postMessage(m) {
      window.__posted.push(JSON.parse(JSON.stringify(m)));
      const answer = (body) => setTimeout(() => window.postMessage({ scholay: "panel/1", id: m.id, ...body }, "*"), 0);
      if (m.method === "door") answer({ result: { rpc: "ws://127.0.0.1:${port}/rpc", http: "http://127.0.0.1:${port}/", token: ${JSON.stringify(lock.token)} } });
      else if (m.method === "host/pickFiles") answer({ result: [${JSON.stringify(pdfB)}] });
      else answer({ error: { message: "Not answered in this check" } });
    },
  };
};`;
const page = (port) => {
  const html = webviewHtml({ base: `http://127.0.0.1:${port}/webview/`, cspSource: `http://127.0.0.1:${port}`, nonce, port: doorPort });
  return html
    .replace("<script type=\"module\"", `<script nonce="${nonce}">${extensionScript(doorPort)}</script>\n<script>window.__unnonced = true;</script>\n<script type="module"`);
};
for (const port of [webviewPort, strangerPort]) {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, `http://127.0.0.1:${port}`);
    if (u.pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(page(port));
    }
    const m = /^\/webview\/(app\.js|app\.css)$/.exec(u.pathname);
    if (!m) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, { "Content-Type": m[1].endsWith(".js") ? "text/javascript" : "text/css" });
    res.end(fs.readFileSync(path.join(root, "dist/webview", m[1])));
  });
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  servers.push(server);
}

const errors = [];
const watch = (p, label) => {
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(`[${label}] ${m.text()} (${m.location()?.url ?? ""})`);
  });
  p.on("pageerror", (e) => errors.push(`[${label}] pageerror ${e.message}`));
};

try {
  browser = await chromium.launch({ headless: true });

  // ── 1. A host's window: window.scholayHost ──
  {
    const context = await browser.newContext();
    // The host's main process: it asks the engine, over a connection of its own, which host requests wait on the
    // connection the page names, with the key the page gives.
    await context.exposeFunction("__mainPending", async (connection, key) => {
      try {
        return { pending: await call("host.pending", { connection, key }) };
      } catch (e) {
        return { error: String(e?.message ?? e) };
      }
    });
    await context.addInitScript(
      ({ token, file }) => {
        window.__host = [];
        window.__checked = [];
        window.__token = token;
        window.__hold = false;
        window.__failPick = 1;
        window.scholayHost = {
          // While __hold is set (the engine restarting) the host has no token yet, as a host waiting on its main process.
          sessionToken: async () => {
            while (window.__hold) await new Promise((r) => setTimeout(r, 100));
            window.__host.push({ fn: "sessionToken" });
            return window.__token;
          },
          pickFiles: async (params, request) => {
            window.__host.push({ fn: "pickFiles", params, request: { id: request.id, name: request.name, connection: request.connection, key: !!request.key } });
            window.__link = { connection: request.connection, key: request.key };
            const asked = await window.__mainPending(request.connection, request.key);
            const waiting = (asked.pending ?? []).find((r) => String(r.id) === String(request.id) && r.name === request.name && r.connection === request.connection);
            window.__checked.push({ id: request.id, listed: (asked.pending ?? []).map((r) => `${r.id}:${r.name}`), error: asked.error ?? null, found: !!waiting, params: waiting?.params ?? null });
            if (!waiting) throw new Error("The host found no such request waiting on the page's connection");
            if (window.__failPick-- > 0) throw new Error("The host's picker failed in this check");
            return [file];
          },
          confirm: "not a function",
        };
      },
      { token: lock.token, file: pdfA },
    );
    const p = await context.newPage();
    watch(p, "host window");
    // The door's static files need its page key: given once, by JSON, without leaving the token in the page.
    await p.goto(lock.url).catch(() => {});
    const status = await p.evaluate(async (token) => (await fetch("/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) })).status, lock.token);
    ok("host window: page key given", status === 204, String(status));
    errors.splice(0); // the door's sign-in page answered 401 before the page key; not the panel's
    await p.goto(lock.url + "index.html#/library"); // a new document: the address differs from the sign-in page's before the #
    await p.waitForFunction(() => !!document.querySelector(".scholay-app-side") && !!document.querySelector(".scholay-app-page"), null, { timeout: 15000 }).catch(async (e) => {
      await p.screenshot({ path: path.join(out, "failed.png") });
      throw new Error(`${e.message}\n${(await p.locator("body").innerText()).slice(0, 300)}`);
    });
    const stored = await p.evaluate(() => ({ session: sessionStorage.getItem("scholay.sessionToken"), host: window.__host.map((h) => h.fn) }));
    ok("host window: the token came from scholayHost.sessionToken()", stored.host.includes("sessionToken") && stored.session === lock.token, JSON.stringify(stored.host));
    // The host's picker throws the first time.
    await p.locator('[aria-label="Import files…"]').first().click();
    const failed = await p.waitForSelector(".notice.is-error", { timeout: 10000 }).then((n) => n.innerText()).catch(() => "");
    ok("host window: a host function that throws gives a visible notice, nothing imported", !!failed && !(await libraryNames()).includes("host-window.pdf"), failed);
    await p.evaluate(() => document.querySelectorAll(".notice").forEach((n) => n.remove()));
    await p.locator('[aria-label="Import files…"]').first().click();
    let names = [];
    for (let i = 0; i < 50 && !names.includes("host-window.pdf"); i++) {
      await sleep(200);
      names = await libraryNames();
    }
    const calls = await p.evaluate(() => window.__host.filter((h) => h.fn === "pickFiles"));
    const conns = await call("engine.connections");
    const mine = conns.find((c) => c.id === calls[1]?.request?.connection);
    ok(
      "host window: the engine's pickFiles answered by scholayHost.pickFiles, told its request",
      calls.length === 2 && calls.every((c) => c.request.name === "pickFiles" && c.request.id !== null) && calls[0].request.id !== calls[1].request.id && !!mine && /panel/.test(mine.name ?? ""),
      JSON.stringify({ requests: calls.map((c) => c.request), connection: mine?.name }),
    );
    ok("host window: the file the host picked is in the library", names.includes("host-window.pdf"), names.join(", "));
    const checked = await p.evaluate(() => window.__checked);
    ok(
      "host window: each request checked against host.pending with the page's connection and key, found waiting, with the engine's params",
      checked.length === 2 && checked.every((c) => c.found && !c.error && c.params && typeof c.params === "object") && calls.every((c) => c.request.key === true),
      JSON.stringify(checked).slice(0, 400),
    );
    let wrongKey = "";
    try {
      await call("host.pending", { connection: calls[1].request.connection, key: "not-the-key" });
      wrongKey = "answered";
    } catch (e) {
      wrongKey = String(e?.message ?? e);
    }
    const idle = await call("host.pending", await p.evaluate(() => window.__link));
    ok("host window: host.pending with a wrong key is refused; with the page's key, nothing waits once answered", /refused/.test(wrongKey) && Array.isArray(idle) && idle.length === 0, `${wrongKey.slice(0, 200)} | ${JSON.stringify(idle)}`);
    await p.screenshot({ path: path.join(out, "host-window-library.png") });

    // `confirm` given as something that is not a function: the browser's dialog answers the engine's confirm.
    const snap = await call("library.snapshot");
    const itemId = snap.assets.find((a) => a.name === "host-window.pdf")?.itemId;
    await call("scope.add", { projectId: project.id, ids: [itemId] });
    await p.locator('[aria-label="Select all"]').first().check();
    await p.locator('[aria-label="Remove"]').first().click();
    const dialogText = await p.waitForSelector("dialog[open]", { timeout: 10000 }).then((d) => d.innerText()).catch(() => "");
    await p.screenshot({ path: path.join(out, "host-window-confirm.png") });
    await p.locator("dialog[open] button", { hasText: "Cancel" }).click().catch(() => {});
    await sleep(500);
    const still = (await call("library.snapshot")).items.find((i) => i.id === itemId);
    ok(
      "host window: a host member that is not a function falls back to the browser's dialog",
      /Remove from the library\?/.test(dialogText) && /Embedding check/.test(dialogText) && !!still && !still.removed,
      JSON.stringify({ dialog: dialogText.replace(/\s+/g, " ").slice(0, 160), removed: still ? !!still.removed : "no such record" }),
    );

    // The engine restarts with a fresh token; the host gives it once the door refuses the one kept.
    await p.evaluate(() => (window.__hold = true));
    const before = await p.evaluate(() => window.__host.filter((h) => h.fn === "sessionToken").length);
    const oldToken = lock.token;
    const errorsBefore = errors.length;
    const restartedAt = Date.now();
    await stopEngine();
    startEngine();
    lock = await doorOf();
    if (!lock) throw new Error("The engine opened no served door after its restart");
    await p.evaluate((t) => {
      window.__token = t;
      window.__hold = false;
    }, lock.token);
    let after = {};
    for (let i = 0; i < 60; i++) {
      await sleep(500);
      after = await p.evaluate(() => ({ asked: window.__host.filter((h) => h.fn === "sessionToken").length, form: !!document.querySelector(".scholay-token"), app: !!document.querySelector(".scholay-app-side") && !!document.querySelector(".scholay-app-page"), stored: sessionStorage.getItem("scholay.sessionToken") === window.__token }));
      if (after.app && !after.form) break;
    }
    // The engine's record keeps the connection from before the restart; the panel's new one opened after it.
    const reconnected = (await call("engine.connections")).filter((c) => /panel/.test(c.name ?? "") && c.openedAt >= restartedAt);
    // The door refusing the kept token is how the panel learns of the restart: Chromium logs the refused WebSocket
    // and the 401 of the door's HTTP path. Those are expected here; any other error stays for the console check.
    const refusal = /WebSocket connection to 'ws:\/\/127\.0\.0\.1:\d+\/rpc' failed|status of 401 \(Unauthorized\) \(http:\/\/127\.0\.0\.1:\d+\/rpc\)/;
    const during = errors.splice(errorsBefore);
    const expected = during.filter((e) => refusal.test(e));
    errors.push(...during.filter((e) => !refusal.test(e)));
    await p.screenshot({ path: path.join(out, "host-window-after-restart.png") });
    ok(
      "host window: after the engine restarts, sessionToken() gives the fresh token and the app comes back without a reload",
      lock.token !== oldToken && after.asked === before + 1 && after.app && !after.form && after.stored && reconnected.length === 1,
      JSON.stringify({ ...after, before, connectionsSinceRestart: reconnected.map((c) => ({ name: c.name, calls: c.calls })), refusalsLogged: expected.length }),
    );
    await context.close();
  }

  // ── 2. The VS Code webview build ──
  {
    const context = await browser.newContext();
    const p = await context.newPage();
    watch(p, "webview");
    await p.goto(`${webviewOrigin}/#/library`);
    const unnonced = await p.evaluate(() => window.__unnonced === true);
    ok("webview: a script without the nonce does not run", !unnonced);
    await p.waitForFunction(() => !!document.querySelector(".scholay-app-side") && !!document.querySelector(".scholay-app-page"), null, { timeout: 15000 }).catch(async (e) => {
      await p.screenshot({ path: path.join(out, "failed.png") });
      throw new Error(`${e.message}\n${(await p.locator("body").innerText()).slice(0, 300)}`);
    });
    const posted = await p.evaluate(() => window.__posted);
    ok("webview: the door asked of the extension with the page's origin", posted[0]?.method === "door" && posted[0]?.params?.origin === webviewOrigin && posted[0]?.scholay === "panel/1", JSON.stringify(posted[0]));
    await p.locator('[aria-label="Import files…"]').first().click();
    let names = [];
    for (let i = 0; i < 50 && !names.includes("webview.pdf"); i++) {
      await sleep(200);
      names = await libraryNames();
    }
    const host = (await p.evaluate(() => window.__posted)).filter((m) => m.method === "host/pickFiles");
    ok(
      "webview: the engine's pickFiles carried to the extension as host/pickFiles with its request",
      host.length === 1 && host[0].request?.name === "pickFiles" && host[0].request?.id !== null && !!host[0].request?.connection && typeof host[0].request?.key === "string" && host[0].request.key.length > 0,
      JSON.stringify(host[0]),
    );
    ok("webview: the file the extension picked is in the library", names.includes("webview.pdf"), names.join(", "));
    await p.screenshot({ path: path.join(out, "webview-library.png") });

    await p.evaluate(({ id, chapter }) => (location.hash = `#/editor?project=${id}&chapter=${encodeURIComponent(chapter)}`), { id: project.id, chapter: chapter.path });
    await p.waitForSelector(".scholay-editor .cm-content", { timeout: 15000 });
    const cm = await p.evaluate(() => {
      const ed = document.querySelector(".cm-editor");
      return { text: document.querySelector(".cm-content")?.textContent ?? "", flex: ed ? getComputedStyle(ed).flexDirection : "", styleElements: [...document.querySelectorAll("style")].map((x) => (x.nonce ? "with nonce" : "without nonce")), adopted: document.adoptedStyleSheets?.length ?? 0 };
    });
    ok("webview: the chapter editor opens with CodeMirror's styles applied", cm.text.includes("A chapter opened in the embedded panel.") && cm.flex === "column", JSON.stringify(cm));
    await p.screenshot({ path: path.join(out, "webview-editor.png") });
    const violations = await p.evaluate(() => window.__violations);
    // The one expected: the test's own script without the nonce.
    const others = violations.filter((v) => !/^script-src-elem inline$/.test(v));
    ok("webview: no content security policy violation but the test's unnonced script", others.length === 0 && violations.length === 1, violations.join(" | "));
    await context.close();
  }

  // ── 2b. The same page from an origin the engine was not told to take ──
  {
    const context = await browser.newContext();
    const p = await context.newPage();
    await p.goto(`http://127.0.0.1:${strangerPort}/#/library`);
    await sleep(3000);
    const state = await p.evaluate(() => ({ asked: window.__posted.map((m) => m.method), banner: document.querySelector(".scholay-connection")?.textContent ?? "" }));
    const open = (await call("engine.connections")).filter((c) => c.name === "panel (VS Code)" && c.open !== false && !c.closedAt);
    ok("webview from another origin: the door refuses it", state.asked[0] === "door" && /cannot be reached/.test(state.banner), JSON.stringify({ ...state, recorded: open.length }));
    await context.close();
  }
  // The test's own unnonced script is refused, as it should be, and Chromium says so in the console.
  const panelErrors = errors.filter((e) => !/^\[webview\] Executing inline script violates the following Content Security Policy/.test(e));
  ok("console: no error from the panel", panelErrors.length === 0, panelErrors.join(" || ").slice(0, 600));
} catch (e) {
  ok("the check ran to its end", false, String(e?.stack ?? e).slice(0, 600));
  ok("console while it ran", errors.length === 0, errors.join(" || ").slice(0, 1500));
}
process.exit((await stop()) ? 1 : 0);
