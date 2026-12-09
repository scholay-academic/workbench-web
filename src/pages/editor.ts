/**
 * The chapter editor (ROADMAP W4), for the shells with no editor of their own: the browser and the desktop
 * application. Obsidian and VS Code write a chapter in their own editors and then ask the engine for a fixed point
 * (`manuscript.record`); a browser cannot write a file, so this editor never writes one either. It saves through the
 * engine, as the panel's other writing does:
 *
 * 0. When a proposal waits on the chapter (`manuscript.history`), the person is asked first: a save leaves it outdated.
 * 1. `manuscript.propose` with one edit, titled "Written in the editor", that names the chapter's version as it was
 *    opened (its digest), the whole text as it was, and the whole text as it is now. The engine refuses it when the file is not that version any
 *    more ("The source changed"): someone wrote the chapter under the editor.
 * 2. `manuscript.accept` of that proposal at once: the engine first takes in what was written by hand (a fixed
 *    point), refuses while a change waits at the gate, and writes through its journal with a digest-checked write,
 *    as a recorded version. When it answers with a conflict, nothing was written; the panel turns its own proposal
 *    down (`manuscript.discard`) and keeps the text in the editor. When the acceptance gets no answer at all, the
 *    proposal's record (`manuscript.proposal`) says whether it was accepted before anything is reported.
 *
 * Whatever the engine refuses is said as the engine says it; the editor never retries, merges or overwrites. Its text
 * is kept in the tab's session storage until it is saved, so a page change, a lost connection or a reload does not
 * lose it; it is put back against the version it was written on, and saving it is refused if the chapter moved on.
 *
 * Citation keys are completed from `citations.candidates`; a saved citation's record is shown on hover from
 * `citations.list` (where the engine read each citation) and `citations.at`. The outline is the chapter's headings.
 */
import { autocompletion, closeBrackets, completionKeymap, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { ensureSyntaxTree, syntaxHighlighting } from "@codemirror/language";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, drawSelection, highlightActiveLine, hoverTooltip, keymap, placeholder, type Tooltip } from "@codemirror/view";
import { pageNonce } from "../client/csp.ts";
import type { PageContext, PageMeta } from "../shell/context.ts";
import { button, confirmDialog, pageHead, pageNotice } from "../ui/components.ts";
import { createDiv, createEl, createSpan, empty, setText } from "../ui/dom.ts";
import { setIcon } from "../ui/icons.ts";
import { OutlinePane, PageColumns, columnButtons, openCited, pageOf, type CitationUse, type OutlineEntry } from "./manuscript/columns.ts";
import { editorPhrases } from "./editor/phrases.ts";
import { scholayHighlighter, scholayMarkdown, typedKey, type Heading } from "./editor/syntax.ts";

export const meta: PageMeta = { id: "editor", title: /* i18n */ "Open the chapter", icon: "pencil", section: "none", needsProject: true };

type Overview = {
  title: string;
  format: string;
  chapters: { path: string; title: string; words: number; missing?: boolean; version: string }[];
  held: { id: string; path: string; protected?: boolean }[];
  job: string | null;
};
type Chapter = { path: string; title: string; version: string; text: string };
type Row = { kind: string; version: number | null; stale?: unknown; changeId?: string; change?: { paths?: string[]; source?: string } };
type Candidate = { itemId: string; citekey: string; title: string; authors: string; year: string; inScope: boolean; hasPdf: boolean };
type Summary = { id: string; status: string; error?: string; files: { path: string; version: string }[] };
/** A proposal as recorded (`manuscript.proposal`): read when the answer to an acceptance was lost. */
type Recorded = { id: string; status: string; error?: string; results?: Record<string, string> };
/**
 * What the tab keeps of a chapter's unsaved text: the text and the version it was written on. Not the version's own
 * text: a draft put back is saved only while the chapter is still that version, and then its text is the file's.
 */
type Draft = { base: string; text: string };

const draftKey = (projectId: string, path: string) => `scholay.draft.${projectId}.${path}`;
function readDraft(projectId: string, path: string): Draft | null {
  try {
    const raw = globalThis.sessionStorage?.getItem(draftKey(projectId, path));
    const d = raw ? (JSON.parse(raw) as Draft) : null;
    return d && typeof d.text === "string" && typeof d.base === "string" ? { base: d.base, text: d.text } : null;
  } catch {
    return null;
  }
}
function writeDraft(projectId: string, path: string, d: Draft | null) {
  try {
    if (d) globalThis.sessionStorage?.setItem(draftKey(projectId, path), JSON.stringify(d));
    else globalThis.sessionStorage?.removeItem(draftKey(projectId, path));
  } catch {
    // A browser that keeps nothing (or a text too long for it): the text stays in the editor only.
  }
}
/** Drafts of other projects are dropped when a project's editor opens: the tab holds one project's unsaved text. */
function dropOtherDrafts(projectId: string) {
  try {
    const s = globalThis.sessionStorage;
    if (!s) return;
    const keep = `scholay.draft.${projectId}.`;
    const gone: string[] = [];
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k && k.startsWith("scholay.draft.") && !k.startsWith(keep)) gone.push(k);
    }
    for (const k of gone) s.removeItem(k);
  } catch {
    // Nothing kept, nothing to drop.
  }
}

/** The chapter's headings, from the editor's own tree. */
function headings(state: EditorState): Heading[] {
  const tree = ensureSyntaxTree(state, state.doc.length, 200);
  if (!tree) return [];
  const out: Heading[] = [];
  tree.iterate({
    enter: (n) => {
      const m = /^(?:ATXHeading(\d)|SetextHeading(\d))$/.exec(n.name);
      if (!m) return n.name === "Document" ? undefined : false;
      const raw = state.doc.sliceString(n.from, n.to);
      const text = (m[1] ? raw.replace(/^#+\s*/, "").replace(/\s+#+\s*$/, "") : raw.split("\n")[0]).trim();
      out.push({ level: Number(m[1] ?? m[2]), text, from: n.from });
      return false;
    },
  });
  return out;
}

export async function mount(container: HTMLElement, ctx: PageContext) {
  const t = ctx.t;
  const projectId = ctx.project!.id;
  const path = ctx.params.chapter ?? "";
  const root = createDiv(container, "scholay-page scholay-editor-page");

  let overview: Overview;
  try {
    overview = await ctx.call<Overview>("manuscript.overview", { projectId });
  } catch (e) {
    if (ctx.signal.aborted) return;
    pageHead(root, meta.icon, t(meta.title));
    pageNotice(createDiv(root, "scholay-page-body"), ctx.tError(e), { tone: "error" });
    return;
  }
  if (ctx.signal.aborted) return;

  // No chapter named: the manuscript's chapters, each opened here.
  if (!path || !overview.chapters.some((c) => c.path === path)) {
    pageHead(root, meta.icon, t(meta.title));
    const body = createDiv(root, "scholay-page-body");
    if (path) pageNotice(body, t("This place is not a chapter of the manuscript: {path}", { path }), { tone: "warning" });
    createEl(body, "h3", { text: t("Chapters") });
    const list = createDiv(body, "scholay-list scholay-editor-chapters");
    for (const c of overview.chapters) {
      const row = createDiv(list, { cls: "scholay-row is-clickable", attr: { role: "button", tabindex: "0" } });
      createDiv(row, { cls: "scholay-title", text: c.title || c.path });
      createDiv(row, { cls: "scholay-meta", text: c.path });
      const open = () => ctx.navigate("editor", { chapter: c.path });
      row.onclick = open;
      row.onkeydown = (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          open();
        }
      };
    }
    return;
  }

  let chapter: Chapter | null = null;
  let readFailed: unknown = null;
  try {
    chapter = await ctx.call<Chapter>("manuscript.chapter", { projectId, path });
  } catch (e) {
    readFailed = e;
  }
  if (ctx.signal.aborted) return;
  const info = overview.chapters.find((c) => c.path === path)!;
  ctx.setTitle(info.title || path);

  // ── The head: the chapter, Save, what the editor holds, the outline's button ──
  const actions = pageHead(root, meta.icon, info.title || path);
  const state = createSpan(actions, { cls: "scholay-meta scholay-editor-state", attr: { "aria-live": "polite" } });
  const buttons = createDiv(actions, "scholay-column-buttons");
  const saveButton = button(actions, t("Save"), () => void save(), { cta: true, icon: "save" });
  const middle = createDiv(root);
  const body = createDiv(middle, "scholay-page-body scholay-editor-body");
  createDiv(body, { cls: "scholay-meta scholay-editor-path", text: path });
  const notices = createDiv(body, "scholay-editor-notices");
  const host = createDiv(body, "scholay-editor");

  if (!chapter) {
    saveButton.remove();
    pageNotice(notices, info.missing ? t("The file is missing") : ctx.tError(readFailed), { tone: "error" });
    return;
  }

  // ── What the editor was opened on, and what the tab kept unsaved ──
  let base = chapter.version;
  let baseText = chapter.text;
  let saving = false;
  let changedUnder = false;
  let lastError: string | null = null;
  dropOtherDrafts(projectId);
  const kept = readDraft(projectId, path);
  let restored = false;
  if (kept && kept.text !== chapter.text) {
    // Put back against the version it was written on; when the chapter moved on since, saving it is refused.
    base = kept.base;
    restored = true;
  } else if (kept) writeDraft(projectId, path, null);

  const markdown = /\.(md|markdown)$/i.test(path);

  // ── Citations: completion from the engine's candidates; hover from the engine's places in the saved text ──
  let located: Promise<CitationUse[]> | null = null;
  const uses = () =>
    (located ??= ctx.call<CitationUse[]>("citations.list", { projectId }).catch(() => {
      located = null;
      return [] as CitationUse[];
    }));

  async function complete(c: CompletionContext): Promise<CompletionResult | null> {
    const line = c.state.doc.lineAt(c.pos);
    const typed = typedKey(line.text.slice(0, c.pos - line.from));
    if (!typed) return null;
    let found: Candidate[] = [];
    try {
      found = await ctx.call<Candidate[]>("citations.candidates", { projectId, query: typed.query, limit: 30 });
    } catch {
      return null;
    }
    if (c.aborted || ctx.signal.aborted) return null;
    return {
      from: line.from + typed.start,
      // The engine found these by key, title, author or year: the editor's own filter must not drop them.
      filter: false,
      options: found.map((f, i) => ({
        label: f.citekey,
        detail: [f.authors, f.year].filter(Boolean).join(", "),
        info: [f.title, f.inScope ? t("in this project") : t("in the library"), f.hasPdf ? "" : t("no file")].filter(Boolean).join(" · "),
        type: "text",
        boost: -i,
      })),
    };
  }

  const hover = hoverTooltip(async (view, pos): Promise<Tooltip | null> => {
    // The engine read the chapter as saved; unsaved text has other places.
    if (dirty() || changedUnder) return null;
    const here = (await uses()).filter((u) => u.path === path && pos >= u.start && pos <= u.end);
    if (!here.length || ctx.signal.aborted) return null;
    const dom = createDiv(null, "scholay-editor-hover");
    for (const u of here) {
      const box = createDiv(dom, "scholay-editor-hover-item");
      if ((u as { status?: string }).status === "no-record") {
        createDiv(box, { cls: "scholay-warning", text: t("No record has the key @{key}", { key: u.key }) });
        continue;
      }
      try {
        const r = await ctx.call<any>("citations.at", { projectId, key: u.key, locator: u.locator?.raw ?? "" });
        const c = r.citation;
        createDiv(box, { cls: "scholay-title", text: c.title ?? u.key });
        createDiv(box, { cls: "scholay-meta", text: [`@${u.key}`, pageOf(u.locator, t)].filter(Boolean).join(" · ") });
        if (c.status === "no-file") createDiv(box, { cls: "scholay-meta", text: t("The record has no file to open") });
        if (r.page) {
          const p = r.page;
          createDiv(box, { cls: "scholay-meta", text: [t("PDF page {page} of {count}", { page: p.page, count: p.count }), p.readable ? "" : t("no readable text")].filter(Boolean).join(" · ") });
          if (p.excerpt) createEl(box, "blockquote", { text: `${String(p.excerpt).replace(/\s+/g, " ").slice(0, 320)}…` });
        }
        if (c.assetId) {
          const open = createEl(box, "a", { href: "#", text: u.locator ? t("Open the source at {page}", { page: pageOf(u.locator, t) }) : t("Open the source") });
          open.onclick = (ev) => {
            ev.preventDefault();
            void openCited(ctx, u.key, u.locator?.raw ?? "");
          };
        }
      } catch (e) {
        createDiv(box, { cls: "scholay-error", text: ctx.tError(e) });
      }
    }
    return { pos: here[0].start, end: here[0].end, above: true, create: () => ({ dom }) };
  });

  // ── The editor ──
  let draftTimer: ReturnType<typeof setTimeout> | null = null;
  let outlineTimer: ReturnType<typeof setTimeout> | null = null;
  const extensions: Extension[] = [
    history(),
    drawSelection(),
    highlightActiveLine(),
    closeBrackets(),
    search({ top: true }),
    highlightSelectionMatches(),
    EditorView.lineWrapping,
    editorPhrases((key) => t(key)),
    EditorView.contentAttributes.of({ "aria-label": info.title || path, spellcheck: "true" }),
    placeholder(t("This chapter is empty")),
    keymap.of([{ key: "Mod-s", preventDefault: true, run: () => (void save(), true) }, ...completionKeymap, ...searchKeymap, ...historyKeymap, ...defaultKeymap]),
    EditorView.updateListener.of((u) => {
      if (!u.docChanged) return;
      paint();
      if (draftTimer) clearTimeout(draftTimer);
      draftTimer = setTimeout(keepDraft, 400);
      if (outlineTimer) clearTimeout(outlineTimer);
      outlineTimer = setTimeout(showOutline, 300);
    }),
  ];
  // Under a page's content security policy (the VS Code webview), CodeMirror's injected styles carry its nonce.
  const nonce = pageNonce();
  if (nonce) extensions.push(EditorView.cspNonce.of(nonce));
  if (markdown) extensions.push(scholayMarkdown, syntaxHighlighting(scholayHighlighter), autocompletion({ override: [complete], activateOnTyping: true }), hover);
  const view = new EditorView({ parent: host, state: EditorState.create({ doc: restored ? kept!.text : chapter.text, extensions }) });

  const dirty = () => view.state.doc.toString() !== baseText;
  function keepDraft() {
    draftTimer = null;
    writeDraft(projectId, path, dirty() ? { base, text: view.state.doc.toString() } : null);
  }
  function paint() {
    const d = dirty();
    saveButton.disabled = saving || !d;
    setText(state, saving ? t("Saving…") : d ? t("Unsaved changes") : t("Saved"));
    state.classList.toggle("is-dirty", d);
  }

  // ── The outline: the chapter's headings, the one at the top of the editor marked ──
  const columns = new PageColumns(middle, { outline: true, references: false }, { text: () => view.dom, scroller: () => body });
  columnButtons(buttons, columns, t);
  const outline = new OutlinePane(t, () => columns.chosen());
  columns.left!.appendChild(outline.el);
  function showOutline() {
    outlineTimer = null;
    const hs = headings(view.state);
    const entries: (OutlineEntry & { from: number })[] = hs.map((h) => ({ level: h.level, text: h.text, from: h.from }));
    outline.show({
      entries,
      scroller: body,
      current: () => {
        const top = body.getBoundingClientRect().top + 16;
        return entries.reduce((at, e, i) => (view.lineBlockAt(Math.min(e.from, view.state.doc.length)).top + view.documentTop <= top ? i : at), -1);
      },
      go: (e) => {
        const from = Math.min((e as OutlineEntry & { from: number }).from, view.state.doc.length);
        view.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: "start", yMargin: 8 }) });
        view.focus();
      },
    });
  }
  showOutline();
  columns.measure();

  // ── What the engine says about the chapter, shown above the editor ──
  async function showState() {
    let o: Overview, rows: Row[];
    try {
      [o, rows] = await Promise.all([ctx.call<Overview>("manuscript.overview", { projectId }), ctx.call<Row[]>("manuscript.history", { projectId })]);
    } catch {
      return;
    }
    if (ctx.signal.aborted) return;
    const now = o.chapters.find((c) => c.path === path);
    changedUnder = !!now && now.version !== base;
    empty(notices);
    if (restored && !changedUnder)
      pageNotice(notices, t("Your unsaved text from before is back in the editor."), { icon: "history", action: { text: t("Load the chapter as it is now"), run: () => void reload() } });
    if (changedUnder)
      pageNotice(notices, dirty() ? t("The chapter changed outside this editor since you opened it. Saving your text is refused until you load the chapter as it is now.") : t("The chapter changed outside this editor since you opened it."), {
        tone: "warning",
        action: { text: t("Load the chapter as it is now"), run: () => void reload() },
      });
    for (const h of o.held.filter((h) => h.path === path))
      pageNotice(notices, h.protected ? t("A protected file was changed outside Scholay: {path}", { path: h.path }) : t("Changed outside Scholay while a job ran: {path}", { path: h.path }), {
        tone: "warning",
        action: { text: t("Versions"), run: () => ctx.navigate("versions") },
      });
    if (o.job) pageNotice(notices, t("A job is running in this project"), { icon: "loader" });
    const waiting = rows.filter((r) => r.kind === "change" && r.version === null && !r.stale && r.change?.paths?.includes(path));
    if (waiting.length)
      pageNotice(notices, ctx.tc(waiting.length, "{count} proposal waits for a decision on this chapter.", "{count} proposals wait for a decision on this chapter."), {
        action: { text: t("Versions"), run: () => ctx.navigate("versions") },
      });
    if (lastError) pageNotice(notices, lastError, { tone: "error" });
  }

  /** The chapter as the engine has it now, in place of the editor's text, after the person agrees to lose theirs. */
  async function reload() {
    if (dirty()) {
      const yes = await confirmDialog({ title: t("Load the chapter as it is now"), detail: t("Your unsaved text in this editor is replaced by the chapter as it is now. It cannot be brought back."), action: t("Load the chapter as it is now") });
      if (!yes) return;
    }
    let c: Chapter;
    try {
      c = await ctx.call<Chapter>("manuscript.chapter", { projectId, path });
    } catch (e) {
      return void ctx.notice(ctx.tError(e), { error: true });
    }
    if (ctx.signal.aborted) return;
    chapter = c;
    base = c.version;
    baseText = c.text;
    restored = false;
    lastError = null;
    located = null;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: c.text } });
    writeDraft(projectId, path, null);
    paint();
    await showState();
  }

  /** The proposals waiting for a decision on this chapter, as the engine's history has them now. */
  async function waitingHere(): Promise<number> {
    const rows = await ctx.call<Row[]>("manuscript.history", { projectId });
    return rows.filter((r) => r.kind === "change" && r.version === null && !r.stale && r.change?.paths?.includes(path)).length;
  }

  async function save() {
    if (saving) return;
    if (!dirty()) return void ctx.notice(t("Nothing has changed since the last version"));
    saving = true;
    lastError = null;
    paint();
    const text = view.state.doc.toString();
    let proposal: Summary | null = null;
    let saved: string | null = null;
    try {
      // A proposal waiting on this chapter is outdated by a save: the person decides, not the save.
      const waiting = await waitingHere();
      if (waiting > 0) {
        const yes = await confirmDialog({
          title: t("Save over a waiting proposal?"),
          detail: ctx.tc(
            waiting,
            "{count} proposal waits for a decision on this chapter. Saving your text records it as a version, and that proposal no longer applies to the chapter as it then is.",
            "{count} proposals wait for a decision on this chapter. Saving your text records it as a version, and those proposals no longer apply to the chapter as it then is.",
          ),
          action: t("Save anyway"),
        });
        if (!yes) throw new Error(t("A proposal waits for a decision on this chapter."));
      }
      proposal = await ctx.call<Summary>("manuscript.propose", {
        projectId,
        change: { title: t("Written in the editor"), reason: "", evidence: [], edits: [{ path, version: base, before: baseText, after: text, whole: true }] },
      });
      let r: Summary | Recorded;
      try {
        r = await ctx.call<Summary>("manuscript.accept", { projectId, changeId: proposal.id });
      } catch (e) {
        // No answer is not a refusal: what the engine recorded for the proposal says whether the text was written.
        const recorded = await ctx.call<Recorded>("manuscript.proposal", { projectId, changeId: proposal.id }).catch(() => null);
        if (recorded?.status !== "accepted") throw e;
        r = recorded;
      }
      if (r.status !== "accepted") throw new Error(r.error || t("Not saved"));
      saved = ("files" in r ? r.files.find((f) => f.path === path)?.version : r.results?.[path]) ?? null;
      if (!saved) saved = (await ctx.call<Chapter>("manuscript.chapter", { projectId, path }).catch(() => null))?.version ?? base;
    } catch (e) {
      // Nothing was written. The proposal this save made, if any, is turned down; the text stays in the editor.
      if (proposal) await ctx.call("manuscript.discard", { projectId, changeId: proposal.id }).catch(() => undefined);
      lastError = `${t("Not saved")}: ${ctx.tError(e)}`;
      keepDraft();
    } finally {
      saving = false;
    }
    if (saved) {
      base = saved;
      baseText = text;
      restored = false;
      located = null;
      writeDraft(projectId, path, dirty() ? { base, text: view.state.doc.toString() } : null);
      ctx.notice(t("Your writing is recorded as a version"));
    }
    if (ctx.signal.aborted) return;
    paint();
    await showState();
  }

  // ── The engine's events: the chapter, the gate, a job, proposals; the library for hover ──
  let stateTimer: ReturnType<typeof setTimeout> | null = null;
  ctx.onEvent((e) => {
    if (e.type === "library/changed" || (e.type === "project/changed" && e.projectId === projectId && e.what === "citations")) located = null;
    if ((e.type === "manuscript/changed" || e.type === "project/changed") && e.projectId === projectId && !saving) {
      located = null;
      if (stateTimer) clearTimeout(stateTimer);
      stateTimer = setTimeout(() => void showState(), 300);
    }
  });

  const beforeUnload = (ev: BeforeUnloadEvent) => {
    if (!dirty()) return;
    keepDraft();
    ev.preventDefault();
    ev.returnValue = "";
  };
  window.addEventListener("beforeunload", beforeUnload);

  paint();
  await showState();
  if (!ctx.signal.aborted) view.focus();
  return () => {
    window.removeEventListener("beforeunload", beforeUnload);
    if (draftTimer) clearTimeout(draftTimer);
    if (outlineTimer) clearTimeout(outlineTimer);
    if (stateTimer) clearTimeout(stateTimer);
    if (dirty()) writeDraft(projectId, path, { base, text: view.state.doc.toString() });
    view.destroy();
    outline.destroy();
    columns.destroy();
  };
}

/** Whole text and Versions: a button that opens a chapter in the editor. */
export function editButton(parent: HTMLElement, ctx: PageContext, path: string) {
  const b = createEl(parent, "button", { cls: "clickable-icon scholay-edit-chapter", attr: { "aria-label": ctx.t("Open the chapter"), title: ctx.t("Open the chapter") } });
  setIcon(b, "pencil");
  b.onclick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    ctx.navigate("editor", { chapter: path });
  };
  return b;
}
