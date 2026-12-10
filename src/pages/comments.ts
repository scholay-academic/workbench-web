/**
 * Comments, rebuilt from the plugin's views/comments.ts (design, 2): remarks on a place in the text or on an object,
 * by the writer, a supervisor, a reviewer or the assistant, with their review round and what was done about each.
 * One card a comment, under two filters (round, what was done) and their counts.
 *
 * What the plugin works out itself from `comments.list`, done the same here: the rounds offered (each round named,
 * sorted), the counts by what was done, which statuses are offered by name (those written more than once) and which
 * are gathered as "other", and the first 300 shown. A comment with no record of what was done is still to be dealt
 * with; the record's own words are its status.
 */
import type { PageContext, PageMeta } from "../shell/context.ts";
import { askText, button, iconButton, pageHead, pageNotice } from "../ui/components.ts";
import { createDiv, createEl, createSpan, empty } from "../ui/dom.ts";

export const meta: PageMeta = { id: "comments", title: /* i18n */ "Comments", icon: "message-square-text", section: "progress", needsProject: true };

type Comment = {
  id: string;
  author: "writer" | "supervisor" | "reviewer" | "assistant";
  round?: string;
  text: string;
  target?: { anchorId?: string; path?: string; location?: string };
  disposition?: { status: string; note?: string; changeId?: string };
  createdAt: number;
};

const none = "\u0000none";
const once = "\u0000once";
const statusOf = (c: Comment) => c.disposition?.status.trim() || none;

export async function mount(container: HTMLElement, ctx: PageContext) {
  const t = ctx.t;
  const projectId = ctx.project!.id;
  const root = createDiv(container, "scholay-page scholay-comments");
  let round = ctx.params.round ?? "";
  let status = ctx.params.status === "open" ? none : "";
  let turn = 0;

  const authorLabel = (a: string) => (a === "writer" ? t("You") : a === "supervisor" ? t("Supervisor") : a === "reviewer" ? t("Reviewer") : t("Assistant"));
  const run = async <T>(fn: () => Promise<T>) => {
    try {
      return await fn();
    } catch (e) {
      ctx.notice(ctx.tError(e), { error: true });
      return undefined;
    }
  };
  const remember = () => ctx.replaceParams({ ...(round ? { round } : {}), ...(status === none ? { status: "open" } : {}) });

  ctx.onEvent((e) => {
    if (e.type === "project/changed" && e.projectId === projectId && e.what === "comments") void refresh();
  });

  async function refresh() {
    const my = ++turn;
    let all: Comment[];
    try {
      all = await ctx.call<Comment[]>("comments.list", { projectId });
    } catch (e) {
      if (my !== turn || ctx.signal.aborted) return;
      empty(root);
      pageHead(root, meta.icon, t(meta.title));
      pageNotice(createDiv(root, "scholay-page-body"), ctx.tError(e), { tone: "error" });
      return;
    }
    if (my !== turn || ctx.signal.aborted) return;
    const scroll = root.querySelector(".scholay-page-body")?.scrollTop ?? 0;
    empty(root);
    const head = pageHead(root, meta.icon, t(meta.title));
    createEl(head, "button", { text: t("Add a comment…") }).onclick = async () => {
      const text = await askText({ title: t("Add a comment"), placeholder: t("Your remark") });
      if (text) await run(() => ctx.call("comments.add", { projectId, text, ...(round ? { round } : {}) })).then(() => refresh());
    };
    const body = createDiv(root, "scholay-page-body scholay-comments-body");

    // The filters, and the counts they give.
    const rounds = [...new Set(all.map((c) => c.round ?? ""))].filter(Boolean).sort();
    const bar = createDiv(body, "scholay-comments-filter");
    const roundSel = createEl(bar, "select", { cls: "dropdown", attr: { "aria-label": t("Review round") } });
    createEl(roundSel, "option", { value: "", text: t("Every round") });
    for (const r of rounds) createEl(roundSel, "option", { value: r, text: r });
    roundSel.value = round;
    if (roundSel.value !== round) round = roundSel.value = "";
    roundSel.onchange = () => {
      round = roundSel.value;
      remember();
      void refresh();
    };
    const inRound = all.filter((c) => !round || c.round === round);
    const counts = new Map<string, number>();
    for (const c of inRound) counts.set(statusOf(c), (counts.get(statusOf(c)) ?? 0) + 1);
    // Statuses that recur are offered by name; the ones written once are gathered.
    const named = [...counts.entries()].filter(([k, n]) => k !== none && n > 1).sort((a, b) => b[1] - a[1]);
    const onceCount = [...counts.entries()].filter(([k, n]) => k !== none && n === 1).length;
    const statusSel = createEl(bar, "select", { cls: "dropdown", attr: { "aria-label": t("What was done") } });
    createEl(statusSel, "option", { value: "", text: t("Every status") });
    if (counts.has(none)) createEl(statusSel, "option", { value: none, text: t("Nothing recorded yet ({count})", { count: counts.get(none)! }) });
    for (const [k, n] of named) createEl(statusSel, "option", { value: k, text: `${k} (${n})` });
    if (onceCount) createEl(statusSel, "option", { value: once, text: t("Other statuses ({count})", { count: onceCount }) });
    statusSel.value = status;
    if (statusSel.value !== status) status = statusSel.value = "";
    statusSel.onchange = () => {
      status = statusSel.value;
      remember();
      void refresh();
    };
    const shown = inRound.filter((c) => (!status ? true : status === once ? statusOf(c) !== none && counts.get(statusOf(c)) === 1 : statusOf(c) === status));
    const tally = createDiv(bar, "scholay-counts");
    createSpan(tally, { text: ctx.tc(inRound.length, "{count} comment", "{count} comments") });
    // The comments still waiting for a record are one click away.
    const open = counts.get(none) ?? 0;
    const link = !!open && status !== none;
    const waiting = createEl(tally, link ? "a" : "span", { cls: open ? "scholay-comments-waiting" : "", text: t("{count} with nothing recorded yet", { count: open }), attr: link ? { href: "#" } : {} });
    if (link)
      waiting.onclick = (ev) => {
        ev.preventDefault();
        status = none;
        remember();
        void refresh();
      };
    if (shown.length !== inRound.length) createSpan(tally, { text: ctx.tc(shown.length, "{count} shown", "{count} shown") });

    // One card a comment: who wrote it and in which round, where it is, what it says, and what was done about it.
    const list = createDiv(body, "scholay-comment-cards");
    for (const c of shown.slice(0, 300)) {
      const card = createDiv(list, { cls: ["scholay-comment-card", c.disposition ? "is-recorded" : ""] });
      const top = createDiv(card, "scholay-comment-card-head");
      createSpan(top, { cls: `scholay-comment-author is-${c.author}`, text: authorLabel(c.author) });
      if (c.round) createSpan(top, { cls: "scholay-comment-round", text: c.round });
      const where = c.target?.location ?? c.target?.path ?? "";
      if (where) {
        const place = createSpan(top, { cls: "scholay-comment-place", text: where, attr: { title: where } });
        const path = c.target?.path;
        // The plugin opens the file in Obsidian's editor; the panel has none, so a chapter is shown in the whole text.
        if (path) {
          place.classList.add("is-clickable");
          place.setAttribute("role", "link");
          place.tabIndex = 0;
          place.setAttribute("aria-label", t("Open the place"));
          const go = () => ctx.navigate("whole-text", { chapter: path });
          place.onclick = go;
          place.onkeydown = (ev) => ev.key === "Enter" && go();
        }
      } else createDiv(top, "scholay-spacer");
      createSpan(top, { cls: "scholay-meta", text: new Date(c.createdAt).toLocaleDateString(ctx.localeTag()) });
      createDiv(card, { cls: "scholay-comment-text", text: c.text });
      const record = async () => {
        const said = await askText({ title: t("What was done about it?"), placeholder: c.disposition?.status ?? t("In your own words") });
        if (said) await run(() => ctx.call("comments.dispose", { projectId, id: c.id, status: said })).then(() => refresh());
      };
      if (c.disposition) {
        const done = createDiv(card, "scholay-comment-done");
        const words = createDiv(done, "scholay-comment-done-text");
        createSpan(words, { cls: "scholay-comment-done-status", text: c.disposition.status });
        if (c.disposition.note) createSpan(words, { text: c.disposition.note });
        iconButton(done, "pencil", t("Change what was done…"), () => void record());
      } else {
        const done = createDiv(card, "scholay-comment-done is-empty");
        button(done, t("Record what was done…"), () => void record());
      }
    }
    if (shown.length > 300) createDiv(body, { cls: "scholay-meta", text: t("Showing the first 300 of {count}", { count: shown.length }) });
    if (!shown.length) createEl(body, "p", { cls: "scholay-empty", text: t("No comment here.") });
    body.scrollTop = scroll;
  }

  await refresh();
}
