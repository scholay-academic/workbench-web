// Every interface message is written in English through t() or tc() (or marked with an i18n comment) and must be
// translated in zh and ja: in the main repository's catalogues (locales/zh.json, locales/ja.json, copied by
// scripts/sync-locales.mjs and never edited here) or in the panel's own (locales/panel/). This check fails when a
// message is missing from both, when placeholders differ, when the panel's catalogue holds a message no source
// uses, or one the main catalogue already has (it is then taken from there).
//
//   node scripts/i18n-check.mjs [--list]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const call = /\b(?:t|tc|ctx\.t|ctx\.tc)\(\s*(["'`])((?:\\.|(?!\1).)*)\1/g;
const plural = /\btc\(\s*[^,]+,\s*(["'`])((?:\\.|(?!\1).)*)\1\s*,\s*(["'`])((?:\\.|(?!\3).)*)\3/g;
const marked = /\/\*\s*i18n\s*\*\/\s*(["'`])((?:\\.|(?!\1).)*)\1/g;

const unescape = (s) => JSON.parse(`"${s.replace(/"/g, '\\"').replace(/\\'/g, "'").replace(/\\`/g, "`")}"`);

/** The messages the sources use, with the file each is first seen in. */
export function usedMessages(dir) {
  const used = new Map();
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|mjs)$/.test(e.name)) {
        const text = fs.readFileSync(p, "utf8");
        const add = (s) => {
          if (s.includes("${")) return; // a template with an expression is not a key
          const key = unescape(s);
          if (!used.has(key)) used.set(key, path.relative(root, p));
        };
        for (const re of [call, marked]) for (const m of text.matchAll(re)) add(m[2]);
        for (const m of text.matchAll(plural)) {
          add(m[2]);
          add(m[4]);
        }
      }
    }
  };
  walk(dir);
  return used;
}

const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
const read = (f) => JSON.parse(fs.readFileSync(path.join(root, f), "utf8"));

const used = usedMessages(path.join(root, "src"));
if (process.argv.includes("--list")) {
  console.log(JSON.stringify([...used.keys()].sort(), null, 1));
  process.exit(0);
}
let problems = 0;
const say = (text) => {
  console.error(text);
  problems++;
};
for (const locale of ["zh", "ja"]) {
  const main = read(`locales/${locale}.json`);
  const panel = read(`locales/panel/${locale}.json`);
  for (const [key, file] of used) {
    const value = Object.hasOwn(panel, key) ? panel[key] : Object.hasOwn(main, key) ? main[key] : undefined;
    if (value === undefined) say(`${locale}: missing "${key}" (${file})`);
    else if (vars(key) !== vars(value)) say(`${locale}: placeholders differ in "${key}"`);
  }
  for (const key of Object.keys(panel)) {
    if (!used.has(key)) say(`${locale}: unused in locales/panel: "${key}"`);
    if (Object.hasOwn(main, key)) say(`${locale}: "${key}" is in the main catalogue; remove it from locales/panel`);
  }
}
const own = Object.keys(read("locales/panel/zh.json")).length;
if (problems) {
  console.error(`${problems} problem(s) in the catalogues`);
  process.exit(1);
}
console.log(`${used.size} messages, translated in zh and ja (${own} of them the panel's own)`);
