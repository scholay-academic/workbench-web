/**
 * A browser's document for unit tests of pages, from happy-dom: a page builds its DOM in it as in a browser.
 * Import this before a page. `fakeContext` stands for the frame: its `call` answers from the test, and records what
 * the page asked. It is for units only; each page is also checked against a real engine (scripts/check-citations.mjs).
 */
import { Window } from "happy-dom";
import type { PageContext } from "../../src/shell/context.ts";
import { localeTag, locale, setLanguage, t, tc, tError } from "../../src/i18n/index.ts";

const window = new Window({ url: "http://127.0.0.1/" });
const g = globalThis as any;
for (const name of ["document", "HTMLElement", "HTMLInputElement", "HTMLSelectElement", "HTMLDialogElement", "Node", "Event", "MouseEvent", "KeyboardEvent", "FocusEvent", "SVGElement", "history", "location", "getComputedStyle", "innerWidth", "innerHeight", "MutationObserver", "ResizeObserver", "IntersectionObserver", "requestAnimationFrame", "cancelAnimationFrame", "sessionStorage", "Range", "Text", "Element", "DOMRect"])
  if (!(name in g) || name === "Event") Object.defineProperty(g, name, { value: (window as any)[name], configurable: true, writable: true });
g.window = window;
setLanguage("en");

export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
/** Let the page's awaits settle. */
export async function settle() {
  for (let i = 0; i < 5; i++) await tick();
}

export type Call = { method: string; params: any };

export function fakeContext(answer: (method: string, params: any) => unknown, o: { params?: Record<string, string> } = {}) {
  const calls: Call[] = [];
  const replaced: Record<string, string>[] = [];
  const notices: string[] = [];
  const controller = new AbortController();
  const ctx: PageContext = {
    call: async (method: string, params?: unknown) => {
      calls.push({ method, params });
      return (await answer(method, params)) as any;
    },
    onEvent: () => undefined,
    signal: controller.signal,
    project: { id: "p1", name: "One", root: "/x", state: "ready", links: 0 },
    params: o.params ?? {},
    navigate: () => undefined,
    setProject: () => undefined,
    replaceParams: (p) => void replaced.push(p),
    t,
    tc,
    tError,
    locale,
    localeTag,
    notice: (text) => void notices.push(text),
    setTitle: () => undefined,
  } as PageContext;
  return { ctx, calls, replaced, notices, leave: () => controller.abort() };
}

export const click = (el: Element | null | undefined) => {
  if (!el) throw new Error("nothing to click");
  el.dispatchEvent(new (globalThis as any).MouseEvent("click", { bubbles: true, detail: 1, clientX: 10, clientY: 10 }));
};
export const key = (el: Element, k: string) => el.dispatchEvent(new (globalThis as any).KeyboardEvent("keydown", { key: k, bubbles: true }));
export const $$ = (sel: string, root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>(sel)];
