/**
 * Citations (plugin, views/citations.ts; distillation, 6.5): the check, in three lists, with the person's choices;
 * and the map of which sentence cites which work, at any version. Nothing changes until a choice is applied, and
 * every change can be undone. The layout is the plugin's: framed lists of rows folded under their heads, what a row
 * is on the left and what can be done about it on the right; the map's sentences with their works as chips.
 *
 * Every write is an operation: citations.apply, citations.choose, citations.addRecords, library.undo.
 */
import type { PageContext, PageMeta } from "../shell/context.ts";
import { pageHead, segmented, suggest } from "../ui/components.ts";
import { showMenu } from "../ui/menu.ts";
import { createDiv, createEl, createSpan } from "../ui/dom.ts";
import { setIcon } from "../ui/icons.ts";

export const meta: PageMeta = { id: "citations", title: /* i18n */ "Citations", icon: "quote", section: "contents", needsProject: true };

type Report = {
  basis: "citations" | "reference-list";
  manuscript: string | null;
  inText?: number;
  note?: string;
  cited: { key: string; text: string; uses?: number; itemId: string; title: string; role: string | null; inScope: boolean; confidence: "sure" | "likely" | "chosen"; by: string; noFile: boolean }[];
  missing: { key: string; text: string; uses?: number; hasEntry: boolean }[];
  uncited: { itemId: string; title: string; role: string | null; holdsFile: boolean }[];
};
type CitationMap = {
  note?: string;
  chapters: { path: string; title: string; kept: boolean; sentences: { id: string; text: string; keys: string[]; fresh?: boolean }[] }[];
  sources: { key: string; title: string; itemId: string | null; inScope: boolean; confident: boolean; uses: number; fresh?: boolean }[];
  since?: { rowId: string; dropped: { key: string; title: string }[] };
};
type Row = { id: string; kind: string; version: number | null; at: number; current: boolean };
type Candidate = { itemId: string; citekey: string; title: string; authors: string; year: string; inScope: boolean; hasPdf: boolean };
type Choice = "cite" | "consulted" | "toCite" | "release";

/**
 * The plugin's names of a record's role in a project (views/record.ts, roleLabel). Presentation the plugin holds
 * itself, copied here: the engine sends the role's id, not its words.
 */
const roleLabel: Record<string, string> = {
  cited: /* i18n */ "cited",
  "to-cite": /* i18n */ "to cite",
  consulted: /* i18n */ "consulted",
  "prior-art": /* i18n */ "prior art",
  own: /* i18n */ "own",
  output: /* i18n */ "output",
  input: /* i18n */ "input",
};
/** Roles a person chose for an uncited work; marking every uncited work leaves these as they are (the plugin's own set, not the engine's). */
const chosenRoles = new Set(["consulted", "to-cite", "prior-art", "own"]);

/** A row of the check or the map's works: what it is on the left, what can be done about it on the right. */
const listRow = (parent: HTMLElement, cls = "") => {
  const row = createDiv(parent, { cls: `scholay-cite-row ${cls}`.trim() });
  return { row, main: createDiv(row, "scholay-cite-main"), side: createDiv(row, "scholay-cite-side") };
};
/** A part of the check or of the map, folded under its head. */
const section = (parent: HTMLElement, title: string, open: boolean) => {
  const d = createEl(parent, "details", { cls: "scholay-cite-section", attr: open ? { open: "" } : {} });
  createSpan(createEl(d, "summary", "scholay-section-head"), { text: title });
  return d;
};

export async function mount(container: HTMLElement, ctx: PageContext) {
  const { t, tc } = ctx;
  const projectId = ctx.project?.id ?? null;
  const roleText = (role: string | null) => (role && roleLabel[role] ? t(roleLabel[role]) : t("no role"));
  const byLabel = (by: string) =>
    by === "doi" ? t("matched by DOI") : by === "key" ? t("matched by key") : by === "title" ? t("matched by title") : by === "line" ? t("matched by the reference's words") : by === "choice" ? t("paired by you") : t("paired by the project's records");
  const when = (at: number) => new Date(at).toLocaleString(ctx.localeTag());

  // Where the page is: the check or the map, and the map's version, kept in the address.
  let tab: "check" | "map" = ctx.params.tab === "map" ? "map" : "check";
  let rowId = ctx.params.row ?? "";
  // Only while the page is shown: after an await the person may be on another page, whose address this must not touch.
  const remember = () => void (!ctx.signal.aborted && ctx.replaceParams({ ...(tab === "map" ? { tab } : {}), ...(tab === "map" && rowId ? { row: rowId } : {}) }));
  /** What the person has marked and not yet applied: itemId → what to do. */
  const pending = new Map<string, Choice>();
  let undo: string[] = [];

  const root = createDiv(container, "scholay-page scholay-citations");

  const run = async <T>(fn: () => Promise<T>) => {
    try {
      return await fn();
    } catch (e) {
      if (!ctx.signal.aborted) ctx.notice(ctx.tError(e), { error: true });
      return undefined;
    }
  };

  /** Open the page a citation points to (the plugin's openCited): its record's file at the page, through citations.at. */
  const openCited = async (key: string) => {
    if (!projectId) return;
    const r = await run(() => ctx.call<{ citation: { status?: string; assetId?: string | null; pdfPage?: number | null } }>("citations.at", { projectId, key, locator: "" }));
    if (!r || ctx.signal.aborted) return;
    const c = r.citation;
    if (c.status === "no-record") return void ctx.notice(t("No record has the key @{key}", { key }));
    if (!c.assetId) return void ctx.notice(t("The record has no file to open"));
    ctx.navigate("source", { asset: c.assetId, page: String(c.pdfPage ?? 1) });
  };

  let drawing = 0;
  const refresh = async () => {
    const n = ++drawing;
    const scroll = root.querySelector(".scholay-page-body")?.scrollTop ?? 0;
    const fresh = createDiv(null, "scholay-page scholay-citations");
    const actions = pageHead(fresh, "quote", t("Citations"));
    if (!projectId) {
      createEl(createDiv(fresh, "scholay-page-body"), "p", { cls: "scholay-empty", text: t("No project is open. Choose one under Projects, on the left.") });
      root.replaceChildren(...fresh.childNodes);
      return;
    }
    if (undo.length) {
      const u = createEl(actions, "button", { text: t("Undo the last change") });
      u.onclick = async () => {
        const tokens = undo.splice(0).reverse();
        for (const token of tokens) await run(() => ctx.call("library.undo", { token }));
        await refresh();
      };
    }
    const body = createDiv(fresh, "scholay-page-body scholay-citations-body");
    segmented(actions, t("Citations"), [{ value: "check" as const, text: t("Check") }, { value: "map" as const, text: t("Map") }], tab, (v) => {
      // The other list opens at its top.
      const top = v !== tab;
      tab = v;
      remember();
      void refresh().then(() => {
        if (top) root.querySelector(".scholay-page-body")!.scrollTop = 0;
      });
    });
    try {
      if (tab === "check") await renderCheck(body, projectId);
      else await renderMap(body, projectId);
    } catch (e) {
      body.replaceChildren();
      createEl(body, "p", { cls: "scholay-error", text: ctx.tError(e) });
    }
    // A later refresh, or leaving the page, wins over this one.
    if (n !== drawing || ctx.signal.aborted) return;
    root.replaceChildren(...fresh.childNodes);
    body.scrollTop = scroll;
  };

  const renderCheck = async (root: HTMLElement, projectId: string) => {
    const r = await ctx.call<Report>("citations.check", { projectId });
    createDiv(root, {
      cls: "scholay-counts",
      text: [
        r.manuscript ?? "",
        r.basis === "reference-list" ? t("read from the reference list: what is listed, not what is cited ({count} citation marks in the text)", { count: r.inText ?? 0 }) : t("read from the citations in the text"),
      ]
        .filter(Boolean)
        .join(" · "),
    });
    if (r.note) createEl(root, "p", { cls: "scholay-empty", text: t(r.note) });
    for (const id of [...pending.keys()]) if (![...r.cited.map((c) => c.itemId), ...r.uncited.map((u) => u.itemId)].includes(id)) pending.delete(id);

    // The choices made below are applied together; the button is there only once there is one.
    const bar = createDiv(root, "scholay-toolbar scholay-cite-bar");
    const apply = createEl(bar, "button", { cls: "mod-cta" });
    const showApply = () => {
      apply.textContent = tc(pending.size, "Apply {count} choice", "Apply {count} choices");
      apply.style.display = pending.size > 0 ? "" : "none";
    };
    showApply();
    apply.onclick = async () => {
      const of = (what: Choice) => [...pending].filter(([, w]) => w === what).map(([id]) => id);
      const done = await run(() =>
        ctx.call<{ cited: number; consulted: number; toCite: number; released: number; kept: number; undo: string[] }>("citations.apply", { projectId, cite: of("cite"), consulted: of("consulted"), toCite: of("toCite"), release: of("release") }),
      );
      if (!done) return;
      undo = done.undo;
      pending.clear();
      ctx.notice(t("{cited} set as cited, {consulted} as consulted, {toCite} as to cite, {released} released, {kept} kept because their file is in the project", { cited: done.cited, consulted: done.consulted, toCite: done.toCite, released: done.released, kept: done.kept }));
      await refresh();
    };
    const toCite = r.cited.filter((c) => c.confidence !== "likely" && (c.role !== "cited" || !c.inScope));
    if (toCite.length) {
      const all = createEl(bar, "button", { cls: "scholay-cite-all", text: t("Mark every found work as cited ({count})", { count: toCite.length }) });
      all.onclick = () => {
        for (const c of toCite) pending.set(c.itemId, "cite");
        void refresh();
      };
    }
    const choice = (el: HTMLElement, itemId: string, options: [Choice, string][]) => {
      const sel = createEl(el, "select", { cls: "dropdown" });
      createEl(sel, "option", { value: "", text: t("Leave as it is") });
      for (const [value, label] of options) createEl(sel, "option", { value, text: label });
      sel.value = pending.get(itemId) ?? "";
      sel.onchange = () => {
        if (sel.value) pending.set(itemId, sel.value as Choice);
        else pending.delete(itemId);
        showApply();
      };
    };
    const choose = (key: string, more: Record<string, unknown>) => {
      if (ctx.signal.aborted) return;
      void run(() => ctx.call("citations.choose", { projectId, key, ...more })).then(() => refresh());
    };
    const pickRecord = async (key: string) => {
      const c = await suggest<Candidate>({
        signal: ctx.signal,
        placeholder: t("Search the library by title, author, year or key"),
        suggest: (query) => ctx.call<Candidate[]>("citations.candidates", { projectId, query, limit: 40 }),
        render: (c, el) => {
          createDiv(el, { cls: "scholay-title", text: c.title });
          createDiv(el, { cls: "scholay-meta", text: [c.authors, c.year, `@${c.citekey}`, c.inScope ? t("in this project") : "", c.hasPdf ? "" : t("no file")].filter(Boolean).join(" · ") });
        },
      });
      if (c && !ctx.signal.aborted) choose(key, { itemId: c.itemId });
    };
    /** A work with no record needs a decision, so its answer is in view; a found work keeps its answers behind a small menu. */
    const pair = (el: HTMLElement, key: string, found: boolean, chosen: boolean) => {
      if (!found) {
        createEl(el, "button", { text: t("Pair with a record…") }).onclick = () => void pickRecord(key);
        return;
      }
      const label = chosen ? t("Paired by you…") : t("Not this record?");
      const b = createEl(el, "button", { cls: `clickable-icon scholay-cite-more${chosen ? " is-chosen" : ""}`, attr: { "aria-label": label, title: label } });
      setIcon(b, chosen ? "link" : "more-horizontal");
      b.onclick = (ev) =>
        showMenu(ev, [
          { title: t("Pair with a record…"), run: () => void pickRecord(key) },
          { title: t("None of the library's"), run: () => choose(key, { itemId: null }) },
          ...(chosen ? [{ title: t("Take back my pairing"), run: () => choose(key, { clear: true }) }] : []),
        ], { signal: ctx.signal });
    };

    // 1. Cited and found.
    const found = section(root, t("Cited and found ({count})", { count: r.cited.length }), true);
    const foundList = createDiv(found, "scholay-cite-list");
    for (const c of r.cited) {
      const { main, side } = listRow(foundList);
      const title = createDiv(main, { cls: "scholay-title is-clickable", text: c.title, attr: { role: "link", tabindex: "0" } });
      title.onclick = () => void openCited(c.key);
      title.onkeydown = (ev) => {
        if (ev.key === "Enter") void openCited(c.key);
      };
      createDiv(main, {
        cls: "scholay-meta",
        text: [
          r.basis === "citations" ? `@${c.key}` : "",
          c.uses === undefined ? "" : c.uses === 0 ? t("listed only") : tc(c.uses, "cited {count} time", "cited {count} times"),
          // Its role is said only where it is not the expected one: "cited 28 times · cited" said the same twice.
          c.inScope ? (c.role === "cited" ? "" : roleText(c.role)) : t("not in this project"),
          c.confidence === "likely" ? t("likely, not sure") : "",
          byLabel(c.by),
          c.noFile ? t("no file: a reference only") : "",
        ]
          .filter(Boolean)
          .join(" · "),
      });
      if (c.confidence === "likely" || r.basis === "reference-list") createDiv(main, { cls: "scholay-meta scholay-note", text: c.text });
      if (c.confidence !== "likely" && (c.role !== "cited" || !c.inScope)) choice(side, c.itemId, [["cite", t("Set as cited")]]);
      pair(side, c.key, true, c.confidence === "chosen");
    }

    // 2. Cited with no record.
    const missing = section(root, t("Cited with no record ({count})", { count: r.missing.length }), r.missing.length > 0);
    const makeable = r.missing.filter((m) => m.hasEntry);
    if (makeable.length) {
      const make = createEl(missing, "button", { cls: "scholay-cite-all", text: tc(makeable.length, "Make a record for {count} work, from its bibliography entry", "Make records for {count} works, from their bibliography entries") });
      make.onclick = async () => {
        const done = await run(() => ctx.call<{ made: unknown[]; skipped: { key: string; reason: string }[]; undo: string[] }>("citations.addRecords", { projectId }));
        if (!done) return;
        undo = done.undo;
        ctx.notice(
          [tc(done.made.length, "{count} record made, without a file", "{count} records made, without files"), done.skipped.length ? t("{count} skipped: {why}", { count: done.skipped.length, why: done.skipped.map((s) => `${s.key} — ${t(s.reason)}`).join("; ") }) : ""]
            .filter(Boolean)
            .join(". "),
        );
        await refresh();
      };
    }
    const missingList = createDiv(missing, "scholay-cite-list");
    for (const m of r.missing) {
      const { main, side } = listRow(missingList);
      createDiv(main, { cls: "scholay-title", text: m.text });
      createDiv(main, {
        cls: "scholay-meta",
        text: [r.basis === "citations" ? `@${m.key}` : "", m.uses === undefined ? "" : m.uses === 0 ? t("listed only") : tc(m.uses, "cited {count} time", "cited {count} times"), m.hasEntry ? "" : t("not in the bibliography file")]
          .filter(Boolean)
          .join(" · "),
      });
      pair(side, m.key, false, false);
    }

    // 3. In scope but uncited.
    const uncited = section(root, t("In this project but not cited ({count})", { count: r.uncited.length }), false);
    if (r.uncited.some((u) => !chosenRoles.has(u.role ?? ""))) {
      const all = createEl(uncited, "button", { cls: "scholay-cite-all", text: t("Mark every uncited work without a role as consulted") });
      all.onclick = () => {
        for (const u of r.uncited) if (!chosenRoles.has(u.role ?? "")) pending.set(u.itemId, "consulted");
        void refresh();
      };
    }
    const uncitedList = createDiv(uncited, "scholay-cite-list");
    for (const u of r.uncited) {
      const { main, side } = listRow(uncitedList);
      createDiv(main, { cls: "scholay-title", text: u.title });
      createDiv(main, { cls: "scholay-meta", text: [roleText(u.role), u.holdsFile ? t("its file is in the project folder") : ""].filter(Boolean).join(" · ") });
      choice(side, u.itemId, [
        ...(u.role === "consulted" ? [] : [["consulted", t("Set as consulted")] as [Choice, string]]),
        ...(u.role === "to-cite" ? [] : [["toCite", t("Set as to cite")] as [Choice, string]]),
        ["release", t("Release from this project")],
      ]);
    }
  };

  const renderMap = async (root: HTMLElement, projectId: string) => {
    const rows = await ctx.call<Row[]>("manuscript.history", { projectId });
    const bar = createDiv(root, "scholay-toolbar");
    const sel = createEl(bar, "select", { cls: "dropdown", attr: { "aria-label": t("Version") } });
    createEl(sel, "option", { value: "", text: t("The text as it is now") });
    for (const row of rows.filter((x) => x.kind === "change").slice(0, 200))
      createEl(sel, "option", {
        value: row.id,
        text: row.version === null ? t("Open proposal of {date}", { date: when(row.at) }) : t("Version {n} of {date}", { n: row.version, date: when(row.at) }),
      });
    sel.value = rowId;
    if (sel.value !== rowId) {
      rowId = sel.value = "";
      remember();
    }
    sel.onchange = () => {
      rowId = sel.value;
      remember();
      void refresh();
    };
    const map = await ctx.call<CitationMap>("citations.map", { projectId, ...(rowId ? { rowId } : {}) });
    if (map.note) createEl(root, "p", { cls: "scholay-empty", text: t(map.note) });
    const sentences = map.chapters.reduce((n, c) => n + c.sentences.length, 0);
    const cited = map.sources.filter((s) => s.uses);
    createDiv(root, {
      cls: "scholay-counts",
      text: [
        tc(sentences, "{count} citing sentence", "{count} citing sentences"),
        tc(cited.length, "{count} work cited", "{count} works cited"),
        t("{count} not in this project", { count: cited.filter((s) => s.itemId && !s.inScope).length }),
        t("{count} unknown to the library", { count: cited.filter((s) => !s.itemId).length }),
      ].join(" · "),
    });
    if (map.since) {
      const fresh = map.chapters.reduce((n, c) => n + c.sentences.filter((s) => s.fresh).length, 0);
      const box = createDiv(root, "scholay-proposal");
      createDiv(box, {
        cls: "scholay-meta",
        text: [
          t("Since the version before:"),
          tc(fresh, "{count} citing sentence new or reworded", "{count} citing sentences new or reworded"),
          tc(cited.filter((s) => s.fresh).length, "{count} work newly cited", "{count} works newly cited"),
          tc(map.since.dropped.length, "{count} work no longer cited", "{count} works no longer cited"),
        ].join(" "),
      });
      for (const d of map.since.dropped) createDiv(box, { cls: "scholay-meta scholay-warning", text: t("No longer cited: {title}", { title: d.title }) });
    } else if (rowId && !map.note) createDiv(root, { cls: "scholay-meta", text: t("Not compared: there is no earlier text of every chapter to compare with.") });
    const titles = new Map(map.sources.map((s) => [s.key, s]));
    // A part with no citing sentence is named once at the end, not given a head of its own.
    const silent = map.chapters.filter((c) => !c.sentences.length && c.kept);
    for (const c of map.chapters) {
      if (silent.includes(c)) continue;
      const d = section(root, `${c.title} (${c.sentences.length})`, c.sentences.some((s) => s.fresh) || !rowId);
      if (!c.kept) createSpan(d.querySelector("summary")!, { cls: "scholay-meta", text: t("this version's text was not kept") });
      const list = createDiv(d, "scholay-cite-list");
      for (const s of c.sentences) {
        const row = createDiv(list, { cls: `scholay-cite-sentence${s.fresh ? " is-fresh" : ""}` });
        createDiv(row, { cls: "scholay-comment-text", text: s.text });
        const chips = createDiv(row, "scholay-tags");
        if (s.fresh) createSpan(chips, { cls: "scholay-chip", text: t("new or reworded") });
        for (const k of s.keys) {
          const src = titles.get(k);
          const label = [src?.itemId ? src.title : "", `@${k}`, src?.itemId ? (src.inScope ? t("in this project") : t("in the library, not in this project")) : t("unknown to the library"), src?.confident === false ? t("likely, not sure") : ""]
            .filter(Boolean)
            .join(" · ");
          // The whole title, cut by the page's width with an ellipsis; the full title and the key on hover.
          const chip = createSpan(chips, {
            cls: `scholay-tag is-clickable scholay-cite-chip${src?.itemId ? (src.inScope ? "" : " is-outside") : " is-unknown"}`,
            text: src?.itemId ? src.title : `@${k}`,
            attr: { "aria-label": label, title: label, role: "link", tabindex: "0" },
          });
          chip.onclick = () => void openCited(k);
          chip.onkeydown = (ev) => {
            if (ev.key === "Enter") void openCited(k);
          };
        }
      }
    }
    if (silent.length) createDiv(root, { cls: "scholay-meta scholay-note", text: t("No citing sentence: {parts}", { parts: silent.map((c) => c.title).join(", ") }) });
    const works = section(root, t("Works ({count})", { count: map.sources.length }), false);
    const workList = createDiv(works, "scholay-cite-list");
    for (const s of [...map.sources].sort((a, b) => b.uses - a.uses)) {
      const { main } = listRow(workList);
      createDiv(main, { cls: "scholay-title", text: s.title });
      createDiv(main, {
        cls: "scholay-meta",
        text: [`@${s.key}`, tc(s.uses, "in {count} sentence", "in {count} sentences"), s.itemId ? (s.inScope ? t("in this project") : t("in the library, not in this project")) : t("unknown to the library"), s.fresh ? t("newly cited") : ""]
          .filter(Boolean)
          .join(" · "),
      });
    }
  };

  ctx.onEvent((e) => {
    if (!projectId) return;
    if ((e.type === "project/changed" && e.projectId === projectId && e.what === "citations") || (e.type === "manuscript/changed" && e.projectId === projectId)) void refresh();
  });
  await refresh();
}
