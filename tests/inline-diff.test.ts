import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { inlineDiff } from "../src/pages/inline-diff.ts";

const cases: [string, string][] = [
  ["", ""],
  ["same text", "same text"],
  ["The quick brown fox", "The slow brown fox"],
  ["one two three", "one three"],
  ["", "all new"],
  ["all gone", ""],
  ["他们在河边的村子访谈了居民。", "他们在河边的村子采访了三位居民。"],
  ["ひらがなとカタカナ", "ひらがなとカタカナと漢字"],
  ["see 图4－1 (2003:5)", "see 图4－2 (2003: 5-6)"],
  ["a  b\tc\nd", "a b\tc\n\nd"],
];

const join2 = (parts: { text: string }[]) => parts.map((p) => p.text).join("");

test("the parts give back both texts", () => {
  for (const [a, b] of cases) {
    const parts = inlineDiff(a, b);
    assert.equal(join2(parts.filter((p) => p.kind !== "ins")), a);
    assert.equal(join2(parts.filter((p) => p.kind !== "del")), b);
    // Neighbouring parts are never of the same kind.
    for (let i = 1; i < parts.length; i++) assert.notEqual(parts[i].kind, parts[i - 1].kind);
  }
});

test("words are compared whole, Chinese character by character", () => {
  assert.deepEqual(inlineDiff("The quick brown fox", "The slow brown fox"), [
    { kind: "same", text: "The " },
    { kind: "del", text: "quick" },
    { kind: "ins", text: "slow" },
    { kind: "same", text: " brown fox" },
  ]);
  assert.deepEqual(inlineDiff("访谈了居民", "采访了居民"), [
    { kind: "ins", text: "采" },
    { kind: "same", text: "访" },
    { kind: "del", text: "谈" },
    { kind: "same", text: "了居民" },
  ]);
});

// Kept in step with its source: with the main repository at hand (SCHOLAY_MAIN=<its folder>), both give the same parts.
const main = process.env.SCHOLAY_MAIN;
const source = main ? join(main, "packages/core/diff.ts") : "";
test("the same parts as the main repository's packages/core/diff.ts", { skip: !source || !existsSync(source) ? "SCHOLAY_MAIN is not set to the main repository" : false }, async () => {
  const theirs = (await import(pathToFileURL(source).href)) as { inlineDiff: typeof inlineDiff };
  for (const [a, b] of cases) assert.deepEqual(inlineDiff(a, b), theirs.inlineDiff(a, b), `${a} → ${b}`);
});
