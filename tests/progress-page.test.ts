/**
 * The Progress page against a fake frame (tests/support/dom.ts): what it draws from `occasions.list` and what it
 * sends for what the person does. The page is also opened against a real engine by scripts/e2e.mjs.
 */
import "./support/dom.ts";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { $$, click, fakeContext, settle } from "./support/dom.ts";
import * as progress from "../src/pages/progress.ts";
import { today } from "../src/pages/project-shared.ts";

beforeEach(() => {
  document.body.replaceChildren();
});

const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const list = () => ({
  kinds: ["group-meeting", "other"],
  occasions: [
    { id: "o2", kind: "group-meeting", title: "Ahead", date: day(5), counterpart: "Supervisor", todos: [{ id: "t1", text: "Print", done: true }, { id: "t2", text: "Read", done: false }], deliveries: [], comments: 2 },
    { id: "o1", kind: "other", title: "Past", date: day(-10), todos: [], deliveries: [], comments: 0 },
  ],
});

test("Progress: occasions in date order, the next due first, the past faint", async () => {
  const f = fakeContext((m) => (m === "occasions.list" ? list() : {}));
  await progress.mount(document.body, f.ctx);
  await settle();
  assert.deepEqual(f.calls.map((c) => c.method), ["occasions.list"]);
  assert.equal($$(".scholay-next-due .scholay-title")[0].textContent, "Ahead");
  assert.match($$(".scholay-next-due .scholay-meta")[1].textContent!, /Group meeting · due in 5 days \(.+\) · Supervisor/);
  const rows = $$(".scholay-occasion");
  assert.deepEqual(rows.map((r) => r.querySelector(".scholay-title")!.textContent), ["Past", "Ahead"]);
  assert.ok(rows[0].classList.contains("is-past"));
  assert.ok(rows[1].classList.contains("is-next"));
  assert.match(rows[1].querySelector(".scholay-meta")!.textContent!, /1 of 2 things done · 2 comments came back/);
  assert.equal(today().length, 10);
});

test("Progress: a thing to do is ticked through occasions.update, and one is added under its occasion", async () => {
  const f = fakeContext((m) => (m === "occasions.list" ? list() : {}));
  await progress.mount(document.body, f.ctx);
  await settle();
  const box = $$(".scholay-occasion")[1].querySelectorAll<HTMLInputElement>("input[type=checkbox]")[1];
  box.checked = true;
  box.dispatchEvent(new Event("change"));
  await settle();
  assert.deepEqual(f.calls.find((c) => c.method === "occasions.update")?.params, { projectId: "p1", id: "o2", todo: { id: "t2", done: true } });

  click($$(".scholay-occasion")[1].querySelector(".scholay-occasion-add"));
  await settle();
  const input = document.querySelector<HTMLInputElement>("dialog input")!;
  input.value = "  Bring slides ";
  click([...document.querySelectorAll<HTMLElement>("dialog button")].find((b) => b.textContent === "OK"));
  await settle();
  assert.deepEqual(f.calls.filter((c) => c.method === "occasions.update").at(-1)?.params, { projectId: "p1", id: "o2", addTodo: "Bring slides" });
});

test("Progress: opened for an occasion, it marks that one", async () => {
  const f = fakeContext((m) => (m === "occasions.list" ? list() : {}), { params: { occasion: "o1" } });
  await progress.mount(document.body, f.ctx);
  await settle();
  assert.ok(document.querySelector('[data-occasion="o1"]')!.classList.contains("is-focused"));
});

test("Progress: with none recorded it says so; adding one is in the page's head", async () => {
  const f = fakeContext((m) => (m === "occasions.list" ? { kinds: ["other"], occasions: [] } : {}));
  await progress.mount(document.body, f.ctx);
  await settle();
  assert.equal($$(".scholay-next-due").length, 0);
  assert.ok(document.body.textContent!.includes("No occasion is recorded."));
  assert.ok($$(".scholay-page-head-actions button").some((b) => b.textContent === "Add an occasion…"));
});
