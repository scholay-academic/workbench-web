/**
 * The Data page's linked datasets: the Open button goes only to a web address. The panel opens no file itself;
 * files are opened or shown only through the engine's `open` and `reveal` host requests.
 */
import "./support/dom.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { webLink } from "../src/pages/data.ts";

test("Data: a linked dataset opens only at an http or https address", () => {
  assert.equal(webLink("https://example.org/data.csv"), "https://example.org/data.csv");
  assert.equal(webLink(" http://example.org/x "), "http://example.org/x");
  for (const bad of ["file:///etc/passwd", "javascript:alert(1)", "obsidian://open?path=/tmp", "vscode://file/tmp/x", "data:text/html,x", "/tmp/x.csv", "not a url", ""]) {
    assert.equal(webLink(bad), null, bad);
  }
});
