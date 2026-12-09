/**
 * Change review: one proposal of the project, reached from another page with `#/change-review?change=<id>`.
 *
 * A turn's change set (design, 4) is reviewed by file and by hunk, as the plugin's views/change-review.ts draws it:
 * each file with its hunks, lines removed and added, Accept or Reject for all of it, a file or a hunk, and a hunk's
 * added lines rewritten in place before deciding (`changes.revise`). Any other proposal is shown with its edits as
 * an inline difference and the files it brings, to accept as a version or decline, as the plugin's Versions page
 * opens one in place. The engine writes what is accepted and drops what is rejected; the rest stays open and is
 * shown again. The page decides nothing: every action is the engine's operation.
 *
 * `renderChangeReview`, `renderEdits` and `renderBrought` are also used by the Assistant, for the changes of a turn.
 *
 * No page links here yet: the plugin reviews a change in place (the Assistant, the manuscript's versions), and the
 * panel's Versions page, which will open an open proposal here, is still to come. It is reached by its address.
 */
import type { PageContext, PageMeta } from "../shell/context.ts";
import { localeTag, t, tc, tError } from "../i18n/index.ts";
import { emptyState, loading, notice, page, pageNotice } from "../ui/components.ts";
import { createDiv, createEl, createSpan } from "../ui/dom.ts";
import { setIcon } from "../ui/icons.ts";
import { inlineDiff } from "./inline-diff.ts";
import { showProjectFile } from "./project-file.ts";

export const meta: PageMeta = { id: "change-review", title: /* i18n */ "Changes to review", icon: "git-compare", section: "none", needsProject: true };

type Hunk = { index: number; start: number; removed: string[]; added: string[]; before: string[]; after: string[] };
type ReviewFile = { path: string; version: string; create: boolean; hunks: Hunk[]; removed: number; added: number; changedSince: boolean; outdated: "exists" | "gone" | "moved" | null };
type Review = { id: string; status: string; turn: string | null; running: boolean; createdAt: number; error?: string; files: ReviewFile[] };
type Choice = { path: string; hunks?: number[] }[];
type Call = <T = any>(method: string, params?: unknown) => Promise<T>;
/** A proposal as `manuscript.proposal` gives it. */
export type Proposal = {
  id: string;
  status: string;
  reason?: string;
  title?: string;
  turn?: string | null;
  source?: string;
  createdAt?: number;
  edits?: { path: string; before?: string; after: string; create?: boolean }[];
  files?: { path: string; size?: number; candidate: string; file: string }[];
};

export type ReviewOptions = {
  call: Call;
  projectId: string;
  changeId: string;
  /** Shows a project file (the plugin opens it in the editor). */
  openFile: (rel: string) => void;
  /** Said when something was accepted or rejected, so the page around it can follow. */
  onChange?: () => void;
  /** Said when a hunk's edit is put back without saving, so the page can draw what it held back meanwhile. */
  onCancel?: () => void;
};

const outdatedText = (f: ReviewFile) =>
  f.outdated === "exists" ? t("A file now stands at this path") : f.outdated === "gone" ? t("The file is gone") : f.outdated === "moved" ? t("Changed since where these changes are") : "";

function counts(parent: HTMLElement, added: number, removed: number) {
  const el = createSpan(parent, "scholay-review-count");
  if (added) createSpan(el, { cls: "is-added", text: `+${added}` });
  if (removed) createSpan(el, { cls: "is-removed", text: `−${removed}` });
  return el;
}

function iconButton(parent: HTMLElement, icon: string, label: string, act: () => void) {
  const b = createEl(parent, "button", { cls: "clickable-icon", attr: { "aria-label": label, title: label } });
  setIcon(b, icon);
  b.onclick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    act();
  };
  return b;
}

/** A button with an icon and a label; where the card is narrow only the icon shows, and the label stays as its name and tooltip. */
function labeledButton(parent: HTMLElement, icon: string, label: string, cta = false) {
  const b = createEl(parent, "button", { cls: ["scholay-review-button", cta ? "mod-cta" : ""], attr: { "aria-label": label } });
  setIcon(createSpan(b, "scholay-review-button-icon"), icon);
  createSpan(b, { cls: "scholay-review-button-label", text: label });
  return b;
}

/** A hunk's lines: removed and added, a changed line as one line with its difference inside it, and a line of the text around it. */
function renderHunk(parent: HTMLElement, h: Hunk) {
  const lines = createDiv(parent, "scholay-review-lines");
  const context = (text: string | undefined) => {
    if (text !== undefined && text.trim()) createDiv(lines, { cls: "scholay-review-line is-context", text });
  };
  context(h.before.at(-1));
  if (h.removed.length && h.removed.length === h.added.length && h.removed.length <= 8)
    h.removed.forEach((was, i) => {
      const line = createDiv(lines, "scholay-review-line is-changed scholay-diff-inline");
      for (const part of inlineDiff(was, h.added[i])) createSpan(line, { cls: `is-${part.kind}`, text: part.text });
    });
  else {
    for (const l of h.removed) createDiv(lines, { cls: "scholay-review-line is-removed", text: l || " " });
    for (const l of h.added) createDiv(lines, { cls: "scholay-review-line is-added", text: l || " " });
  }
  context(h.after[0]);
}

/**
 * A hunk's added lines in a text box, to be rewritten before deciding: the removed lines stay shown above it. Saving
 * hands the text to the engine, which rebuilds the file's text in the set; Escape or Cancel puts the hunk back.
 */
function editHunk(box: HTMLElement, h: Hunk, save: (text: string) => Promise<boolean>, cancel: () => void) {
  box.querySelector(".scholay-review-lines")?.remove();
  const form = createDiv(box, "scholay-review-edit");
  const lines = createDiv(form, "scholay-review-lines");
  if (h.before.at(-1)?.trim()) createDiv(lines, { cls: "scholay-review-line is-context", text: h.before.at(-1) });
  for (const l of h.removed) createDiv(lines, { cls: "scholay-review-line is-removed", text: l || " " });
  const area = createEl(form, "textarea", { cls: "scholay-review-textarea", attr: { "aria-label": t("The new text of this change"), spellcheck: "false" } });
  area.value = h.added.join("\n");
  const fit = () => {
    area.style.height = "auto";
    area.style.height = `${area.scrollHeight + 2}px`;
  };
  area.addEventListener("input", fit);
  const bar = createDiv(form, "scholay-review-edit-bar");
  createSpan(bar, { cls: "scholay-meta", text: t("Saved in these changes, not in the file") });
  const cancelButton = labeledButton(bar, "x", t("Cancel"));
  const saveButton = labeledButton(bar, "check", t("Save"), true);
  let saving = false;
  const submit = async () => {
    if (saving) return;
    if (area.value === h.added.join("\n")) return cancel();
    saving = true;
    saveButton.disabled = cancelButton.disabled = true;
    if (!(await save(area.value))) {
      saving = false;
      saveButton.disabled = cancelButton.disabled = false;
    }
  };
  saveButton.onclick = () => void submit();
  cancelButton.onclick = () => cancel();
  area.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      cancel();
    } else if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey) && !ev.isComposing) {
      ev.preventDefault();
      void submit();
    }
  });
  requestAnimationFrame(() => {
    fit();
    area.focus();
  });
}

/**
 * A change set to review: each file with its hunks, lines removed and added, and Accept or Reject for all of it, a
 * file, or a hunk (the plugin's renderChangeReview).
 */
export async function renderChangeReview(el: HTMLElement, o: ReviewOptions): Promise<void> {
  const r = await o.call<Review>("changes.review", { projectId: o.projectId, changeId: o.changeId }).catch(() => null);
  el.replaceChildren();
  el.classList.add("scholay-review");
  el.classList.remove("is-busy");
  const head = createDiv(el, "scholay-chat-card-head");
  const open = !!r && (r.status === "proposed" || r.status === "conflict") && r.files.length > 0;
  setIcon(createSpan(head), open ? "git-pull-request" : "check-circle-2");
  if (!r || !r.files.length) {
    createSpan(head, { cls: "scholay-title", text: t("These changes are settled") });
    return;
  }
  // The title, the number of files and the counts give way (cut short, then hidden) before the buttons do.
  const summary = createDiv(head, "scholay-review-summary");
  createSpan(summary, { cls: "scholay-title", text: open ? t("Changes to review") : t("Applied") });
  createSpan(summary, { cls: "scholay-meta", text: tc(r.files.length, "{count} file", "{count} files") });
  counts(summary, r.files.reduce((n, f) => n + f.added, 0), r.files.reduce((n, f) => n + f.removed, 0));

  let busy = false;
  const act = async (operation: "changes.accept" | "changes.reject", files?: Choice) => {
    if (busy) return;
    busy = true;
    el.classList.add("is-busy");
    try {
      await o.call(operation, { projectId: o.projectId, changeId: o.changeId, ...(files ? { files } : {}) });
    } catch (e) {
      notice(tError(e), { timeout: 8000, error: true });
    }
    busy = false;
    await renderChangeReview(el, o);
    o.onChange?.();
  };

  if (open) {
    const bar = createDiv(head, "scholay-review-head-actions");
    labeledButton(bar, "check-check", t("Accept all"), true).onclick = () => void act("changes.accept");
    labeledButton(bar, "x", t("Reject all")).onclick = () => void act("changes.reject");
  }
  if (r.error) createDiv(el, { cls: "scholay-chat-note is-warning", text: r.error });

  for (const f of r.files) {
    const d = createEl(el, "details", { cls: ["scholay-review-file", f.outdated ? "is-outdated" : ""] });
    if (r.files.length <= 3) d.open = true;
    const summary = createEl(d, "summary");
    setIcon(createSpan(summary, "scholay-review-chevron"), "chevron-right");
    const name = createEl(summary, "a", { cls: "scholay-review-path", text: f.path, href: "#", attr: { "aria-label": t("Open the file") } });
    name.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (!f.create || !open) o.openFile(f.path);
    };
    if (f.create) createSpan(summary, { cls: "scholay-review-badge", text: t("new file") });
    counts(summary, f.added, f.removed);
    if (open) {
      const actions = createSpan(summary, "scholay-review-actions");
      iconButton(actions, "check", t("Accept this file"), () => void act("changes.accept", [{ path: f.path }]));
      iconButton(actions, "x", t("Reject this file"), () => void act("changes.reject", [{ path: f.path }]));
    }
    if (f.outdated) createDiv(d, { cls: "scholay-chat-note is-warning", text: outdatedText(f) });
    else if (f.changedSince && open) createDiv(d, { cls: "scholay-meta", text: t("Changed since it was written here: what is accepted is placed in the file as it stands") });
    for (const h of f.hunks) {
      const box = createDiv(d, "scholay-review-hunk");
      const hh = createDiv(box, "scholay-review-hunk-head");
      createSpan(hh, { text: f.create ? t("New file") : t("Line {line}", { line: h.start + 1 }) });
      if (open && !f.outdated) {
        const edit = iconButton(hh, "pencil", r.running ? t("The assistant's turn is still running") : t("Edit this change"), () => {
          if (box.classList.contains("is-editing")) return;
          box.classList.add("is-editing");
          editHunk(
            box,
            h,
            async (text) => {
              try {
                await o.call("changes.revise", { projectId: o.projectId, changeId: o.changeId, path: f.path, version: f.version, hunk: h.index, text });
              } catch (e) {
                notice(tError(e), { timeout: 8000, error: true });
                return false;
              }
              await renderChangeReview(el, o);
              o.onChange?.();
              return true;
            },
            () => {
              box.classList.remove("is-editing");
              box.querySelector(".scholay-review-edit")?.remove();
              renderHunk(box, h);
              o.onCancel?.();
            },
          );
        });
        edit.disabled = r.running;
      }
      if (open && f.hunks.length > 1) {
        iconButton(hh, "check", t("Accept this change"), () => void act("changes.accept", [{ path: f.path, hunks: [h.index] }]));
        iconButton(hh, "x", t("Reject this change"), () => void act("changes.reject", [{ path: f.path, hunks: [h.index] }]));
      }
      renderHunk(box, h);
    }
  }
}

/** Files a proposal brings with its text (a figure): written together with it when it is accepted, each in a line. */
export function renderBrought(box: HTMLElement, change: Pick<Proposal, "files">) {
  for (const f of change.files ?? [])
    createDiv(box, { cls: "scholay-path", text: t("Brings the file {path} ({bytes} bytes), from {candidate}", { path: f.path, bytes: f.size ?? 0, candidate: `${f.candidate}/${f.file}` }) });
}

/** A proposal's edits as the Assistant shows them: the path, then the text before and after. */
export function renderEdits(box: HTMLElement, change: Proposal) {
  for (const e of change.edits ?? []) {
    createDiv(box, { cls: "scholay-path", text: e.path });
    const diff = createDiv(box, "scholay-diff");
    if (e.before) createDiv(diff, { cls: "is-before", text: e.before });
    createDiv(diff, { cls: "is-after", text: e.after });
  }
}

/**
 * A proposal that is not a turn's change set, as the plugin's Versions page opens one in place: its reason, each
 * edit as an inline difference, the files it brings, and, while it is open, Accept and record as a version, or Decline.
 */
function renderOpenProposal(el: HTMLElement, call: Call, projectId: string, change: Proposal, done: () => void) {
  const card = createDiv(el, { cls: ["scholay-proposal", "is-open"] });
  const head = createDiv(card, "scholay-proposal-head");
  setIcon(createSpan(head, "scholay-proposal-icon"), change.status === "accepted" ? "check-circle-2" : change.status === "conflict" ? "alert-triangle" : "git-pull-request");
  createSpan(head, { cls: "scholay-proposal-title", text: change.title || change.reason || t("Open proposal") });
  const paths = [...new Set([...(change.edits ?? []).map((e) => e.path), ...(change.files ?? []).map((f) => f.path)])];
  const when = change.createdAt ? new Date(change.createdAt).toLocaleString(localeTag(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
  createSpan(head, { cls: "scholay-meta", text: [change.source === "ai" ? t("the assistant") : t("by hand"), when, paths.map((x) => x.split("/").pop()).join(", ")].filter(Boolean).join(" · ") });
  // Decided elsewhere while shown here: said as the Assistant says it.
  if (change.status !== "proposed") createSpan(head, { cls: "scholay-chat-pill", text: change.status === "accepted" ? t("Applied") : change.status === "conflict" ? t("No longer applies") : t("Open proposal") });
  const detail = createDiv(card, "scholay-proposal-body");
  if (change.reason && change.reason !== change.title) createDiv(detail, { cls: "scholay-meta", text: change.reason });
  const edits = createDiv(detail, "scholay-proposal-edits");
  for (const e of change.edits ?? []) {
    createDiv(edits, { cls: "scholay-proposal-path", text: e.path });
    const line = createDiv(edits, "scholay-diff-inline");
    for (const part of inlineDiff(e.create ? "" : (e.before ?? ""), e.after)) createSpan(line, { cls: `is-${part.kind}`, text: part.text });
  }
  renderBrought(detail, change);
  if (change.status !== "proposed") return;
  const bar = createDiv(detail, "scholay-toolbar");
  const run = (method: string) => async () => {
    for (const b of Array.from(bar.querySelectorAll("button"))) b.disabled = true;
    try {
      await call(method, { projectId, changeId: change.id });
    } catch (e) {
      notice(tError(e), { error: true });
    }
    done();
  };
  createEl(bar, "button", { text: t("Accept and record as a version"), cls: "mod-cta" }).onclick = run("manuscript.accept");
  createEl(bar, "button", { text: t("Decline") }).onclick = run("manuscript.discard");
}

export async function mount(container: HTMLElement, ctx: PageContext) {
  const p = page(container, meta.icon, ctx.t(meta.title));
  const projectId = ctx.project!.id;
  const changeId = ctx.params.change;
  if (!changeId) {
    emptyState(p.body, {
      icon: "git-compare",
      title: ctx.t("Changes to review"),
      actions: [
        { text: ctx.t("Open versions"), run: () => ctx.navigate("versions"), cta: true },
        { text: ctx.t("Assistant"), run: () => ctx.navigate("assistant") },
      ],
    });
    return;
  }
  const openFile = (rel: string) => void showProjectFile(ctx.call, projectId, rel);
  // A draw asked while another runs is run once that one ends; one asked while the person edits a hunk or a decision
  // is under way waits for that to end (the Assistant's refresh does the same).
  let drawing = false;
  let again = false;
  let held = false;
  const draw = async (): Promise<void> => {
    if (drawing) {
      again = true;
      return;
    }
    drawing = true;
    again = held = false;
    const scroll = p.body.scrollTop;
    const wait = p.body.childElementCount ? null : loading(p.body);
    let change: Proposal | null = null;
    let error: unknown = null;
    try {
      change = await ctx.call<Proposal>("manuscript.proposal", { projectId, changeId });
    } catch (e) {
      error = e;
    }
    drawing = false;
    if (ctx.signal.aborted) return;
    if (again) return draw();
    wait?.remove();
    p.body.replaceChildren();
    // A turn's change set that is all decided is gone from the records; so is a proposal declined.
    if (!change) {
      const box = createDiv(p.body, "scholay-review-page");
      const card = createDiv(box, "scholay-chat-card scholay-review");
      const head = createDiv(card, "scholay-chat-card-head");
      setIcon(createSpan(head), "check-circle-2");
      createSpan(head, { cls: "scholay-title", text: t("These changes are settled") });
      if ((error as { code?: string } | null)?.code !== "not_found") pageNotice(box, ctx.tError(error), { tone: "error" });
      return;
    }
    const box = createDiv(p.body, "scholay-review-page");
    const onCancel = () => {
      if (held && !p.body.querySelector(".is-editing")) void draw();
    };
    if (change.turn) await renderChangeReview(createDiv(box, "scholay-chat-card"), { call: ctx.call, projectId, changeId, openFile, onChange: () => void draw(), onCancel });
    else renderOpenProposal(box, ctx.call, projectId, change, () => void draw());
    p.body.scrollTop = scroll;
  };
  ctx.onEvent((e) => {
    // Another window (the plugin, an agent's acceptance) may decide the same change.
    if (e.type !== "manuscript/changed" || e.projectId !== projectId) return;
    if (p.body.querySelector(".is-editing, .is-busy")) held = true;
    else void draw();
  });
  await draw();
}
