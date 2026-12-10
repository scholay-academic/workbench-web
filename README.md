# Scholay Workbench: the panel

学术工作台的面板：同一套界面，供浏览器、桌面应用和 VS Code 使用。

The interface of [Scholay Workbench](https://github.com/scholay-workbench/workbench) as a web application. The engine's local service serves it, so a person, or an agent working beside them, opens the workbench at a local address in any browser; the desktop application and the VS Code extension show the same panel in their own windows.

## State

W1, the foundation, is built: the client of the engine's served door, the frame (sidebar, current project, pages), the design language of the Obsidian version as tokens and base components, and the interface text through the main repository's catalogues.

The pages are rebuilt from the Obsidian plugin's views (`apps/obsidian/` of the main repository) and merged on the branch `panel`: Projects and a project's main view, Library and a record, a Source and its Edition, Whole text, Versions and Comments, Citations and Template, Output (with deliveries and a patent's dates) and Data, the Assistant and Change review, and Progress. What each page does and what was not shown working is in `ROADMAP.md`.

W4, writing, is built: a chapter editor (CodeMirror 6) for the browser and the desktop application, opened from Whole text and Versions, that saves a chapter through the engine as a recorded version and never writes a file itself (`docs/decisions.md`, section 8; `THIRD_PARTY.md` for the code it bundles).

W5, embedding, is built: the panel as the package `@scholay-workbench/panel` (`npm run pack:panel`, not published) that a host loads, with the host's own answers to the engine's host requests through `window.scholayHost`, and a VS Code webview build with a strict content security policy and a bridge over `postMessage` (`docs/embedding.md`). It was checked in Chromium against a real engine, with the host and the extension standing in as scripts in the page (`scripts/check-embedding.mjs`), not inside the desktop application or VS Code.

These pages have been opened against a real engine, not a fake: a built engine serving `dist/` on a fresh data folder, with a library record and its PDF, a paper project whose Markdown chapter cites it, a dataset, an analysis run and an HTML build, all made through the engine's operations; every page visited in a headless Chromium, in English, Chinese and Japanese, with no error in the console; a chapter written, completed and saved in the editor, and a save over a chapter changed on disk refused. `scripts/e2e.mjs` is that check. They have not been run in the desktop application or the VS Code extension.

- `docs/decisions.md`: the stack and why, how the token reaches the page, what a browser cannot do.
- `docs/pages.md`: how to write a page.
- `docs/embedding.md`: how a host loads the panel: `window.scholayHost`, the token, the VS Code webview's page, messages and Origin.

## Use

```sh
npm install
npm run check                                   # type check, i18n check, tests
npm run build                                   # dist/: index.html, app.js, app.css
SCHOLAY_ENGINE=/path/to/engine.mjs npm run dev  # a built engine on a fresh temporary data folder, serving dist/
SCHOLAY_ENGINE=… SCHOLAY_CHROMIUM=/path/to/chromium npm run check:manuscript  # the manuscript's pages against a real engine, in a headless Chromium of its own
SCHOLAY_ENGINE=/path/to/engine.mjs node scripts/check-citations.mjs  # Citations and Template against a real engine, in a headless Chrome of its own (CHROME=…)
SCHOLAY_ENGINE=… SCHOLAY_PLAYWRIGHT=/folder/with/playwright npm run e2e  # every page against a real engine, signed in through the door's form, in English, Chinese and Japanese
SCHOLAY_ENGINE=… SCHOLAY_PLAYWRIGHT=… npm run check:embedding   # window.scholayHost and the VS Code webview build against a real engine
npm run pack:panel                              # build/scholay-workbench-panel-<version>.tgz, not published
# Playwright looks for its browsers in PLAYWRIGHT_BROWSERS_PATH, else its default cache; if they were installed into
# <SCHOLAY_PLAYWRIGHT>/browsers, the script sets PLAYWRIGHT_BROWSERS_PATH to it when it is not set.
```

`npm run dev` prints the address and the session token; the door's sign-in page asks for the token once. `npm run sync:locales -- <main repository>` and `npm run sync:styles -- <main repository>` copy the catalogues and the plugin's stylesheet.

### Against an engine of your own

The panel is static files; the engine serves them through its served door. With a built engine (`engine.mjs` of the main repository's build) and a data folder that is not one you work in:

```sh
npm run build
data=$(mktemp -d)
node --experimental-sqlite --no-warnings /path/to/engine.mjs "$data" --serve --static "$PWD/dist" [--port N] [--origin <origin>]
```

The engine writes the door's address and its session token to `<data>/serve.json`. Open the address and give the token once in the door's sign-in form (an engine from before the form was fixed for Chromium refuses it with "Requests from another site are refused"; then post the token as JSON to `POST /session` from the page and reload, as `check-manuscript.mjs` and `check-citations.mjs` do). `SCHOLAY_PROJECTS_ROOT` and `SCHOLAY_LIBRARY_ROOT` put a fresh engine's projects and library files in folders of your choosing. Stop the engine with Ctrl-C (SIGTERM).

The protocol package is vendored in `vendor/protocol/` (the built package, `package.json` depends on `file:vendor/protocol`) until `@scholay-workbench/protocol` is published. `npm run sync:protocol -- <public workbench checkout>/packages/protocol` rebuilds it from a checkout of the public repository, [workbench](https://github.com/scholay-workbench/workbench), and copies it in; a checkout whose remotes do not include that repository is refused, so nothing here is built from a private branch.

## What it will not do

The panel holds no rule. It calls the engine's named operations through the protocol and answers the engine's requests; whatever it shows, the engine decided.

## The family

| Repository | What it is |
| --- | --- |
| [workbench](https://github.com/scholay-workbench/workbench) | The engine, its rules and its protocol; the command line and the local service |
| [workbench-web](https://github.com/scholay-workbench/workbench-web) | The panel: one interface for the browser, the desktop application and VS Code |
| [workbench-obsidian](https://github.com/scholay-workbench/workbench-obsidian) | The Obsidian plugin |
| [workbench-desktop](https://github.com/scholay-workbench/workbench-desktop) | The desktop application |
| [workbench-vscode](https://github.com/scholay-workbench/workbench-vscode) | The VS Code extension |
| [workbench-examples](https://github.com/scholay-workbench/workbench-examples) | Sample projects |

The whole plan, with the order the lines depend on each other in, is in [workbench/ROADMAP.md](https://github.com/scholay-workbench/workbench/blob/main/ROADMAP.md).

## Licence

MIT. See `LICENSE`.
