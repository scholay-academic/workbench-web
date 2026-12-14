// Packs the panel as `@scholay-workbench/panel` (docs/embedding.md): the built dist/ and the docs, with a package
// manifest of its own, into build/scholay-workbench-panel-<version>.tgz. It does not publish: the manifest is
// private, so `npm publish` refuses it.
//
//   npm run pack:panel
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const own = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
if (spawnSync(process.execPath, [path.join(root, "scripts/build.mjs")], { stdio: "inherit" }).status !== 0) process.exit(1);

const stage = path.join(root, "build", "panel");
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(path.join(stage, "docs"), { recursive: true });
fs.cpSync(path.join(root, "dist"), path.join(stage, "dist"), { recursive: true });
for (const f of ["embedding.md", "decisions.md"]) fs.copyFileSync(path.join(root, "docs", f), path.join(stage, "docs", f));
for (const f of ["LICENSE", "THIRD_PARTY.md"]) fs.copyFileSync(path.join(root, f), path.join(stage, f));
fs.writeFileSync(
  path.join(stage, "README.md"),
  `# @scholay-workbench/panel\n\nThe panel of Scholay Workbench, built, for a host to load: the page the engine's served door serves (\`dist/\`), the VS Code webview build (\`dist/webview/\`) and the function that makes the webview's page (\`@scholay-workbench/panel/webview-html\`). How a host gives it the door, the token and the answers to the engine's host requests: \`docs/embedding.md\`. Source: ${own.repository.url.replace(/^git\+/, "").replace(/\.git$/, "")}.\n`,
);
const manifest = {
  name: "@scholay-workbench/panel",
  version: own.version,
  private: true,
  description: "The panel of Scholay Workbench, built for a host to load: the browser page, the VS Code webview build and its page",
  license: own.license,
  repository: own.repository,
  type: "module",
  sideEffects: false,
  exports: {
    "./webview-html": { types: "./dist/webview-html.d.ts", default: "./dist/webview-html.js" },
    "./dist/*": "./dist/*",
    "./package.json": "./package.json",
  },
  files: ["dist", "docs", "README.md", "LICENSE", "THIRD_PARTY.md"],
};
fs.writeFileSync(path.join(stage, "package.json"), JSON.stringify(manifest, null, 2) + "\n");

// npm is a script, not a program: on Windows it is npm.cmd, which Node does not start by the name "npm". Run through
// `npm run`, npm names its own script (npm_execpath), which Node runs on every system.
const npmCli = process.env.npm_execpath && /\.c?js$/.test(process.env.npm_execpath) ? process.env.npm_execpath : null;
const packArgs = ["pack", "--pack-destination", path.join(root, "build")];
const r = npmCli
  ? spawnSync(process.execPath, [npmCli, ...packArgs], { cwd: stage, stdio: "inherit" })
  : spawnSync("npm", packArgs, { cwd: stage, stdio: "inherit", shell: process.platform === "win32" });
process.exit(r.status ?? 1);
