/**
 * The app frame: what Obsidian gives the plugin, built here. A left sidebar (the plugin's Project page: the current
 * project with its switcher, then the entry points in the plugin's groups), a main area holding one page at a time,
 * the connection said above it, and notices. The frame holds no rule: the projects come from `projects.list`, and
 * which page is shown is the address after `#`.
 */
import type { EngineEvent } from "@scholay-workbench/protocol";
import type { Engine, EngineState } from "../client/engine.ts";
import { languagePreference, languagePreferences, locale, localeTag, setLanguage, t, tc, tError, type LanguagePreference } from "../i18n/index.ts";
import { pageById, pages } from "../pages/index.ts";
import { button, emptyState, iconButton, notice } from "../ui/components.ts";
import { createDiv, createEl, createSpan, empty } from "../ui/dom.ts";
import { setIcon } from "../ui/icons.ts";
import type { PageContext, PageMeta, ProjectRow } from "./context.ts";
import { formatRoute, parseRoute, type Route } from "./route.ts";
import { WaitingMark } from "./waiting.ts";

const projectKey = "scholay.project";
const sectionTitles: Record<string, string> = { contents: /* i18n */ "Contents", works: /* i18n */ "Works", progress: /* i18n */ "Progress" };
/** Each language named in itself, as a language menu does. */
const languageNames: Record<LanguagePreference, string> = { system: "", en: "English", zh: "中文", ja: "日本語" };

function remembered(): string | null {
  try {
    return localStorage.getItem(projectKey);
  } catch {
    return null;
  }
}
function remember(id: string | null) {
  try {
    if (id) localStorage.setItem(projectKey, id);
    else localStorage.removeItem(projectKey);
  } catch {
    // A webview may refuse storage.
  }
}

export class Frame {
  private root: HTMLElement;
  private side!: HTMLElement;
  private main!: HTMLElement;
  private banner!: HTMLElement;
  private projects: ProjectRow[] = [];
  private switcherOpen = false;
  private route: Route;
  private unmount: (() => void) | null = null;
  /** The project the page shown was mounted with (null without one). */
  private mountedProject: string | null = null;
  private controller: AbortController | null = null;
  private pageListeners = new Set<(e: EngineEvent) => void>();
  private waiting: WaitingMark;

  constructor(
    private readonly container: HTMLElement,
    private readonly engine: Engine,
  ) {
    this.root = createDiv(container, "scholay-app");
    this.waiting = new WaitingMark(engine);
    this.route = parseRoute(location.hash);
    if (!this.route.project) this.route.project = remembered();
    window.addEventListener("hashchange", () => {
      const next = parseRoute(location.hash);
      if (formatRoute(next) === formatRoute(this.route)) return;
      this.route = next;
      remember(next.project);
      this.drawSide();
      this.mountPage();
    });
    engine.onState((s) => this.onState(s));
    engine.onOpen(() => void this.connected());
    engine.onEvent((e) => this.onEvent(e));
    this.draw();
  }

  /** Draw the whole frame again (after the language changed). */
  private draw() {
    empty(this.root);
    this.side = createEl(this.root, "nav", { cls: "scholay-app-side", attr: { "aria-label": t("Project") } });
    const mainWrap = createEl(this.root, "main", "scholay-app-main");
    this.banner = createDiv(mainWrap);
    this.main = createDiv(mainWrap, { cls: "scholay-app-page" });
    this.main.style.display = "contents";
    this.onState(this.engine.state);
  }

  private get current(): ProjectRow | null {
    return this.projects.find((p) => p.id === this.route.project) ?? null;
  }

  private go(r: Route) {
    remember(r.project);
    location.hash = formatRoute(r);
  }

  private async connected() {
    await this.loadProjects();
    this.drawSide();
    this.mountPage();
  }

  private async loadProjects() {
    try {
      this.projects = await this.engine.call<ProjectRow[]>("projects.list");
    } catch (e) {
      notice(tError(e), { error: true });
    }
    // A project that is no longer known is left.
    if (this.route.project && !this.projects.some((p) => p.id === this.route.project)) {
      this.route = { ...this.route, project: null };
      remember(null);
      history.replaceState(null, "", formatRoute(this.route));
    }
  }

  private onEvent(e: EngineEvent) {
    if (e.type === "engine/notice") notice(t(e.message), { timeout: 10_000 });
    else if (e.type === "engine/connected") notice(t("Another program connected to Scholay's engine: {name}.", { name: e.name }), { timeout: 10_000 });
    else if (e.type === "projects/changed")
      void this.loadProjects().then(() => {
        this.drawSide();
        // Mounted again when its project is gone, or has just become known (a project made and entered at once).
        if ((this.current?.id ?? null) !== this.mountedProject && pageById(this.route.page)?.meta.needsProject) this.mountPage();
      });
    for (const l of this.pageListeners) {
      try {
        l(e);
      } catch (err) {
        console.error(err);
      }
    }
  }

  private onState(s: EngineState) {
    empty(this.banner);
    this.banner.className = "";
    if (s === "needs-token") return this.tokenForm();
    // The connection opened while the token form was shown: the person gave a token (the form drew the frame
    // already), or a host's fresh token was given behind the form, which must then give way to the frame.
    if (s === "open" && this.root.querySelector(".scholay-token")) return this.draw();
    if (!this.side.isConnected || !this.root.contains(this.main)) return;
    if (s === "down" || (s === "connecting" && this.unmount)) {
      this.banner.className = `scholay-connection${s === "down" ? " is-down" : ""}`;
      setIcon(createSpan(this.banner), s === "down" ? "unplug" : "refresh-cw");
      createSpan(this.banner, { text: s === "down" ? t("Scholay's engine cannot be reached") : t("Connecting…") });
      if (s === "down") button(this.banner, t("Connect again"), () => this.engine.retryNow());
    }
  }

  /** The form a person gives the served door's token in, when the page has none or the door refused it. */
  private tokenForm() {
    this.unmountPage();
    empty(this.root);
    const box = createEl(this.root, "form", "scholay-token");
    createEl(box, "h1", { text: "Scholay Workbench" });
    createEl(box, "p", { text: t("Give the session token from serve.json in Scholay's data folder.") });
    if (this.engine.lastError) createEl(box, "p", { cls: "scholay-error", text: t("That is not the session token."), attr: { role: "alert" } });
    const input = createEl(box, "input", { type: "password", attr: { autocomplete: "off", required: true, autofocus: true, "aria-label": t("Give the session token") } });
    createEl(box, "button", { type: "submit", cls: "mod-cta", text: t("Open") });
    box.onsubmit = (ev) => {
      ev.preventDefault();
      if (!input.value.trim()) return;
      this.draw();
      this.engine.giveToken(input.value);
    };
    input.focus();
  }

  private drawSide() {
    const side = this.side;
    empty(side);
    const cur = this.current;
    const head = createEl(side, "button", { cls: ["scholay-nav-head", this.switcherOpen ? "is-open" : ""], attr: { "aria-expanded": String(this.switcherOpen), "aria-label": t("Switch project") } });
    setIcon(createSpan(head, { cls: ["scholay-nav-kind", cur ? "" : "is-empty"] }), cur ? "folder" : "folders");
    const names = createSpan(head, "scholay-nav-names");
    createSpan(names, { cls: "scholay-nav-name", text: cur ? cur.name : t("All projects") });
    createSpan(names, { cls: "scholay-nav-sub", text: cur ? cur.root : tc(this.projects.length, "{count} project", "{count} projects") });
    setIcon(createSpan(head, "scholay-nav-switch"), "chevrons-up-down");
    head.onclick = () => {
      this.switcherOpen = !this.switcherOpen;
      this.drawSide();
    };
    if (this.switcherOpen) {
      const list = createDiv(side, "scholay-nav-switcher");
      for (const p of this.projects.filter((x) => !x.hidden)) {
        const b = createEl(list, "button", { cls: ["scholay-switcher-row", p.id === cur?.id ? "is-current" : ""] });
        setIcon(createSpan(b, "scholay-nav-icon"), "folder");
        createSpan(b, { cls: "scholay-nav-label", text: p.name });
        b.onclick = () => this.enter(p.id);
      }
      createDiv(list, "scholay-nav-rule");
      const all = createEl(list, "button", { cls: "scholay-switcher-row" });
      setIcon(createSpan(all, "scholay-nav-icon"), "layout-grid");
      createSpan(all, { cls: "scholay-nav-label", text: t("All projects") });
      all.onclick = () => {
        this.switcherOpen = false;
        this.go({ page: "projects", project: this.route.project, params: {} });
        this.drawSide();
      };
    }

    const nav = createDiv(side, "scholay-project-nav");
    const entry = (m: PageMeta) => {
      const a = createEl(nav, "a", { cls: ["scholay-nav-entry", m.id === this.route.page ? "is-active" : ""], href: formatRoute({ page: m.id, project: this.route.project, params: {} }) });
      if (m.id === this.route.page) a.setAttribute("aria-current", "page");
      setIcon(createSpan(a, "scholay-nav-icon"), m.icon);
      createSpan(a, { cls: "scholay-nav-label", text: t(m.navTitle ?? m.title) });
      a.onclick = () => this.root.classList.remove("is-side-open");
    };
    for (const m of pages.map((p) => p.meta).filter((m) => m.section === "top" && (!m.needsProject || cur))) entry(m);
    if (cur)
      for (const section of ["contents", "works", "progress"] as const) {
        createDiv(nav, { cls: "scholay-nav-section", text: t(sectionTitles[section]) });
        for (const m of pages.map((p) => p.meta).filter((m) => m.section === section)) entry(m);
      }

    const foot = createDiv(side, "scholay-app-side-foot");
    this.waiting.mount(foot);
    const label = createEl(foot, "label");
    createSpan(label, { text: t("Language") });
    const select = createEl(label, "select");
    for (const l of languagePreferences) {
      const o = createEl(select, "option", { text: l === "system" ? t("As the browser") : languageNames[l], value: l });
      if (l === languagePreference()) o.selected = true;
    }
    select.onchange = () => {
      setLanguage(select.value as LanguagePreference);
      this.draw();
      this.drawSide();
      this.mountPage();
    };
    if (this.engine.info?.version) createSpan(foot, { text: `${t("Engine")} ${String(this.engine.info.version)}` });
  }

  private enter(id: string | null, to?: string) {
    this.switcherOpen = false;
    if (to) return this.go({ page: to, project: id, params: {} });
    const page = pageById(this.route.page);
    // A page that shows one thing of the project left (a source, a change) does not follow into another.
    const keep = page && page.meta.section !== "none";
    this.go({ page: keep ? this.route.page : "projects", project: id, params: keep ? this.route.params : {} });
  }

  private unmountPage() {
    this.controller?.abort();
    this.controller = null;
    try {
      this.unmount?.();
    } catch (e) {
      console.error(e);
    }
    this.unmount = null;
    this.pageListeners.clear();
  }

  private mountPage() {
    this.unmountPage();
    if (!this.main.isConnected) return;
    empty(this.main);
    if (this.engine.state !== "open") return;
    const route = this.route;
    const mod = pageById(route.page) ?? pageById("projects")!;
    const cur = this.current;
    this.mountedProject = cur?.id ?? null;
    const controller = new AbortController();
    this.controller = controller;
    const listeners = this.pageListeners;
    const container = this.main;
    document.title = `${t(mod.meta.navTitle ?? mod.meta.title)} · Scholay Workbench`;

    // The page's head gets the sidebar's button where the sidebar is a drawer.
    const observer = new MutationObserver(() => {
      const actions = container.querySelector(".scholay-page-head");
      if (actions && !actions.querySelector(".scholay-app-menu")) {
        const b = iconButton(actions as HTMLElement, "menu", t("Project"), () => this.root.classList.toggle("is-side-open"));
        b.classList.add("scholay-app-menu");
        actions.prepend(b);
      }
    });
    observer.observe(container, { childList: true, subtree: true });
    controller.signal.addEventListener("abort", () => observer.disconnect());

    if (mod.meta.needsProject && !cur) {
      const wrap = createDiv(container, "scholay-page");
      createDiv(wrap, "scholay-page-head");
      emptyState(createDiv(wrap, "scholay-page-body"), {
        icon: "folders",
        title: t("Enter a project first"),
        actions: [{ text: t("All projects"), run: () => this.go({ page: "projects", project: null, params: {} }), cta: true }],
      });
      return;
    }

    const ctx: PageContext = {
      call: (method, params) => this.engine.call(method, params),
      onEvent: (l) => {
        if (!controller.signal.aborted) listeners.add(l);
      },
      signal: controller.signal,
      project: cur,
      params: { ...route.params },
      navigate: (page, params = {}) => this.go({ page, project: this.route.project, params }),
      setProject: (id, page) => this.enter(id, page),
      replaceParams: (params) => {
        this.route = { ...this.route, params: { ...params } };
        history.replaceState(null, "", formatRoute(this.route));
      },
      t,
      tc,
      tError,
      locale,
      localeTag,
      notice: (text, o) => void notice(text, o),
      setTitle: (title) => {
        if (!controller.signal.aborted) document.title = `${title} · Scholay Workbench`;
      },
    };
    const fail = (e: unknown) => {
      console.error(e);
      if (!controller.signal.aborted) notice(tError(e), { error: true });
    };
    try {
      const r = mod.mount(container, ctx);
      if (r instanceof Promise)
        r.then((cleanup) => {
          if (typeof cleanup !== "function") return;
          if (controller.signal.aborted) cleanup();
          else this.unmount = cleanup;
        }, fail);
      else if (typeof r === "function") this.unmount = r;
    } catch (e) {
      fail(e);
    }
  }
}
