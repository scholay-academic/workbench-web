/**
 * Building DOM the way the plugin's views do, without Obsidian: `createEl(parent, "div", { cls, text, attr })`
 * stands for Obsidian's `parent.createEl("div", { cls, text, attr })`. A page written with these reads like the
 * plugin's view it rebuilds, so it can be shared back (ROADMAP, O5) by swapping these helpers for Obsidian's.
 */
export type ElInfo = {
  cls?: string | string[];
  text?: string;
  attr?: Record<string, string | number | boolean | null | undefined>;
  title?: string;
  href?: string;
  type?: string;
  value?: string;
  placeholder?: string;
  /** Insert as the parent's first child rather than its last. */
  prepend?: boolean;
};

export function createEl<K extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement | DocumentFragment | null,
  tag: K,
  info: ElInfo | string = {},
): HTMLElementTagNameMap[K] {
  const o: ElInfo = typeof info === "string" ? { cls: info } : info;
  const el = document.createElement(tag);
  if (o.cls) addClass(el, ...(Array.isArray(o.cls) ? o.cls : o.cls.split(/\s+/)));
  if (o.text !== undefined) el.textContent = o.text;
  if (o.title !== undefined) el.title = o.title;
  if (o.href !== undefined) el.setAttribute("href", o.href);
  if (o.type !== undefined) el.setAttribute("type", o.type);
  if (o.placeholder !== undefined) el.setAttribute("placeholder", o.placeholder);
  if (o.value !== undefined) (el as unknown as { value: string }).value = o.value;
  if (o.attr)
    for (const [k, v] of Object.entries(o.attr)) {
      if (v === null || v === undefined || v === false) continue;
      el.setAttribute(k, v === true ? "" : String(v));
    }
  if (parent) {
    if (o.prepend) parent.insertBefore(el, parent.firstChild);
    else parent.appendChild(el);
  }
  return el;
}

export const createDiv = (parent: HTMLElement | DocumentFragment | null, info: ElInfo | string = {}) => createEl(parent, "div", info);
export const createSpan = (parent: HTMLElement | DocumentFragment | null, info: ElInfo | string = {}) => createEl(parent, "span", info);

export function addClass(el: Element, ...names: string[]) {
  for (const n of names) if (n) el.classList.add(n);
}

export function toggleClass(el: Element, name: string, on: boolean) {
  el.classList.toggle(name, on);
}

/** Remove every child. */
export function empty(el: Element) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

export function setText(el: Element, text: string) {
  el.textContent = text;
}
