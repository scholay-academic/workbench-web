// Builds the panel into dist/ (docs/embedding.md):
//   index.html, app.js, app.css   the page the served door serves (`--static dist`), in a browser or a host's window
//   webview/app.js, webview/app.css  the VS Code webview's build; its page is the extension's (webview-html.js)
//   webview-html.js (+ .d.ts)       the function a VS Code extension makes that page with, under a strict CSP
// Nothing in them is secret: the door serves them to whoever holds its page key.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "dist");
const dev = process.argv.includes("--dev");

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const panel = (entry, outdir) =>
  esbuild.build({
    entryPoints: { app: path.join(root, entry) },
    outdir,
    bundle: true,
    format: "esm",
    platform: "browser",
    target: ["es2022", "chrome110", "safari16", "firefox115"],
    minify: !dev,
    sourcemap: dev ? "inline" : false,
    legalComments: "linked",
    charset: "utf8",
    metafile: true,
    logLevel: "warning",
  });
const results = [await panel("src/main.ts", out), await panel("src/webview.ts", path.join(out, "webview"))];
fs.copyFileSync(path.join(root, "src/index.html"), path.join(out, "index.html"));

// The webview page's maker, for the extension's own process: no dependency, so it is one small module.
const html = await esbuild.build({
  entryPoints: { "webview-html": path.join(root, "src/webview-html.ts") },
  outdir: out,
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: ["es2022"],
  charset: "utf8",
  metafile: true,
  logLevel: "warning",
});
results.push(html);
fs.writeFileSync(
  path.join(out, "webview-html.d.ts"),
  `export type WebviewPage = { base: string; cspSource: string; nonce: string; port: number; lang?: "en" | "zh" | "ja" };
/** The webview's content security policy for this page. */
export declare function webviewCsp(o: Pick<WebviewPage, "cspSource" | "nonce" | "port">): string;
/** The page a VS Code extension gives its webview to show the panel. Throws on a value it will not put in the page. */
export declare function webviewHtml(o: WebviewPage): string;
`,
);

// The licence of every package the bundle holds, written beside it: the notices MIT and ISC ask to go with every copy.
// The packages are those the bundle's inputs come from; a package with no licence file stops the build.
const packages = new Map();
for (const input of results.flatMap((r) => Object.keys(r.metafile.inputs))) {
  const m = /^(?:.*\/)?(node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(input) ?? /^(vendor\/protocol)\//.exec(input);
  if (m) packages.set(path.join(root, m[1]), true);
}
const notices = [];
for (const dir of [...packages.keys()].sort()) {
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  const file = fs.readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(f));
  if (!file) throw new Error(`No licence file in ${path.relative(root, dir)}: say its licence in THIRD_PARTY.md and here`);
  notices.push(`${pkg.name} ${pkg.version} (${pkg.license})\n\n${fs.readFileSync(path.join(dir, file), "utf8").trim()}\n`);
}
const own = fs.readFileSync(path.join(root, "LICENSE"), "utf8").trim();
fs.writeFileSync(
  path.join(out, "THIRD_PARTY_LICENSES.txt"),
  `The panel of Scholay Workbench (app.js, app.css, webview/app.js, webview/app.css, webview-html.js)\n\n${own}\n\n${"=".repeat(78)}\n\napp.js and webview/app.js also hold the following packages, each under its own licence.\n\n${notices.join(`\n${"-".repeat(78)}\n\n`)}`,
);
const sizes = results.flatMap((r) => Object.entries(r.metafile.outputs)).map(([f, o]) => `${path.relative(root, f)} ${(o.bytes / 1024).toFixed(0)} KB`);
console.log(sizes.join("\n"));
