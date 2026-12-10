# Writing a page

Each page is one module, `src/pages/<id>.ts`, that rebuilds one of the Obsidian plugin's views (`apps/obsidian/views/` in the main repository). Parallel authors each own one file; nobody else edits it.

## The contract

```ts
import type { PageContext, PageMeta } from "../shell/context.ts";
import { page, list, row, pageNotice } from "../ui/components.ts";

export const meta: PageMeta = { id: "citations", title: /* i18n */ "Citations", icon: "quote", section: "contents", needsProject: true };

export async function mount(container: HTMLElement, ctx: PageContext) {
  const p = page(container, meta.icon, ctx.t(meta.title));
  const report = await ctx.call("citations.list", { projectId: ctx.project!.id });
  if (ctx.signal.aborted) return;
  // ... build p.body from what the engine returned
  ctx.onEvent((e) => {
    if (e.type === "project/changed" && e.projectId === ctx.project!.id && e.what === "citations") void redraw();
  });
  return () => { /* optional: anything mount started that the signal does not stop */ };
}
```

- `meta` is the page's identity: `id` (also its address, `#/<id>`), `title` (English, marked `/* i18n */`), `icon` (an Obsidian/Lucide name, see below), `section` (where the sidebar lists it: `top`, `contents`, `works`, `progress`, or `none` for a page reached only from another), `needsProject`.
  The chapter editor (`editor`, section `none`) is reached from Whole text and Versions, `#/editor?chapter=<path>`; `editButton(parent, ctx, path)` from `src/pages/editor.ts` is the button that opens a chapter in it.
  Change review (`change-review`, section `none`) is reached by its address only for now, `#/change-review?change=<id>`: the plugin reviews a change in place (the Assistant, the manuscript's versions), the Assistant here does too, and the Versions page links an open proposal to it.
- `mount(container, ctx)` builds the page into `container`. It may be async, and may return a cleanup function. The frame empties the container and aborts `ctx.signal` before mounting another page; it mounts the page again when the project changes, the language changes, or the engine connects again after a drop.
- The registry is `src/pages/index.ts`. Every planned page is registered already; a new page is added there once.

## The context

| | |
| --- | --- |
| `ctx.call(method, params)` | Call an operation of the engine's catalogue (`packages/engine/operations/` in the main repository). Rejects with an `EngineCallError` whose `code` is the engine's (`not_found`, `refused`, `unavailable`, ...). |
| `ctx.onEvent(listener)` | The engine's events (`projects/changed`, `project/changed`, `manuscript/changed`, `outputs/changed`, `assistant/changed`, ...; protocol README). Stops when the page is unmounted. |
| `ctx.signal` | Aborted on unmount: check it after every `await` before touching the DOM; stop timers on it. |
| `ctx.project` | The current project (`projects.list`'s row), or null. |
| `ctx.params` | The page's parameters from the address (`#/source?asset=a1&page=4`). |
| `ctx.navigate(id, params)` | Open another page, in the same project. |
| `ctx.replaceParams(params)` | Record where the page is (a page number) without mounting it again. |
| `ctx.setProject(id, page?)` | Enter another project; with `page`, open that page in it (the Projects page opens the Project page). |
| `ctx.t`, `ctx.tc`, `ctx.tError` | Interface text (below). |
| `ctx.locale()`, `ctx.localeTag()` | For dates and numbers: `new Date(x).toLocaleString(ctx.localeTag())`. |
| `ctx.notice(text, { action })` | A notice over the page for a while, as Obsidian's `Notice`; an action such as Undo is a link in it. |
| `ctx.setTitle(text)` | The window's title, when the page shows one thing (a source). |

Dialogs are imported from `src/ui/components.ts`: `confirmDialog`, `askText`, `dialog` (a general one), and `suggest`, the picker (Obsidian's `SuggestModal`). The one menu is `src/ui/menu.ts` (`showMenu(at, items, { signal })`, or `new Menu().addItem(…).showAtMouseEvent(ev)` as in the plugin); pass `ctx.signal` so it closes with the page. The one Markdown renderer is `src/ui/markdown.ts`: `renderMarkdown` for a chapter, `renderAgentMarkdown` for an agent's words.

## Rules

- **No rule in a page.** A page calls operations and shows what they return. Wording of decisions, grouping, counts, "needs a person", what is waiting: from the engine, as the plugin gets them. Where the plugin computes something itself (a sort, a grouping), do the same and say so in your report; do not invent one.
- **Build like the plugin.** Use `createEl`, `createDiv`, `createSpan` from `src/ui/dom.ts` (Obsidian's helpers as free functions: `root.createDiv({ cls })` becomes `createDiv(root, { cls })`) and `setIcon` from `src/ui/icons.ts`. Use the plugin's class names for the plugin's parts; `src/ui/plugin.css` is its stylesheet, unchanged. Never edit `plugin.css` (`npm run sync:styles` overwrites it); put what the panel adds in `src/ui/panel.css`, with the tokens' variables only.
- **The layout is the plugin's, page by page**: list, cards, gallery or columns as the plugin's view has it. `src/ui/components.ts` has `page`, `pageHead`, `segmented`, `list`/`row`, `cards`/`card`, `gallery`/`tile`, `split`, `flex`, `pageNotice`, `emptyState`, `loading`, `button`, `iconButton`, `pathBox`.
- **Icons** by Obsidian's names. Only the icons listed in `src/ui/icons.ts` are bundled; add the ones your page needs there (one line each, kept in alphabetical order to avoid conflicts).
- **Text** is English through `ctx.t()` (or `t()` from `src/i18n`), translated through the catalogues. Reuse the plugin's strings exactly: `node scripts/i18n-check.mjs` fails for a string with no zh and ja. A string the plugin does not have goes in `locales/panel/zh.json` and `ja.json`, and is listed in your report with its translations. An engine error is shown with `ctx.tError(e)`.
- **What a browser cannot do** (open a file with its application, show it in the file manager, pick a file) is answered by the host functions (`src/client/host.ts`); a page calls the operation and lets the engine ask.
- **Shown working.** A page is not done on tests with a fake: show it against a real engine once (`npm run dev`, with a project made through operations) and say how in your report.

## Checking

- `npm run check`: type check, i18n check, tests.
- `SCHOLAY_ENGINE=<engine.mjs> npm run dev`: builds, starts that engine on a fresh temporary data folder with the served door on `dist/`, makes a sample project through `projects.create`, and prints the address and the token. Ctrl+C stops the engine and removes the folder.
- `SCHOLAY_ENGINE=<engine.mjs> npm test` also runs the client against a real engine (`tests/served.test.ts`).
