// Copies the interface catalogues from the main repository (its `locales/zh.json` and `locales/ja.json`) into
// `locales/`. The panel's own strings, which the main repository does not have, live apart in `locales/panel/`
// and are never overwritten here.
//
//   node scripts/sync-locales.mjs <path of the main repository, or of its locales folder>
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const given = process.argv[2];
if (!given) {
  console.error("Give the path of the main repository (or of its locales folder).");
  process.exit(1);
}
const candidates = [path.resolve(given, "locales"), path.resolve(given)];
const from = candidates.find((d) => fs.existsSync(path.join(d, "zh.json")) && fs.existsSync(path.join(d, "ja.json")));
if (!from) {
  console.error(`No zh.json and ja.json under ${given}`);
  process.exit(1);
}
const to = path.join(here, "..", "locales");
fs.mkdirSync(to, { recursive: true });
for (const name of ["zh.json", "ja.json"]) {
  const text = fs.readFileSync(path.join(from, name), "utf8");
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${name} is not a catalogue`);
  fs.writeFileSync(path.join(to, name), text);
  console.log(`${name}: ${Object.keys(parsed).length} messages from ${from}`);
}
