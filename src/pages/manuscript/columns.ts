/**
 * A page's own two columns, rebuilt from the plugin's views/page-columns.ts (design, 4): its outline on the left,
 * the works it cites on the right. They float above the page and never narrow its text: where the margin beside
 * the text is wide enough, a column rests in it and stays as the person left it; where it is not, the column opens
 * over the text on demand, with a shadow, one at a time, and closes when something in it is chosen.
 *
 * As in the plugin, the counts, and the numbering of the works where the page has no numbers from the engine (the
 * order each is first cited in the manuscript), are worked out here from `citations.list`, which gives every
 * citation in order.
 */
import type { PageContext } from "../../shell/context.ts";
import { createDiv, createEl, createSpan, empty, toggleClass } from "../../ui/dom.ts";
import { setIcon } from "../../ui/icons.ts";

export type Side = "outline" | "references";

/** One heading of a page: its level, its words, and its element. */
export type OutlineEntry = { level: number; text: string; el?: HTMLElement };

export function headingEntries(headings: HTMLElement[]): OutlineEntry[] {
  return headings.filter((h) => h.isConnected).map((h) => ({ level: Number(h.tagName.slice(1)) || 2, text: (h.textContent ?? "").trim(), el: h }));
}

const WIDTH: Record<Side, number> = { outline: 220, references: 300 };
/** How far a column stands from the page's edges. */
const INSET = 8;
const key = (side: Side) => `scholay-column-${side}`;
const stored = (side: Side) => {
  try {
    return globalThis.localStorage?.getItem(key(side)) ?? null;
  } catch {
    return null;
  }
};
const store = (side: Side, value: string) => {
  try {
    globalThis.localStorage?.setItem(key(side), value);
  } catch {
    // A browser that keeps nothing: the column is as it was for this page only.
  }
};

/** Where a page's text is: the element the words are set in, and the element that scrolls. */
export type TextPlace = { text: () => HTMLElement | null; scroller: () => HTMLElement | null };

export class PageColumns {
  readonly left: HTMLElement | null;
  readonly right: HTMLElement | null;
  private fits: Record<Side, boolean> = { outline: true, references: true };
  private over: Side | null = null;
  private readonly buttons = new Map<Side, HTMLElement[]>();
  private readonly observer: ResizeObserver;

  constructor(
    readonly container: HTMLElement,
    has: { outline: boolean; references: boolean },
    private readonly place: TextPlace,
  ) {
    container.classList.add("scholay-columns");
    this.left = has.outline ? createDiv(container, "scholay-column scholay-column-outline") : null;
    this.right = has.references ? createDiv(container, "scholay-column scholay-column-references") : null;
    this.observer = new ResizeObserver(() => this.measure());
    this.observer.observe(container);
    this.measure();
  }

  isOpen(side: Side) {
    if (!this.column(side)) return false;
    if (!this.fits[side]) return this.over === side;
    return stored(side) !== "closed";
  }

  toggle(side: Side) {
    if (!this.column(side)) return;
    if (!this.fits[side]) this.over = this.over === side ? null : side;
    else {
      store(side, this.isOpen(side) ? "closed" : "open");
      if (this.over && this.over !== side) this.over = null;
    }
    this.paint();
  }

  /** Something in a column was chosen: a column open over the text closes. */
  chosen() {
    if (!this.over) return;
    this.over = null;
    this.paint();
  }

  bind(side: Side, button: HTMLElement) {
    const list = this.buttons.get(side) ?? [];
    list.push(button);
    this.buttons.set(side, list);
    this.paint();
  }

  destroy() {
    this.observer.disconnect();
    this.left?.remove();
    this.right?.remove();
    this.container.classList.remove("scholay-columns");
  }

  measure() {
    const box = this.container.getBoundingClientRect();
    if (!box.width) return;
    const scroller = this.place.scroller();
    const bar = scroller ? scroller.offsetWidth - scroller.clientWidth : 0;
    this.right?.style.setProperty("right", `${bar + INSET}px`);
    const text = this.place.text()?.getBoundingClientRect();
    const left = text && text.width ? text.left - box.left : 0;
    const right = text && text.width ? box.right - bar - text.right : 0;
    const fits = { outline: left >= WIDTH.outline + INSET + 12, references: right >= WIDTH.references + INSET + 12 };
    for (const side of ["outline", "references"] as const) if (fits[side] !== this.fits[side] && this.over === side) this.over = null;
    this.fits = fits;
    this.paint();
  }

  private column(side: Side) {
    return side === "outline" ? this.left : this.right;
  }

  private paint() {
    for (const side of ["outline", "references"] as const) {
      const col = this.column(side);
      const open = this.isOpen(side);
      if (col) {
        toggleClass(col, "is-open", open);
        toggleClass(col, "is-over", !this.fits[side]);
      }
      for (const b of this.buttons.get(side) ?? []) {
        toggleClass(b, "is-active", open);
        b.setAttribute("aria-pressed", String(open));
      }
    }
  }
}

/** The two buttons of a page's header that open and close its columns. */
export function columnButtons(root: HTMLElement, columns: PageColumns, t: PageContext["t"]) {
  for (const [side, icon, label] of [
    ["outline", "list-tree", t("Outline")],
    ["references", "quote", t("References")],
  ] as const) {
    if (!(side === "outline" ? columns.left : columns.right)) continue;
    const b = createEl(root, "button", { cls: "scholay-column-button", attr: { "aria-label": label } });
    setIcon(createSpan(b), icon);
    createSpan(b, { text: label });
    b.onclick = () => columns.toggle(side);
    columns.bind(side, b);
  }
}

// ── The outline ──────────────────────────────────────────────────────────

export type OutlineSource = { entries: OutlineEntry[]; scroller: HTMLElement | null; current: () => number; go: (e: OutlineEntry) => void };

/** A page's headings: each brought to the top when chosen; the one at the top of the page is being read. */
export function elementOutline(headings: HTMLElement[], scroller: HTMLElement | null): OutlineSource {
  const entries = headingEntries(headings);
  return {
    entries,
    scroller,
    current: () => {
      if (!scroller) return -1;
      const top = scroller.getBoundingClientRect().top + 16;
      return entries.reduce((at, e, i) => (e.el && e.el.getBoundingClientRect().top <= top ? i : at), -1);
    },
    go: (e) => e.el?.isConnected && e.el.scrollIntoView({ block: "start" }),
  };
}

export class OutlinePane {
  readonly el = createDiv(null, "scholay-outline-pane");
  private unlisten: (() => void) | null = null;

  constructor(
    private readonly t: PageContext["t"],
    private readonly chosen: () => void = () => {},
  ) {}

  show(source: OutlineSource) {
    this.unlisten?.();
    this.unlisten = null;
    const root = this.el;
    empty(root);
    createSpan(createDiv(root, "scholay-column-head"), { cls: "scholay-column-title", text: this.t("Outline") });
    const { entries, scroller } = source;
    if (!entries.length) {
      createEl(root, "p", { cls: "scholay-empty", text: this.t("No headings") });
      return;
    }
    const top = Math.min(...entries.map((e) => e.level));
    const list = createDiv(root, { cls: "scholay-outline-list", attr: { role: "list" } });
    const rows = entries.map((e) => {
      const row = createDiv(list, { cls: "scholay-outline-item", text: e.text, attr: { role: "button", tabindex: "0" } });
      row.style.setProperty("--scholay-outline-depth", String(e.level - top));
      if (e.level === top) row.classList.add("is-top");
      const go = () => {
        source.go(e);
        this.chosen();
      };
      row.onclick = go;
      row.onkeydown = (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          go();
        }
      };
      return row;
    });
    let shown = -2;
    const mark = () => {
      const at = source.current();
      if (at === shown) return;
      shown = at;
      rows.forEach((r, i) => toggleClass(r, "is-current", i === at));
      rows[at]?.scrollIntoView({ block: "nearest" });
    };
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        mark();
      });
    };
    if (scroller) {
      const s = scroller;
      s.addEventListener("scroll", onScroll, { passive: true });
      this.unlisten = () => {
        s.removeEventListener("scroll", onScroll);
        if (frame) window.cancelAnimationFrame(frame);
      };
    }
    mark();
  }

  destroy() {
    this.unlisten?.();
    this.el.remove();
  }
}

// ── The works cited ──────────────────────────────────────────────────────

export type Locator = { label: "page"; from: number; to?: number; raw: string; pdf?: true } | { label: "other"; raw: string };
/** One citation as `citations.list` gives it. */
export type CitationUse = {
  key: string;
  locator: Locator | null;
  start: number;
  end: number;
  path: string;
  status: "resolved" | "no-record" | "no-file" | "no-page";
  itemId?: string;
  title?: string;
  pdfPage?: number;
  sentence?: string;
};
type Work = { n: number; key: string; title: string; status: CitationUse["status"]; uses: CitationUse[] };

/** The page a citation names, in the interface's words. */
export function pageOf(l: Locator | null, t: PageContext["t"]) {
  if (!l) return "";
  if (l.label === "other") return l.raw.trim();
  const page = l.to && l.to !== l.from ? `${l.from}–${l.to}` : String(l.from);
  return l.pdf ? t("PDF page {page}", { page }) : t("page {page}", { page });
}

const chapterName = (path: string) => path.split("/").pop()!.replace(/\.(md|markdown|tex)$/i, "");

/**
 * The works the whole text cites, in its right column: numbered in the order first cited in the whole manuscript,
 * each with how often it is cited, folded open to each citation, its sentence and its page. Nothing is written.
 * The plugin's chapter scope ("This chapter" / "Whole manuscript") belongs to its editor's columns; the panel has
 * no chapter editor, so this pane always shows the whole manuscript, as the plugin's whole text does.
 */
export class ReferencesPane {
  readonly el = createDiv(null, "scholay-references-pane");
  private open = new Set<string>();
  private turn = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly ctx: PageContext,
    private readonly o: {
      reveal: (use: CitationUse, nth: number) => void;
      openCited: (key: string, locator: string) => void;
      chosen?: () => void;
      /** False when the page reads `citations.list` itself and hands it over (`show`), so it is read once. */
      listen?: boolean;
    },
  ) {
    if (o.listen !== false)
      ctx.onEvent((e) => {
        const mine = !("projectId" in e) || e.projectId === ctx.project?.id;
        if (mine && (e.type === "manuscript/changed" || e.type === "library/changed" || (e.type === "project/changed" && e.what === "citations"))) this.schedule();
      });
    ctx.signal.addEventListener("abort", () => this.timer && clearTimeout(this.timer));
  }

  schedule(ms = 600) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.refresh(), ms);
  }

  async refresh() {
    const { ctx } = this;
    const turn = ++this.turn;
    const projectId = ctx.project?.id ?? null;
    let uses: CitationUse[] = [];
    let failed: unknown = null;
    if (projectId) uses = await ctx.call<CitationUse[]>("citations.list", { projectId }).catch((e) => ((failed = e), []));
    if (turn !== this.turn || ctx.signal.aborted) return;
    this.show(uses, failed);
  }

  /**
   * Shows the works `uses` cite. `numbers`, when the page has them from the engine (the reading's works cited), are
   * the numbers its marks carry, so the column says the same; without them, as in the plugin, a work is numbered by
   * the order it is first cited in `citations.list`.
   */
  show(uses: CitationUse[], failed: unknown = null, numbers?: Map<string, number>) {
    const { ctx } = this;
    const t = ctx.t;
    ++this.turn;
    const projectId = ctx.project?.id ?? null;
    const root = this.el;
    const scroll = root.scrollTop;
    empty(root);
    const head = createDiv(root, "scholay-column-head");
    createSpan(head, { cls: "scholay-column-title", text: t("References") });
    if (!projectId) return void createEl(root, "p", { cls: "scholay-empty", text: t("No project is open. Choose one under Projects, on the left.") });
    if (failed) return void createEl(root, "p", { cls: "scholay-error", text: ctx.tError(failed) });

    const works = new Map<string, Work>();
    for (const u of uses) if (!works.has(u.key)) works.set(u.key, { n: works.size + 1, key: u.key, title: u.title ?? "", status: u.status, uses: [] });
    for (const u of uses) works.get(u.key)!.uses.push(u);
    if (numbers) for (const w of works.values()) w.n = numbers.get(w.key) ?? w.n;
    const shown = [...works.values()].sort((a, b) => a.n - b.n);

    const count = shown.reduce((a, w) => a + w.uses.length, 0);
    createDiv(root, { cls: "scholay-meta scholay-references-count", text: [ctx.tc(shown.length, "{count} work", "{count} works"), ctx.tc(count, "{count} citation", "{count} citations")].join(" · ") });
    if (!shown.length) return void createEl(root, "p", { cls: "scholay-empty", text: t("The manuscript cites nothing yet.") });

    const list = createDiv(root, "scholay-references-list");
    const manyChapters = new Set(uses.map((u) => u.path)).size > 1;
    for (const w of shown) {
      const d = createEl(list, "details", { cls: "scholay-reference" });
      d.open = this.open.has(w.key);
      d.ontoggle = () => (d.open ? this.open.add(w.key) : this.open.delete(w.key));
      const s = createEl(d, "summary");
      createSpan(s, { cls: "scholay-reference-n", text: `[${w.n}]` });
      const words = createDiv(s, "scholay-reference-words");
      createDiv(words, { cls: "scholay-reference-title", text: w.title || w.key });
      const meta = createDiv(words, "scholay-meta");
      createSpan(meta, { text: `@${w.key}` });
      createSpan(meta, { text: ` · ${ctx.tc(w.uses.length, "cited {count} time", "cited {count} times")}` });
      const problem = w.status === "no-record" ? t("no library record") : w.status === "no-file" ? t("no file") : null;
      if (problem) {
        s.classList.add("is-unmatched");
        createSpan(meta, { cls: "scholay-reference-problem", text: ` · ${problem}` });
      }

      const at = createDiv(d, "scholay-reference-uses");
      const nth = new Map<string, number>();
      for (const u of w.uses) {
        const i = nth.get(u.path) ?? 0;
        nth.set(u.path, i + 1);
        const row = createDiv(at, "scholay-reference-use");
        if (manyChapters) createDiv(row, { cls: "scholay-meta", text: chapterName(u.path) });
        const sentence = createDiv(row, { cls: "scholay-reference-sentence", text: u.sentence || t("(no sentence)"), attr: { role: "button", tabindex: "0", "aria-label": t("Go to this citation") } });
        const go = () => {
          this.o.reveal(u, i);
          this.o.chosen?.();
        };
        sentence.onclick = go;
        sentence.onkeydown = (ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            go();
          }
        };
        const page = pageOf(u.locator, t);
        if (u.status === "no-record") continue;
        const line = createDiv(row, "scholay-reference-page");
        if (u.status === "no-file") createSpan(line, { cls: "scholay-meta", text: page ? `${page} · ${t("no file to open")}` : t("no file to open") });
        else {
          const b = createEl(line, "button", { cls: "scholay-reference-open" });
          setIcon(createSpan(b), "file-text");
          createSpan(b, { text: page ? t("Open at {page}", { page }) : t("Open the source") });
          b.onclick = () => {
            this.o.openCited(u.key, u.locator?.raw ?? "");
            this.o.chosen?.();
          };
          if (u.status === "no-page") createSpan(line, { cls: "scholay-reference-problem", text: t("the page is outside the file") });
        }
      }
    }
    root.scrollTop = scroll;
  }

  destroy() {
    if (this.timer) clearTimeout(this.timer);
    this.el.remove();
  }
}

/**
 * Open the page a citation points to, as the plugin's openCited: `citations.at` says which file and which PDF page,
 * and the Source page shows it.
 */
export async function openCited(ctx: PageContext, key: string, locator: string) {
  try {
    const r = await ctx.call<any>("citations.at", { projectId: ctx.project?.id, key, locator });
    const c = r.citation;
    if (c.status === "no-record") return void ctx.notice(ctx.t("No record has the key @{key}", { key }));
    if (!c.assetId) return void ctx.notice(ctx.t("The record has no file to open"));
    ctx.navigate("source", { asset: String(c.assetId), page: String(c.pdfPage ?? 1) });
  } catch (e) {
    ctx.notice(ctx.tError(e), { error: true });
  }
}
