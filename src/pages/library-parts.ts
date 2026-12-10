/**
 * What the Library and a Record share, as the plugin's views have it (apps/obsidian/views/library.ts, record.ts,
 * undo-notice.ts): the labels of a record's form and of its role in a project, a tag's short name, a menu for the
 * Tag button, the search of the sources' text, and the notice of a change the engine can take back.
 *
 * The plugin takes four small things from the main repository's `packages/core`, which the panel cannot import; they
 * are copied here as they are there, and named in the page's report:
 * - `displayResourceForm` (core/resource-classify.ts): a record with no form shows as a publication, a review as a dataset;
 * - `shortTagName` (core/tag-name.ts): a tag's name cut to ten width units, a Chinese character counting two;
 * - `literatureRoles` (core/records.ts): the roles a person may choose for a record in a project;
 * - `patentFields` (core/patents.ts): the numbers a patent document's record carries.
 * None of them decides anything the engine does not decide again where it stores a value.
 */
import type { PageContext } from "../shell/context.ts";
import { dialog } from "../ui/components.ts";
import { createDiv, createEl, createSpan } from "../ui/dom.ts";
import { setIcon } from "../ui/icons.ts";

/** A record, a file, a link, a tag and a project as `library.snapshot` gives them (core/records.ts). */
export type Item = {
  id: string;
  title: string;
  authors: string;
  doi: string;
  citekey?: string;
  keywords: string;
  annotation: string;
  metadata: Record<string, unknown>;
  provenance?: Record<string, string>;
  tagIds: string[];
  form?: string;
  origin?: string;
  visibility?: string;
  removed?: boolean;
  moved?: { collection: string; projectId?: string; to: { kind: string; id?: string; path?: string }; reason: string; at: number };
};
export type Asset = { id: string; itemId: string; path: string; name: string; version: string; size: number; missing?: boolean; deleted?: boolean; pageOffset?: number; file: string | null };
export type Link = { id: string; projectId: string; itemId: string; assetId: string | null; path: string | null; role?: string; missing?: boolean };
export type Tag = { id: string; name: string; color?: string };
export type Project = { id: string; name: string; root: string; hidden?: boolean };
export type Snapshot = { root: string; items: Item[]; assets: Asset[]; links: Link[]; tags: Tag[]; projects: Project[] };
export type Note = { id: string; assetId: string; page: number; quote: string; note: string; version: string; createdAt: number };

export const formLabel: Record<string, string> = {
  publication: /*i18n*/ "Publication",
  patent: /*i18n*/ "Patent document",
  dataset: /*i18n*/ "Dataset",
  manuscript: /*i18n*/ "Manuscript",
  media: /*i18n*/ "Media",
  output: /*i18n*/ "Output",
  other: /*i18n*/ "Other",
};

export const collectionLabel: Record<string, string> = {
  manuscripts: /*i18n*/ "Manuscripts",
  data: /*i18n*/ "Data",
  works: /*i18n*/ "Works",
};

/** The literature roles (writing model, 3.1), as the interface names them. */
export const roleLabel: Record<string, string> = {
  cited: /*i18n*/ "cited",
  "to-cite": /*i18n*/ "to cite",
  consulted: /*i18n*/ "consulted",
  "prior-art": /*i18n*/ "prior art",
  own: /*i18n*/ "own",
  output: /*i18n*/ "output",
  input: /*i18n*/ "input",
};

/** core/records.ts `literatureRoles`. */
export const literatureRoles = ["cited", "to-cite", "consulted", "prior-art", "own"] as const;
/** core/patents.ts `patentFields`. */
export const patentFields = ["applicationNumber", "publicationNumber", "classification", "publicationDate", "office"] as const;

/** core/resource-classify.ts `displayResourceForm`. */
export const displayResourceForm = (form?: string) => (form === "review" ? "dataset" : (form ?? "publication"));

const TAG_WIDTH_LIMIT = 10;
const wide = /[⺀-鿿豈-﫿＀-￯]/;
/** core/tag-name.ts `shortTagName`: a name cut to the limit, ending in an ellipsis when it was longer. */
export function shortTagName(name: string) {
  let used = 0,
    out = "";
  for (const ch of [...name.trim()]) {
    used += wide.test(ch) ? 2 : 1;
    if (used > TAG_WIDTH_LIMIT) return out + "…";
    out += ch;
  }
  return out;
}

/** Run an operation; an engine error is said in a notice, as the plugin's `run` does. */
export async function run<T>(ctx: PageContext, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    if (!ctx.signal.aborted) ctx.notice(ctx.tError(e), { error: true });
    return undefined;
  }
}

/** A notice of a change the engine can take back (plugin's undo-notice.ts): its Undo hands the tokens to library.undo, the last one first. */
export function undoNotice(ctx: PageContext, message: string, tokens: string[]) {
  ctx.notice(message, {
    timeout: 10_000,
    action: {
      text: ctx.t("Undo"),
      run: () =>
        void (async () => {
          try {
            for (const token of [...tokens].reverse()) await ctx.call("library.undo", { token });
          } catch (e) {
            ctx.notice(ctx.tError(e), { error: true });
          }
        })(),
    },
  });
}

/** A row body that opens something: reached with Tab, opened by a click, Enter or Space. */
export function clickable(el: HTMLElement, open: () => void) {
  el.classList.add("is-clickable");
  el.tabIndex = 0;
  el.setAttribute("role", "button");
  el.onclick = open;
  el.onkeydown = (ev) => {
    if (ev.target !== el || (ev.key !== "Enter" && ev.key !== " ")) return;
    ev.preventDefault();
    open();
  };
}

/** Up and Down move the focus among `items`, Home and End to the first and last; true when the key was one of them. */
export function moveFocus(e: KeyboardEvent, items: HTMLElement[]) {
  if (!items.length || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return false;
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next =
    e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowDown" ? (at + 1) % items.length : at <= 0 ? items.length - 1 : at - 1;
  e.preventDefault();
  items[next].focus();
  return true;
}

export type MenuEntry = { title: string; checked?: boolean; run: () => void } | "separator";

/**
 * A menu at the pointer, as Obsidian's `Menu.showAtMouseEvent`: closed by a choice, Escape, a click elsewhere or the
 * page's end (`signal`); Up and Down move among its entries; on closing, the focus goes back to the button that opened it.
 */
export function popupMenu(ev: MouseEvent, entries: MenuEntry[], signal: AbortSignal) {
  document.querySelector(".scholay-popup-menu")?.remove();
  const opener = ev.currentTarget instanceof HTMLElement ? ev.currentTarget : null;
  const menu = createDiv(document.body, { cls: "scholay-popup-menu", attr: { role: "menu" } });
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    menu.remove();
    document.removeEventListener("pointerdown", outside, true);
    document.removeEventListener("keydown", key, true);
    signal.removeEventListener("abort", close);
    if (opener?.isConnected && (!document.activeElement || document.activeElement === document.body)) opener.focus();
  };
  signal.addEventListener("abort", close);
  const outside = (e: Event) => {
    if (!menu.contains(e.target as Node)) close();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (menu.contains(document.activeElement)) moveFocus(e, [...menu.querySelectorAll<HTMLElement>("button")]);
  };
  for (const entry of entries) {
    if (entry === "separator") {
      createDiv(menu, { cls: "scholay-popup-menu-separator", attr: { role: "separator" } });
      continue;
    }
    const b = createEl(menu, "button", { cls: "scholay-popup-menu-item", attr: { role: entry.checked === undefined ? "menuitem" : "menuitemcheckbox", "aria-checked": entry.checked === undefined ? null : String(entry.checked) } });
    const mark = createSpan(b, "scholay-popup-menu-check");
    if (entry.checked) setIcon(mark, "check");
    createSpan(b, { text: entry.title });
    b.onclick = () => {
      close();
      if (!signal.aborted) entry.run();
    };
  }
  const r = (ev.currentTarget as HTMLElement | null)?.getBoundingClientRect();
  const x = r ? r.left : ev.clientX;
  const y = r ? r.bottom + 4 : ev.clientY;
  const w = menu.offsetWidth,
    h = menu.offsetHeight;
  menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - w - 4))}px`;
  menu.style.top = `${Math.max(4, y + h > window.innerHeight - 4 ? window.innerHeight - h - 4 : y)}px`;
  setTimeout(() => {
    if (!open) return;
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", key, true);
  });
  menu.querySelector<HTMLElement>("button")?.focus();
  return close;
}

type Hit = { assetId: string; itemId: string; page: number; pages: number; snippet: string };

/**
 * Search the text of every source (plugin's SourceSearch): one hit a file, opening on the first page that holds the
 * words. Resolves with the hit chosen, or null.
 */
export function searchSources(ctx: PageContext, titles: Map<string, string>) {
  return dialog<Hit | null>({
    title: ctx.t("Search the text of the sources…"),
    wide: true,
    dismissed: null,
    build: (content, _buttons, done) => {
      const input = createEl(content, "input", { type: "search", cls: "scholay-text-input", placeholder: ctx.t("Words to find in the text of the sources"), attr: { autofocus: true } });
      const results = createDiv(content, { cls: "scholay-list scholay-source-hits", attr: { role: "listbox" } });
      // Down from the words goes to the first hit; Up and Down move among the hits, Up from the first back to the words.
      const hitRows = () => [...results.querySelectorAll<HTMLElement>(".scholay-row")];
      input.onkeydown = (e) => {
        if (e.key === "ArrowDown" && hitRows().length) {
          e.preventDefault();
          hitRows()[0].focus();
        }
      };
      results.onkeydown = (e) => {
        const rows = hitRows();
        if (e.key === "ArrowUp" && document.activeElement === rows[0]) {
          e.preventDefault();
          return void input.focus();
        }
        moveFocus(e, rows);
      };
      let timer: ReturnType<typeof setTimeout> | null = null;
      let asked = 0;
      const look = async () => {
        const query = input.value;
        const n = ++asked;
        if (query.trim().length < 2) return void results.replaceChildren();
        const hits = await ctx.call<Hit[]>("sources.search", { query, limit: 40 }).catch(() => [] as Hit[]);
        if (n !== asked) return;
        results.replaceChildren();
        if (!hits.length) return void createEl(results, "p", { cls: "scholay-empty", text: ctx.t("No page holds those words.") });
        for (const h of hits) {
          const row = createDiv(results, { cls: "scholay-row", attr: { role: "option", tabindex: 0 } });
          const body = createDiv(row, "scholay-row-body is-clickable");
          createDiv(body, { cls: "scholay-title", text: titles.get(h.itemId) ?? h.assetId });
          createDiv(body, { cls: "scholay-meta", text: [ctx.t("page {n}", { n: h.page }), ctx.tc(h.pages, "{count} page with these words", "{count} pages with these words")].join(" · ") });
          createDiv(body, { cls: "scholay-meta", text: h.snippet.slice(0, 220) });
          row.onclick = () => done(h);
          row.onkeydown = (e) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            done(h);
          };
        }
      };
      input.oninput = () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void look(), 200);
      };
    },
  });
}
