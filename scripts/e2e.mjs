// The whole panel against a real engine, in Playwright's headless Chromium. It builds the panel, starts the built
// engine named by SCHOLAY_ENGINE on a fresh data folder of its own (never the live one: projects and library files
// in folders of its own too), makes content through the engine's operations (a library record with a PDF, a paper
// project whose Markdown chapter cites it, two versions, a comment, a dataset, an HTML build, an analysis run, an
// occasion with things to do), signs in through the door's own form as a person would, and visits every page in
// English, Chinese and Japanese, with a screenshot each and the console watched. It opens a menu from the keyboard
// and checks the sidebar names no two entries alike. It writes in the chapter editor as a person would (opened from
// Whole text, a key completed from the library, saved through manuscript.write: a new version in manuscript.history
// recorded as written by hand), and checks that a save over a chapter changed on disk under the editor, and a save
// while a proposal waits on the chapter, are refused as the engine words them and nothing is written. In Chinese and
// Japanese it opens the editor's find panel and completion list.
// Everything it starts is stopped and its folder removed.
//
//   SCHOLAY_ENGINE=/path/to/engine.mjs SCHOLAY_PLAYWRIGHT=/folder/holding/node_modules/playwright node scripts/e2e.mjs [--keep] [--out <folder>]
//
// SCHOLAY_PLAYWRIGHT names a folder where `playwright` is installed (`npm install playwright` there, then
// `PLAYWRIGHT_BROWSERS_PATH=<that folder>/browsers npx playwright install chromium-headless-shell`); without it,
// `playwright` is looked for from this repository. Playwright finds its browsers in PLAYWRIGHT_BROWSERS_PATH, or in
// its default cache when that is unset; when it is unset and <SCHOLAY_PLAYWRIGHT>/browsers exists, this script sets
// it to that folder. Screenshots, the results and the engine's log go to --out (a new temporary folder by default,
// printed at the end). The exit status is 1 when any check fails. However the run ends (a failed check, a browser
// that does not start, an exception, Ctrl-C), the engine is stopped and its data folder removed (unless --keep).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const keep = args.includes("--keep");
const outArg = args.includes("--out") ? args[args.indexOf("--out") + 1] : undefined;

const enginePath = process.env.SCHOLAY_ENGINE;
if (!enginePath || !fs.existsSync(enginePath)) {
  console.error("Name a built engine: SCHOLAY_ENGINE=/path/to/engine.mjs node scripts/e2e.mjs");
  process.exit(1);
}
let chromium;
if (process.env.SCHOLAY_PLAYWRIGHT && !process.env.PLAYWRIGHT_BROWSERS_PATH) {
  const browsers = path.join(path.resolve(process.env.SCHOLAY_PLAYWRIGHT), "browsers");
  if (fs.existsSync(browsers)) process.env.PLAYWRIGHT_BROWSERS_PATH = browsers;
}
try {
  const from = process.env.SCHOLAY_PLAYWRIGHT ? path.join(path.resolve(process.env.SCHOLAY_PLAYWRIGHT), "package.json") : path.join(root, "package.json");
  ({ chromium } = createRequire(from)("playwright"));
} catch {
  console.error("Playwright was not found. Install it in a folder of its own and name it: SCHOLAY_PLAYWRIGHT=/that/folder");
  process.exit(1);
}
if (spawnSync(process.execPath, [path.join(root, "scripts/build.mjs")], { stdio: "inherit" }).status !== 0) process.exit(1);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scholay-panel-e2e-"));
const data = path.join(dir, "data");
const out = path.resolve(outArg ?? fs.mkdtempSync(path.join(os.tmpdir(), "scholay-panel-e2e-out-")));
fs.mkdirSync(out, { recursive: true });
const results = [];
const ok = (name, pass, detail = "") => {
  results.push(`${pass ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  console.log(results.at(-1));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── A two-page PDF, written here so the check needs no file of its own (Helvetica, which a PDF need not embed) ──
function writePdf(file, pages) {
  const objects = [];
  const add = (body) => objects.push(body) && objects.length;
  const catalog = add("");
  const tree = add("");
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const kids = [];
  for (const lines of pages) {
    const text = lines.map(([size, s], i) => `BT /F1 ${size} Tf 72 ${720 - i * 28} Td (${s.replace(/[\\()]/g, "\\$&")}) Tj ET`).join("\n");
    const content = add(`<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`;
  objects[tree - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = Buffer.byteLength(pdf);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  fs.writeFileSync(file, pdf);
}

// ── The engine, on its own data folder ──
const engine = spawn(process.execPath, ["--experimental-sqlite", "--no-warnings", enginePath, data, "--serve", "--static", path.join(root, "dist")], {
  env: { ...process.env, SCHOLAY_PROJECTS_ROOT: path.join(dir, "projects"), SCHOLAY_LIBRARY_ROOT: path.join(dir, "library"), SCHOLAY_IDLE_MS: "900000" },
  stdio: ["ignore", "pipe", "pipe"],
});
let engineLog = "";
engine.stdout.on("data", (b) => (engineLog += b));
engine.stderr.on("data", (b) => (engineLog += b));
let browser;
let page;
let stopping;
const stop = () => (stopping ??= stopOnce());
const stopOnce = async () => {
  await browser?.close().catch(() => {});
  if (engine.exitCode === null) {
    const gone = new Promise((r) => engine.once("exit", r));
    engine.kill("SIGTERM");
    await Promise.race([gone, sleep(5000)]);
    if (engine.exitCode === null) engine.kill("SIGKILL");
  }
  ok("engine stopped", engine.exitCode !== null || engine.signalCode !== null, `exit ${engine.exitCode} signal ${engine.signalCode}`);
  fs.writeFileSync(path.join(out, "results.txt"), results.join("\n") + "\n");
  fs.writeFileSync(path.join(out, "engine.log"), engineLog);
  if (!keep) fs.rmSync(dir, { recursive: true, force: true });
  const failed = results.filter((r) => r.startsWith("FAIL")).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed. Screenshots and results: ${out}${keep ? `\nData kept: ${dir}` : ""}`);
  return failed;
};
// Whatever ends the run, the engine is stopped and its folder removed before the process exits.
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
let lock;
for (let i = 0; i < 200 && !lock; i++) {
  await sleep(100);
  try {
    const l = JSON.parse(fs.readFileSync(path.join(data, "serve.json"), "utf8"));
    if (l.pid === engine.pid) lock = l;
  } catch {}
}
if (!lock) {
  console.error("The engine opened no served door.\n" + engineLog);
  await stop();
  process.exit(1);
}
ok("engine: served door open", true, lock.url);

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
const localDay = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// ── Content, through operations ──
const ids = {};
try {
  const pdf = path.join(dir, "river.pdf");
  writePdf(pdf, [
    [[20, "Memory and Ritual in River Towns"], [12, "Ann Smith, 2020"], [16, "1 Introduction"], [11, "River towns keep their memory in ritual. This short paper was made to test the panel."], [16, "2 Method"], [11, "Interviews were held with residents over two seasons."]],
    [[16, "3 Findings"], [11, "The morning alms round is the clearest case of a ritual that holds a town's memory."]],
  ]);
  const imp = await call("library.import", { files: [pdf] });
  const snap = await call("library.snapshot");
  const asset = snap.assets.find((a) => a.name === "river.pdf");
  const item = snap.items.find((i) => i.id === asset.itemId);
  ids.asset = asset.id;
  ids.item = item.id;
  await call("library.save", {
    item: { id: item.id, title: "Memory and Ritual in River Towns", authors: "Smith, Ann", doi: "", keywords: "ritual; memory", annotation: "", metadata: { ...item.metadata, year: "2020" }, tagIds: item.tagIds, form: item.form, origin: item.origin, visibility: item.visibility, citekey: "smith2020" },
  });
  const tag = await call("tags.save", { name: "fieldwork" });
  await call("tags.assign", { ids: [item.id], tagId: tag.id, add: true });
  ok("library: a record with a PDF imported and edited", !!imp && !!asset);
  try {
    await call("sources.buildEdition", { assetId: asset.id });
  } catch (e) {
    ok("library: edition build started", false, e.message);
  }

  const project = await call("projects.create", { name: "River towns paper", genre: "paper" });
  ids.project = project.id;
  await call("scope.add", { projectId: project.id, ids: [item.id] });
  await call("scope.setRole", { projectId: project.id, ids: [item.id], role: "to-cite" });
  const projectRoot = (await call("projects.list")).find((p) => p.id === project.id).root;
  const chapter = (await call("manuscript.overview", { projectId: project.id })).chapters[0];
  const file = path.join(projectRoot, chapter.path);
  ids.chapter = chapter.path;
  ids.file = file;
  ok("project: a paper with a Markdown chapter", chapter.path.endsWith(".md"), chapter.path);
  // The chapter is the project's own file in this fresh trial folder; versions are then recorded by the engine.
  const text1 = "# Introduction\n\nRiver towns keep their memory in ritual [@smith2020, p. 2].^[A note at the foot of the page.]\n\n## Method\n\nInterviews were held over two seasons.\n";
  fs.writeFileSync(file, text1);
  ok("manuscript: first version recorded", (await call("manuscript.record", { projectId: project.id })).adopted);
  fs.writeFileSync(file, text1.replace("two seasons", "two dry seasons [@smith2020]"));
  ok("manuscript: second version recorded", (await call("manuscript.record", { projectId: project.id })).adopted);
  await call("comments.add", { projectId: project.id, text: "Say which town the interviews were held in.", author: "supervisor", target: { path: chapter.path, location: "Method" } });
  fs.mkdirSync(path.join(projectRoot, "data"), { recursive: true });
  fs.writeFileSync(path.join(projectRoot, "data", "interviews.csv"), "town,season,interviews\nNorth,dry,12\nSouth,wet,8\nEast,dry,15\n");
  const ds = await call("datasets.register", { projectId: project.id, path: "data/interviews.csv" });
  ok("data: dataset registered", !!ds?.id);
  const occasion = await call("occasions.add", { projectId: project.id, kind: "other", title: "Draft to the supervisor", date: localDay(7), counterpart: "Supervisor" });
  await call("occasions.update", { projectId: project.id, id: occasion.id, addTodo: "Print the draft" });
  await call("occasions.add", { projectId: project.id, kind: "other", title: "First reading", date: localDay(-14) });
  ok("progress: two occasions and a thing to do added", true);
  try {
    const b = await call("outputs.build", { projectId: project.id, formats: ["html"] });
    let last;
    for (let i = 0; i < 120; i++) {
      await sleep(500);
      const r = await call("outputs.builds", { projectId: project.id });
      last = (Array.isArray(r) ? r : (r.builds ?? [])).find((x) => x?.id === b.id);
      if (last && !["queued", "running", "pending"].includes(last.status)) break;
    }
    ok("output: an HTML build ran in the engine's sandbox", !!last && !/fail|error|running/i.test(String(last.status)), String(last?.status));
  } catch (e) {
    ok("output: build started", false, e.message.slice(0, 300));
  }
  try {
    await call("analysis.run", { projectId: project.id, title: "Interviews per town", code: "print('analysis ran')", inputs: [] });
    ok("data: an analysis run", true);
  } catch (e) {
    ok("data: an analysis run", false, e.message.slice(0, 200));
  }
  for (let i = 0; i < 60; i++) {
    const o = await call("sources.overview", { assetId: asset.id });
    if (!o.tasks?.some((t) => t.state === "running" || t.state === "queued")) break;
    await sleep(500);
  }
} catch (e) {
  ok("content made through operations", false, e.message);
  process.exit((await stop()) ? 1 : 0);
}

// ── The browser: Playwright's headless Chromium, a profile of its own ──
const consoleErrors = [];
const where = () => page?.url().split("#")[1] ?? "";
// The door answers the address with its sign-in page and the status 401 until a page key is given; Chromium says
// so in the console, for the door's own page before the panel is loaded. That one line is reported apart and is
// not counted as the panel's error; any other is.
const doorRefusals = [];
const onConsole = (m) => {
  if (m.type() !== "error") return;
  const at = m.location()?.url ?? "";
  if (/status of 401/.test(m.text()) && at === lock.url && !signedInYet) doorRefusals.push(`${m.text()} (${at})`);
  else consoleErrors.push(`[error] ${where()} ${m.text()}${at ? ` (${at})` : ""}`);
};
let signedInYet = false;

try {
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, locale: "en-US" });
  page = await context.newPage();
  page.on("console", onConsole);
  page.on("pageerror", (e) => consoleErrors.push(`[pageerror] ${where()} ${e.message}`));
  // The door's own sign-in form, as a person would use it.
  await page.goto(lock.url);
  await page.waitForSelector('form[action="/session"]', { timeout: 10000 });
  await page.locator('form[action="/session"] input').first().fill(lock.token);
  await Promise.all([
    page.waitForLoadState("load").catch(() => {}),
    page.locator('form[action="/session"] button, form[action="/session"] input[type=submit]').first().click(),
  ]);
  const signedIn = await page.waitForSelector(".scholay-app-side", { timeout: 10000 }).then(
    () => true,
    () => false,
  );
  signedInYet = signedIn;
  ok("door: signed in through its own form", signedIn, signedIn ? "" : `stayed at ${page.url()}: ${(await page.locator("body").innerText()).slice(0, 160)}`);
  if (!signedIn) throw new Error("not signed in");
  await page.waitForFunction(() => !!document.querySelector(".scholay-app-page"), null, { timeout: 15000 });
  const signInErrors = consoleErrors.splice(0);
  ok("console: no error while signing in", signInErrors.length === 0, [...signInErrors, ...doorRefusals.map((r) => `door's sign-in page, not counted: ${r}`)].join(" || ").slice(0, 400));

  const P = ids.project;
  const visits = [
    ["projects", "#/projects"],
    ["project", `#/project?project=${P}`],
    ["library", `#/library?project=${P}`],
    ["record", `#/record?project=${P}&item=${ids.item}`],
    ["source", `#/source?project=${P}&asset=${ids.asset}&page=1`],
    ["edition", `#/edition?project=${P}&asset=${ids.asset}`],
    ["assistant", `#/assistant?project=${P}`],
    ["whole-text", `#/whole-text?project=${P}`],
    ["versions", `#/versions?project=${P}`],
    ["citations", `#/citations?project=${P}`],
    ["data", `#/data?project=${P}`],
    ["output", `#/output?project=${P}`],
    ["template", `#/template?project=${P}`],
    ["progress", `#/progress?project=${P}`],
    ["comments", `#/comments?project=${P}`],
    ["change-review", `#/change-review?project=${P}`],
    ["editor", `#/editor?project=${P}&chapter=${encodeURIComponent(ids.chapter)}`],
  ];
  const registered = await page.evaluate(() => [...document.querySelectorAll(".scholay-project-nav a")].map((a) => new URL(a.href).hash.split("?")[0].slice(2)));
  const visited = new Set(visits.map((v) => v[0]));
  ok("every page in the sidebar is visited", registered.every((id) => visited.has(id)), registered.filter((id) => !visited.has(id)).join(", "));

  const visit = async (name, hash, file) => {
    const before = consoleErrors.length;
    await page.evaluate((h) => (location.hash = h), hash);
    await page.waitForTimeout(400);
    await page.waitForFunction(() => !document.querySelector(".scholay-app-page .scholay-loading"), null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(1000);
    const body = await page.evaluate(() => (document.querySelector(".scholay-app-page")?.innerText ?? "").replace(/\s+/g, " ").trim());
    await page.screenshot({ path: path.join(out, `${file}.png`) });
    const errs = consoleErrors.slice(before);
    const unbuilt = /This page is not built yet/.test(body);
    ok(`page ${name}`, body.length > 0 && !unbuilt && errs.length === 0, `${body.slice(0, 140)}${errs.length ? ` | console: ${errs.join(" / ").slice(0, 300)}` : ""}`);
    return body;
  };
  const sidebar = async (lang) => {
    const labels = await page.evaluate(() => [...document.querySelectorAll(".scholay-project-nav .scholay-nav-section, .scholay-project-nav .scholay-nav-label")].map((e) => [e.classList.contains("scholay-nav-section") ? "section" : "entry", e.textContent.trim()]));
    const entries = labels.filter(([k]) => k === "entry").map(([, v]) => v);
    const twice = entries.filter((v, i) => entries.indexOf(v) !== i);
    const echoed = labels.filter(([k, v], i) => k === "section" && labels[i + 1]?.[1] === v).map(([, v]) => v);
    ok(`sidebar (${lang}): no two entries alike, no heading repeated by its first entry`, !twice.length && !echoed.length, labels.map(([, v]) => v).join(" | "));
  };

  let n = 1;
  for (const [name, hash] of visits) await visit(name, hash, `${String(n++).padStart(2, "0")}-${name}`);
  await sidebar("en");

  // Progress: the occasions made above, the next due first, its thing to do.
  await page.evaluate((h) => (location.hash = h), `#/progress?project=${P}`);
  await page.waitForSelector(".scholay-occasion", { timeout: 10000 }).catch(() => {});
  const progress = await page.evaluate(() => ({
    next: document.querySelector(".scholay-next-due .scholay-title")?.textContent,
    rows: [...document.querySelectorAll(".scholay-occasion .scholay-title")].map((e) => e.textContent),
    past: document.querySelector(".scholay-occasion.is-past .scholay-title")?.textContent,
    todo: document.querySelector(".scholay-occasion-todos label")?.textContent,
  }));
  ok("progress: the next due, the timeline in date order, a thing to do", progress.next === "Draft to the supervisor" && progress.rows.join("|") === "First reading|Draft to the supervisor" && progress.past === "First reading" && progress.todo === "Print the draft", JSON.stringify(progress));

  // ── The chapter editor: opened from Whole text, written in, saved through the engine as a version ──
  {
    const versionsOf = async () => (await call("manuscript.history", { projectId: P })).filter((r) => r.kind === "change" && r.version !== null);
    const openProposals = async () => (await call("manuscript.history", { projectId: P })).filter((r) => r.kind === "change" && r.version === null);
    const before = await versionsOf();
    await page.evaluate((h) => (location.hash = h), `#/whole-text?project=${P}`);
    await page.waitForSelector(".scholay-edit-chapter", { timeout: 10000 });
    await page.locator(".scholay-edit-chapter").first().click();
    await page.waitForSelector(".scholay-editor .cm-content", { timeout: 10000 });
    const opened = await page.evaluate(() => ({
      hash: location.hash,
      text: document.querySelector(".scholay-editor .cm-content")?.textContent ?? "",
      keys: [...document.querySelectorAll(".scholay-editor .sm-cite-key")].map((e) => e.textContent),
      notes: [...document.querySelectorAll(".scholay-editor .sm-note-mark")].map((e) => e.textContent),
      outline: [...document.querySelectorAll(".scholay-outline-item")].map((e) => e.textContent),
      state: document.querySelector(".scholay-editor-state")?.textContent,
      save: document.querySelector(".scholay-editor-page .mod-cta")?.disabled,
    }));
    ok(
      "editor: opened from Whole text with the chapter, its citations and note marked, its outline",
      opened.hash.startsWith("#/editor") && opened.text.includes("River towns keep their memory") && opened.keys.includes("@smith2020") && opened.notes.includes("^[") && opened.outline.join("|") === "Introduction|Method" && opened.save === true,
      JSON.stringify(opened).slice(0, 400),
    );
    await page.screenshot({ path: path.join(out, "editor-opened.png") });

    // Write at the end, as a person types; the key is completed from the library through citations.candidates.
    await page.locator(".scholay-editor .cm-content").click();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+End" : "Control+End");
    await page.keyboard.type("\nThe alms round holds the town's memory [@smi");
    const offered = await page.waitForSelector(".cm-tooltip-autocomplete li", { timeout: 8000 }).then(
      async () => page.evaluate(() => [...document.querySelectorAll(".cm-tooltip-autocomplete li")].map((e) => e.textContent)),
      () => [],
    );
    await page.screenshot({ path: path.join(out, "editor-completion.png") });
    await page.keyboard.press("Enter");
    await page.keyboard.type(", p. 2].");
    const typed = await page.evaluate(() => document.querySelector(".scholay-editor .cm-content")?.textContent ?? "");
    ok("editor: a citation key completed from the library", offered.some((o) => o.includes("smith2020")) && typed.includes("[@smith2020, p. 2]."), `${offered.join(" | ")} || ${typed.slice(-80)}`);
    const dirty = await page.evaluate(() => ({ state: document.querySelector(".scholay-editor-state")?.textContent, save: document.querySelector(".scholay-editor-page .mod-cta")?.disabled }));
    ok("editor: unsaved text is said and Save is offered", dirty.state === "Unsaved changes" && dirty.save === false, JSON.stringify(dirty));

    await page.locator(".scholay-editor-page .mod-cta").click();
    await page.waitForFunction(() => document.querySelector(".scholay-editor-state")?.textContent === "Saved", null, { timeout: 15000 }).catch(() => {});
    const after = await versionsOf();
    const newest = after[0];
    const onDisk = fs.readFileSync(ids.file, "utf8");
    ok(
      "editor: Save makes a new version in manuscript.history, written by hand (manuscript.write), the file written by the engine",
      after.length === before.length + 1 && newest?.change?.status === "accepted" && newest?.change?.source === "manual" && newest?.change?.acceptedVia === "hand" && newest?.change?.title === "Written in the editor" && newest?.change?.paths?.includes(ids.chapter) && onDisk.includes("The alms round holds the town's memory [@smith2020, p. 2].") && (await openProposals()).length === 0,
      `versions ${before.length} -> ${after.length}; newest ${JSON.stringify(newest?.change ?? null)}`,
    );
    await page.screenshot({ path: path.join(out, "editor-saved.png") });

    // The saved citation's record on hover, from the engine's reading of the saved chapter.
    await page.waitForTimeout(500);
    await page.locator(".scholay-editor .sm-cite-key").last().hover();
    const hovered = await page.waitForSelector(".scholay-editor-hover", { timeout: 8000 }).then(
      async () => page.evaluate(() => document.querySelector(".scholay-editor-hover")?.textContent ?? ""),
      () => "",
    );
    ok("editor: a saved citation shows its record on hover", hovered.includes("Memory and Ritual in River Towns"), hovered.slice(0, 200));
    await page.screenshot({ path: path.join(out, "editor-hover.png") });
    await page.mouse.move(5, 5);

    // A change on disk under the editor: the save is refused as the engine refuses it, and nothing of the editor's
    // text is written. The engine takes in the outside writing first (a fixed point), so that may be a version of its
    // own; no version written in the editor is added.
    await page.locator(".scholay-editor .cm-content").click();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+End" : "Control+End");
    await page.keyboard.type("\nA sentence written in the editor.");
    const outside = onDisk + "\nA sentence written in another editor.\n";
    fs.writeFileSync(ids.file, outside);
    const fromEditor = async () => (await versionsOf()).filter((r) => r.change?.title === "Written in the editor").length;
    const versionsBefore = (await versionsOf()).length;
    const editorBefore = await fromEditor();
    await page.locator(".scholay-editor-page .mod-cta").click();
    await page.waitForSelector(".scholay-editor-notices .scholay-notice", { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(800);
    const refused = await page.evaluate(() => ({
      notices: [...document.querySelectorAll(".scholay-editor-notices .scholay-notice")].map((e) => e.textContent),
      state: document.querySelector(".scholay-editor-state")?.textContent,
      text: document.querySelector(".scholay-editor .cm-content")?.textContent ?? "",
    }));
    const diskNow = fs.readFileSync(ids.file, "utf8");
    ok(
      "editor: a save over a chapter changed on disk is refused; the file and the editor's text are kept",
      refused.notices.some((n) => n.includes(`Not saved: ${ids.chapter} changed since the editor opened it; nothing was written`)) && diskNow === outside && refused.text.includes("A sentence written in the editor.") && refused.state === "Unsaved changes" && (await fromEditor()) === editorBefore && (await versionsOf()).length <= versionsBefore + 1 && (await openProposals()).length === 0,
      JSON.stringify({ notices: refused.notices, versions: `${versionsBefore} -> ${(await versionsOf()).length}`, newest: (await versionsOf())[0]?.change ?? null }).slice(0, 600),
    );
    await page.screenshot({ path: path.join(out, "editor-refused.png") });

    // The person chooses to load the chapter as it is now: asked first, then the editor holds the file's text.
    const load = page.locator(".scholay-editor-notices button, .scholay-editor-notices a", { hasText: "Load the chapter as it is now" }).first();
    if (await load.count()) {
      await load.click();
      await page.locator(".modal button.mod-warning, dialog button.mod-warning").first().click();
      await page.waitForTimeout(800);
    }
    const reloaded = await page.evaluate(() => ({ text: document.querySelector(".scholay-editor .cm-content")?.textContent ?? "", state: document.querySelector(".scholay-editor-state")?.textContent }));
    ok("editor: the chapter as it is now is loaded after the person agrees", reloaded.text.includes("A sentence written in another editor.") && !reloaded.text.includes("A sentence written in the editor.") && reloaded.state === "Saved", JSON.stringify(reloaded).slice(0, 200));
    // The outside edit is taken in as the engine takes a person's own writing, so later pages see a clean manuscript.
    await call("manuscript.record", { projectId: P });

    // Versions opens the chapter too (one chapter: at once).
    await page.evaluate((h) => (location.hash = h), `#/versions?project=${P}`);
    await page.waitForSelector(".scholay-page-head-actions button", { timeout: 10000 });
    await page.locator(".scholay-page-head-actions button", { hasText: "Open the chapter" }).first().click();
    const fromVersions = await page.waitForSelector(".scholay-editor .cm-content", { timeout: 10000 }).then(
      () => true,
      () => false,
    );
    ok("editor: opened from Versions", fromVersions && (await page.evaluate(() => location.hash)).startsWith("#/editor"));

    // Unsaved text survives leaving the page: it is back when the chapter is opened again, until the person loads
    // the chapter as it is now.
    await page.locator(".scholay-editor .cm-content").click();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+End" : "Control+End");
    await page.keyboard.type("\nNot saved yet.");
    await page.waitForTimeout(700);
    await page.evaluate((h) => (location.hash = h), `#/whole-text?project=${P}`);
    await page.waitForSelector(".scholay-edit-chapter", { timeout: 10000 });
    await page.locator(".scholay-edit-chapter").first().click();
    await page.waitForSelector(".scholay-editor .cm-content", { timeout: 10000 });
    await page.waitForTimeout(500);
    const back = await page.evaluate(() => ({
      text: document.querySelector(".scholay-editor .cm-content")?.textContent ?? "",
      state: document.querySelector(".scholay-editor-state")?.textContent,
      notices: [...document.querySelectorAll(".scholay-editor-notices .scholay-notice")].map((e) => e.textContent),
    }));
    const untouched = !fs.readFileSync(ids.file, "utf8").includes("Not saved yet.");
    await page.locator(".scholay-editor-notices button", { hasText: "Load the chapter as it is now" }).first().click();
    await page.locator(".modal button.mod-warning, dialog button.mod-warning").first().click();
    await page.waitForTimeout(800);
    const cleared = await page.evaluate(() => ({ text: document.querySelector(".scholay-editor .cm-content")?.textContent ?? "", state: document.querySelector(".scholay-editor-state")?.textContent }));
    ok(
      "editor: unsaved text is back after leaving the page, the file untouched, until the chapter is loaded as it is now",
      back.text.includes("Not saved yet.") && back.state === "Unsaved changes" && back.notices.some((n) => n.includes("Your unsaved text from before is back")) && untouched && !cleared.text.includes("Not saved yet.") && cleared.state === "Saved",
      JSON.stringify({ back: back.notices, cleared: cleared.state }).slice(0, 300),
    );

    // A proposal waits on the chapter: the engine refuses the save, as it words it, and nothing is written; the
    // proposal still waits. Once it is discarded, the same text saves.
    const now = await call("manuscript.chapter", { projectId: P, path: ids.chapter });
    const waiting = await call("manuscript.propose", {
      projectId: P,
      change: { title: "A waiting proposal", reason: "", evidence: [], edits: [{ path: ids.chapter, version: now.version, before: now.text, after: `${now.text}\nA proposed sentence.\n`, whole: true }] },
    });
    await page.locator(".scholay-editor .cm-content").click();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+End" : "Control+End");
    await page.keyboard.type("\nWritten while a proposal waits.");
    const countBefore = (await versionsOf()).length;
    await page.locator(".scholay-editor-page .mod-cta").click();
    await page.waitForFunction(() => [...document.querySelectorAll(".scholay-editor-notices .scholay-notice")].some((n) => n.textContent?.includes("Not saved")), null, { timeout: 10000 }).catch(() => {});
    await page.screenshot({ path: path.join(out, "editor-waiting-proposal.png") });
    const declined = await page.evaluate(() => ({ notices: [...document.querySelectorAll(".scholay-editor-notices .scholay-notice")].map((e) => e.textContent), state: document.querySelector(".scholay-editor-state")?.textContent }));
    const stillWaiting = (await openProposals()).filter((r) => r.changeId === waiting.id && !r.stale).length === 1;
    ok(
      "editor: with a proposal waiting on the chapter, the save is refused as the engine words it; nothing is written",
      declined.state === "Unsaved changes" && declined.notices.some((n) => n.includes(`Not saved: A proposal waits for a decision on ${ids.chapter}; accept or discard it before saving your writing`)) && stillWaiting && (await openProposals()).length === 1 && (await versionsOf()).length === countBefore && !fs.readFileSync(ids.file, "utf8").includes("Written while a proposal waits."),
      JSON.stringify(declined).slice(0, 400),
    );
    await call("manuscript.discard", { projectId: P, changeId: waiting.id });
    await page.locator(".scholay-editor-page .mod-cta").click();
    await page.waitForFunction(() => document.querySelector(".scholay-editor-state")?.textContent === "Saved", null, { timeout: 15000 }).catch(() => {});
    const latest = (await versionsOf())[0];
    ok(
      "editor: once the proposal is discarded, the same text saves as a version written by hand",
      (await versionsOf()).length === countBefore + 1 && latest?.change?.acceptedVia === "hand" && fs.readFileSync(ids.file, "utf8").includes("Written while a proposal waits.") && !fs.readFileSync(ids.file, "utf8").includes("A proposed sentence."),
      JSON.stringify(latest?.change ?? null).slice(0, 200),
    );
  }

  // A menu from the keyboard: a project card's "…" on the Projects page; Escape closes it and gives the focus back.
  await page.evaluate((h) => (location.hash = h), "#/projects");
  await page.waitForSelector(".scholay-project-more", { timeout: 10000 });
  await page.focus(".scholay-project-more");
  await page.keyboard.press("Enter");
  const menuOpen = await page.waitForSelector(".menu .menu-item", { timeout: 3000 }).then(
    () => true,
    () => false,
  );
  const items = await page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].map((e) => e.textContent));
  await page.keyboard.press("Escape");
  const closed = await page.evaluate(() => !document.querySelector(".menu") && document.activeElement?.classList.contains("scholay-project-more"));
  ok("menu: opened from the keyboard, closed by Escape, focus given back", menuOpen && closed, items.join(" | "));

  for (const lang of ["zh", "ja"]) {
    await page.locator(".scholay-app-side-foot select").selectOption(lang);
    await page.waitForTimeout(500);
    for (const [name, hash] of visits) await visit(`${name} (${lang})`, hash, `${lang}-${name}`);
    // The editor's find and replace panel and its completion list are CodeMirror's, in the person's language.
    await page.evaluate((h) => (location.hash = h), `#/editor?project=${P}&chapter=${encodeURIComponent(ids.chapter)}`);
    await page.waitForSelector(".scholay-editor .cm-content", { timeout: 10000 });
    await page.locator(".scholay-editor .cm-content").click();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+f" : "Control+f");
    await page.waitForSelector(".cm-search", { timeout: 5000 }).catch(() => {});
    const panel = await page.evaluate(() => {
      const p = document.querySelector(".cm-search");
      return p ? [...p.querySelectorAll("input[placeholder], button, label")].map((e) => (e.getAttribute("placeholder") ?? e.textContent ?? "").trim()).filter(Boolean) : [];
    });
    await page.screenshot({ path: path.join(out, `${lang}-editor-search.png`) });
    await page.keyboard.press("Escape");
    const english = ["Find", "Replace", "next", "previous", "all", "match case", "regexp", "by word", "replace", "replace all"];
    ok(
      `editor (${lang}): the find and replace panel is translated`,
      panel.length >= 8 && !panel.some((l) => english.includes(l)) && panel.some((l) => (lang === "zh" ? /[一-鿿]/ : /[぀-ヿ一-鿿]/).test(l)),
      panel.join(" | "),
    );
    await page.keyboard.press(process.platform === "darwin" ? "Meta+End" : "Control+End");
    await page.keyboard.type(" [@smi");
    const label = await page.waitForSelector(".cm-tooltip-autocomplete", { timeout: 8000 }).then(
      async () => page.evaluate(() => document.querySelector(".cm-tooltip-autocomplete ul")?.getAttribute("aria-label") ?? ""),
      () => "",
    );
    ok(`editor (${lang}): the completion list's label is translated`, !!label && label !== "Completions", label);
    await page.keyboard.press("Escape");
    // Leave the editor and drop what it kept unsaved, so the next language opens the chapter as it is.
    await page.evaluate((h) => (location.hash = h), `#/whole-text?project=${P}`);
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      for (let i = sessionStorage.length - 1; i >= 0; i--) if (sessionStorage.key(i)?.startsWith("scholay.draft.")) sessionStorage.removeItem(sessionStorage.key(i));
    });
    const side = await page.evaluate(() => document.querySelector(".scholay-app-side")?.innerText.replace(/\s+/g, " ") ?? "");
    ok(`language ${lang}: the sidebar is translated`, lang === "zh" ? /[一-鿿]/.test(side) : /[぀-ヿ]/.test(side));
    await sidebar(lang);
  }
  await page.locator(".scholay-app-side-foot select").selectOption("system");
  ok("console: no error over the whole run", consoleErrors.length === 0, consoleErrors.join(" || ").slice(0, 1500));
} catch (e) {
  ok("browser run", false, e.stack?.slice(0, 600));
  await page?.screenshot({ path: path.join(out, "zz-failure.png") }).catch(() => {});
}
process.exit((await stop()) ? 1 : 0);
