/**
 * Projects (plugin, views/projects.ts, renderCards): every project as a card, the way into one. A card shows the
 * project's kind, its name, its manuscript's title where that differs, and four numbers (`projects.cards`); its menu
 * says what kind of work it is (`projects.setKind`) and hides it from the list or shows it again (`projects.hide`).
 * "New" asks for a name and a genre and makes the project (`projects.create`), then enters it.
 *
 * Laid out as cards, as the plugin's page is; here they stand in a grid across the main area rather than one under
 * another in a sidebar.
 */
import type { PageContext, PageMeta } from "../shell/context.ts";
import { emptyState, loading, page, pageNotice } from "../ui/components.ts";
import { createDiv, createEl, createSpan } from "../ui/dom.ts";
import { setIcon } from "../ui/icons.ts";
import { Menu } from "../ui/menu.ts";
import { askNewProject, kindOf, kinds, when, type Card } from "./project-shared.ts";

export const meta: PageMeta = { id: "projects", title: /* i18n */ "Projects", navTitle: /* i18n */ "All projects", icon: "folders", section: "top", needsProject: false };

/**
 * A new project: its name, genre and kind asked, made through `projects.create` and entered. No folder is named:
 * the engine makes it in its projects folder, under the name it gives a project's folder, as the plugin does in the
 * Workbench vault (whose Projects folder is that folder).
 */
export async function newProject(ctx: PageContext) {
  const asked = await askNewProject();
  if (!asked) return;
  try {
    const p = await ctx.call<{ id: string }>("projects.create", { name: asked.name, genre: asked.genre, ...(asked.kind ? { kind: asked.kind } : {}) });
    ctx.setProject(p.id, "project");
  } catch (e) {
    ctx.notice(ctx.tError(e), { error: true });
  }
}

export async function mount(container: HTMLElement, ctx: PageContext) {
  // The heading is the sidebar's name, so that in Chinese and Japanese it does not read as the Project page's.
  const p = page(container, meta.icon, ctx.t(meta.navTitle ?? meta.title));
  p.root.classList.add("scholay-projects-main");
  const create = createEl(p.actions, "button", { cls: "scholay-projects-new" });
  setIcon(createSpan(create), "plus");
  createSpan(create, { text: ctx.t("New") });
  create.onclick = () => void newProject(ctx);

  const wait = loading(p.body);
  let turn = 0;
  const draw = async () => {
    const mine = ++turn;
    let cards: Card[];
    try {
      cards = await ctx.call<Card[]>("projects.cards");
    } catch (e) {
      if (ctx.signal.aborted || mine !== turn) return;
      wait.remove();
      p.body.replaceChildren();
      pageNotice(p.body, ctx.tError(e), { tone: "error" });
      return;
    }
    if (ctx.signal.aborted || mine !== turn) return;
    // Built apart and put in place in one step, so the page is never seen half built.
    const next = createDiv(null);
    if (!cards.length)
      emptyState(next, { icon: "folders", title: ctx.t("No projects yet."), actions: [{ text: ctx.t("New project…"), run: () => void newProject(ctx), cta: true }] });
    else {
      const grid = createDiv(next, "scholay-cards");
      // The plugin's order: the projects shown first, the hidden ones after them, each by name.
      const order = (c: Card) => (c.hidden ? 1 : 0);
      for (const c of [...cards].sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name))) card(grid, c, ctx);
    }
    p.body.replaceChildren(...Array.from(next.childNodes));
  };

  let timer: ReturnType<typeof setTimeout> | null = null;
  ctx.signal.addEventListener("abort", () => timer && clearTimeout(timer));
  ctx.onEvent((e) => {
    if (!["projects/changed", "project/changed", "manuscript/changed", "library/changed"].includes(e.type)) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void draw(), 300);
  });
  await draw();
}

/** One project's card (plugin, ProjectsView.card). */
function card(root: HTMLElement, p: Card, ctx: PageContext) {
  const t = ctx.t;
  const enterable = p.state !== "archive";
  const el = createDiv(root, {
    cls: ["scholay-project-card", p.hidden ? "is-removed" : "", enterable ? "is-clickable" : "", p.id === ctx.project?.id ? "is-current" : ""],
  });
  const kind = kindOf(p);
  setIcon(createDiv(el, { cls: "scholay-project-kind", attr: { "aria-label": t(kind.label), title: t(kind.label) } }), p.state === "archive" ? "archive" : kind.icon);
  const body = createDiv(el, "scholay-project-body");
  const top = createDiv(body, "scholay-project-top");
  createDiv(top, { cls: "scholay-project-name", text: p.name });
  if (p.hidden) createSpan(top, { cls: "scholay-project-chip is-muted", text: t("Hidden") });
  const more = createEl(top, "button", { cls: "clickable-icon scholay-project-more", attr: { "aria-label": t("More"), title: t("More") } });
  setIcon(more, "more-horizontal");
  more.onclick = (ev) => menu(p, ctx).showAtMouseEvent(ev);
  el.oncontextmenu = (ev) => menu(p, ctx).showAtMouseEvent(ev);
  // The manuscript's title says something only when it is not the project's name.
  if (p.title && p.title.trim() !== p.name.trim()) createDiv(body, { cls: "scholay-project-title", text: p.title });

  if (p.state === "archive") {
    createDiv(body, { cls: "scholay-project-note", text: t("Earlier folder, kept as an archive") });
    return;
  }

  const facts = createDiv(body, "scholay-project-facts");
  const fact = (icon: string, label: string, value: string | null, unit?: string, zero = false) => {
    const f = createSpan(facts, { cls: ["scholay-project-fact", zero || value === null ? "is-zero" : ""], attr: { "aria-label": label, title: label } });
    setIcon(createSpan(f, "scholay-project-fact-icon"), icon);
    createSpan(f, { cls: "scholay-project-fact-value", text: value ?? "–" });
    if (unit) createSpan(f, { text: unit });
  };
  fact("clock", t("Last version"), p.lastChangedAt ? when(p.lastChangedAt) : null);
  fact("quote", t("Works cited"), p.cited === null ? null : String(p.cited), t("works cited"), p.cited === 0);
  fact("database", t("Data files"), p.datasets === null ? null : String(p.datasets), t("data"), p.datasets === 0);
  fact("history", t("Versions of the manuscript"), p.versions === null ? null : String(p.versions), p.versions === 1 ? t("version") : t("versions"), p.versions === 0);
  if (p.proposals) {
    const f = createSpan(facts, { cls: "scholay-project-fact is-warning", attr: { "aria-label": t("Proposals that can still be applied"), title: t("Proposals that can still be applied") } });
    setIcon(createSpan(f, "scholay-project-fact-icon"), "git-pull-request");
    createSpan(f, { cls: "scholay-project-fact-value", text: String(p.proposals) });
    createSpan(f, { text: t("open") });
  }

  el.tabIndex = 0;
  el.setAttribute("role", "link");
  el.onclick = () => ctx.setProject(p.id, "project");
  el.onkeydown = (ev) => {
    if (ev.key === "Enter" && ev.target === el) ctx.setProject(p.id, "project");
  };
}

/** What can be done with a project from its card (plugin, ProjectsView.menu): say what kind of work it is, hide or show it. */
function menu(p: Card, ctx: PageContext) {
  const t = ctx.t;
  const m = new Menu();
  const run = (method: string, params: unknown) => void ctx.call(method, params).catch((e) => ctx.notice(ctx.tError(e), { error: true }));
  // A patent stays a patent (writing model, 7.2): its kind is not chosen here.
  if (p.genre !== "patent")
    for (const k of kinds)
      m.addItem({ title: t(k.label), icon: k.icon, checked: (p.kind ?? "paper") === k.kind, section: "kind", run: () => run("projects.setKind", { projectId: p.id, kind: k.kind }) });
  m.addItem({
    title: p.hidden ? t("Show in the list") : t("Hide from the list"),
    icon: p.hidden ? "eye" : "eye-off",
    section: "list",
    run: () => run("projects.hide", { projectId: p.id, hidden: !p.hidden }),
  });
  return m;
}
