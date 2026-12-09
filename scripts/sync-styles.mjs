// Copies the Obsidian plugin's stylesheet (`apps/obsidian/styles.css` of the main repository) into
// `src/ui/plugin.css`, unchanged. The panel defines the Obsidian variables it uses (`src/ui/tokens.css`), so the
// plugin's classes look the same here and a page can be shared back.
//
//   node scripts/sync-styles.mjs <path of the main repository>
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const given = process.argv[2];
if (!given) {
  console.error("Give the path of the main repository.");
  process.exit(1);
}
const from = [path.resolve(given, "apps/obsidian/styles.css"), path.resolve(given)].find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
if (!from) {
  console.error(`No apps/obsidian/styles.css under ${given}`);
  process.exit(1);
}
const header = `/* Copied unchanged from the main repository's apps/obsidian/styles.css by scripts/sync-styles.mjs. Do not edit here. */\n`;
fs.writeFileSync(path.join(here, "..", "src/ui/plugin.css"), header + fs.readFileSync(from, "utf8"));
console.log(`src/ui/plugin.css from ${from}`);
