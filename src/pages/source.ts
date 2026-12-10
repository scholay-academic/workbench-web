/**
 * One source, read page by page (the plugin's views/source.ts): the page image beside the text in use, the outline of
 * sections, the paragraphs and regions on the page, and the two marks. Its layout is the plugin's: three columns
 * (`.scholay-source-body`: sections, the page image, the page's text and slices) that fold to two and then one where
 * the page is narrow. Every action is one catalogue operation.
 *
 * Its address: `#/source?asset=<assetId>&page=<n>`.
 */
import type { PageContext, PageMeta } from "../shell/context.ts";
import { button, dialog, emptyState, pageHead, segmented } from "../ui/components.ts";
import { createDiv, createEl, createSpan, empty } from "../ui/dom.ts";
import { setIcon } from "../ui/icons.ts";
import { undoNotice } from "../ui/undo-notice.ts";
import { aboutSource, incompleteNotice, parseRange, type Box, type Made, type Overview, type PageDetail, type Slice } from "./source-parts.ts";

export const meta: PageMeta = { id: "source", title: /* i18n */ "Source", icon: "book-open", section: "none", needsProject: false };

const layerName: Record<string, string> = {
  extracted: /*i18n*/ "the PDF's own text",
  ocr: /*i18n*/ "OCR",
  corrected: /*i18n*/ "corrected text",
};
const levelName: Record<string, string> = {
  section: /*i18n*/ "Section",
  paragraph: /*i18n*/ "Paragraph",
  page: /*i18n*/ "Page",
  region: /*i18n*/ "Region",
};
const whyName: Record<string, string> = {
  empty: /*i18n*/ "no text",
  "no text": /*i18n*/ "no text",
  "repeated-token": /*i18n*/ "the OCR repeats itself",
  "repeated-line": /*i18n*/ "the OCR repeats itself",
  "repeated-pattern": /*i18n*/ "the OCR repeats itself",
  "broken-marks": /*i18n*/ "the text layer's marks have come loose",
};

const pct = (v: number) => `${(v * 100).toFixed(3)}%`;

export function mount(container: HTMLElement, ctx: PageContext) {
  const { t, tc } = ctx;
  const assetId = ctx.params.asset ?? "";
  const root = createDiv(container, "scholay-source");
  if (!assetId) {
    pageHead(root, "file-text", t(meta.title));
    emptyState(root, { icon: "book-open", title: t("Open a source from the library."), actions: [{ text: t("Library"), run: () => ctx.navigate("library"), cta: true }] });
    return;
  }

  let pageNo = Math.max(1, Number(ctx.params.page) || 1);
  let overview: Overview | null = null;
  let detail: PageDetail | null = null;
  let image: { dataUrl: string; width: number; height: number } | null = null;
  let selected: string | null = null;
  let drawing = false;
  /** Whether the page's hidden slices are listed, so a hidden mark can be taken back. */
  let showHidden = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** Each reading is numbered, so an older answer arriving late never draws over a newer one. */
  let turn = 0;

  const run = async <T>(fn: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await fn();
    } catch (e) {
      ctx.notice(ctx.tError(e), { error: true });
      return undefined;
    }
  };

  const reload = async (withImage: boolean) => {
    const mine = ++turn;
    try {
      const o = await ctx.call<Overview>("sources.overview", { assetId });
      if (ctx.signal.aborted || mine !== turn) return;
      overview = o;
      pageNo = Math.min(Math.max(1, pageNo), o.pages.length || 1);
      const d = await ctx.call<PageDetail>("sources.page", { assetId, page: pageNo });
      if (ctx.signal.aborted || mine !== turn) return;
      detail = d;
      if (withImage || !image) {
        const img = await ctx.call<{ dataUrl: string; width: number; height: number }>("sources.pageImage", { assetId, page: pageNo, dpi: 110 });
        if (ctx.signal.aborted || mine !== turn) return;
        image = img;
      }
    } catch (e) {
      if (ctx.signal.aborted || mine !== turn) return;
      empty(root);
      pageHead(root, "file-text", t(meta.title));
      createEl(root, "p", { cls: "scholay-error", text: ctx.tError(e) });
      return;
    }
    ctx.setTitle(overview.title || overview.name);
    ctx.replaceParams({ asset: assetId, page: String(pageNo) });
    render();
  };

  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void reload(false), 250);
  };
  ctx.signal.addEventListener("abort", () => timer && clearTimeout(timer));
  ctx.onEvent((e) => {
    if (aboutSource(e as any, assetId)) schedule();
  });

  const go = (page: number) => {
    pageNo = page;
    selected = null;
    drawing = false;
    image = null;
    void reload(true);
  };

  const render = () => {
    const o = overview,
      d = detail;
    if (!o || !d) return;
    empty(root);

    // Header: the source and the switch to its edition at the same page; then page navigation, OCR and drawing.
    const actions = pageHead(root, "file-text", o.title || o.name);
    segmented(actions, t("Original or edition"), [{ value: "original", text: t("Original") }, { value: "edition", text: t("Edition") }], "original", (v) => {
      if (v === "edition") ctx.navigate("edition", { asset: assetId, page: String(pageNo) });
    });
    if (o.incomplete) incompleteNotice(root, ctx, () => ctx.navigate("record", { item: o.itemId }));
    const head = createDiv(root, "scholay-source-head");
    const nav = createDiv(head, "scholay-toolbar");
    const prev = createEl(nav, "button", { cls: "clickable-icon", attr: { "aria-label": t("Previous page") } });
    setIcon(prev, "chevron-left");
    prev.disabled = pageNo <= 1;
    prev.onclick = () => go(pageNo - 1);
    const input = createEl(nav, "input", { type: "number", value: String(pageNo), cls: "scholay-page-input", attr: { "aria-label": t("Page {page}", { page: pageNo }) } });
    input.min = "1";
    input.max = String(d.count);
    input.onchange = () => go(Number(input.value) || 1);
    createSpan(nav, { text: t("of {count}", { count: d.count }) });
    const next = createEl(nav, "button", { cls: "clickable-icon", attr: { "aria-label": t("Next page") } });
    setIcon(next, "chevron-right");
    next.disabled = pageNo >= d.count;
    next.onclick = () => go(pageNo + 1);
    const ocr = createEl(nav, "button", { text: t("Recognise text…") });
    ocr.onclick = () => void askOcr();
    const draw = createEl(nav, "button", { text: drawing ? t("Drag on the page…") : t("Draw a region"), cls: drawing ? "mod-cta" : "", attr: { "aria-pressed": String(drawing) } });
    draw.onclick = () => {
      drawing = !drawing;
      render();
    };

    const status = createDiv(head, "scholay-meta");
    const readable = o.pages.filter((p) => p.readable).length;
    status.textContent = [
      tc(o.pages.length, "{count} page", "{count} pages"),
      tc(readable, "{count} readable", "{count} readable"),
      tc(o.stats.paragraphs ?? 0, "{count} paragraph", "{count} paragraphs"),
      tc(o.outline.length, "{count} section", "{count} sections"),
      tc(o.stats.pageFallback ?? 0, "{count} page without finer structure", "{count} pages without finer structure"),
      tc(o.checksHolding, "{count} check holding", "{count} checks holding"),
    ].join(" · ");
    const live = o.tasks.filter((x) => x.state === "queued" || x.state === "running");
    for (const task of live) {
      const line = createDiv(head, "scholay-task");
      line.textContent = t(
        task.kind === "ocr" ? /*i18n*/ "Recognising text: {done} of {total} pages" : task.kind === "edition" ? /*i18n*/ "Building the edition: {done} of {total}" : /*i18n*/ "Reading the text layer: {done} of {total} pages",
        { done: task.progress?.done ?? 0, total: task.progress?.total ?? "…" },
      );
      const stop = createEl(line, "a", { text: t("Stop"), href: "#" });
      stop.onclick = (ev) => {
        ev.preventDefault();
        void run(() => ctx.call("tasks.cancel", { id: task.id }));
      };
    }
    const failed = o.tasks.filter((x) => x.state === "failed").at(-1);
    if (failed) createDiv(head, { cls: "scholay-error", text: t("The last task failed: {reason}", { reason: failed.error ?? "" }) });

    const body = createDiv(root, "scholay-source-body");
    renderOutline(createDiv(body, "scholay-outline"));
    renderImage(createDiv(body, "scholay-page-image"));
    renderText(createDiv(body, "scholay-page-text"));
  };

  const renderOutline = (el: HTMLElement) => {
    const o = overview!;
    createDiv(el, { cls: "scholay-section-head", text: t("Sections") });
    if (!o.outline.length) createDiv(el, { cls: "scholay-empty", text: t("No sections found.") });
    for (const s of o.outline) {
      const row = createDiv(el, { cls: ["scholay-outline-row", s.page <= pageNo && s.endPage >= pageNo ? "is-here" : ""], text: s.title, attr: { role: "button", tabindex: 0 } });
      row.style.paddingLeft = `${(s.depth - 1) * 12}px`;
      row.title = t("Pages {from}–{to}", { from: s.page, to: s.endPage });
      row.onclick = () => go(s.page);
      row.onkeydown = (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          go(s.page);
        }
      };
    }
    const unreadable = o.pages.filter((p) => !p.readable);
    if (unreadable.length) {
      createDiv(el, { cls: "scholay-section-head", text: tc(unreadable.length, "{count} page has no readable text", "{count} pages have no readable text") });
      const list = createDiv(el, "scholay-page-chips");
      for (const p of unreadable.slice(0, 200)) {
        const chip = createEl(list, "button", { cls: "scholay-tag", text: String(p.page) });
        chip.onclick = () => go(p.page);
      }
    }
  };

  /** The line boxes a slice covers on this page (the plugin's `boxesOf`). */
  const boxesOf = (s: Slice): Box[] => {
    const d = detail!;
    // A made slice knows its place on the page; a found one is placed by the lines of the text in use.
    if (s.boxes?.length) return s.boxes.filter((b) => b.page === pageNo).map((b) => b.box);
    if (s.region && s.region.page === pageNo && (s.level === "region" || !d.page.lines)) return [s.region.box];
    if (!d.page.lines) return [];
    const from = s.start.page === pageNo ? s.start.offset : 0;
    const to = s.end.page === pageNo ? s.end.offset : Number.MAX_SAFE_INTEGER;
    if (s.level === "page") return [];
    return d.page.lines.filter((l) => l.end > from && l.start < to).map((l) => l.box);
  };

  const renderImage = (el: HTMLElement) => {
    if (!image) return;
    const frame = createDiv(el, { cls: ["scholay-page-frame", drawing ? "is-drawing" : ""] });
    createEl(frame, "img", { attr: { src: image.dataUrl, alt: t("Page {page}", { page: pageNo }), draggable: "false" } });
    const d = detail!;
    const all: (Slice | Made)[] = [...d.made, ...d.found.filter((f) => !d.made.some((m) => m.foundFrom === f.id))];
    for (const s of all) {
      const cls = ["scholay-box"];
      if (s.level === "region") cls.push("is-region");
      if (s.id === selected) cls.push("is-selected");
      if ("checks" in s && s.checks.some((c) => c.holds)) cls.push("is-checked");
      // A box selects its slice with the pointer; it is left out of the keyboard order and hidden from screen readers
      // on purpose, since the slice's row beside the page does the same and says what the slice is.
      for (const b of boxesOf(s)) {
        const box = createDiv(frame, { cls, attr: { "aria-hidden": "true" } });
        Object.assign(box.style, { left: pct(b.x), top: pct(b.y), width: pct(b.w), height: pct(b.h) });
        box.onclick = () => {
          selected = s.id;
          render();
          root.querySelector(`[data-slice="${CSS.escape(s.id)}"]`)?.scrollIntoView({ block: "nearest" });
        };
      }
    }
    if (drawing) enableDrawing(frame);
  };

  const enableDrawing = (frame: HTMLElement) => {
    let start: { x: number; y: number } | null = null;
    let ghost: HTMLElement | null = null;
    const at = (ev: PointerEvent) => {
      const r = frame.getBoundingClientRect();
      return { x: Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)) };
    };
    // A touch draws too: the frame takes no pan or zoom while drawing (`touch-action: none` in panel.css), and a gesture
    // the browser takes over anyway (pointercancel) leaves nothing behind.
    frame.onpointercancel = () => {
      start = null;
      ghost?.remove();
      ghost = null;
    };
    frame.onpointerdown = (ev) => {
      ev.preventDefault();
      frame.setPointerCapture(ev.pointerId);
      start = at(ev);
      ghost = createDiv(frame, "scholay-box is-region is-selected");
    };
    frame.onpointermove = (ev) => {
      if (!start || !ghost) return;
      const p = at(ev);
      Object.assign(ghost.style, { left: pct(Math.min(start.x, p.x)), top: pct(Math.min(start.y, p.y)), width: pct(Math.abs(p.x - start.x)), height: pct(Math.abs(p.y - start.y)) });
    };
    frame.onpointerup = async (ev) => {
      if (!start) return;
      const p = at(ev);
      const box = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) };
      start = null;
      ghost = null;
      if (box.w < 0.01 || box.h < 0.01) return render();
      const note = await askLine(t("A note for this region"), t("Optional"));
      if (ctx.signal.aborted) return;
      const made = await run(() => ctx.call<Slice>("slices.make", { assetId, region: { page: pageNo, box }, ...(note ? { note } : {}) }));
      drawing = false;
      if (made) {
        selected = made.id;
        ctx.notice(t("Region saved"));
      }
      await reload(false);
    };
  };

  const renderText = (el: HTMLElement) => {
    const d = detail!;
    const p = d.page;
    const head = createDiv(el, "scholay-text-head");
    if (p.readable) {
      const layer = p.layers.find((l) => l.layer === p.inUse);
      createSpan(head, {
        text:
          t("Text from {layer}", { layer: t(layerName[p.inUse ?? ""] ?? p.inUse ?? "") }) +
          (layer?.languages?.length ? ` (${layer.languages.join("+")})` : "") +
          (layer?.confidence !== undefined ? " · " + t("confidence {value}", { value: layer.confidence }) : ""),
      });
    } else createSpan(head, { cls: "scholay-warning", text: t("No readable text on this page: {why}", { why: t(whyName[p.why ?? ""] ?? p.why ?? "") }) });
    const tools = createDiv(el, "scholay-toolbar");
    if (p.readable) {
      const holding = d.checks.filter((c) => c.holds);
      const check = createEl(tools, "button", { text: holding.length ? t("Page text checked ✓") : t("Check the page text") });
      check.disabled = holding.length > 0;
      check.onclick = () => void run(() => ctx.call("marks.check", { target: { kind: "pageText", assetId, page: pageNo } }));
      if (holding.length) {
        const back = createEl(tools, "button", { text: t("Take the check back") });
        back.onclick = () => void takeBack(holding.map((c) => c.id), t("Check taken back"));
      }
    }
    const correct = createEl(tools, "button", { text: t("Correct the text…") });
    correct.onclick = () => void correctText();

    const list = createDiv(el, "scholay-slices");
    const byPlace = (a: Slice, b: Slice) => a.start.page - b.start.page || a.start.offset - b.start.offset;
    const made = d.made.filter((m) => !m.hidden);
    const shown: (Slice | Made)[] = [...made, ...d.found.filter((f) => !d.made.some((m) => m.foundFrom === f.id))];
    shown.sort(byPlace);
    if (!shown.length) createDiv(list, { cls: "scholay-empty", text: t("Nothing found on this page.") });
    for (const s of shown) renderSlice(list, s);
    const hidden = d.made.filter((m) => m.hidden).sort(byPlace);
    if (hidden.length) {
      const line = createDiv(list, "scholay-meta");
      createSpan(line, { text: tc(hidden.length, "{count} hidden slice", "{count} hidden slices") + " · " });
      const toggle = createEl(line, "a", { text: showHidden ? t("Collapse") : t("Show"), href: "#" });
      toggle.onclick = (ev) => {
        ev.preventDefault();
        showHidden = !showHidden;
        render();
      };
      if (showHidden) for (const s of hidden) renderSlice(list, s);
    }
  };

  const renderSlice = (list: HTMLElement, s: Slice | Made) => {
    const isMade = "checks" in s;
    const hiddenMark = isMade ? s.hidden : null;
    const row = createDiv(list, { cls: ["scholay-slice", s.id === selected ? "is-selected" : "", hiddenMark ? "is-hidden" : ""], attr: { "data-slice": s.id, tabindex: 0 } });
    const metaLine = createDiv(row, "scholay-meta");
    const span = s.start.page === s.end.page ? t("p. {page}", { page: s.start.page }) : t("pp. {from}–{to}", { from: s.start.page, to: s.end.page });
    const holding = isMade ? s.checks.filter((c) => c.holds) : [];
    const holds = holding.length > 0;
    const lapsed = isMade && !holds && s.checks.length > 0;
    metaLine.textContent = [
      t(levelName[s.level] ?? s.level),
      span,
      isMade ? t(s.maker === "assistant" ? /*i18n*/ "made by the assistant" : /*i18n*/ "made by you") : t("found"),
      holds ? t("checked ✓") : "",
    ]
      .filter(Boolean)
      .join(" · ");
    if (lapsed) createDiv(row, { cls: "scholay-warning", text: t("Checked against an earlier text; check it again") });
    if (isMade && !s.current) createDiv(row, { cls: "scholay-warning", text: t("The text under this slice has changed") });
    const text = s.level === "region" ? (s.note ?? t("A region of the page image")) : s.text || s.title || "";
    createDiv(row, { cls: "scholay-slice-text", text: text.length > 600 ? text.slice(0, 600) + "…" : text });
    if (s.unreadable) createDiv(row, { cls: "scholay-meta", text: t("Only the page image can be read") });
    const select = () => {
      selected = selected === s.id ? null : s.id;
      render();
      if (selected) root.querySelector<HTMLElement>(`[data-slice="${CSS.escape(s.id)}"]`)?.focus();
    };
    row.onclick = (ev) => {
      if ((ev.target as HTMLElement).closest("button")) return;
      select();
    };
    // From the keyboard too: Enter or Space on the row itself (its buttons keep their own keys).
    row.onkeydown = (ev) => {
      if (ev.target !== row || (ev.key !== "Enter" && ev.key !== " ")) return;
      ev.preventDefault();
      select();
    };
    const actions = createDiv(row, "scholay-toolbar");
    if (!holds && !s.unreadable && s.level !== "page") button(actions, t("Check against the page"), () => void checkSlice(s));
    if (holds) button(actions, t("Take the check back"), () => void takeBack(holding.map((c) => c.id), t("Check taken back")));
    if (hiddenMark) button(actions, t("Show again"), () => void takeBack([hiddenMark.id], t("Shown again")));
    else if (isMade) button(actions, t("Hide"), () => void run(() => ctx.call("marks.hide", { target: { kind: "slice", sliceId: s.id } })));
  };

  /** Take marks back (a check, or a slice's hidden mark); the notice can put them back. */
  const takeBack = async (ids: string[], message: string) => {
    const tokens: string[] = [];
    for (const id of ids) {
      const r = await run(() => ctx.call<{ undo: string }>("marks.remove", { id }));
      if (r) tokens.push(r.undo);
    }
    if (tokens.length) undoNotice(ctx, message, tokens);
  };

  /** A found slice becomes a record first, then the person's check is recorded on it. */
  const checkSlice = async (s: Slice | Made) => {
    const made = "checks" in s ? s : await run(() => ctx.call<Slice>("slices.make", { assetId, foundId: s.id }));
    if (!made) return;
    const ok = await run(() => ctx.call("marks.check", { target: { kind: "slice", sliceId: made.id } }));
    if (ok) {
      selected = made.id;
      ctx.notice(t("Checked against page {page}", { page: pageNo }));
    }
  };

  const correctText = async () => {
    const d = detail!;
    const text = await askPageText(t("Correct the text of page {page}", { page: pageNo }), d.page.text);
    if (text === null || text === d.page.text) return;
    await run(() => ctx.call("sources.correctPage", { assetId, page: pageNo, text, basedOn: d.page.digest }));
  };

  const askOcr = async () => {
    const languages = (await run(() => ctx.call<string[]>("sources.languages"))) ?? [];
    if (ctx.signal.aborted) return;
    if (!languages.length) return void ctx.notice(t("No OCR languages are installed"));
    const choice = await ocrDialog(ctx, languages, pageNo, overview!.pages.length);
    if (!choice) return;
    const task = await run(() => ctx.call("sources.ocr", { assetId, ...choice }));
    if (task) ctx.notice(t("Recognition queued"));
  };

  /** The page's text in a wide box, to correct beside the image (the plugin's `askText`). */
  const askPageText = (title: string, initial: string) =>
    dialog<string | null>({
      title,
      wide: true,
      dismissed: null,
      build: (content, buttons, done) => {
        const area = createEl(content, "textarea", { cls: "scholay-textarea", attr: { "aria-label": title } });
        area.value = initial;
        area.setAttribute("autofocus", "");
        button(buttons, t("Cancel"), () => done(null));
        button(buttons, t("Save"), () => done(area.value), { cta: true });
      },
    });

  /** One line, optional: whatever is typed is kept however the dialog is closed (the plugin's `askLine`). */
  const askLine = async (title: string, placeholder: string) => {
    let value = "";
    await dialog<void>({
      title,
      dismissed: undefined,
      build: (content, buttons, done) => {
        const input = createEl(content, "input", { type: "text", placeholder, cls: "scholay-text-input", attr: { "aria-label": title } });
        input.oninput = () => (value = input.value);
        input.onkeydown = (ev) => {
          if (ev.key === "Enter" && !ev.isComposing) done();
        };
        button(buttons, t("OK"), () => done(), { cta: true });
      },
    });
    return value.trim();
  };

  void reload(true);
}

/**
 * One row of a dialog's form, as Obsidian's Setting draws it (its classes, which plugin.css and panel.css style): the
 * name and a description on the left, the control on the right. Returns the control's place.
 */
function setting(parent: HTMLElement, name: string, desc?: string) {
  const item = createDiv(parent, "setting-item");
  const info = createDiv(item, "setting-item-info");
  createDiv(info, { cls: "setting-item-name", text: name });
  if (desc) createDiv(info, { cls: "setting-item-description", text: desc });
  return createDiv(item, "setting-item-control");
}

/** The order the plugin lists OCR languages in: the ones most used first, then the rest as installed. */
const common = ["lao", "tha", "chi_sim", "chi_tra", "chi_tra_vert", "eng", "vie", "khm", "jpn", "fra"];

/** The plugin's OcrModal: the languages printed on the pages, and which pages. */
function ocrDialog(ctx: PageContext, installed: string[], current: number, count: number) {
  const { t } = ctx;
  const chosen = new Set<string>(["eng"]);
  let pagesChoice: "page" | "all" | "range" = "all";
  let range = "";
  return dialog<{ languages: string[]; pages?: number[] } | null>({
    title: t("Recognise text"),
    dismissed: null,
    build: (content, buttons, done) => {
      createEl(content, "p", { text: t("Choose the languages printed on these pages.") });
      const langs = createDiv(content, "scholay-lang-list");
      const ordered = [...common.filter((l) => installed.includes(l)), ...installed.filter((l) => !common.includes(l))];
      for (const l of ordered) {
        const label = createEl(langs, "label", { cls: ["scholay-lang", common.includes(l) ? "" : "is-more"] });
        const box = createEl(label, "input", { type: "checkbox" });
        box.checked = chosen.has(l);
        box.onchange = () => (box.checked ? chosen.add(l) : chosen.delete(l));
        label.append(" " + l);
      }
      const select = createEl(setting(content, t("Pages")), "select", { attr: { "aria-label": t("Pages") } });
      for (const [value, text] of [
        ["all", t("All {count} pages", { count })],
        ["page", t("This page ({page})", { page: current })],
        ["range", t("Some pages…")],
      ] as const)
        createEl(select, "option", { value, text });
      select.value = pagesChoice;
      const rangeControl = setting(content, t("Which pages"), t("For example 1-10, 15"));
      const rangeRow = rangeControl.parentElement!;
      const rangeInput = createEl(rangeControl, "input", { type: "text", attr: { "aria-label": t("Which pages") } });
      rangeInput.oninput = () => (range = rangeInput.value);
      rangeRow.style.display = "none";
      select.onchange = () => {
        pagesChoice = select.value as typeof pagesChoice;
        rangeRow.style.display = pagesChoice === "range" ? "" : "none";
      };
      button(buttons, t("Cancel"), () => done(null));
      button(
        buttons,
        t("Recognise"),
        () => {
          if (!chosen.size) return void ctx.notice(t("Choose at least one language"));
          let pages: number[] | undefined;
          if (pagesChoice === "page") pages = [current];
          if (pagesChoice === "range") {
            pages = parseRange(range, count);
            if (!pages.length) return void ctx.notice(t("Name the pages, for example 1-10, 15"));
          }
          // The first language is the primary model: put the source's own script before English.
          const rank = (l: string) => (l === "eng" ? 1 : 0);
          done({ languages: [...chosen].sort((a, b) => rank(a) - rank(b)), pages });
        },
        { cta: true },
      );
    },
  });
}
