/**
 * Versions, rebuilt from the plugin's views/manuscript.ts: the manuscript's history read from the records
 * (`manuscript.history`), what waits (proposals to decide, outdated ones, changes held at the gate), and a fixed
 * point on request. Three lists under one switch: to decide, outdated, history (a timeline, a head for each day).
 *
 * What the plugin works out itself, done the same here: which rows are waiting, pending or outdated (a change with
 * no version, with or without `stale`); the day heads; "noticed after v{n}" from the version below a row; "no chapter
 * changed" when none of a row's files is a chapter of the overview; an untitled change known by its files' names.
 */
import type { PageContext, PageMeta } from "../shell/context.ts";
import { button, dialog, iconButton, pageHead, pageNotice, segmented, suggest } from "../ui/components.ts";
import { createDiv, createEl, createSpan, empty, setText, toggleClass } from "../ui/dom.ts";
import { setIcon } from "../ui/icons.ts";
import { inlineDiff } from "./manuscript/diff.ts";
import { showMenu } from "../ui/menu.ts";

export const meta: PageMeta = { id: "versions", title: /* i18n */ "Versions", icon: "history", section: "contents", needsProject: true };

type Held = { id: string; path: string; jobId?: string; protected: boolean; at: number; found: string };
type Overview = {
  title: string;
  format: string;
  chapters: { path: string; title: string; words: number; missing?: boolean }[];
  words: number;
  versions: number;
  lastVersionAt: number | null;
  outsideNow: boolean;
  proposals: number;
  staleProposals: number;
  held: Held[];
  job: string | null;
};
type Row = {
  id: string;
  kind: string;
  version: number | null;
  at: number;
  current: boolean;
  paths?: string[];
  changeId?: string;
  change?: { status: string; source: string; acceptedVia?: string; title?: string; reason: string; paths: string[]; error?: string; duringJob?: string; turn?: string; amendedVia?: string };
  stale?: string | null;
};
type Filter = "pending" | "stale" | "history";

export async function mount(container: HTMLElement, ctx: PageContext) {
  const t = ctx.t;
  const projectId = ctx.project!.id;
  const root = createDiv(container, "scholay-page scholay-manuscript");
  let filter: Filter | null = ctx.params.list === "pending" || ctx.params.list === "stale" || ctx.params.list === "history" ? ctx.params.list : null;
  /** Proposals opened in place, with their edits once read. */
  const opened = new Map<string, Promise<any> | null>();
  let turn = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const tag = ctx.localeTag();
  const when = (at: number) => (at ? new Date(at).toLocaleString(tag) : "");
  const day = (at: number) => new Date(at).toLocaleDateString(tag, { weekday: "short", year: "numeric", month: "short", day: "numeric" });
  const time = (at: number) => new Date(at).toLocaleTimeString(tag);
  const fileNames = (paths: string[]) => {
    const names = paths.map((p) => p.split("/").pop()!);
    return names.length > 3 ? ctx.tc(names.length - 3, "{names} and {count} more file", "{names} and {count} more files", { names: names.slice(0, 3).join(", ") }) : names.join(", ");
  };

  const run = async <T>(fn: () => Promise<T>) => {
    try {
      return await fn();
    } catch (e) {
      ctx.notice(ctx.tError(e), { error: true });
      return undefined;
    }
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void refresh(), 200);
  };
  ctx.onEvent((e) => {
    if (e.type === "manuscript/changed" && e.projectId === projectId) schedule();
  });
  const setFilter = (v: Filter) => {
    filter = v;
    ctx.replaceParams({ list: v });
    void refresh();
  };

  /** A chapter in the editor (editor.ts): the only one at once, or the one chosen from the manuscript's chapters. */
  async function openChapter(o: Overview) {
    const chapters = o.chapters.filter((c) => !c.missing);
    const chosen =
      chapters.length === 1
        ? chapters[0]
        : await suggest({
            placeholder: t("Open the chapter"),
            signal: ctx.signal,
            suggest: async (q) => chapters.filter((c) => `${c.title} ${c.path}`.toLowerCase().includes(q.trim().toLowerCase())),
            render: (c, el) => {
              createDiv(el, { text: c.title || c.path });
              createDiv(el, { cls: "scholay-meta", text: c.path });
            },
          });
    if (chosen && !ctx.signal.aborted) ctx.navigate("editor", { chapter: chosen.path });
  }

  async function refresh() {
    const my = ++turn;
    const current = () => my === turn && !ctx.signal.aborted;
    let o: Overview, rows: Row[];
    try {
      [o, rows] = await Promise.all([ctx.call<Overview>("manuscript.overview", { projectId }), ctx.call<Row[]>("manuscript.history", { projectId })]);
    } catch (e) {
      if (!current()) return;
      empty(root);
      pageHead(root, meta.icon, t(meta.title));
      pageNotice(createDiv(root, "scholay-page-body"), ctx.tError(e), { tone: "error" });
      return;
    }
    if (!current()) return;
    const scroll = root.querySelector<HTMLElement>(".scholay-page-body")?.scrollTop ?? 0;
    empty(root);
    const waiting = rows.filter((r) => r.kind === "change" && r.version === null);
    const pending = waiting.filter((r) => !r.stale);
    const stale = waiting.filter((r) => r.stale);
    const history = rows.filter((r) => !(r.kind === "change" && r.version === null));
    filter ??= pending.length ? "pending" : "history";

    // The header: the three lists, a version recorded now, and what is done less often.
    const actions = pageHead(root, meta.icon, t(meta.title));
    segmented(
      actions,
      t("Which list"),
      [
        { value: "pending", text: t("To decide {count}", { count: pending.length }) },
        { value: "stale", text: t("Outdated {count}", { count: stale.length }) },
        { value: "history", text: t("History {count}", { count: o.versions }) },
      ],
      filter,
      setFilter,
    );
    if (o.chapters.length) button(actions, t("Open the chapter"), () => void openChapter(o), { icon: "pencil" });
    createEl(actions, "button", { text: t("Record a version now") }).onclick = async () => {
      const r = await run(() => ctx.call<any>("manuscript.record", { projectId }));
      if (!r) return;
      if (r.adopted) ctx.notice(t("Your writing is recorded as a version"));
      else if (r.held.length) ctx.notice(t("A change made during a job is held; decide below"));
      else ctx.notice(t("Nothing has changed since the last version"));
    };
    const more = iconButton(actions, "more-horizontal", t("More"), () => {
      const items = [];
      // An imported LaTeX manuscript can be converted to Markdown chapters, once, after its report says every chapter comes back as it was.
      if (o.format === "latex") items.push({ title: t("Convert to Markdown…"), icon: "file-code", run: () => void conversion() });
      items.push({
        title: t("Take in a draft…"),
        icon: "file-input",
        run: async () => {
          const d = await run(() => ctx.call<any>("drafts.import", { projectId }));
          if (d) ctx.notice(d.change ? t("Taken in: {name}. It is shaped as a change and can be proposed.", { name: d.name }) : t("Taken in: {name}. It is beside the records; the manuscript is not changed.", { name: d.name }));
          await refresh();
        },
      });
      showMenu(more, items, { signal: ctx.signal, align: "end" });
    });

    const body = createDiv(root, "scholay-page-body scholay-versions");
    // What waits for the person at the gate comes first, whichever list is shown.
    for (const h of o.held) {
      const row = createDiv(body, "scholay-held");
      createDiv(row, {
        cls: "scholay-warning",
        text: h.protected ? t("A protected file was changed outside Scholay: {path}", { path: h.path }) : t("Changed outside Scholay while a job ran: {path}", { path: h.path }),
      });
      const bar = createDiv(row, "scholay-toolbar");
      if (!h.protected) {
        button(bar, t("Keep as a version"), () => void run(() => ctx.call("gate.keep", { projectId, heldId: h.id })), { cta: true });
        button(bar, t("Undo"), () => void run(() => ctx.call("gate.undo", { projectId, heldId: h.id })));
      } else button(bar, t("Accept the change"), () => void run(() => ctx.call("gate.keep", { projectId, heldId: h.id })));
    }
    if (o.job) createDiv(body, { cls: "scholay-task", text: t("A job is running in this project") });

    if (filter === "pending") {
      if (!pending.length) createDiv(body, { cls: "scholay-empty", text: t("No proposal waits for a decision.") });
      for (const r of pending) renderProposal(body, r);
      if (stale.length) staleNote(body, stale.length);
    } else if (filter === "stale") renderStale(body, stale);
    else {
      renderHistory(body, history, new Set(o.chapters.map((c) => c.path)));
      void renderDrafts(body, current);
    }
    body.scrollTop = scroll;
  }

  function staleNote(body: HTMLElement, count: number) {
    const note = createDiv(body, "scholay-notice");
    setIcon(createSpan(note), "info");
    createSpan(note, { text: ctx.tc(count, "{count} more proposal can no longer be applied as it stands and is not counted here.", "{count} more proposals can no longer be applied as they stand and are not counted here.") });
    const see = createEl(note, "a", { text: t("See them"), href: "#" });
    see.onclick = (ev) => {
      ev.preventDefault();
      setFilter("stale");
    };
  }

  /** A proposal that can still be applied: closed, its title and who made it; open, its edits as an inline difference, to accept or decline. */
  function renderProposal(body: HTMLElement, r: Row) {
    const open = opened.has(r.id);
    const card = createDiv(body, { cls: ["scholay-proposal", open ? "is-open" : ""] });
    const head = createDiv(card, { cls: "scholay-proposal-head is-clickable", attr: { role: "button", tabindex: "0", "aria-expanded": String(open) } });
    setIcon(createSpan(head, "scholay-proposal-icon"), "git-pull-request");
    createSpan(head, { cls: "scholay-proposal-title", text: r.change?.title || r.change?.reason || t("Open proposal") });
    createSpan(head, { cls: "scholay-meta", text: [r.change?.source === "ai" ? t("the assistant") : t("by hand"), when(r.at), (r.change?.paths ?? []).map((p) => p.split("/").pop()).join(", ")].filter(Boolean).join(" · ") });
    setIcon(createSpan(head, "scholay-proposal-chevron"), open ? "chevron-down" : "chevron-right");
    const toggle = () => {
      if (open) opened.delete(r.id);
      else opened.set(r.id, null);
      void refresh();
    };
    head.onclick = toggle;
    head.onkeydown = (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        toggle();
      }
    };
    if (!open || !r.changeId) return;
    const detail = createDiv(card, "scholay-proposal-body");
    // The assistant's change set of a turn is reviewed by file and by hunk, on the page for that.
    if (r.change?.turn) {
      button(detail, t("Changes to review"), () => ctx.navigate("change-review", { change: r.changeId! }), { icon: "git-compare", cta: true });
      return;
    }
    if (r.change?.reason && r.change.reason !== r.change.title) createDiv(detail, { cls: "scholay-meta", text: r.change.reason });
    const edits = createDiv(detail, { cls: "scholay-proposal-edits", text: t("Working…") });
    let loading = opened.get(r.id);
    if (!loading) {
      loading = ctx.call<any>("manuscript.proposal", { projectId, changeId: r.changeId });
      opened.set(r.id, loading);
    }
    void loading
      .then((c) => {
        if (ctx.signal.aborted) return;
        empty(edits);
        for (const e of c.edits ?? []) {
          createDiv(edits, { cls: "scholay-proposal-path", text: e.path });
          const line = createDiv(edits, "scholay-diff-inline");
          for (const part of inlineDiff(e.create ? "" : e.before, e.after)) createSpan(line, { cls: `is-${part.kind}`, text: part.text });
        }
      })
      .catch((e) => setText(edits, ctx.tError(e)));
    const bar = createDiv(detail, "scholay-toolbar");
    button(bar, t("Accept and record as a version"), () => void run(() => ctx.call("manuscript.accept", { projectId, changeId: r.changeId })), { cta: true });
    button(bar, t("Decline"), () => void run(() => ctx.call("manuscript.discard", { projectId, changeId: r.changeId })));
  }

  /** Proposals that can no longer be applied as they stand: why, and the way to decline them. */
  function renderStale(body: HTMLElement, stale: Row[]) {
    if (!stale.length) {
      createDiv(body, { cls: "scholay-empty", text: t("No proposal is outdated.") });
      return;
    }
    const note = createDiv(body, "scholay-notice");
    setIcon(createSpan(note), "info");
    createSpan(note, { text: t("These were made against a text that has changed since, or against a file that is protected now. They cannot be applied as they stand and are not counted as waiting. Declining one removes it.") });
    for (const r of stale) {
      const row = createDiv(body, "scholay-row");
      const main = createDiv(row, "scholay-row-body");
      createDiv(main, { cls: "scholay-title", text: r.change?.title || r.change?.reason || t("Open proposal") });
      createDiv(main, { cls: "scholay-meta", text: [when(r.at), (r.change?.paths ?? []).join(", ")].filter(Boolean).join(" · ") });
      createDiv(main, { cls: "scholay-meta", text: t(r.stale ?? "") });
      const bar = createDiv(row, "scholay-toolbar");
      button(bar, t("Decline"), () => void run(() => ctx.call("manuscript.discard", { projectId, changeId: r.changeId })));
    }
  }

  async function renderDrafts(body: HTMLElement, current: () => boolean) {
    const drafts = await ctx.call<any[]>("drafts.list", { projectId }).catch(() => []);
    if (!current() || !drafts.length) return;
    const d = createEl(body, "details");
    createEl(d, "summary", { cls: "scholay-section-head", text: t("Drafts taken in ({count})", { count: drafts.length }) });
    for (const x of drafts.slice(0, 50)) {
      const row = createDiv(d, "scholay-row");
      const main = createDiv(row, { cls: "scholay-row-body is-clickable", attr: { role: "button", tabindex: "0" } });
      createDiv(main, { cls: "scholay-title", text: x.name });
      createDiv(main, { cls: "scholay-meta", text: [when(x.importedAt), ctx.tc(x.bytes, "{count} byte", "{count} bytes"), x.change ? t("shaped as a change") : ""].filter(Boolean).join(" · ") });
      main.onclick = () => void draft(x.id, x.name);
      main.onkeydown = (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          void draft(x.id, x.name);
        }
      };
    }
  }

  /** The history as a timeline: a head for each day, a mark for each version on one line down the side. */
  function renderHistory(body: HTMLElement, rows: Row[], chapters: Set<string>) {
    const list = createDiv(body, "scholay-timeline");
    let heading = "";
    rows.forEach((r, i) => {
      const d = day(r.at);
      if (d !== heading) createDiv(list, { cls: "scholay-timeline-day", text: (heading = d) });
      // A change made outside is found when the text is next read, so it is placed after the version before it.
      const before = rows.slice(i + 1).find((x) => x.version !== null)?.version ?? null;
      renderRow(list, r, before, chapters);
    });
  }

  function renderRow(parent: HTMLElement, r: Row, before: number | null, chapters: Set<string>) {
    const row = createDiv(parent, { cls: ["scholay-version-row", `is-${r.kind}`, r.current ? "is-current" : ""] });
    createDiv(row, "scholay-version-mark");
    const body = createDiv(row, "scholay-version-body");
    const head = createDiv(body, "scholay-version-head");
    const paths = r.change?.paths ?? r.paths ?? [];
    if (r.kind === "start") createSpan(head, { cls: "scholay-version-title", text: t("v0 · the starting text") });
    else if (r.kind === "outside") {
      createSpan(head, { cls: "scholay-version-title", text: t("Edited outside Scholay") });
      if (paths.length) createSpan(head, { cls: "scholay-version-files", text: fileNames(paths), attr: { title: paths.join("\n") } });
    } else {
      createSpan(head, { cls: "scholay-version-number", text: `v${r.version}` });
      if (r.change?.title) createSpan(head, { cls: "scholay-version-title", text: r.change.title });
      else if (paths.length) createSpan(head, { cls: "scholay-version-files", text: fileNames(paths), attr: { title: paths.join("\n") } });
    }
    if (r.current) createSpan(head, { cls: "scholay-version-now", text: t("the text now") });
    const facts = [r.kind === "outside" && before !== null ? t("noticed after v{version}", { version: before }) : time(r.at)];
    if (r.kind === "outside" && paths.length && !paths.some((p) => chapters.has(p))) {
      facts.push(t("no chapter changed"));
      row.classList.add("is-no-chapter");
    }
    if (r.change?.acceptedVia === "hand") facts.push(r.change.duringJob ? t("changed during a job, kept") : t("written by hand"));
    else if (r.change?.acceptedVia === "assistant") facts.push(t("by the assistant"));
    if (r.change?.amendedVia === "app") facts.push(t("edited before it was accepted"));
    createDiv(body, { cls: "scholay-meta", text: facts.filter(Boolean).join(" · "), attr: { title: when(r.at) } });
    if (r.change?.reason && r.change.reason !== "Written by hand" && r.change.reason !== r.change.title) {
      // A long reason shows its first lines; a click shows the rest.
      const reason = createDiv(body, { cls: "scholay-version-reason", text: r.change.reason });
      reason.onclick = () => toggleClass(reason, "is-open", !reason.classList.contains("is-open"));
    }
    if (r.change?.error) createDiv(body, { cls: "scholay-warning", text: t(r.change.error) });
    if (paths.length && r.kind !== "outside") iconButton(row, "eye", t("Read this version"), () => void versionText(r, paths));
  }

  /** One row's files as they stood then. */
  function versionText(r: Row, paths: string[]) {
    return dialog<void>({
      title: r.version === null ? t("Open proposal") : r.kind === "start" ? t("v0 · the starting text") : `v${r.version}`,
      wide: true,
      dismissed: undefined,
      build: async (content) => {
        for (const p of paths) {
          createDiv(content, { cls: "scholay-section-head", text: p });
          try {
            const v = await ctx.call<any>("manuscript.versionText", { projectId, rowId: r.id, path: p });
            if (v.text === null) createDiv(content, { cls: "scholay-warning", text: t("The text of this moment was not kept") });
            else createEl(content, "pre", { cls: "scholay-version-text", text: v.text });
          } catch (e) {
            createDiv(content, { cls: "scholay-error", text: ctx.tError(e) });
          }
        }
      },
    });
  }

  /** A draft taken in from elsewhere, to read. */
  function draft(id: string, name: string) {
    return dialog<void>({
      title: name,
      wide: true,
      dismissed: undefined,
      build: async (content) => {
        try {
          const d = await ctx.call<any>("drafts.read", { projectId, id, lines: 2000 });
          createDiv(content, { cls: "scholay-meta", text: t("A draft is material to work from. The manuscript changes only by your writing or by a proposal.") });
          createEl(content, "pre", { cls: "scholay-version-text", text: d.text });
        } catch (e) {
          createEl(content, "p", { cls: "scholay-error", text: ctx.tError(e) });
        }
      },
    });
  }

  /** The report of a conversion to Markdown, chapter by chapter, and the step itself once every chapter comes back as it was. */
  function conversion() {
    return dialog<void>({
      title: t("Convert to Markdown"),
      wide: true,
      dismissed: undefined,
      build: async (el, buttons, done) => {
        createDiv(el, { cls: "scholay-meta", text: t("Each chapter is converted, written back as LaTeX and compared with the chapter it came from. Nothing is written until you convert.") });
        const status = createDiv(el, { cls: "scholay-meta", text: t("Working…") });
        let report: any;
        try {
          report = await ctx.call<any>("manuscript.conversion", { projectId });
        } catch (e) {
          setText(status, ctx.tError(e));
          return;
        }
        setText(
          status,
          report.same
            ? t("Every chapter comes back as the LaTeX it was. The LaTeX it is typeset in stays as it is; builds write the Markdown back as it.")
            : t("Some chapters would not come back as they are. The manuscript is not converted while that is so."),
        );
        createDiv(el, {
          cls: report.citations.same ? "scholay-meta" : "scholay-meta scholay-warning",
          text: report.citations.same
            ? ctx.tc(report.citations.works, "{count} work is cited or listed, as often as now.", "{count} works are cited or listed, each as often as now.")
            : t("These works would not be cited as they are now: {keys}", { keys: report.citations.differing.map((d: any) => `${d.key} (${d.before ?? "–"} → ${d.after ?? "–"})`).join(", ") }),
        });
        for (const c of report.chapters) {
          const row = createDiv(el, "scholay-comment");
          createDiv(row, { cls: "scholay-title", text: `${c.latex} → ${c.markdown}` });
          createDiv(row, {
            cls: c.differences.length ? "scholay-meta scholay-warning" : "scholay-meta",
            text: [
              ctx.tc(c.paragraphs, "{count} paragraph", "{count} paragraphs"),
              ctx.tc(c.headings, "{count} heading", "{count} headings"),
              ctx.tc(c.citations, "{count} citation", "{count} citations"),
              ctx.tc(c.rawBlocks, "{count} block stays LaTeX", "{count} blocks stay LaTeX"),
              c.differences.length ? ctx.tc(c.differences.length, "{count} paragraph does not come back the same", "{count} paragraphs do not come back the same") : t("comes back the same"),
            ].join(" · "),
          });
          for (const d of c.differences.slice(0, 3)) {
            const diff = createDiv(row, "scholay-diff");
            createDiv(diff, { cls: "is-before", text: (d.original ?? "").slice(0, 400) });
            createDiv(diff, { cls: "is-after", text: (d.generated ?? "").slice(0, 400) });
          }
        }
        if (report.openProposals)
          createDiv(el, { cls: "scholay-warning", text: ctx.tc(report.openProposals, "{count} open proposal edits the LaTeX chapters and cannot be applied afterwards.", "{count} open proposals edit the LaTeX chapters and cannot be applied afterwards.") });
        const go = button(
          buttons,
          t("Convert"),
          async () => {
            go.disabled = true;
            try {
              await ctx.call("manuscript.convert", { projectId });
              ctx.notice(t("Converted. The chapters are Markdown now, in one recorded version."));
              done();
              void refresh();
            } catch (e) {
              ctx.notice(ctx.tError(e), { timeout: 8000, error: true });
              go.disabled = false;
            }
          },
          { cta: true },
        );
        go.disabled = !report.same || !report.citations.same;
      },
    });
  }

  await refresh();
  return () => {
    if (timer) clearTimeout(timer);
  };
}
