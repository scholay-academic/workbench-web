/**
 * What the frame gives a page when it mounts it (docs/pages.md). A page builds its DOM in the container, calls the
 * engine's operations through `call`, and shows what they return; it decides nothing itself.
 */
import type { EngineEvent } from "@scholay-workbench/protocol";
import type { Locale, MessageVars } from "../i18n/index.ts";

/** A project as `projects.list` gives it. */
export type ProjectRow = { id: string; name: string; root: string; state: string; hidden?: boolean; pinned?: boolean; kind?: string; links: number };

export type NoticeOptions = { timeout?: number; error?: boolean; action?: { text: string; run: () => void } };

export interface PageContext {
  /** Call an operation of the engine's catalogue by name. Rejects with an EngineCallError (its `code` is the engine's). */
  call<T = any>(method: string, params?: unknown): Promise<T>;
  /** Hear the engine's events while the page is mounted; the frame stops listening when it unmounts the page. */
  onEvent(listener: (event: EngineEvent) => void): void;
  /** Aborted when the page is unmounted: stop timers and ignore late answers. */
  signal: AbortSignal;

  /** The current project, or null before one is entered. */
  project: ProjectRow | null;
  /** The page's own parameters from the address (`#/source?asset=…` gives `{ asset: "…" }`). */
  params: Record<string, string>;
  /** Go to another page (its id), with its parameters; the current project stays. */
  navigate(page: string, params?: Record<string, string>): void;
  /** Enter a project (or leave it with null); the frame mounts the page again for it, or opens `page` in it. */
  setProject(projectId: string | null, page?: string): void;
  /** Change this page's parameters without mounting it again (what is shown moved, such as a page number). */
  replaceParams(params: Record<string, string>): void;

  t(text: string, vars?: MessageVars): string;
  tc(count: number, one: string, many: string, vars?: MessageVars): string;
  /** An engine error, translated. */
  tError(e: unknown): string;
  locale(): Locale;
  /** The BCP 47 tag for dates and numbers. */
  localeTag(): string;

  /** A notice over the page for a while (Obsidian's Notice). */
  notice(text: string, options?: NoticeOptions): void;
  /** Say what the page shows, for the window's title (a source's title, for instance). */
  setTitle(title: string): void;
}

/** What a page module states about itself. `title` is English, marked for the i18n check with an i18n comment. */
export type PageMeta = {
  id: string;
  title: string;
  /**
   * The page's name in the sidebar and the window's title, where the title alone would read as another's (English,
   * marked like `title`): the plugin lists the Projects page as "All projects", beside the current project's own page
   * "Project", and the Progress page as "Whole timeline", under the sidebar's Progress heading.
   */
  navTitle?: string;
  icon: string;
  /** Where the sidebar lists it: at the top, in one of the project's three groups, or not at all (reached from another page). */
  section: "top" | "contents" | "works" | "progress" | "none";
  /** Shown only inside a project. */
  needsProject: boolean;
};

/** A page module: src/pages/<id>.ts. `mount` may return a function the frame calls when it unmounts the page. */
export type PageModule = {
  meta: PageMeta;
  mount(container: HTMLElement, ctx: PageContext): void | (() => void) | Promise<void | (() => void)>;
};
