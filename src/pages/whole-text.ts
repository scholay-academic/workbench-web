/**
 * The whole manuscript in one place, rebuilt from the plugin's views/fulltext.ts (design, 4), read-only. Reading,
 * the first mode: the chapters as a reader sees them (`manuscript.reading`), each citation a mark with the number of
 * the work it cites, the works cited listed once at the end; a mark shows its work and opens the source at the page
 * cited. Source: each block as written (`manuscript.overview`, `manuscript.chapter`), each citation a link to its
 * source placed where `citations.list` says it is. Its two columns: the outline, and the works cited
 * (`citations.list`, read once a refresh for both; numbered as the reading's marks when the reading gives numbers).
 *
 * Writing happens in the chapter editor (`editor.ts`, ROADMAP W4): each chapter has a button that opens it there, as
 * the plugin's "Open the chapter". The plugin's double click that opens a chapter at a passage is left out.
 */
import type { PageContext, PageMeta } from "../shell/context.ts";
import { pageHead, pageNotice, segmented } from "../ui/components.ts";
import { createDiv, createEl, createSpan, empty } from "../ui/dom.ts";
import { setIcon } from "../ui/icons.ts";
import { OutlinePane, PageColumns, ReferencesPane, columnButtons, elementOutline, openCited, pageOf, type CitationUse, type Locator } from "./manuscript/columns.ts";
import { newNotes, renderMarkdown, type Unshown } from "../ui/markdown.ts";
import { editButton } from "./editor.ts";

export const meta: PageMeta = { id: "whole-text", title: /* i18n */ "Whole text", icon: "book-open-text", section: "contents", needsProject: true };

type Overview = { title: string; format: string; chapters: { path: string; title: string; words: number; missing?: boolean }[] };
type Anchor = { id: string; start: number; end: number; kind: "heading" | "paragraph" | "source" };
type Chapter = { path: string; title: string; text: string; anchors: Anchor[] };
type Note = { n: number; key: string; locator: Locator | null };
type Work = { n: number; key: string; text: string; found: boolean };
type Reading = { title: string; format: string; chapters: { path: string; title: string; missing: boolean; markdown: string; notes: Note[] }[]; works: Work[] };
type Mode = "reading" | "source";

/** A block of a chapter as the engine anchors it, or text between anchors that is not blank (as the plugin cuts it). */
const blocks = (c: Chapter) => {
  const sorted = [...c.anchors].sort((a, b) => a.start - b.start);
  const out: { start: number; end: number }[] = [];
  let at = 0;
  for (const a of sorted) {
    if (a.start < at) continue;
    if (c.text.slice(at, a.start).trim()) out.push({ start: at, end: a.start });
    out.push({ start: a.start, end: a.end });
    at = a.end;
  }
  if (c.text.slice(at).trim()) out.push({ start: at, end: c.text.length });
  return out;
};

/** Text kept as LaTeX (Pandoc's raw spans and blocks) is shown quietly, without its `{=latex}` marker. */
const quietRaw = (el: HTMLElement) => {
  for (const code of Array.from(el.querySelectorAll<HTMLElement>("code"))) {
    const pre = code.parentElement?.tagName === "PRE" ? code.parentElement : null;
    if (pre) {
      if (/\{=latex\}|language-\{?=?latex/.test(code.className)) pre.classList.add("scholay-raw-block");
      continue;
    }
    const next = code.nextSibling;
    if (next?.nodeType === Node.TEXT_NODE && next.nodeValue?.startsWith("{=latex}")) {
      next.nodeValue = next.nodeValue.slice("{=latex}".length);
      code.classList.add("scholay-raw");
    }
  }
};

export async function mount(container: HTMLElement, ctx: PageContext) {
  const t = ctx.t;
  const projectId = ctx.project!.id;
  let mode: Mode = ctx.params.mode === "source" ? "source" : "reading";
  let turn = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let columns: PageColumns | null = null;
  let noteBox: HTMLElement | null = null;
  let chapterAsked: string | null = ctx.params.chapter ?? null;

  const root = createDiv(container, "scholay-page scholay-fulltext");
  const outlinePane = new OutlinePane(t, () => columns?.chosen());
  const refs = new ReferencesPane(ctx, {
    reveal: (use, nth) => reveal(use, nth),
    openCited: (key, locator) => void openCited(ctx, key, locator),
    chosen: () => columns?.chosen(),
    listen: false,
  });

  /** The mark whose box is open, to give the focus back to when the box closes. */
  let noteMark: HTMLElement | null = null;
  const closeNote = (refocus = false) => {
    noteBox?.remove();
    noteBox = null;
    if (refocus && noteMark?.isConnected) noteMark.focus();
    noteMark = null;
  };
  // A note's box closes on a click elsewhere or on Escape.
  root.addEventListener("click", (ev) => {
    if (!(ev.target as HTMLElement).closest(".scholay-note, .scholay-note-box")) closeNote();
  });
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === "Escape" && noteBox) closeNote(true);
  };
  document.addEventListener("keydown", onKey);

  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void refresh(), 500);
  };
  ctx.onEvent((e) => {
    if ((e.type === "manuscript/changed" && e.projectId === projectId) || e.type === "library/changed" || (e.type === "project/changed" && e.projectId === projectId && e.what === "citations")) schedule();
  });

  /** One citation in the text: its mark in the reading, or else its chapter brought into view. */
  function reveal(use: CitationUse, nth: number) {
    const sections = Array.from(root.querySelectorAll<HTMLElement>(".scholay-reading-chapter, .scholay-fulltext-chapter"));
    const section = sections.find((s) => s.dataset.path === use.path);
    const mark = section ? Array.from(section.querySelectorAll<HTMLElement>("sup.scholay-note")).filter((m) => m.dataset.key === use.key)[nth] : undefined;
    if (mark) {
      mark.scrollIntoView({ block: "center" });
      mark.classList.add("is-flash");
      setTimeout(() => mark.classList.remove("is-flash"), 1600);
      return;
    }
    section?.scrollIntoView({ block: "start" });
  }

  /** The work a citation names, beside its mark, with the page cited there and the way to the source at that page. */
  function showNote(mark: HTMLElement, n: Note, w: Work) {
    closeNote();
    const body = mark.closest<HTMLElement>(".scholay-page-body");
    if (!body) return;
    const box = (noteBox = createDiv(body, { cls: "scholay-note-box", attr: { role: "dialog", "aria-label": t("Work cited {n}", { n: n.n }), tabindex: "-1" } }));
    noteMark = mark;
    createDiv(box, { cls: "scholay-meta", text: [t("Work cited {n}", { n: n.n }), pageOf(n.locator, t)].filter(Boolean).join(" · ") });
    createDiv(box, { text: w.text || w.key });
    if (!w.found) createDiv(box, { cls: "scholay-reading-unmatched", text: t("This work is not matched to a library record yet: pair it in Citations to open it from here.") });
    else {
      const open = createEl(box, "button", { cls: "mod-cta" });
      setIcon(createSpan(open), "file-text");
      createSpan(open, { text: n.locator ? t("Open the source at {page}", { page: pageOf(n.locator, t) }) : t("Open the source") });
      open.onclick = () => {
        closeNote();
        void openCited(ctx, n.key, n.locator?.raw ?? "");
      };
    }
    const r = mark.getBoundingClientRect(),
      b = body.getBoundingClientRect();
    box.style.top = `${r.bottom - b.top + body.scrollTop + 6}px`;
    box.style.left = `${Math.max(8, Math.min(r.left - b.left - 20, b.width - 360))}px`;
    box.focus({ preventScroll: true });
  }

  /**
   * A figure's file, or a file Obsidian would embed: no operation gives a project's file to a browser, so its place
   * says where it is.
   */
  function unshown(u: Unshown) {
    const box = (icon: string, text: string) => {
      const el = createDiv(null, "scholay-reading-unshown");
      setIcon(createSpan(el), icon);
      createSpan(el, { text });
      return el;
    };
    for (const img of u.images) {
      const path = img.dataset.scholaySrc ?? img.dataset.unshownSrc ?? "";
      img.replaceWith(box("image", t("The image cannot be shown here: {path}", { path })));
    }
    for (const e of u.embeds) {
      const path = e.dataset.embed ?? "";
      const image = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(path);
      e.replaceWith(box(image ? "image" : "file-text", image ? t("The image cannot be shown here: {path}", { path }) : t("The embedded file cannot be shown here: {path}", { path })));
    }
  }

  /**
   * Source text: each citation as written becomes a link to its source, as the plugin's reading view makes it. Where
   * they are comes from the engine (`citations.list`: each use's chapter, start and end); the text at that place is
   * found in the drawn block and linked, in order. A citation the drawing changed is left as text.
   */
  function linkCitations(el: HTMLElement, chapter: Chapter, from: number, to: number, uses: CitationUse[]) {
    const here = uses.filter((u) => u.path === chapter.path && u.start >= from && u.end <= to).sort((a, b) => a.start - b.start);
    if (!here.length) return;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) if (!(walker.currentNode.parentElement?.closest("code, a"))) nodes.push(walker.currentNode as Text);
    let i = 0;
    for (const u of here) {
      const written = chapter.text.slice(u.start, u.end);
      for (; i < nodes.length; i++) {
        const node = nodes[i];
        const at = (node.nodeValue ?? "").indexOf(written);
        if (at < 0) continue;
        const rest = node.splitText(at);
        const after = rest.splitText(written.length);
        const a = createEl(null, "a", { cls: "scholay-cite", text: written, href: "#" });
        a.onclick = (ev) => {
          ev.preventDefault();
          void openCited(ctx, u.key, u.locator?.raw ?? "");
        };
        rest.replaceWith(a);
        nodes[i] = after;
        break;
      }
    }
  }

  function renderReading(body: HTMLElement, r: Reading, headings: HTMLElement[]) {
    const works = new Map(r.works.map((w) => [w.n, w]));
    const page = createDiv(body, "scholay-reading");
    createDiv(page, { cls: "scholay-reading-title", text: r.title });
    for (const c of r.chapters) {
      const section = createDiv(page, "scholay-reading-chapter");
      section.dataset.path = c.path;
      if (!c.missing) editButton(section, ctx, c.path);
      if (c.missing) {
        createEl(section, "p", { cls: "scholay-error", text: t("The file is missing") });
        continue;
      }
      unshown(renderMarkdown(section, c.markdown, newNotes()));
      for (const source of Array.from(section.querySelectorAll<HTMLElement>(".scholay-reading-source")))
        source.prepend(createSpan(null, { cls: "scholay-reading-source-label", text: t("Source:") }));
      for (const mark of Array.from(section.querySelectorAll<HTMLElement>("sup.scholay-note"))) {
        const note = c.notes[Number(mark.dataset.i)];
        const work = note && works.get(note.n);
        if (!note || !work) continue;
        mark.dataset.key = note.key;
        if (!work.found) mark.classList.add("is-unmatched");
        mark.setAttribute("aria-label", t("Work cited {n}", { n: note.n }));
        mark.setAttribute("role", "button");
        mark.tabIndex = 0;
        const open = (ev: Event) => {
          ev.stopPropagation();
          showNote(mark, note, work);
        };
        mark.onclick = open;
        mark.onkeydown = (ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            open(ev);
          }
        };
      }
      headings.push(...Array.from(section.querySelectorAll<HTMLElement>("h1, h2, h3")));
    }
    if (r.works.length) {
      const end = createDiv(page, "scholay-reading-works");
      headings.push(createEl(end, "h1", { text: t("References") }));
      const list = createEl(end, "ol");
      for (const w of r.works) {
        const li = createEl(list, "li");
        li.value = w.n;
        if (w.found) {
          const a = createEl(li, "a", { text: w.text || w.key, href: "#", attr: { title: t("Open the source") } });
          a.onclick = (ev) => {
            ev.preventDefault();
            void openCited(ctx, w.key, "");
          };
        } else {
          createSpan(li, { text: w.text || w.key });
          createSpan(li, { cls: "scholay-reading-unmatched", text: ` · ${t("not matched to a library record yet")}` });
        }
      }
    }
  }

  function renderSource(body: HTMLElement, o: Overview, chapters: (Chapter | null)[], uses: CitationUse[], headings: HTMLElement[]) {
    createDiv(body, { cls: "scholay-title", text: o.title });
    for (let i = 0; i < o.chapters.length; i++) {
      const info = o.chapters[i];
      const chapter = chapters[i];
      const section = createDiv(body, "scholay-fulltext-chapter");
      section.dataset.path = info.path;
      const chapterHead = createDiv(section, "scholay-fulltext-chapter-head");
      createDiv(chapterHead, { cls: "scholay-meta", text: info.path });
      if (!info.missing) editButton(chapterHead, ctx, info.path);
      if (!chapter) {
        createEl(section, "p", { cls: "scholay-error", text: info.missing ? t("The file is missing") : t("This chapter could not be read") });
        continue;
      }
      const markdown = /\.(md|markdown)$/i.test(chapter.path);
      // A chapter's notes are numbered across its blocks; a note's text is shown where it is written.
      const notes = newNotes(true);
      for (const b of blocks(chapter)) {
        const source = chapter.text.slice(b.start, b.end);
        const el = createDiv(section, "scholay-fulltext-block");
        if (markdown) {
          unshown(renderMarkdown(el, source, notes));
          quietRaw(el);
          linkCitations(el, chapter, b.start, b.end, uses);
        } else createEl(el, "pre", { cls: "scholay-fulltext-source", text: source });
        headings.push(...Array.from(el.querySelectorAll<HTMLElement>("h1, h2, h3")));
      }
    }
  }

  async function refresh() {
    const my = ++turn;
    const current = () => my === turn && !ctx.signal.aborted;
    let reading: Reading | null = null;
    let overview: Overview | null = null;
    let chapters: (Chapter | null)[] = [];
    let uses: CitationUse[] = [];
    let usesFailed: unknown = null;
    // The citations are read once, for the column and for Source text's links.
    const citations = ctx.call<CitationUse[]>("citations.list", { projectId }).then(
      (u) => void (uses = u),
      (e) => void (usesFailed = e),
    );
    try {
      if (mode === "reading") reading = await ctx.call<Reading>("manuscript.reading", { projectId });
      if (mode === "source" || reading?.format !== "markdown") {
        overview = await ctx.call<Overview>("manuscript.overview", { projectId });
        chapters = await Promise.all(overview.chapters.map((c) => (c.missing ? null : ctx.call<Chapter>("manuscript.chapter", { projectId, path: c.path }).catch(() => null))));
      }
      await citations;
    } catch (e) {
      if (!current()) return;
      columns?.destroy();
      columns = null;
      empty(root);
      pageHead(root, meta.icon, t(meta.title));
      pageNotice(createDiv(root, "scholay-page-body"), ctx.tError(e), { tone: "error" });
      return;
    }
    if (!current()) return;

    // A manuscript kept in LaTeX has no reading of its own: it is shown as written, without the switch.
    const readable = (reading ?? overview)?.format === "markdown";
    const shown: Mode = readable ? mode : "source";
    const oldBody = root.querySelector<HTMLElement>(".scholay-page-body");
    const scroll = oldBody?.dataset.mode === shown ? oldBody.scrollTop : 0;

    closeNote();
    columns?.destroy();
    empty(root);
    const actions = pageHead(root, meta.icon, t(meta.title));
    const headings: HTMLElement[] = [];
    const buttons = createDiv(actions, "scholay-column-buttons");
    if (readable)
      segmented(actions, t("Reading or source"), [{ value: "reading", text: t("Reading") }, { value: "source", text: t("Source text") }], mode, (v) => {
        if (v === mode) return;
        mode = v;
        ctx.replaceParams(v === "source" ? { mode: v } : {});
        void refresh();
      });
    const middle = createDiv(root);
    const body = createDiv(middle, "scholay-page-body scholay-fulltext-body");
    body.dataset.mode = shown;
    const cols = (columns = new PageColumns(middle, { outline: true, references: true }, { text: () => body.querySelector<HTMLElement>(".scholay-reading") ?? (body.firstElementChild as HTMLElement | null), scroller: () => body }));
    columnButtons(buttons, cols, t);
    cols.left!.appendChild(outlinePane.el);
    cols.right!.appendChild(refs.el);
    const shownReading = reading && reading.format === "markdown" ? reading : null;
    refs.show(uses, usesFailed, shownReading ? new Map(shownReading.works.map((w) => [w.key, w.n])) : undefined);

    if (shownReading) renderReading(body, shownReading, headings);
    else if (overview) renderSource(body, overview, chapters, uses, headings);
    body.scrollTop = scroll;
    // Reached from another page (a comment's place): that chapter is brought into view, once.
    if (chapterAsked) {
      const asked = chapterAsked;
      chapterAsked = null;
      const section = Array.from(body.querySelectorAll<HTMLElement>("[data-path]")).find((s) => s.dataset.path === asked);
      if (section) section.scrollIntoView({ block: "start" });
      else ctx.notice(t("This place is not a chapter of the manuscript: {path}", { path: asked }));
    }
    outlinePane.show(elementOutline(headings, body));
    cols.measure();
  }

  await refresh();
  return () => {
    document.removeEventListener("keydown", onKey);
    if (timer) clearTimeout(timer);
    columns?.destroy();
    outlinePane.destroy();
    refs.destroy();
  };
}
