import assert from "node:assert/strict";
import { test } from "node:test";
import { useDom } from "./dom.ts";

useDom();
const { safeMime } = await import("../src/pages/assistant-parts.ts");

test("an agent's image is drawn only as an image type", () => {
  assert.equal(safeMime("image/jpeg"), "image/jpeg");
  assert.equal(safeMime("image/svg+xml"), "image/svg+xml");
  assert.equal(safeMime("text/html"), "image/png");
  assert.equal(safeMime("image/png;charset=x"), "image/png");
  assert.equal(safeMime("image/png\ntext/html"), "image/png");
  assert.equal(safeMime(undefined), "image/png");
  assert.equal(safeMime(42), "image/png");
});
