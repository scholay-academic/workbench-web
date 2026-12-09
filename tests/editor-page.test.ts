/**
 * The chapter editor's save against a fake frame (tests/support/dom.ts): what it asks the engine, and what it says,
 * in the cases a real engine does not easily give (a save whose answer is lost). Saving, a refusal over a chapter
 * changed on disk and over a waiting proposal are also checked against a real engine by scripts/e2e.mjs.
 */
import "./support/dom.ts";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { EditorView } from "@codemirror/view";
import { EngineCallError } from "@scholay-workbench/protocol";
import { $$, click, fakeContext, settle } from "./support/dom.ts";
import * as editor from "../src/pages/editor.ts";
import { setLanguage } from "../src/i18n/index.ts";

beforeEach(() => {
  document.body.replaceChildren();
  globalThis.sessionStorage?.clear();
  setLanguage("en");
});

const overview = { title: "T", format: "markdown", chapters: [{ path: "chapters/one.md", title: "One", words: 3, version: "d1" }], held: [], job: null };
const chapter = { path: "chapters/one.md", title: "One", version: "d1", text: "# One\n\nText.\n", anchors: [] };

function answers(o: { write?: () => unknown; chapter?: () => unknown } = {}) {
  let reads = 0;
  return (m: string) => {
    if (m === "manuscript.overview") return overview;
    if (m === "manuscript.chapter") return reads++ === 0 || !o.chapter ? chapter : o.chapter();
    if (m === "manuscript.history") return [];
    if (m === "manuscript.write") return o.write ? o.write() : { path: "chapters/one.md", changeId: "c1", version: "d2", written: true };
    return [];
  };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function open(f: ReturnType<typeof fakeContext>) {
  await editor.mount(document.body, f.ctx);
  await settle();
  const view = EditorView.findFromDOM(document.querySelector(".cm-editor") as HTMLElement)!;
  view.dispatch({ changes: { from: view.state.doc.length, insert: "More.\n" } });
  return view;
}
const saveButton = () => $$(".scholay-editor-page button").find((b) => b.textContent?.includes("Save") || b.textContent?.includes("保存"));

test("Editor: a save is the person's writing, through manuscript.write against the version opened", async () => {
  const f = fakeContext(answers(), { params: { chapter: "chapters/one.md" } });
  await open(f);
  click(saveButton());
  await settle();
  const write = f.calls.find((c) => c.method === "manuscript.write")!;
  assert.deepEqual(write.params, { projectId: f.ctx.project!.id, path: "chapters/one.md", version: "d1", text: `${chapter.text}More.\n`, title: "Written in the editor" });
  for (const m of ["manuscript.propose", "manuscript.accept", "manuscript.discard"]) assert.ok(!f.calls.some((c) => c.method === m), m);
  assert.ok(f.notices.includes("Your writing is recorded as a version"));
  assert.equal(document.querySelector(".scholay-editor-state")?.textContent, "Saved");
});

test("Editor: a refusal is said as the engine words it, in the person's language; nothing is read back", async () => {
  setLanguage("zh");
  const f = fakeContext(
    answers({
      write: () => {
        throw new EngineCallError("A proposal waits for a decision on {path}; accept or discard it before saving your writing", "refused", { path: "chapters/one.md", changes: ["w1"] });
      },
    }),
    { params: { chapter: "chapters/one.md" } },
  );
  await open(f);
  click(saveButton());
  await settle();
  assert.equal(f.calls.filter((c) => c.method === "manuscript.chapter").length, 1, "a refusal is not checked against the chapter");
  assert.match(document.querySelector(".scholay-editor-notices")?.textContent ?? "", /chapters\/one\.md 上有一项提议正等待决定；请先接受或放弃它，再保存你的写作/);
  assert.ok(!f.notices.includes("Your writing is recorded as a version"));
});

test("Editor: a conflict and a running job are refused as the engine says, the text kept in the editor", async () => {
  const cases: [string, string, Record<string, string>][] = [
    ["{path} changed since the editor opened it; nothing was written", "conflict", { path: "chapters/one.md", version: "d9" }],
    ["A job is running in this project; save your writing when it ends", "refused", { jobId: "j1" }],
  ];
  for (const [message, code, detail] of cases) {
    document.body.replaceChildren();
    globalThis.sessionStorage?.clear();
    const f = fakeContext(
      answers({
        write: () => {
          throw new EngineCallError(message, code, detail);
        },
      }),
      { params: { chapter: "chapters/one.md" } },
    );
    const view = await open(f);
    click(saveButton());
    await settle();
    const said = message.replace("{path}", "chapters/one.md");
    assert.match(document.querySelector(".scholay-editor-notices")?.textContent ?? "", new RegExp(`Not saved: ${escape(said)}`));
    assert.equal(view.state.doc.toString(), `${chapter.text}More.\n`);
    assert.equal(document.querySelector(".scholay-editor-state")?.textContent, "Unsaved changes");
  }
});

test("Editor: a save whose answer is lost is read back from the chapter, and saved when the text is there", async () => {
  const f = fakeContext(
    answers({
      write: () => {
        throw new EngineCallError("The engine went away", "unavailable");
      },
      chapter: () => ({ ...chapter, version: "d2", text: `${chapter.text}More.\n` }),
    }),
    { params: { chapter: "chapters/one.md" } },
  );
  await open(f);
  click(saveButton());
  await settle();
  assert.ok(f.notices.includes("Your writing is recorded as a version"));
  assert.ok(!$$(".scholay-editor-notices").some((n) => n.textContent?.includes("Not saved")));
  assert.equal(document.querySelector(".scholay-editor-state")?.textContent, "Saved");
});

test("Editor: a save whose answer is lost, and not in the chapter, is not saved; when nothing can be read, not known", async () => {
  const lost = () => {
    throw new EngineCallError("The engine went away", "unavailable");
  };
  const f = fakeContext(answers({ write: lost, chapter: () => chapter }), { params: { chapter: "chapters/one.md" } });
  await open(f);
  click(saveButton());
  await settle();
  assert.match(document.querySelector(".scholay-editor-notices")?.textContent ?? "", /Not saved: The engine went away/);
  assert.equal(document.querySelector(".scholay-editor-state")?.textContent, "Unsaved changes");

  document.body.replaceChildren();
  globalThis.sessionStorage?.clear();
  const g = fakeContext(answers({ write: lost, chapter: lost }), { params: { chapter: "chapters/one.md" } });
  await open(g);
  click(saveButton());
  await settle();
  const text = document.querySelector(".scholay-editor-notices")?.textContent ?? "";
  assert.match(text, /whether your writing was saved is not known/);
  assert.doesNotMatch(text, /Not saved/);
});

test("Editor: a text the chapter already has writes nothing and is said so", async () => {
  const f = fakeContext(answers({ write: () => ({ path: "chapters/one.md", changeId: null, version: "d1", written: false }) }), { params: { chapter: "chapters/one.md" } });
  await open(f);
  click(saveButton());
  await settle();
  assert.ok(f.notices.includes("Nothing has changed since the last version"));
  assert.ok(!f.notices.includes("Your writing is recorded as a version"));
});

test("Editor: CodeMirror's own words are in the person's language", async () => {
  setLanguage("zh");
  const f = fakeContext(answers(), { params: { chapter: "chapters/one.md" } });
  const view = await open(f);
  for (const p of ["Find", "Replace", "replace all", "Go to line", "Completions", "Control character"]) assert.notEqual(view.state.phrase(p), p, p);
  setLanguage("ja");
  document.body.replaceChildren();
  globalThis.sessionStorage?.clear();
  const g = fakeContext(answers(), { params: { chapter: "chapters/one.md" } });
  const view2 = await open(g);
  assert.equal(view2.state.phrase("Find"), "検索");
});

test("Editor: a kept draft holds the text and its version, not the version's text again", async () => {
  const f = fakeContext(answers(), { params: { chapter: "chapters/one.md" } });
  await open(f);
  await new Promise((r) => setTimeout(r, 500));
  const kept = JSON.parse(globalThis.sessionStorage.getItem("scholay.draft.p1.chapters/one.md") ?? "null");
  assert.deepEqual(Object.keys(kept ?? {}).sort(), ["base", "text"]);
});
