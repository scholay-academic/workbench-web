# Roadmap: the panel

No dates are promised. Phases are in order; a phase starts when the one it depends on is usable.

## Depends on

The local service of the main repository ([workbench/ROADMAP.md](https://github.com/scholay-academic/workbench/blob/main/ROADMAP.md), line B): an HTTP and WebSocket door on the loopback address, opened with a session token.

## Where it stands (2026-12-14)

W1 to W5 are on `main`. The desktop application and the VS Code extension load the panel's package and answer its host requests, each checking a request with the engine's `host.pending` (their own roadmaps say what was shown working there).

Since 2026-12-14 the run on GitHub makes the checks on macOS, Linux and Windows: `npm run check`, the build and the package, and every page against an engine built from the main repository's `main` (`scripts/e2e.mjs`, `scripts/check-embedding.mjs`). Its first run found that the package could not be made on Windows.

Not done: no one has done real work in the panel; its pages follow the Obsidian version as it was on 2026-12-09, and are not being brought into line again until the layout is settled there; the decisions waiting for approval below (sections 7 and 8 of `docs/decisions.md`) still wait.

The statuses below are as written when each phase was built; "on `panel`" names the branch the work was done on, since merged.

## W1. Foundation

Status: done (branch `w1-foundation`, merged into `panel`).


- The client: the protocol's wire format over WebSocket, with the same named operations and host requests the plugin uses.
- The design language of the Obsidian version, as tokens and base components that do not need Obsidian: page head, list, cards, gallery, columns.
- Interface text through the same catalogues (English, Chinese, Japanese).

## W2. Read-only pages

Status: built on `panel`, Progress included. `scripts/e2e.mjs` opens every page against a real engine (a built engine serving `dist/` on a fresh data folder, content made through operations), signed in through the door's own form, in a headless Chromium, in English, Chinese and Japanese, with no console error from the panel (the door's sign-in page itself is answered with 401 before the sign-in, which Chromium logs; the script reports that line apart). Not shown working yet:

- Projects: running tasks and Stop, a job running, "N waiting for you", deliveries with a count, a failed or outdated purpose, an archived project, the empty main manuscript, a design patent's views and the Since filing row.
- Library and Record: Try again after a failed call, overlapping refreshes.
- Source and Edition: Stop on an edition build in progress, a failed task's line, editions from earlier rules or in doubt, edition figures (the engine had no layout model).
- Whole text, Versions, Comments: opening a source at its cited page (the test records had no file to open there); math and svg are only checked in the unit tests. The decision in `docs/decisions.md` section 7 is written as proposed and waits for approval.
- Citations and Template: opening a Template check's row at its line against a real engine (covered by a unit test only).
- Progress: ticking and adding a thing to do, and adding an occasion, from the page against a real engine (unit tests only; the e2e check shows occasions and a thing to do made through operations, the next due and the past).
- Output: Export, Take in the releases folder, Stop on a running build, Open and show in the file manager on an output, Log, It moved…, Register as a newer version, Since filing, a failing or timed-out named check.
- The pages were not run in the desktop application or VS Code when this was written. Since then both load the panel in their own checks; no page has been gone through by hand in either.


Projects, Library, a record, a source and its editions, the manuscript's whole text, Citations, Output. Each page is the Obsidian page's layout, chosen per page as it is there.

## W3. Working pages

Status: built on `panel`, partly shown working.

- Change review: built, drawn in the Assistant and at `#/change-review?change=<id>`, linked from Versions. In the integration check only its empty state was opened; accepting and declining a real proposal there was not run.
- The Assistant: built (sessions, turns, asks, waiting marks). In the integration check only its opening state was shown, with no agent connected; a queued redraw and an unknown proposal status were only read in the code.
- Data and analysis runs: built; a dataset and an analysis run were shown (the run only as finished).
- Builds and deliveries: built; an HTML build in the engine's sandbox was shown as a candidate. Marking a delivery published was only opened as a dialog.
- Comments: built; a supervisor's comment made through `comments.add` was shown. Adding and disposing from the page were checked by the page's own script before the merge, not again after it.


- Change review: a proposal's differences, accept and decline.
- The Assistant: sessions, turns, asks and waiting marks.
- Data and analysis runs; builds and deliveries.
- Comments on the manuscript.

### Left from the merge

The pages were written in parallel and merged as they were. The menus are one (`src/ui/menu.ts`, Data's CSV picker is `components.suggest`) and the Markdown renderers are one (`src/ui/markdown.ts`). What remains:

- Two DOM libraries for tests: happy-dom (most) and linkedom (`tests/assistant-parts.test.ts`).

## W4. Writing

A manuscript editor for the shells that have none of their own (the browser and the desktop application): Markdown chapters with Scholay's citation and note syntax, saved through the engine as recorded versions.

Status: built on `panel` (`src/pages/editor.ts`, `src/pages/editor/`), shown working against a real engine in `scripts/e2e.mjs`.

- The editor: CodeMirror 6, pinned (`THIRD_PARTY.md`), Scholay Markdown coloured (citations, notes, language and numeral spans, cross-references), the chapter's outline, find and replace, undo. Opened from Whole text (each chapter) and Versions (Open the chapter).
- Saving: `manuscript.write` (protocol 1.1), the whole chapter against the version the editor opened, recorded as the person's own writing (`acceptedVia: hand`); refused as the engine refuses, in its words (`docs/decisions.md`, section 8). Shown working: a save makes a new version in `manuscript.history` written by hand; a save over a chapter changed on disk is refused as a conflict and nothing of the editor's text is written; a save while a proposal waits on the chapter is refused, nothing is written, and the same text saves once the proposal is discarded; the chapter as it is now is loaded only after the person agrees.
- Citations: keys completed from `citations.candidates`; a saved citation's record and page on hover from `citations.list` and `citations.at`. Both shown working in the e2e check.
- Unsaved text is kept in the tab's session storage and put back when the chapter is opened again, until the person loads the chapter as it is now (shown working in the e2e check, within one tab).

Not shown working yet:

- A save refused because a change waits at the gate, or a job running while saving, against a real engine: the engine's answer is shown as it comes (the job's refusal is checked in the unit tests with the engine's message), but neither was made in the e2e check. A save whose answer is lost is checked in the unit tests only.
- A chapter typeset in its own LaTeX (it opens as plain text without completion), and the editor in the desktop application. Under the VS Code webview's policy CodeMirror's styles carry the page's nonce (W5; checked in Chromium, not in VS Code).
- The colouring is the editor's own reading for colour only (section 8); whether that stands beside "one parser" (`scholay-markdown.md`, section 4) waits for the person's decision.

## W5. Embedding

The panel as a package the desktop application and the VS Code webview load, with the host's own file dialogs and menus behind one small interface.

Status: built on `panel` (`src/client/embed.ts`, `src/client/vscode.ts`, `src/webview.ts`, `src/webview-html.ts`, `scripts/pack.mjs`); what a host gives is in `docs/embedding.md`.

- The host interface: `window.scholayHost`, each function given the params and the engine's request (`{ id, name, connection, key }`: the key is the connection's, for the host's check with `host.pending`), a missing one falling back to the browser's; the token from session storage (`scholay.sessionToken`) or `scholayHost.sessionToken()`, asked again once when the door refuses it.
- The VS Code webview build (`dist/webview/`) and its page (`webviewHtml`: assets from a base set at run time, a strict policy with a nonce, CodeMirror's styles under the nonce), the bridge over `postMessage` (`door`, `host/<name>`), light and dark from VS Code's body classes.
- The package: `npm run pack:panel` makes `build/scholay-workbench-panel-<version>.tgz` (`@scholay-workbench/panel`, private, not published); installed from the tarball in a scratch folder, `@scholay-workbench/panel/webview-html` imports and makes the page.
- Shown working in Chromium against a real engine (`scripts/check-embedding.mjs`): `scholayHost` answering `pickFiles` with the request named and giving the token; each request checked with `host.pending` (the check script standing for the host's main process) and answered only when listed, with the engine's params; a wrong key refused by the engine; a host `pickFiles` that throws shown as a notice, the import working when tried again; a host `confirm` that is not a function falling back to the browser's dialog; after the engine restarted with a fresh token, `sessionToken()` giving it and the app coming back without a reload; the webview build from another origin the engine took with `--origin`, `host/pickFiles` through the bridge, the editor under the policy with no violation; the same page from an origin not taken refused by the door.

Not shown working yet:

- Inside the desktop application and inside VS Code: here the host and the extension were scripts in the page. Both have since been built in their own repositories (workbench-desktop D2, workbench-vscode V1), which say what was shown working.
- That a VS Code webview's `Origin` is `vscode-webview://<id>` and its `<id>` stays the same for a view type; the extension's restart of the door with the webview's origin (`docs/embedding.md`).
- The check with `host.pending` in the desktop application's main process and in the VS Code extension: what a host must do is in `docs/embedding.md` ("What the host must check"); here it was made only by the check script.
- Menus of the host's own (the application menu, VS Code's commands) driving the panel.
