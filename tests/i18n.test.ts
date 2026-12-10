import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { test } from "node:test";
import { resolveLocale, translate, translateCount, translateError, type Catalogues } from "../src/i18n/translate.ts";
import { catalogues } from "../src/i18n/index.ts";

const c: Catalogues = { zh: { "{count} work": "{count} 部作品", "{count} works": "{count} 部作品", "There is no such project": "没有这个项目", "Hello {name}": "你好，{name}" }, ja: {} };

test("translates through the catalogue, and falls back to English", () => {
  assert.equal(translate(c, "zh", "Hello {name}", { name: "A" }), "你好，A");
  assert.equal(translate(c, "ja", "Hello {name}", { name: "A" }), "Hello A");
  assert.equal(translate(c, "en", "Hello {name}"), "Hello {name}");
  assert.equal(translate(c, "en", "{n} of {m}", { n: 1200 }), "1,200 of {m}", "numbers are formatted; a missing value leaves its placeholder");
});

test("counts pick one or many in English", () => {
  assert.equal(translateCount(c, "en", 1, "{count} work", "{count} works"), "1 work");
  assert.equal(translateCount(c, "en", 3, "{count} work", "{count} works"), "3 works");
  assert.equal(translateCount(c, "zh", 3, "{count} work", "{count} works"), "3 部作品");
});

test("an engine error is translated with its detail", () => {
  const e = Object.assign(new Error("There is no such project"), { code: "not_found" });
  assert.equal(translateError(c, "zh", e), "没有这个项目");
  const d = Object.assign(new Error("Hello {name}"), { detail: { name: ["a", "b"] } });
  assert.equal(translateError(c, "zh", d), "你好，a, b");
});

test("the language follows the browser unless chosen", () => {
  assert.equal(resolveLocale("system", ["fr-FR", "ja-JP", "en"]), "ja");
  assert.equal(resolveLocale("system", ["zh-Hans-CN"]), "zh");
  assert.equal(resolveLocale("system", ["fr"]), "en");
  assert.equal(resolveLocale("zh", ["ja"]), "zh");
});

test("the panel's own strings sit beside the main catalogues", () => {
  assert.equal(catalogues.zh["Cancel"], "取消");
  assert.equal(catalogues.zh["Connecting…"], "正在连接…");
  assert.equal(catalogues.ja["Connecting…"], "接続中…");
});

test("every t() string of the panel has zh and ja", () => {
  const out = execFileSync(process.execPath, ["scripts/i18n-check.mjs"], { encoding: "utf8" });
  assert.match(out, /translated in zh and ja/);
});

test("the i18n check finds a string with no translation", () => {
  const dir = "src/pages";
  const file = `${dir}/__untranslated.test-fixture.ts`;
  fs.writeFileSync(file, `export const x = (t: (s: string) => string) => t("A string no catalogue has, for the test");\n`);
  try {
    assert.throws(() => execFileSync(process.execPath, ["scripts/i18n-check.mjs"], { encoding: "utf8", stdio: "pipe" }), /A string no catalogue has/);
  } finally {
    fs.rmSync(file);
  }
});
