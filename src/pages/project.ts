/**
 * The Project page (plugin, views/projects.ts, renderProject; design, 4; writing model, 8): the project's main view
 * as `project.summary` gives it, in the plugin's three groups of entry points, each with a number beside it: grey
 * for its size, orange for what asks for its owner.
 * - Contents: the whole text, the manuscripts and their parts with their words, a new part, a companion; a patent's
 *   claims and checks; what an agent waits on; versions, citations, data.
 * - Works: each purpose's latest output as a card, and the deliveries.
 * - Progress: the next thing due, the timeline, the comments, a new occasion.
 * Where an empty project begins, and what runs now (`tasks.list`, with Stop), come under them.
 *
 * The plugin shows this in its left sidebar as one list. The panel's sidebar is the frame's, so the page stands in the
 * main area: the three groups as columns, each the plugin's list, the purposes as cards (the Output page's).
 * Each entry opens the page it counts. Every change is an operation of the engine; nothing is decided here.
 */
import type { PageContext, PageMeta } from "../shell/context.ts";
import { loading, page, pageNotice, split } from "../ui/components.ts";
import { createDiv, createEl, createSpan } from "../ui/dom.ts";
import { setIcon } from "../ui/icons.ts";
import { Menu } from "../ui/menu.ts";
import { askCompanion, askOccasion, askPart, formatIcon, formatMark, kindLabel, kindOf, roleName, today, when, words, type Card } from "./project-shared.ts";

export const meta: PageMeta = { id: "project", title: /* i18n */ "Project", icon: "layout-dashboard", section: "top", needsProject: true };

type Part = { path: string; role: string; title: string; words: number; missing: boolean; changed: boolean; obsidian: number };
type ManuscriptRow = {
  id: string;
  role: "main" | "companion";
  format: "markdown" | "latex" | "file";
  title: string;
  file: string;
  missing: boolean;
  outdated: { versions: number; since: number } | null;
  ordered: boolean;
  roles: string[];
  words: number;
  parts: Part[];
};
type PurposeRow = { id: string; name: string; formats: string[]; manuscript?: string | null; latest: { status: string; at: number; olderThanText: boolean; delivery?: string } | null };
type OccasionRow = { id: string; kind: string; title: string; date: string; deadline?: string; counterpart?: string; delivered: number; cameBack: number; todos: { open: number; total: number } };
type PatentRow = {
  kind: "invention" | "utility" | "design" | null;
  claims: number;
  independent: number;
  numerals: number;
  views: number;
  problems: { check: string; part: string; line: number; message: string; values?: Record<string, string> }[];
  filed: { id: string; title: string; at: number } | null;
  amendments: { changed: number; certain: number; judge: number } | null;
  error: string | null;
};
type Summary = Card & {
  genre: string;
  patent: PatentRow | null;
  words: number;
  manuscripts: ManuscriptRow[];
  wholeText: boolean;
  obsidian: number;
  comments: { total: number; open: number };
  purposes: PurposeRow[];
  purposesError: string | null;
  deliveries: { count: number; last: { title: string; at: number } | null; published: number; pendingReleases: number };
  occasions: OccasionRow[];
  next: (OccasionRow & { due: string; days: number }) | null;
  held: number;
  waiting?: number;
  job: string | null;
};
type Task = { id: string; kind: string; state: string; progress?: { done: number; total: number } };

/** Which manuscripts show their parts, kept while the panel is open: the main one unless closed, a companion when opened. */
const unfolded = new Map<string, boolean>();

export async function mount(container: HTMLElement, ctx: PageContext) {
  const t = ctx.t;
  const projectId = ctx.project!.id;
  const p = page(container, meta.icon, t(meta.title));
  p.root.classList.add("scholay-project-main");
  loading(p.body);

  let last: { s: Summary; tasks: Task[] } | null = null;
  const run = (method: string, params: unknown) => ctx.call(method, params).catch((e) => void ctx.notice(ctx.tError(e), { error: true }));

  // Asks that come while a read runs are taken together into one more read (plugin, refresh).
  let reading: Promise<void> | null = null;
  let again = false;
  const refresh = (): Promise<void> => {
    if (reading) {
      again = true;
      return reading;
    }
    reading = (async () => {
      do {
        again = false;
        await read();
      } while (again && !ctx.signal.aborted);
    })().finally(() => (reading = null));
    return reading;
  };
  const read = async () => {
    let s: Summary, tasks: Task[];
    try {
      [s, tasks] = await Promise.all([
        ctx.call<Summary>("project.summary", { projectId }),
        ctx.call<Task[]>("tasks.list", {}).then((all) => all.filter((x) => x.state === "queued" || x.state === "running")).catch(() => [] as Task[]),
      ]);
    } catch (e) {
      if (ctx.signal.aborted) return;
      // The page says what cannot be read now and keeps what it showed, greyed out (plugin, renderDown).
      const shown = p.body.querySelector(".scholay-project-view");
      p.body.replaceChildren();
      pageNotice(p.body, ctx.tError(e), { tone: "error", action: { text: t("Connect again"), run: () => void refresh() } });
      if (shown) {
        shown.classList.add("is-stale");
        (shown as HTMLElement).style.opacity = "0.55";
        p.body.appendChild(shown);
      }
      return;
    }
    if (ctx.signal.aborted) return;
    last = { s, tasks };
    draw();
  };

  /** The page drawn from what was last read, built apart and put in place in one step. */
  const draw = () => {
    if (!last) return;
    const { s, tasks } = last;
    const scroll = p.body.scrollTop;
    const next = createDiv(null, "scholay-project-view");
    head(next, s);
    const [contents, works, progress] = split(next, 3).map((col) => {
      col.classList.add("scholay-project-nav");
      return col;
    });
    drawContents(contents, s);
    drawWorks(works, s);
    drawProgress(progress, s);
    drawStart(next, s);
    drawTasks(next, s, tasks);
    p.body.replaceChildren(next);
    p.body.scrollTop = scroll;
  };

  // ── The project ─────────────────────────────────────────────────────

  /** The project's kind, name and manuscript title (plugin, the head that opens the switcher; the frame has the switcher here). */
  const head = (root: HTMLElement, s: Summary) => {
    const h = createDiv(root, "scholay-nav-head");
    const kind = kindOf(s);
    setIcon(createSpan(h, { cls: ["scholay-nav-kind", s.words ? "" : "is-empty"], attr: { title: t(kind.label) } }), kind.icon);
    const names = createSpan(h, "scholay-nav-names");
    createSpan(names, { cls: "scholay-nav-name", text: s.name });
    createSpan(names, { cls: "scholay-nav-sub", text: s.title && s.title.trim() !== s.name.trim() ? s.title : t(kind.label) });
    ctx.setTitle(s.name);
  };

  /** A section's head. */
  const section = (root: HTMLElement, label: string) => createDiv(root, { cls: "scholay-nav-section", text: label });

  /** One entry point (plugin, entry): its icon, its label and its number; it opens what it counts, or is still when it opens nothing here. */
  const entry = (
    root: HTMLElement,
    icon: string | null,
    label: string,
    number: string,
    open: (() => void) | null,
    o: { indent?: boolean; warn?: boolean; quiet?: boolean; quietNumber?: boolean; past?: boolean; title?: string } = {},
  ) => {
    const row = createEl(root, open ? "a" : "div", {
      cls: ["scholay-nav-entry", o.indent ? "is-indented" : "", o.quiet ? "is-quiet" : "", o.past ? "is-past" : "", open ? "" : "is-static"],
      ...(open ? { href: "#" } : {}),
      ...(o.title ? { title: o.title } : {}),
    });
    if (icon) setIcon(createSpan(row, "scholay-nav-icon"), icon);
    createSpan(row, { cls: "scholay-nav-label", text: label });
    if (number) createSpan(row, { cls: ["scholay-nav-number", o.warn ? "is-warning" : "", o.quietNumber ? "is-quiet" : ""], text: number });
    if (open)
      row.addEventListener("click", (ev) => {
        ev.preventDefault();
        open();
      });
    return row;
  };
  const go = (page: string, params?: Record<string, string>) => () => ctx.navigate(page, params);

  // ── Contents: the manuscripts and their parts ───────────────────────

  const drawContents = (nav: HTMLElement, s: Summary) => {
    section(nav, t("Contents"));
    const main = s.manuscripts.find((m) => m.role === "main");
    // The whole text only where the parts are read in order (writing model, 4.2).
    if (s.wholeText) entry(nav, "book-open-text", t("Whole text"), words(s.words, ctx.localeTag()), go("whole-text"));
    if (main) manuscript(nav, s, main, s.manuscripts.length > 1);
    for (const m of s.manuscripts.filter((x) => x.role === "companion")) manuscript(nav, s, m, true);
    const add = entry(nav, "plus", t("Add a companion…"), "", () => void addCompanion(), { quiet: true });
    add.title = t("Slides for a meeting, a proposal report, a reply to reviewers: written against the main manuscript, shown out of date when it moves on");
    if (s.patent) application(nav, s.patent);
    if (s.obsidian)
      createDiv(nav, {
        cls: "scholay-nav-note is-warning",
        text: ctx.tc(
          s.obsidian,
          "{count} place in the manuscripts uses Obsidian syntax that no output reads: links, embedded notes, callouts, block references or comments.",
          "{count} places in the manuscripts use Obsidian syntax that no output reads: links, embedded notes, callouts, block references or comments.",
        ),
      });
    // What an agent waits on comes first: nothing else moves until it is answered.
    if (s.waiting) entry(nav, "shield-question", t("Assistant"), t("{count} waiting for you", { count: s.waiting }), go("assistant"), { warn: true });
    entry(nav, "history", t("Versions"), s.proposals ? t("{count} to decide", { count: s.proposals }) : String(s.versions ?? 0), go("versions"), { warn: !!s.proposals || !!s.held });
    entry(nav, "quote", t("Citations"), s.missing ? t("{count} without a record", { count: s.missing }) : s.cited === null ? "–" : String(s.cited), go("citations"), { warn: !!s.missing });
    entry(nav, "database", t("Data"), s.datasets === null ? "–" : String(s.datasets), go("data"));
  };

  /**
   * One manuscript (plugin, manuscript): the main one's parts under a row that folds them; a companion with its
   * title, out of date when the main manuscript moved on, its parts folded until opened. A part is listed with its
   * words; the panel has no editor yet (ROADMAP, W4), so a part opens nothing here, and its path is on hover.
   */
  const manuscript = (nav: HTMLElement, s: Summary, m: ManuscriptRow, titled: boolean) => {
    const isMain = m.role === "main";
    const open = unfolded.get(`${projectId}:${m.id}`) ?? isMain;
    const allChapters = m.parts.every((x) => x.role === "chapter");
    if (m.format === "file") {
      const row = entry(nav, "file-box", m.title, m.missing ? t("missing") : m.outdated ? t("{count} behind", { count: m.outdated.versions }) : "", null, {
        warn: m.missing || !!m.outdated,
        title: m.file,
      });
      if (!isMain) companionMenu(row, s, m);
      return;
    }
    const label = isMain && !titled ? (allChapters ? t("Chapters") : t("Parts")) : m.title;
    const number = m.outdated ? t("{count} behind", { count: m.outdated.versions }) : String(m.parts.length);
    const head = entry(
      nav,
      open ? "chevron-down" : "chevron-right",
      label,
      number,
      () => {
        unfolded.set(`${projectId}:${m.id}`, !open);
        draw();
      },
      { warn: !!m.outdated },
    );
    head.setAttribute("aria-expanded", String(open));
    if (m.outdated)
      head.title = ctx.tc(m.outdated.versions, "Out of date: {count} version of the main manuscript since it was written", "Out of date: {count} versions of the main manuscript since it was written");
    if (!isMain) companionMenu(head, s, m);
    if (!open) return;
    if (!m.parts.length) createDiv(nav, { cls: "scholay-nav-note", text: allChapters ? t("No chapters yet") : t("No parts yet") });
    // A part's role is named where the parts are not all chapters (a patent's claims, an appendix).
    const named = !allChapters;
    for (const part of m.parts) {
      // A form (a patent's request, YAML data) has fields, not words.
      const number = part.missing
        ? t("missing")
        : part.obsidian
          ? ctx.tc(part.obsidian, "{count} Obsidian mark", "{count} Obsidian marks")
          : /\.ya?ml$/i.test(part.path)
            ? t("form")
            : words(part.words, ctx.localeTag());
      const row = entry(nav, null, part.title, number, null, { indent: true, warn: part.missing || !!part.obsidian, title: part.obsidian ? t("Obsidian syntax that no output reads: links, embedded notes, callouts, block references or comments") : part.path });
      if (named && roleName(part.role) !== part.title.trim()) row.querySelector(".scholay-nav-label")?.prepend(createSpan(null, { cls: "scholay-nav-role", text: roleName(part.role) }));
      if (part.changed) row.prepend(createSpan(null, { cls: "scholay-nav-dot", attr: { "aria-label": t("Changed since the last version"), title: t("Changed since the last version") } }));
    }
    if (m.roles.length) entry(nav, "plus", allChapters && m.roles.length === 1 && isMain ? t("New chapter") : t("New part"), "", () => void newPart(m), { indent: true, quiet: true });
  };

  /** A new part of a manuscript, of a role its genre has (asked when there are several), as one recorded version (`manuscript.addChapter`). */
  const newPart = async (m: Pick<ManuscriptRow, "id" | "roles">) => {
    const asked = await askPart(m.roles);
    if (!asked) return;
    try {
      await ctx.call("manuscript.addChapter", { projectId, title: asked.title, manuscriptId: m.id, ...(m.roles.length > 1 ? { role: asked.role } : {}) });
    } catch (e) {
      ctx.notice(ctx.tError(e), { error: true, timeout: 8000 });
    }
  };

  const addCompanion = () =>
    askCompanion(async (v) => {
      try {
        await ctx.call("manuscripts.add", { projectId, ...v });
        return true;
      } catch (e) {
        ctx.notice(ctx.tError(e), { error: true, timeout: 8000 });
        return false;
      }
    });

  /**
   * A companion's menu (plugin, companionMenu): marked up to date once it has been brought up to date
   * (`manuscripts.anchor`). The plugin's "Open" opens the file in Obsidian or its application; a browser cannot, so it
   * is not offered here.
   */
  const companionMenu = (row: HTMLElement, s: Summary, m: ManuscriptRow) => {
    if (!m.outdated) return;
    row.oncontextmenu = (ev) =>
      new Menu()
        .addItem({ title: t("Mark it up to date"), icon: "check", run: () => void run("manuscripts.anchor", { projectId: s.id, manuscriptId: m.id }) })
        .showAtMouseEvent(ev);
  };

  /**
   * A patent application's state under its parts (plugin, application): its claims or views, the checks of its
   * form, and once filed, its amendments since. The plugin opens its checks and amendments in dialogs of their own
   * (views/patent.ts), which are not part of this page; the rows here say the numbers.
   */
  const application = (nav: HTMLElement, pt: PatentRow) => {
    if (pt.error) {
      createDiv(nav, { cls: "scholay-nav-note is-warning", text: pt.error });
      return;
    }
    if (pt.kind === "design") entry(nav, "image", t("Views"), String(pt.views), null);
    else {
      entry(nav, "scale", t("Claims"), pt.claims ? t("{count}, {independent} independent", { count: pt.claims, independent: pt.independent }) : "0", null);
      entry(nav, "hash", t("Reference numerals"), String(pt.numerals), null);
    }
    entry(nav, "list-checks", t("Checks of the form"), pt.problems.length ? t("{count} to look at", { count: pt.problems.length }) : t("in order"), null, {
      warn: !!pt.problems.length,
      title: pt.problems.map((x) => t(x.message, x.values)).join("\n"),
    });
    if (pt.filed) {
      const a = pt.amendments;
      entry(nav, "git-compare", t("Since filing"), !a ? "–" : a.changed ? ctx.tc(a.changed, "{count} change", "{count} changes") : t("unchanged"), null, {
        warn: !!a?.certain,
        title: a?.certain ? t("{count} amendments go beyond what was filed", { count: a.certain }) : t("Compared with {title}", { title: pt.filed.title }),
      });
    }
  };

  // ── Works: each purpose's latest output, the deliveries ─────────────

  const drawWorks = (nav: HTMLElement, s: Summary) => {
    section(nav, t("Works"));
    if (s.purposesError) entry(nav, "alert-triangle", t("The purposes cannot be read"), "", go("output"), { warn: true, title: s.purposesError });
    // Purposes: one card each, named by what it is for, its file types only as marks beside it (the Output page's cards).
    if (s.purposes.length) {
      const grid = createDiv(nav, "scholay-purposes");
      for (const pu of s.purposes) purposeCard(grid, pu);
    }
    const d = s.deliveries;
    const dn = d.count ? (d.last ? `${d.count} · ${when(d.last.at)}` : String(d.count)) : d.pendingReleases ? t("{count} to take in", { count: d.pendingReleases }) : t("none yet");
    entry(nav, "package", t("Deliveries"), dn, go("output"), { warn: !d.count && !!d.pendingReleases, ...(d.last ? { title: d.last.title } : {}) });
  };

  /** A purpose as a card: what it is for, how its latest build stands (the plugin's wording for the Project page). It opens the Output page. */
  const purposeCard = (grid: HTMLElement, pu: PurposeRow) => {
    const l = pu.latest;
    const card = createDiv(grid, { cls: ["scholay-purpose-card", l ? "" : "is-unbuilt"], attr: { tabindex: 0, role: "link" } });
    const h = createDiv(card, "scholay-purpose-card-head");
    setIcon(createSpan(h, "scholay-purpose-card-icon"), formatIcon(pu.formats));
    createSpan(h, { cls: "scholay-title", text: t(pu.name) });
    // A mark only where it adds something: a purpose called "PDF" needs no PDF mark beside it.
    for (const f of pu.formats) if (formatMark(f) !== t(pu.name)) createSpan(h, { cls: "scholay-format-mark", text: formatMark(f) });
    const status = createDiv(card, "scholay-purpose-card-status");
    const text = !l ? t("not built") : l.status === "failed" ? t("failed") : l.status === "running" ? "…" : l.olderThanText ? t("older than the text") : l.delivery ? t("delivered") : when(l.at);
    createSpan(status, { cls: ["scholay-meta", l && (l.olderThanText || l.status === "failed") ? "is-warning" : ""], text });
    if (l) card.title = t("Latest build: {when}", { when: new Date(l.at).toLocaleString(ctx.localeTag()) });
    if (pu.manuscript) createDiv(card, { cls: "scholay-meta", text: t("from {manuscript}", { manuscript: pu.manuscript }) });
    card.onclick = () => ctx.navigate("output");
    card.onkeydown = (ev) => {
      if (ev.key === "Enter") ctx.navigate("output");
    };
  };

  // ── Progress: the timeline ──────────────────────────────────────────

  const drawProgress = (nav: HTMLElement, s: Summary) => {
    section(nav, t("Progress"));
    if (s.next) {
      const n = s.next;
      const box = createEl(nav, "a", { cls: ["scholay-nav-next", n.days <= 7 ? "is-soon" : ""], href: "#" });
      createDiv(box, { cls: "scholay-nav-next-when", text: n.days === 0 ? t("Due today") : ctx.tc(n.days, "Due in {count} day", "Due in {count} days") });
      createDiv(box, { cls: "scholay-nav-next-title", text: n.title });
      createDiv(box, { cls: "scholay-nav-next-meta", text: [kindLabel(n.kind), n.due].join(" · ") });
      box.onclick = (ev) => {
        ev.preventDefault();
        ctx.navigate("progress", { occasion: n.id });
      };
    }
    // The timeline: what is past, faintly, and what is ahead; at most the last three past. Which occasions are past is
    // worked out here from today's date, as the plugin does; the engine gives the next thing due.
    const now = today();
    const past = s.occasions.filter((o) => (o.deadline ?? o.date) < now);
    // The next thing due is in the box above; the timeline lists the others.
    const ahead = s.occasions.filter((o) => (o.deadline ?? o.date) >= now && o.id !== s.next?.id);
    const shown = [...past.slice(-3), ...ahead.slice(0, 6)];
    for (const o of shown) {
      const isPast = past.includes(o);
      const number = o.todos.open ? t("{count} to do", { count: o.todos.open }) : o.cameBack ? t("{count} came back", { count: o.cameBack }) : o.delivered ? t("delivered") : "";
      entry(nav, isPast ? "circle-check" : "circle", `${o.date.slice(5)} ${o.title}`, number, go("progress", { occasion: o.id }), {
        warn: !isPast && !!o.todos.open,
        past: isPast,
        title: [kindLabel(o.kind), o.date, o.deadline ? t("due {date}", { date: o.deadline }) : ""].filter(Boolean).join(" · "),
      });
    }
    if (!s.occasions.length) createDiv(nav, { cls: "scholay-nav-note", text: t("No occasion yet"), attr: { title: t("No occasion yet: a meeting, a review, a submission or a filing.") } });
    if (s.occasions.length > shown.length + (s.next ? 1 : 0)) entry(nav, "calendar-clock", t("Whole timeline"), String(s.occasions.length), go("progress"));
    entry(nav, "message-square", t("Comments"), s.comments.open ? t("{count} not recorded", { count: s.comments.open }) : String(s.comments.total), go("comments"), { warn: !!s.comments.open });
    entry(nav, "plus", t("Add an occasion…"), "", () => void addOccasion(), { quiet: true });
  };

  /** Add an occasion, of a kind the project's genre has (`occasions.list` says which; `occasions.add` adds it). */
  const addOccasion = async () => {
    const occ = await ctx.call<{ kinds: string[] }>("occasions.list", { projectId }).catch(() => ({ kinds: ["other"] }));
    if (ctx.signal.aborted) return;
    await askOccasion(occ.kinds, async (v) => {
      try {
        await ctx.call("occasions.add", { projectId, ...v });
        return true;
      } catch (e) {
        ctx.notice(ctx.tError(e), { error: true, timeout: 8000 });
        return false;
      }
    });
  };

  // ── Where an empty project begins; what runs now ────────────────────

  const drawStart = (root: HTMLElement, s: Summary) => {
    const main = s.manuscripts.find((m) => m.role === "main");
    if (!main || main.parts.length) return;
    const start = createDiv(root, "scholay-nav-start");
    createDiv(start, { cls: "scholay-nav-start-title", text: t("Start writing") });
    createDiv(start, { text: t("Add the first chapter, or bring sources into this project from the library.") });
    const bar = createDiv(start, "scholay-toolbar");
    createEl(bar, "button", { text: t("New chapter") }).onclick = () => void newPart(main);
    createEl(bar, "button", { text: t("Open the library") }).onclick = () => ctx.navigate("library");
  };

  const drawTasks = (root: HTMLElement, s: Summary, tasks: Task[]) => {
    if (!tasks.length && !s.job) return;
    const box = createDiv(root, "scholay-nav-tasks");
    if (s.job) {
      const job = createDiv(box, "scholay-nav-task scholay-nav-job");
      setIcon(createSpan(job, "scholay-nav-job-icon"), "loader");
      createSpan(job, { text: t("A job is running in this project") });
    }
    for (const task of tasks) {
      const row = createDiv(box, "scholay-nav-task");
      const line = createDiv(row, "scholay-nav-task-line");
      createSpan(line, { text: t(task.kind === "ocr" ? /* i18n */ "Recognising text" : task.kind === "edition" ? /* i18n */ "Building an edition" : /* i18n */ "Reading a text layer") });
      createSpan(line, { cls: "scholay-meta", text: task.progress ? `${task.progress.done} / ${task.progress.total}` : task.state === "queued" ? t("waiting") : "…" });
      const stop = createEl(line, "a", { text: t("Stop"), href: "#" });
      stop.onclick = (ev) => {
        ev.preventDefault();
        void run("tasks.cancel", { id: task.id });
      };
      if (task.progress?.total) {
        const bar = createDiv(row, "scholay-nav-bar");
        createDiv(bar).style.width = `${Math.round((100 * task.progress.done) / task.progress.total)}%`;
      }
    }
  };

  // Read again when the engine says something the page shows changed (the plugin's events), a little after.
  let timer: ReturnType<typeof setTimeout> | null = null;
  ctx.signal.addEventListener("abort", () => timer && clearTimeout(timer));
  ctx.onEvent((e) => {
    if (!["projects/changed", "library/changed", "manuscript/changed", "outputs/changed", "project/changed", "tasks/changed", "sources/changed"].includes(e.type)) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void refresh(), 300);
  });
  await refresh();
}
