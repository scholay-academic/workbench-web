// The manuscript's pages (Whole text, Versions, Comments) against a real engine, in a real browser. It builds the
// panel, starts the built engine named by SCHOLAY_ENGINE on a fresh data folder of its own (never the live one),
// makes a project and its chapters, versions and comments through the engine's operations, and drives a headless
// Chromium named by SCHOLAY_CHROMIUM, with a profile of its own made new, over the DevTools protocol. Everything it
// starts is stopped and its folder removed at the end.
//
//   SCHOLAY_ENGINE=/path/to/engine.mjs SCHOLAY_CHROMIUM=/path/to/chrome-headless-shell node scripts/check-manuscript.mjs [--keep]
//
// Any Chromium will do; Playwright's headless shell is one (`npx playwright-core install chromium-headless-shell`).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const enginePath = process.env.SCHOLAY_ENGINE;
const chromium = process.env.SCHOLAY_CHROMIUM;
if (!enginePath || !fs.existsSync(enginePath) || !chromium || !fs.existsSync(chromium)) {
  console.error("Name a built engine and a Chromium: SCHOLAY_ENGINE=…/engine.mjs SCHOLAY_CHROMIUM=…/chrome node scripts/check-manuscript.mjs");
  process.exit(1);
}
if (spawnSync(process.execPath, [path.join(root, "scripts/build.mjs")], { stdio: "inherit" }).status !== 0) process.exit(1);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scholay-panel-check-"));
const data = path.join(dir, "data");
const children = [];
const results = [];
const ok = (name, pass, extra = "") => results.push(`${pass ? "PASS" : "FAIL"} ${name}${extra !== "" ? ` (${extra})` : ""}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

function stopAll() {
  for (const c of children) if (c.exitCode === null) c.kill("SIGTERM");
}
process.on("SIGINT", () => {
  stopAll();
  process.exit(1);
});

// ── The engine, on its own data folder ──
const engine = spawn(process.execPath, ["--experimental-sqlite", "--no-warnings", enginePath, data, "--serve", "--static", path.join(root, "dist")], {
  env: { ...process.env, SCHOLAY_PROJECTS_ROOT: path.join(dir, "projects"), SCHOLAY_LIBRARY_ROOT: path.join(dir, "library") },
  stdio: ["ignore", "ignore", "inherit"],
});
children.push(engine);
let lock = null;
for (let i = 0; i < 150 && !lock; i++) {
  await sleep(100);
  try {
    const l = JSON.parse(fs.readFileSync(path.join(data, "serve.json"), "utf8"));
    if (l.pid === engine.pid) lock = l;
  } catch {
    // Not yet written.
  }
}
if (!lock) {
  console.error("The engine did not open its served door.");
  stopAll();
  process.exit(1);
}
async function call(method, params = {}) {
  const res = await fetch(new URL("rpc", lock.url), { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${lock.token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await res.json();
  if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error)}`);
  return j.result;
}

// ── What there is to show, made through the operations ──
const p = await call("projects.create", { name: "Village tourism study", folder: path.join(dir, "projects", "village-tourism") });
const projectId = p.id;
for (const it of [
  { title: "Heritage and Tourism in Mainland Southeast Asia", authors: "Smith, Jane", citekey: "smith2019", form: "publication" },
  { title: "旅游人类学导论", authors: "王明", citekey: "wang2003", form: "publication" },
])
  await call("library.save", { item: { ...it, doi: "", keywords: "", annotation: "", metadata: { year: it.citekey.slice(-4) } } });
const overview = await call("manuscript.overview", { projectId });
const first = overview.chapters[0].path;
let ch = await call("manuscript.chapter", { projectId, path: first });
const long = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} of the background, long enough to take a line or two of the page as it is read in the panel.`).join("\n\n");
const text1 = `# Introduction

Tourism changes how a town sees its own past [@smith2019, p. 12]. Earlier work framed it as heritage alone [@wang2003, pp. 5-6].

A claim with a page-bottom note.[^n1] And an inline note.^[Inline note text.]

Energy is $E = mc^2$ and a price is $5 or $10. See [the comments](#comments) and [elsewhere](#/projects).

![[figures/market.png]]

<img src="x" onerror="window.__pwned=1"><script>window.__pwned=2</script>

## Background

${long}

## Method

Interviews were held in two rounds [@smith2019, p. 40].

[^n1]: The note's text, as written at the page's foot.
`;
let c1 = await call("manuscript.propose", { projectId, change: { title: "First draft of the introduction", reason: "The introduction as first written.", evidence: [], edits: [{ path: first, version: ch.version, before: ch.text, after: text1, whole: true }] } });
await call("manuscript.accept", { projectId, changeId: c1.id });
const added = await call("manuscript.addChapter", { projectId, title: "Findings" });
ch = await call("manuscript.chapter", { projectId, path: added.path });
const text2 = `${ch.text}\nResidents describe the market as theirs [@wang2003, p. 88].\n\n## Prices\n\nPrices on the main street rose faster [@smith2019, p. 41].\n`;
const c2 = await call("manuscript.propose", { projectId, change: { title: "Findings", reason: "Two findings.", evidence: [], edits: [{ path: added.path, version: ch.version, before: ch.text, after: text2, whole: true }] } });
await call("manuscript.accept", { projectId, changeId: c2.id });
ch = await call("manuscript.chapter", { projectId, path: first });
await call("manuscript.propose", { projectId, change: { title: "Sharpen the first sentence", reason: "Say what changes.", evidence: [], edits: [{ path: first, version: ch.version, before: "Tourism changes how a town sees its own past", after: "Tourism changes which parts of its past a town shows" }] } });
await call("comments.add", { projectId, text: "Say where the interviews were held.", round: "Round 1", author: "supervisor", target: { path: added.path, location: "Prices" } });
await call("comments.add", { projectId, text: "The appendix needs a title.", round: "Round 1", author: "supervisor", target: { path: "manuscript/appendix.md" } });

// ── A Chromium of its own ──
const cdpPort = await freePort();
const profile = path.join(dir, "chromium-profile");
const browser = spawn(chromium, ["--headless=new", `--user-data-dir=${profile}`, `--remote-debugging-port=${cdpPort}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--window-size=1280,860", "--lang=en-US", "about:blank"], { stdio: "ignore" });
children.push(browser);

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
    if (d.method === "Runtime.consoleAPICalled") logs.push(`${d.params.type}: ${d.params.args.map((a) => a.value ?? a.description).join(" ")}`);
    if (d.method === "Runtime.exceptionThrown") logs.push(`exception: ${d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text}`);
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
  const key = async (k, code = k) => {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: { Escape: 27, ArrowDown: 40, ArrowUp: 38, Enter: 13 }[k] ?? 0 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code });
  };
  return { send, evaluate, waitFor, key, logs, close: () => ws.close() };
}

let b;
let failed = false;
try {
  b = await attach(cdpPort);
  const text = (sel) => b.evaluate(`[...document.querySelectorAll(${JSON.stringify(sel)})].map(e => e.textContent.trim())`);
  await b.send("Page.navigate", { url: lock.url });
  await b.waitFor(`document.querySelector('form[action="/session"]') !== null`);
  await b.evaluate(`(async () => { sessionStorage.setItem('scholay.sessionToken', ${JSON.stringify(lock.token)}); return (await fetch('/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: ${JSON.stringify(lock.token)} }) })).status; })()`);
  const go = async (page, params = "") => {
    await b.evaluate(`location.hash = '#/${page}?project=${projectId}${params}'`);
  };
  // A new load (a change of the part after # alone would not leave the sign-in page).
  await b.send("Page.navigate", { url: "about:blank" });
  await b.send("Page.navigate", { url: `${lock.url}#/whole-text?project=${projectId}` });

  // ── Whole text: Reading ──
  await b.waitFor(`document.querySelector('.scholay-reading-chapter') !== null`);
  ok("whole text: each citation a numbered mark", (await text("sup.scholay-note")).join(",") === "1,2,1,2,1", (await text("sup.scholay-note")).join(","));
  await b.waitFor(`document.querySelectorAll('.scholay-reference').length > 0`);
  ok("whole text: the column numbers the works as the marks do", (await text(".scholay-reference-n")).join("") === "[1][2]");
  ok("whole text: footnotes are marks, not raw text", !(await b.evaluate(`document.querySelector('.scholay-reading').textContent.includes('[^')`)) && (await text(".scholay-reading-chapter sup.footnote-ref")).join(",") === "1,2");
  ok("whole text: the notes are listed after the chapter", (await text(".scholay-reading-chapter .footnotes li")).join(" | ") === "The note's text, as written at the page's foot. | Inline note text.", (await text(".scholay-reading-chapter .footnotes li")).join(" | "));
  ok("whole text: math is set apart as written", (await text("code.scholay-math")).join() === "E = mc^2");
  ok("whole text: an embed says it cannot be shown", (await text(".scholay-reading-unshown")).some((s) => s.includes("figures/market.png")), (await text(".scholay-reading-unshown")).join());
  ok("whole text: raw HTML is cleaned (no script ran, no handler)", await b.evaluate(`window.__pwned === undefined && !document.querySelector('.scholay-reading script, .scholay-reading [onerror]')`));
  ok("whole text: a link within the page keeps no address", await b.evaluate(`[...document.querySelectorAll('.scholay-reading a')].filter(a => /comments|elsewhere/.test(a.textContent)).every(a => !a.hasAttribute('href'))`));
  await b.evaluate(`[...document.querySelectorAll('.scholay-reading a')].find(a => a.textContent === 'the comments').click()`);
  await sleep(200);
  ok("whole text: clicking it leaves the panel on the page", await b.evaluate(`location.hash.startsWith('#/whole-text')`));

  // Scrolling: the text scrolls in its own body; the frame never moves.
  const sizes = await b.evaluate(`(() => { const body = document.querySelector('.scholay-fulltext-body'); return { scroll: body.scrollHeight, client: body.clientHeight, page: document.querySelector('.scholay-page').getBoundingClientRect().height, win: innerHeight }; })()`);
  ok("whole text: the page is held to the window, its body overflows", sizes.scroll > sizes.client && sizes.page <= sizes.win, JSON.stringify(sizes));
  await b.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 700, y: 500, deltaX: 0, deltaY: 600 });
  await sleep(400);
  const scrolled = await b.evaluate(`({ body: document.querySelector('.scholay-fulltext-body').scrollTop, app: document.querySelector('.scholay-app').scrollTop })`);
  ok("whole text: the mouse wheel scrolls the text", scrolled.body > 0 && scrolled.app === 0, JSON.stringify(scrolled));
  ok("whole text: the outline marks the heading being read", (await text(".scholay-outline-item.is-current")).length === 1, (await text(".scholay-outline-item.is-current")).join());
  await b.evaluate(`document.querySelector('.scholay-fulltext-body').scrollTop = 0; document.querySelector('.scholay-reading-chapter sup.footnote-ref a').click()`);
  ok("whole text: a note's mark brings its note into view", await b.waitFor(`(() => { const li = document.querySelector('.scholay-reading-chapter .footnotes li'); const r = li.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()`, 3000).catch(() => false), await b.evaluate(`JSON.stringify([document.querySelector('.scholay-fulltext-body').scrollTop, document.querySelector('.scholay-reading-chapter .footnotes li').getBoundingClientRect().top])`));
  ok("whole text: the frame still has not moved", await b.evaluate(`document.querySelector('.scholay-app').scrollTop === 0 && document.querySelector('.scholay-app-side').getBoundingClientRect().top === 0`));

  // A citation's box: announced, focused, and Escape gives the focus back to its mark.
  await b.evaluate(`document.querySelector('sup.scholay-note').focus(); document.querySelector('sup.scholay-note').click()`);
  await b.waitFor(`document.querySelector('.scholay-note-box') !== null`);
  ok("whole text: a mark's box is a dialog with the focus", await b.evaluate(`document.activeElement === document.querySelector('.scholay-note-box') && document.querySelector('.scholay-note-box').getAttribute('role') === 'dialog'`));
  await b.key("Escape");
  await sleep(100);
  ok("whole text: Escape closes it and the mark has the focus again", await b.evaluate(`!document.querySelector('.scholay-note-box') && document.activeElement?.matches('sup.scholay-note')`));
  ok("whole text: a work's name stays its link's name", await b.evaluate(`[...document.querySelectorAll('.scholay-reading-works a')].every(a => !a.hasAttribute('aria-label') && a.title === 'Open the source')`));

  // A refresh keeps the place.
  const before = await b.evaluate(`document.querySelector('.scholay-fulltext-body').scrollTop = 1000, document.querySelector('.scholay-fulltext-body').scrollTop`);
  await call("comments.add", { projectId, text: "unrelated" });
  ch = await call("manuscript.chapter", { projectId, path: added.path });
  const c3 = await call("manuscript.propose", { projectId, change: { title: "One word", reason: "Tighter.", evidence: [], edits: [{ path: added.path, version: ch.version, before: "rose faster", after: "rose much faster" }] } });
  await call("manuscript.accept", { projectId, changeId: c3.id });
  await b.waitFor(`document.querySelector('.scholay-reading')?.textContent.includes('rose much faster')`);
  const after = await b.evaluate(`document.querySelector('.scholay-fulltext-body').scrollTop`);
  ok("whole text: a refresh keeps the scroll place", Math.abs(after - before) < 4 && before > 0, `${before} → ${after}`);

  // ── Whole text: Source text ──
  await b.evaluate(`[...document.querySelectorAll('.scholay-segmented button')].find(e => e.textContent === 'Source text').click()`);
  await b.waitFor(`document.querySelector('.scholay-fulltext-block') !== null`);
  const cites = await text(".scholay-fulltext-block a.scholay-cite");
  ok("source text: each citation as written is a link to its source", cites.includes("@smith2019, p. 12") || cites.includes("[@smith2019, p. 12]"), cites.join(" / "));
  ok("source text: footnotes are marks, the definition shown where written", (await text(".scholay-fulltext-chapter sup.footnote-ref")).length === 2 && (await text(".footnote-def")).some((s) => s.includes("page's foot")));
  await b.evaluate(`document.querySelector('a.scholay-cite').click()`);
  await b.waitFor(`document.querySelector('.notice') !== null`);
  ok("source text: a citation's link asks the engine where (citations.at)", (await text(".notice")).some((s) => /file/.test(s)), (await text(".notice")).join());

  // ── A comment's place ──
  await go("comments");
  await b.waitFor(`document.querySelectorAll('.scholay-comment-place.is-clickable').length === 2`);
  await b.evaluate(`[...document.querySelectorAll('.scholay-comment-place.is-clickable')].find(e => e.textContent === 'Prices').click()`);
  await b.waitFor(`location.hash.includes('chapter=') && document.querySelector('.scholay-fulltext-body [data-path]') !== null`);
  await sleep(300);
  const jump = await b.evaluate(`(() => { const s = [...document.querySelectorAll('[data-path]')].find(e => e.dataset.path === ${JSON.stringify(added.path)}); const body = document.querySelector('.scholay-fulltext-body'); return { body: body.scrollTop, app: document.querySelector('.scholay-app').scrollTop, top: Math.round(s.getBoundingClientRect().top - body.getBoundingClientRect().top) }; })()`);
  const end = await b.evaluate(`(() => { const body = document.querySelector('.scholay-fulltext-body'); return body.scrollHeight - body.clientHeight; })()`);
  // The last chapter is short: brought as far up as the text goes.
  ok("comments: a place scrolls the text, not the frame, to its chapter", jump.body > 0 && jump.app === 0 && (Math.abs(jump.top) < 40 || Math.abs(jump.body - end) < 2), JSON.stringify(jump));
  await go("comments");
  await b.waitFor(`document.querySelectorAll('.scholay-comment-place.is-clickable').length >= 2`);
  await b.evaluate(`[...document.querySelectorAll('.scholay-comment-place.is-clickable')].find(e => e.textContent.includes('appendix')).click()`);
  await b.waitFor(`[...document.querySelectorAll('.notice')].some(n => n.textContent.includes('not a chapter'))`);
  ok("comments: a place that is not a chapter is said", true);

  // ── Versions ──
  await go("versions");
  await b.waitFor(`document.querySelector('.scholay-proposal') !== null`);
  ok("versions: the lists with their counts", (await text(".scholay-segmented button")).join("|").startsWith("To decide 1"), (await text(".scholay-segmented button")).join("|"));
  await b.evaluate(`document.querySelector('.scholay-page-head-actions .clickable-icon').focus(); document.querySelector('.scholay-page-head-actions .clickable-icon').click()`);
  await b.waitFor(`document.querySelector('.menu') !== null`);
  ok("versions: the menu has the focus on its first item", await b.evaluate(`document.activeElement?.classList.contains('menu-item')`));
  await b.key("ArrowDown");
  await b.key("Escape");
  await sleep(100);
  ok("versions: Escape closes the menu and the More button has the focus again", await b.evaluate(`!document.querySelector('.menu') && document.activeElement === document.querySelector('.scholay-page-head-actions .clickable-icon')`));

  // ── An agent's words, as the Assistant draws them (renderAgentMarkdown), with Chromium's own parser ──
  // The renderer is bundled here and put in the page, then given hostile text; what it draws is put in the page so
  // that anything that could run would run.
  const { buildSync } = await import("esbuild");
  const bundle = buildSync({ entryPoints: [path.join(root, "src/ui/markdown.ts")], bundle: true, write: false, format: "iife", globalName: "__agentMarkdown", target: "es2022" }).outputFiles[0].text;
  await b.evaluate(bundle);
  const hostile = [
    '<img src=x onerror="window.__pwned=1"> <script>window.__pwned=2</script> <svg onload="window.__pwned=3"></svg>',
    "<iframe src=\"javascript:window.__pwned=4\"></iframe>\n\n<details open ontoggle=\"window.__pwned=5\">x</details>",
    "[js](javascript:window.__pwned=6) [data](data:text/html,<script>parent.__pwned=7</script>) [vb](vbscript:x) [rel](/session) [hash](#/projects)",
    "![svg](data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9ImFsZXJ0KDEpIi8+) ![web](https://example.invalid/x.png) ![x](javascript:window.__pwned=8)",
    "<a href=\"https://example.invalid\" onclick=\"window.__pwned=9\">a</a> [x](https://example.invalid \"t\\\" onmouseover=\\\"window.__pwned=10\")",
    "```html\n<script>window.__pwned=11</script>\n```\n\n| a | <b onmouseover=x>b</b> |\n| - | - |\n| <style>*{display:none}</style> | c |",
    "See www.example.invalid, <https://example.invalid/b>, ~~gone~~.\n\n- [ ] open",
  ];
  const drawn = await b.evaluate(`(async () => {
    const box = document.body.appendChild(document.createElement('div'));
    for (const text of ${JSON.stringify(hostile)}) __agentMarkdown.renderAgentMarkdown(box.appendChild(document.createElement('div')), text);
    await new Promise((r) => setTimeout(r, 500));
    const all = [...box.querySelectorAll('*')];
    const out = {
      pwned: window.__pwned ?? null,
      tags: [...new Set(all.map((e) => e.tagName.toLowerCase()))].sort(),
      handlers: all.flatMap((e) => [...e.attributes].map((a) => a.name)).filter((n) => /^on/i.test(n)),
      hrefs: [...box.querySelectorAll('[href]')].map((a) => a.getAttribute('href')),
      srcs: [...box.querySelectorAll('[src]')].map((a) => a.getAttribute('src')),
      styles: all.filter((e) => e.hasAttribute('style')).length,
      text: box.textContent.includes('<script>window.__pwned=11</script>') && box.textContent.includes('www.example.invalid') && box.textContent.includes('~~gone~~') && box.textContent.includes('[ ] open'),
    };
    box.remove();
    return out;
  })()`);
  ok(
    "agent text in Chromium: nothing runs, no handler, no element but the reading's, only http(s) links, no address loaded",
    drawn.pwned === null &&
      drawn.handlers.length === 0 &&
      drawn.styles === 0 &&
      drawn.srcs.length === 0 &&
      drawn.hrefs.every((h) => /^https:\/\/example\.invalid/.test(h)) &&
      drawn.tags.every((t) => ["a", "blockquote", "br", "code", "div", "em", "li", "p", "pre", "strong", "table", "tbody", "td", "th", "thead", "tr", "ul"].includes(t)) &&
      drawn.text,
    JSON.stringify(drawn),
  );
  ok("no errors in the console", !b.logs.some((l) => l.startsWith("error") || l.startsWith("exception")), b.logs.filter((l) => l.startsWith("error") || l.startsWith("exception")).join(" | "));
} catch (e) {
  failed = true;
  console.error(e);
  try {
    console.error("AT", await b.evaluate(`location.href + " | " + document.body.innerText.slice(0, 600)`));
  } catch {
    // The browser is gone.
  }
} finally {
  console.log(results.join("\n"));
  b?.close();
  stopAll();
  await sleep(300);
  if (!process.argv.includes("--keep")) fs.rmSync(dir, { recursive: true, force: true });
  else console.log(`Kept ${dir}`);
}
const fails = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`${results.length - fails} passed, ${fails} failed`);
process.exit(failed || fails ? 1 : 0);
