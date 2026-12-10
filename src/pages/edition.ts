/**
 * A source read as its edition (the plugin's views/edition.ts; design, 3a, "The edition"): the Markdown the engine made
 * from it, with its figures, an outline of its headings and a mark at each page break. A page mark opens the original
 * at that page, which stays the evidence. The page only reads; building is one operation. Its layout is the plugin's
 * reading page: the text in the page's measure, with the outline as a column floating beside it.
 *
 * Its address: `#/edition?asset=<assetId>&page=<n>`.
 */
import type { PageContext, PageMeta } from "../shell/context.ts";
import { emptyState, pageHead, segmented } from "../ui/components.ts";
import { createDiv, createEl, empty } from "../ui/dom.ts";
import { OutlinePane, PageColumns, columnButtons, elementOutline } from "./manuscript/columns.ts";
import { parseEdition, renderBlocks } from "./edition-markdown.ts";
import { aboutSource, incompleteNotice, type Task } from "./source-parts.ts";

export const meta: PageMeta = { id: "edition", title: /* i18n */ "Edition", icon: "book-text", section: "none", needsProject: false };

type Manifest = {
  editionVersion: number;
  builtAt: number;
  file: { name: string; version: string };
  recognised: { pages: number[]; languages: string[] };
  doubts: string[];
  stats: { pages: number; textPages: number; figures: number; headings: number; footnotes: number };
};
type Edition = { manifest: Manifest; markdown: string; current: boolean } | null;

/** Pieces of about this many characters are set one after another, so a long book shows its start at once. */
const pieceSize = 40_000;

/** The edition split at blank lines into pieces of about `pieceSize` characters; a block is never cut. */
function pieces(markdown: string) {
  const out: string[] = [];
  let cur = "";
  for (const block of markdown.split(/\n{2,}/u)) {
    if (cur && cur.length + block.length > pieceSize) {
      out.push(cur);
      cur = "";
    }
    cur += (cur ? "\n\n" : "") + block;
  }
  if (cur) out.push(cur);
  return out;
}

export function mount(container: HTMLElement, ctx: PageContext) {
  const { t, tc } = ctx;
  const assetId = ctx.params.asset ?? "";
  const root = createDiv(container, "scholay-page scholay-edition");
  if (!assetId) {
    pageHead(root, meta.icon, t(meta.title));
    emptyState(createDiv(root, "scholay-page-body"), { icon: "book-text", title: t("Open a source from the library."), actions: [{ text: t("Library"), run: () => ctx.navigate("library"), cta: true }] });
    return;
  }
  /** The page to bring into view once its mark is drawn (from the address), then 0. */
  let page = Number(ctx.params.page) || 0;
  /** The page asked for last: where the switch to the original goes. */
  let shownPage = page;
  let turn = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let observer: IntersectionObserver | null = null;
  let columns: PageColumns | null = null;
  // The plugin's PageColumns with the outline only (design, 4: "An edition, being a source, has only the outline"),
  // the one class the manuscript's pages use, so the open or closed outline is one stored choice for both.
  const outlinePane = new OutlinePane(t, () => columns?.chosen());
  const stop = () => {
    observer?.disconnect();
    columns?.destroy();
    outlinePane.destroy();
    columns = null;
    if (timer) clearTimeout(timer);
  };
  ctx.signal.addEventListener("abort", stop);

  const toOriginal = (at: number) => ctx.navigate("source", { asset: assetId, page: String(at || 1) });
  const run = async <T>(fn: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await fn();
    } catch (e) {
      ctx.notice(ctx.tError(e), { error: true });
      return undefined;
    }
  };

  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void refresh(), 400);
  };
  ctx.onEvent((e) => {
    if (aboutSource(e as any, assetId, "edition")) schedule();
  });

  const refresh = async () => {
    const mine = ++turn;
    const current = () => mine === turn && !ctx.signal.aborted;
    let edition: Edition;
    let tasks: Task[];
    let title: string, itemId: string, incomplete: boolean;
    try {
      const [e, o] = await Promise.all([
        ctx.call<Edition>("sources.edition", { assetId }),
        ctx.call<{ name: string; title: string; itemId: string; incomplete: boolean; tasks: Task[] }>("sources.overview", { assetId }),
      ]);
      edition = e;
      tasks = o.tasks ?? [];
      title = o.title || o.name;
      itemId = o.itemId;
      incomplete = o.incomplete;
    } catch (e) {
      if (!current()) return;
      stop();
      empty(root);
      pageHead(root, meta.icon, t(meta.title));
      createEl(root, "p", { cls: "scholay-error", text: ctx.tError(e) });
      return;
    }
    if (!current()) return;
    ctx.setTitle(title);

    const oldBody = root.querySelector<HTMLElement>(".scholay-edition-body");
    const scroll = oldBody?.scrollTop ?? 0;
    observer?.disconnect();
    columns?.destroy();
    empty(root);

    // The page's header: the outline of its headings, and the switch to the original at the same page.
    const actions = pageHead(root, meta.icon, title);
    const buttons = createDiv(actions, "scholay-column-buttons");
    segmented(actions, t("Original or edition"), [{ value: "original", text: t("Original") }, { value: "edition", text: t("Edition") }], "edition", (v) => {
      if (v === "original") toOriginal(shownPage || 1);
    });
    if (incomplete) incompleteNotice(root, ctx, () => ctx.navigate("record", { item: itemId }));
    const middle = createDiv(root);
    const body = createDiv(middle, "scholay-page-body scholay-edition-body");
    const cols = (columns = new PageColumns(middle, { outline: true, references: false }, { text: () => body.querySelector<HTMLElement>(".scholay-edition-text") ?? (body.firstElementChild as HTMLElement | null), scroller: () => body }));
    columnButtons(buttons, cols, t);
    cols.left!.appendChild(outlinePane.el);
    outlinePane.show(elementOutline([], body));

    // What the edition is and whether it is being built.
    const head = createDiv(body, "scholay-edition-head");
    const live = tasks.find((x) => x.kind === "edition" && (x.state === "queued" || x.state === "running"));
    const failed = tasks.filter((x) => x.kind === "edition" && x.state === "failed").at(-1);
    if (edition) {
      const s = edition.manifest.stats;
      createDiv(head, {
        cls: "scholay-meta",
        text: [
          tc(s.pages, "{count} page", "{count} pages"),
          tc(s.figures, "{count} figure or table", "{count} figures and tables"),
          tc(s.headings, "{count} heading", "{count} headings"),
          tc(s.footnotes, "{count} footnote", "{count} footnotes"),
          tc(s.pages - s.textPages, "{count} page without readable text", "{count} pages without readable text"),
        ].join(" · "),
      });
      createDiv(head, { cls: "scholay-meta", text: t("Made from the text read and the layout of each page. A page mark opens the original at that page.") });
      for (const d of edition.manifest.doubts) createDiv(head, { cls: "scholay-edition-doubt", text: t("In doubt: {what}", { what: d }) });
      if (!edition.current) createDiv(head, { cls: "scholay-meta", text: t("Made by earlier rules; building it again brings it up to date.") });
    } else if (!live) {
      createEl(head, "p", { cls: "scholay-empty", text: t("This source has no edition yet.") });
      const original = createEl(head, "button", { text: t("Read the original") });
      original.onclick = () => toOriginal(shownPage || 1);
    }
    if (live) {
      const line = createDiv(head, "scholay-task");
      line.textContent = t("Building the edition: {done} of {total}", { done: live.progress?.done ?? 0, total: live.progress?.total ?? "…" });
      const cancel = createEl(line, "a", { text: t("Stop"), href: "#" });
      cancel.onclick = (ev) => {
        ev.preventDefault();
        void run(() => ctx.call("tasks.cancel", { id: live.id }));
      };
    } else {
      if (failed) createDiv(head, { cls: "scholay-error", text: t("The last task failed: {reason}", { reason: failed.error ?? "" }) });
      const build = createEl(head, "button", { cls: !edition || !edition.current ? "mod-cta" : "", text: edition ? t("Build it again") : t("Build the edition") });
      build.onclick = () => void run(() => ctx.call("sources.buildEdition", { assetId, again: !!edition }));
    }
    if (!edition) return;

    // The text, piece by piece; figures are fetched as they come into view.
    const seen = (observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const img = e.target as HTMLImageElement;
          seen.unobserve(img);
          const file = img.dataset.figure;
          if (!file) continue;
          ctx
            .call<{ dataUrl: string }>("sources.editionFigure", { assetId, file })
            .then((f) => {
              if (!ctx.signal.aborted) img.src = f.dataUrl;
            })
            .catch(() => img.classList.add("is-missing"));
        }
      },
      { root: body, rootMargin: "800px 0px" },
    ));
    const text = createDiv(body, "scholay-edition-text");
    const headings: HTMLElement[] = [];
    let target: HTMLElement | null = null;
    for (const piece of pieces(edition.markdown)) {
      if (!current()) return;
      const el = createDiv(text);
      renderBlocks(el, parseEdition(piece), {
        figure: (img, file) => {
          img.dataset.figure = file;
          img.classList.add("scholay-edition-figure");
          seen.observe(img);
        },
        page: (mark, n, printed) => {
          mark.textContent = printed && printed !== String(n) ? t("p. {page} ({printed})", { page: n, printed }) : t("p. {page}", { page: n });
          // Its name stays the page it shows; what it does is said as its description.
          mark.title = t("Open the original at this page");
          mark.setAttribute("role", "link");
          mark.tabIndex = 0;
          mark.onclick = () => {
            shownPage = n;
            toOriginal(n);
          };
          mark.onkeydown = (ev) => {
            if (ev.key !== "Enter" && ev.key !== " ") return;
            ev.preventDefault();
            shownPage = n;
            toOriginal(n);
          };
          if (page && n === page) target = mark;
        },
      });
      headings.push(...Array.from(el.querySelectorAll<HTMLElement>("h1, h2, h3, h4")));
      if (target && page) {
        (target as HTMLElement).scrollIntoView({ block: "start" });
        page = 0;
      }
      // Let the first piece show before the rest is set.
      await new Promise((r) => setTimeout(r, 0));
    }
    if (!current()) return;
    if (!target && scroll) body.scrollTop = scroll;
    outlinePane.show(elementOutline(headings, body));
    cols.measure();
  };

  void refresh();
}
