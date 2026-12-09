/**
 * The Citations and Template pages against a fake frame (tests/support/dom.ts): what they send to the engine for
 * what the person does. The same pages are checked against a real engine by scripts/check-citations.mjs.
 */
import "./support/dom.ts";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { $$, click, fakeContext, key, settle } from "./support/dom.ts";
import * as citations from "../src/pages/citations.ts";
import * as template from "../src/pages/template.ts";
import { suggest } from "../src/ui/components.ts";

const report = (o: { chosen?: boolean } = {}) => ({
  basis: "citations",
  manuscript: "manuscript/manuscript.yaml",
  cited: [
    { key: "smith2020", text: "", uses: 2, itemId: "i-smith", title: "Social memory", role: "consulted", inScope: true, confidence: o.chosen ? "chosen" : "sure", by: o.chosen ? "choice" : "key", noFile: false },
  ],
  missing: [{ key: "ghost2000", text: "ghost2000", uses: 1, hasEntry: false }],
  uncited: [
    { itemId: "i-a", title: "Work A", role: null, holdsFile: false },
    { itemId: "i-b", title: "Work B", role: "consulted", holdsFile: false },
  ],
});

beforeEach(() => {
  document.body.replaceChildren();
});

const choose = (title: string, value: string) => {
  const row = $$(".scholay-cite-row").find((r) => r.querySelector(".scholay-title")?.textContent === title)!;
  const sel = row.querySelector("select")!;
  sel.value = value;
  sel.dispatchEvent(new Event("change"));
};

test("Citations: Apply sends the pending choices to citations.apply, and Undo calls library.undo with its tokens in reverse", async () => {
  const f = fakeContext((m) => (m === "citations.check" ? report() : m === "citations.apply" ? { cited: 1, consulted: 1, toCite: 0, released: 1, kept: 0, undo: ["u1", "u2"] } : {}));
  await citations.mount(document.body, f.ctx);
  await settle();
  choose("Social memory", "cite");
  choose("Work A", "consulted");
  choose("Work B", "release");
  const apply = $$(".scholay-cite-bar .mod-cta")[0];
  assert.equal(apply.textContent, "Apply 3 choices");
  click(apply);
  await settle();
  const applied = f.calls.find((c) => c.method === "citations.apply");
  assert.deepEqual(applied?.params, { projectId: "p1", cite: ["i-smith"], consulted: ["i-a"], toCite: [], release: ["i-b"] });
  assert.ok(f.notices[0].startsWith("1 set as cited, 1 as consulted"));
  const undo = $$(".scholay-page-head-actions > button").find((b) => b.textContent === "Undo the last change");
  click(undo);
  await settle();
  assert.deepEqual(
    f.calls.filter((c) => c.method === "library.undo").map((c) => c.params),
    [{ token: "u2" }, { token: "u1" }],
  );
});

test("Citations: a found work's menu sends citations.choose with itemId null, and a chosen pairing is taken back with clear", async () => {
  for (const chosen of [false, true]) {
    document.body.replaceChildren();
    const f = fakeContext((m) => (m === "citations.check" ? report({ chosen }) : {}));
    await citations.mount(document.body, f.ctx);
    await settle();
    click($$(".scholay-cite-more")[0]);
    const items = $$(".menu .menu-item");
    assert.deepEqual(
      items.map((i) => i.textContent),
      chosen ? ["Pair with a record…", "None of the library's", "Take back my pairing"] : ["Pair with a record…", "None of the library's"],
    );
    click(items[chosen ? 2 : 1]);
    await settle();
    assert.deepEqual(f.calls.find((c) => c.method === "citations.choose")?.params, chosen ? { projectId: "p1", key: "smith2020", clear: true } : { projectId: "p1", key: "smith2020", itemId: null });
    assert.equal($$(".menu").length, 0, "the menu closed");
  }
});

test("Citations: leaving the page closes its menu, and neither the menu nor the picker writes afterwards", async () => {
  const f = fakeContext((m) => (m === "citations.check" ? report() : m === "citations.candidates" ? [] : {}));
  await citations.mount(document.body, f.ctx);
  await settle();
  click($$(".scholay-cite-more")[0]);
  const none = $$(".menu .menu-item")[1];
  f.leave();
  assert.equal($$(".menu").length, 0, "the menu closed with the page");
  click(none);
  click($$(".scholay-cite-side button").find((b) => b.textContent === "Pair with a record…"));
  await settle();
  assert.equal(f.calls.filter((c) => c.method === "citations.choose").length, 0);
  assert.equal($$("dialog").length, 0, "no picker opened for a page that is gone");
});

test("Citations: a version no longer in the history is not written into another page's address after leaving", async () => {
  let release: (v: unknown) => void = () => undefined;
  const f = fakeContext((m) => (m === "manuscript.history" ? new Promise((r) => (release = r)) : m === "citations.map" ? { chapters: [], sources: [] } : {}), { params: { tab: "map", row: "gone" } });
  void citations.mount(document.body, f.ctx);
  await settle();
  f.leave();
  release([]);
  await settle();
  assert.deepEqual(f.replaced, []);
});

test("The picker: one Escape closes it with text typed; the chosen option is announced", async () => {
  const chosen = suggest<string>({ placeholder: "Search", suggest: async () => ["a", "b"], render: (s, el) => void (el.textContent = s) });
  await settle();
  const input = document.querySelector<HTMLInputElement>(".scholay-suggest input")!;
  assert.equal(input.type, "text");
  assert.ok(document.querySelector("dialog .modal-title")?.classList.contains("scholay-visually-hidden"));
  const options = $$(".scholay-suggest [role=option]");
  assert.equal(options[0].getAttribute("aria-selected"), "true");
  assert.equal(input.getAttribute("aria-activedescendant"), options[0].id);
  key(input, "ArrowDown");
  assert.equal(input.getAttribute("aria-activedescendant"), options[1].id);
  assert.equal(options[1].getAttribute("aria-selected"), "true");
  input.value = "zzzz";
  key(input, "Escape");
  assert.equal(await chosen, null);
  assert.equal($$("dialog").length, 0);
});

test("The picker has no close button over its field, and a click outside closes it", async () => {
  const chosen = suggest<string>({ placeholder: "Search", suggest: async () => [], render: () => undefined });
  await settle();
  assert.equal($$("dialog .modal-close-button").length, 0);
  click(document.querySelector("dialog"));
  assert.equal(await chosen, null);
});

test("Template: a row opens template.source eight lines above its line", async () => {
  const f = fakeContext((m) =>
    m === "template.inspect"
      ? { format: "latex", entry: "main.tex", wordEngine: "pandoc", citationMode: "footnotes", parameters: [{ group: "declarations", name: "geometry", value: "\\geometry{a4paper}", source: "main.tex", line: 40 }], sources: [], issues: [] }
      : m === "template.source"
        ? { from: 32, lines: 100, text: "x", version: "abcdef0123456789" }
        : {},
  );
  await template.mount(document.body, f.ctx);
  await settle();
  click($$(".scholay-param-row.is-declaration")[0]);
  await settle();
  assert.deepEqual(f.calls.find((c) => c.method === "template.source")?.params, { projectId: "p1", path: "main.tex", from: 32, lines: 400 });
});
