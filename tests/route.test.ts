import assert from "node:assert/strict";
import { test } from "node:test";
import { formatRoute, parseRoute } from "../src/shell/route.ts";
import { pages } from "../src/pages/index.ts";

test("the address after # names the page, the project and the page's parameters", () => {
  assert.deepEqual(parseRoute("#/source?project=p1&asset=a2&page=4"), { page: "source", project: "p1", params: { asset: "a2", page: "4" } });
  assert.deepEqual(parseRoute(""), { page: "projects", project: null, params: {} });
  assert.deepEqual(parseRoute("#/../etc"), { page: "projects", project: null, params: {} });
  const r = { page: "citations", project: "p 1", params: { key: "smith2020" } };
  assert.deepEqual(parseRoute(formatRoute(r)), r);
});

test("every page is registered once, with a module of its own", () => {
  const ids = pages.map((p) => p.meta.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const p of pages) {
    assert.match(p.meta.id, /^[a-z][a-z0-9-]*$/);
    assert.equal(typeof p.mount, "function");
  }
  for (const id of ["projects", "library", "citations", "output", "data", "progress", "assistant", "comments", "versions", "change-review"]) assert.ok(ids.includes(id), id);
});
