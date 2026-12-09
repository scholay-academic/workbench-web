/**
 * The chapter editor's save against a fake frame (tests/support/dom.ts): what it asks the engine, and what it says,
 * in the cases a real engine does not easily give (an acceptance whose answer is lost). Saving, a refusal over a
 * chapter changed on disk and a waiting proposal are also checked against a real engine by scripts/e2e.mjs.
 */
import "./support/dom.ts";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { EditorView } from "@codemirror/view";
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

function answers(o: { history?: unknown[]; accept?: () => unknown; proposal?: () => unknown } = {}) {
  return (m: string) => {
    if (m === "manuscript.overview") return overview;
    if (m === "manuscript.chapter") return chapter;
    if (m === "manuscript.history") return o.history ?? [];
    if (m === "manuscript.propose") return { id: "c1", status: "proposed", files: [{ path: "chapters/one.md", version: "d1" }] };
    if (m === "manuscript.accept") return o.accept ? o.accept() : { id: "c1", status: "accepted", files: [{ path: "chapters/one.md", version: "d2" }] };
    if (m === "manuscript.proposal") return o.proposal ? o.proposal() : { id: "c1", status: "proposed" };
    return [];
  };
}

async function open(f: ReturnType<typeof fakeContext>) {
  await editor.mount(document.body, f.ctx);
  await settle();
  const view = EditorView.findFromDOM(document.querySelector(".cm-editor") as HTMLElement)!;
  view.dispatch({ changes: { from: view.state.doc.length, insert: "More.\n" } });
  return view;
}
const saveButton = () => $$(".scholay-editor-page button").find((b) => b.textContent?.includes("Save"));

test("Editor: a save is proposed with its title and accepted at once", async () => {
  const f = fakeContext(answers(), { params: { chapter: "chapters/one.md" } });
  await open(f);
  click(saveButton());
  await settle();
  const propose = f.calls.find((c) => c.method === "manuscript.propose")!;
  assert.equal(propose.params.change.title, "Written in the editor");
  assert.deepEqual(propose.params.change.edits[0], { path: "chapters/one.md", version: "d1", before: chapter.text, after: `${chapter.text}More.\n`, whole: true });
  assert.ok(f.calls.some((c) => c.method === "manuscript.accept"));
  assert.ok(f.notices.includes("Your writing is recorded as a version"));
});

test("Editor: an acceptance whose answer is lost is read back from the proposal, not reported as not saved", async () => {
  const f = fakeContext(
    answers({
      accept: () => {
        throw new Error("The connection to the engine was lost");
      },
      proposal: () => ({ id: "c1", status: "accepted", results: { "chapters/one.md": "d2" } }),
    }),
    { params: { chapter: "chapters/one.md" } },
  );
  await open(f);
  click(saveButton());
  await settle();
  assert.ok(f.calls.some((c) => c.method === "manuscript.proposal"));
  assert.ok(!f.calls.some((c) => c.method === "manuscript.discard"));
  assert.ok(f.notices.includes("Your writing is recorded as a version"));
  assert.ok(!$$(".scholay-editor-notices").some((n) => n.textContent?.includes("Not saved")));
  assert.equal(document.querySelector(".scholay-editor-state")?.textContent, "Saved");
});

test("Editor: an acceptance with no answer and no accepted record is not saved; the proposal is turned down", async () => {
  const f = fakeContext(
    answers({
      accept: () => {
        throw new Error("The connection to the engine was lost");
      },
    }),
    { params: { chapter: "chapters/one.md" } },
  );
  await open(f);
  click(saveButton());
  await settle();
  assert.ok(f.calls.some((c) => c.method === "manuscript.discard"));
  assert.match(document.querySelector(".scholay-editor-notices")?.textContent ?? "", /Not saved: The connection to the engine was lost/);
  assert.equal(document.querySelector(".scholay-editor-state")?.textContent, "Unsaved changes");
});

test("Editor: with a proposal waiting on the chapter, a save asks first; declined, nothing is proposed", async () => {
  const waiting = [{ kind: "change", version: null, changeId: "w1", change: { paths: ["chapters/one.md"], source: "ai" } }];
  const f = fakeContext(answers({ history: waiting }), { params: { chapter: "chapters/one.md" } });
  await open(f);
  click(saveButton());
  await settle();
  const dialog = document.querySelector("dialog");
  assert.match(dialog?.textContent ?? "", /1 proposal waits for a decision on this chapter\. Saving your text records it as a version/);
  click([...document.querySelectorAll<HTMLElement>("dialog button")].find((b) => b.textContent === "Cancel"));
  await settle();
  assert.ok(!f.calls.some((c) => c.method === "manuscript.propose"));
  assert.match(document.querySelector(".scholay-editor-notices")?.textContent ?? "", /Not saved: A proposal waits for a decision on this chapter\./);

  click(saveButton());
  await settle();
  click([...document.querySelectorAll<HTMLElement>("dialog button")].find((b) => b.textContent === "Save anyway"));
  await settle();
  assert.ok(f.calls.some((c) => c.method === "manuscript.accept"));
});

test("Editor: CodeMirror's own words are in the person's language", async () => {
  setLanguage("zh");
  const f = fakeContext(answers(), { params: { chapter: "chapters/one.md" } });
  const view = await open(f);
  for (const p of ["Find", "Replace", "replace all", "Go to line", "Completions", "Control character"]) assert.notEqual(view.state.phrase(p), p, p);
  setLanguage("ja");
  document.body.replaceChildren();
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
