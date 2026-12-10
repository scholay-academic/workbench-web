/**
 * The base components of a page, with the plugin's classes (plugin.css) where the plugin has them: a page and its
 * head, a list of rows, cards, a gallery, columns, notices in the page and over it, dialogs and empty states.
 * Each builds DOM and returns the element to fill; none calls the engine or decides anything.
 */
import { t } from "../i18n/index.ts";
import { createDiv, createEl, createSpan, type ElInfo } from "./dom.ts";
import { setIcon } from "./icons.ts";

/** A page in the main area: the plugin's `.scholay-page`, its head and its scrolling body. */
export function page(container: HTMLElement, icon: string, title: string) {
  const root = createDiv(container, "scholay-page");
  const actions = pageHead(root, icon, title);
  const body = createDiv(root, "scholay-page-body");
  return { root, head: root.firstElementChild as HTMLElement, actions, body };
}

/**
 * The header every page of the main area shares (plugin, views/page-head.ts): its icon, its title, and on the
 * right what belongs to this page only. Returns the element the page's own controls go in.
 */
export function pageHead(root: HTMLElement, icon: string, title: string) {
  const head = createDiv(root, "scholay-page-head");
  setIcon(createSpan(head, "scholay-page-head-icon"), icon);
  createSpan(head, { cls: "scholay-page-head-title", text: title });
  createDiv(head, "scholay-page-head-gap");
  return createDiv(head, "scholay-page-head-actions");
}

/** A two- or three-way switch for a page's header: the chosen one marked, each a real button (plugin's `segmented`). */
export function segmented<T extends string>(root: HTMLElement, label: string, options: { value: T; text: string }[], chosen: T, pick: (value: T) => void) {
  const group = createDiv(root, { cls: "scholay-segmented", attr: { role: "group", "aria-label": label } });
  for (const o of options) {
    const b = createEl(group, "button", { text: o.text, cls: o.value === chosen ? "is-on" : "" });
    b.setAttribute("aria-pressed", String(o.value === chosen));
    b.onclick = () => pick(o.value);
  }
  return group;
}

/** A button. `cta` for the one action a place leads to, `warning` for one that cannot be taken back. */
export function button(parent: HTMLElement, text: string, act: (ev: MouseEvent) => void, o: { cta?: boolean; warning?: boolean; icon?: string; cls?: string } = {}) {
  const b = createEl(parent, "button", { cls: [o.cta ? "mod-cta" : "", o.warning ? "mod-warning" : "", o.cls ?? ""].filter(Boolean) });
  if (o.icon) setIcon(createSpan(b), o.icon);
  createSpan(b, { text });
  b.onclick = act;
  return b;
}

/** An icon alone as a button; its label is said to a screen reader and on hover. */
export function iconButton(parent: HTMLElement, icon: string, label: string, act: (ev: MouseEvent) => void) {
  const b = createEl(parent, "button", { cls: "clickable-icon", attr: { "aria-label": label, title: label } });
  setIcon(b, icon);
  b.onclick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    act(ev);
  };
  return b;
}

/** A list: rows under one another, each a title and a line of facts (plugin's `.scholay-list`). */
export function list(parent: HTMLElement) {
  return createDiv(parent, "scholay-list");
}

export function row(parent: HTMLElement, o: { title: string; meta?: string; onClick?: () => void; cls?: string }) {
  const r = createDiv(parent, { cls: ["scholay-row", o.cls ?? ""] });
  const body = createDiv(r, { cls: ["scholay-row-body", o.onClick ? "is-clickable" : ""] });
  createDiv(body, { cls: "scholay-title", text: o.title });
  if (o.meta) createDiv(body, { cls: "scholay-meta", text: o.meta });
  if (o.onClick) {
    body.tabIndex = 0;
    body.onclick = o.onClick;
    body.onkeydown = (ev) => {
      if (ev.key === "Enter") o.onClick!();
    };
  }
  return { row: r, body };
}

/** Cards: a grid of framed boxes. `min` is the narrowest a card may be (default 15em). */
export function cards(parent: HTMLElement, min?: string) {
  const grid = createDiv(parent, "scholay-cards");
  if (min) grid.style.setProperty("--scholay-card-min", min);
  return grid;
}

export function card(parent: HTMLElement, o: { title: string; icon?: string; onClick?: () => void; current?: boolean }) {
  const c = createDiv(parent, { cls: ["scholay-card", o.onClick ? "is-clickable" : "", o.current ? "is-current" : ""] });
  const head = createDiv(c, "scholay-card-head");
  if (o.icon) setIcon(createSpan(head, "scholay-card-icon"), o.icon);
  createSpan(head, { cls: "scholay-title", text: o.title });
  if (o.onClick) {
    c.tabIndex = 0;
    c.onclick = o.onClick;
    c.onkeydown = (ev) => {
      if (ev.key === "Enter" && ev.target === c) o.onClick!();
    };
  }
  return { card: c, head, line: (text: string, cls = "scholay-meta") => createDiv(c, { cls, text }), foot: () => createDiv(c, "scholay-card-foot") };
}

/** A gallery: tiles led by a picture. `ratio` is the picture's shape (default 3 / 4, a page). */
export function gallery(parent: HTMLElement, o: { min?: string; ratio?: string } = {}) {
  const g = createDiv(parent, "scholay-gallery");
  if (o.min) g.style.setProperty("--scholay-tile-min", o.min);
  if (o.ratio) g.style.setProperty("--scholay-tile-ratio", o.ratio);
  return g;
}

export function tile(parent: HTMLElement, o: { caption: string; src?: string; alt?: string; onClick?: () => void }) {
  const tl = createDiv(parent, "scholay-tile");
  const pic = createDiv(tl, "scholay-tile-picture");
  if (o.src) createEl(pic, "img", { attr: { src: o.src, alt: o.alt ?? o.caption, loading: "lazy" } });
  else setIcon(pic, "file");
  createDiv(tl, { cls: "scholay-tile-caption", text: o.caption });
  if (o.onClick) {
    tl.tabIndex = 0;
    tl.onclick = o.onClick;
  }
  return tl;
}

/** Columns side by side (`count`, default 2), one under the other where the window is narrow. */
export function split(parent: HTMLElement, count = 2) {
  const s = createDiv(parent, "scholay-split");
  s.style.setProperty("--scholay-split", String(count));
  return Array.from({ length: count }, () => createDiv(s));
}

/** A row of things that wraps; `column` stacks them. */
export function flex(parent: HTMLElement, o: { column?: boolean } & ElInfo = {}) {
  const { column, ...info } = o;
  const f = createDiv(parent, info);
  f.classList.add("scholay-flex");
  if (column) f.classList.add("is-column");
  return f;
}

/** A notice inside the page (plugin's `.scholay-notice`): an icon, a sentence, and at most one action. */
export function pageNotice(parent: HTMLElement, text: string, o: { icon?: string; tone?: "warning" | "error"; action?: { text: string; run: () => void } } = {}) {
  const n = createDiv(parent, { cls: ["scholay-notice", o.tone ? `is-${o.tone}` : ""], attr: { role: o.tone ? "alert" : "status" } });
  setIcon(createSpan(n), o.icon ?? (o.tone ? "alert-triangle" : "info"));
  createSpan(n, { text });
  if (o.action) {
    const b = createEl(n, "button", { text: o.action.text });
    b.onclick = o.action.run;
  }
  return n;
}

/** What is not there yet, and where to begin. */
export function emptyState(parent: HTMLElement, o: { title: string; text?: string; icon?: string; actions?: { text: string; run: () => void; cta?: boolean }[] }) {
  const e = createDiv(parent, "scholay-empty-state");
  if (o.icon) setIcon(createDiv(e, "scholay-empty-state-icon"), o.icon);
  createDiv(e, { cls: "scholay-empty-state-title", text: o.title });
  if (o.text) createDiv(e, { text: o.text });
  if (o.actions?.length) {
    const bar = createDiv(e, "scholay-empty-state-actions");
    for (const a of o.actions) button(bar, a.text, a.run, { cta: a.cta });
  }
  return e;
}

/** A quiet line while something is read. */
export function loading(parent: HTMLElement) {
  return createDiv(parent, { cls: "scholay-loading", text: "…", attr: { "aria-busy": "true" } });
}

let notices: HTMLElement | null = null;

/**
 * A notice over the page for a while, as Obsidian's `new Notice(text, ms)`; clicking it closes it. An action
 * (such as Undo) is a link in it. Returns a function that closes it.
 */
export function notice(text: string, o: { timeout?: number; error?: boolean; action?: { text: string; run: () => void } } = {}) {
  if (!notices || !notices.isConnected) notices = createDiv(document.body, { cls: "notice-container", attr: { "aria-live": "polite" } });
  const n = createDiv(notices, { cls: ["notice", o.error ? "is-error" : ""] });
  createSpan(n, { text });
  const close = () => n.remove();
  if (o.action) {
    const a = createEl(n, "a", { text: o.action.text, href: "#" });
    a.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      close();
      o.action!.run();
    };
  }
  n.onclick = close;
  const timeout = o.timeout ?? 5000;
  if (timeout > 0) setTimeout(close, timeout);
  return close;
}

let dialogs = 0;

/**
 * A dialog, as Obsidian's Modal: a title, a content element to fill, and a row of buttons. It resolves with what
 * `done` was given, or `dismissed` when the person closes it otherwise (Escape, the close button).
 */
export function dialog<T>(o: {
  title: string;
  wide?: boolean;
  /** The title is said to a screen reader but not shown (a picker shows only its field, as Obsidian's SuggestModal). */
  hideTitle?: boolean;
  dismissed: T;
  build: (content: HTMLElement, buttons: HTMLElement, done: (value: T) => void) => void;
}): Promise<T> {
  return new Promise((resolve) => {
    const d = createEl(document.body, "dialog", { cls: ["modal", o.wide ? "is-wide" : ""] });
    const inner = createDiv(d, "modal-inner");
    const title = createEl(inner, "h2", { cls: ["modal-title", o.hideTitle ? "scholay-visually-hidden" : ""], text: o.title });
    title.id = `scholay-dialog-${++dialogs}`;
    d.setAttribute("aria-labelledby", title.id);
    const close = iconButton(inner, "x", t("Close"), () => finish(o.dismissed));
    close.classList.add("modal-close-button");
    const content = createDiv(inner, "modal-content");
    const buttons = createDiv(inner, "modal-button-container");
    let finished = false;
    const finish = (value: T) => {
      if (finished) return;
      finished = true;
      d.close();
      d.remove();
      resolve(value);
    };
    d.addEventListener("cancel", (ev) => {
      ev.preventDefault();
      finish(o.dismissed);
    });
    o.build(content, buttons, finish);
    d.showModal();
    const first = d.querySelector<HTMLElement>("[autofocus], input, textarea, .modal-button-container button.mod-cta, .modal-button-container button.mod-warning");
    first?.focus();
  });
}

/** Ask a yes or no; the action's button says what yes does. Resolves to false when dismissed. */
export function confirmDialog(o: { title: string; detail?: string; action?: string; warning?: boolean }) {
  return dialog<boolean>({
    title: o.title,
    dismissed: false,
    build: (content, buttons, done) => {
      if (o.detail) createEl(content, "p", { text: o.detail });
      button(buttons, t("Cancel"), () => done(false));
      button(buttons, o.action ?? t("OK"), () => done(true), { warning: o.warning ?? true });
    },
  });
}

/**
 * Ask for text; resolves to null when cancelled or left empty. One line, unless `lines` asks for a box of that many
 * (Enter then starts a new line and Cmd or Ctrl+Enter answers). Enter while an input method is composing never answers.
 */
export function askText(o: { title: string; placeholder?: string; lines?: number; value?: string; detail?: string }) {
  return dialog<string | null>({
    title: o.title,
    dismissed: null,
    build: (content, buttons, done) => {
      if (o.detail) createEl(content, "p", { text: o.detail });
      const input: HTMLInputElement | HTMLTextAreaElement = o.lines
        ? createEl(content, "textarea", { cls: "scholay-text-input", placeholder: o.placeholder ?? "", attr: { rows: o.lines } })
        : createEl(content, "input", { type: "text", cls: "scholay-text-input", placeholder: o.placeholder ?? "" });
      input.value = o.value ?? "";
      input.setAttribute("autofocus", "");
      const answer = () => done(input.value.trim() ? input.value.trim() : null);
      input.addEventListener("keydown", (ev) => {
        const k = ev as KeyboardEvent;
        if (k.key !== "Enter" || k.isComposing) return;
        if (o.lines && !k.metaKey && !k.ctrlKey) return;
        k.preventDefault();
        answer();
      });
      button(buttons, t("Cancel"), () => done(null));
      button(buttons, t("OK"), answer, { cta: true });
    },
  });
}

/** A path shown so it can be copied: what a browser gives in place of a file manager. */
export function pathBox(parent: HTMLElement, path: string) {
  const box = createDiv(parent, "scholay-path-box");
  createEl(box, "code", { text: path });
  iconButton(box, "copy", t("Copy"), () => {
    void navigator.clipboard?.writeText(path).then(
      () => notice(t("Copied")),
      () => undefined,
    );
  });
  return box;
}

let suggestions = 0;

/**
 * A picker: a search field and the suggestions for what is typed, as Obsidian's `SuggestModal`. `suggest` is asked
 * again as the text changes (the latest answer wins) and its order is kept; Up, Down and Enter choose, one Escape or
 * a click outside closes. It closes with null when `signal` is aborted. It is also the panel's picker from a list
 * known in advance (a project's CSV files): `suggest` then filters that list.
 */
export function suggest<T>(o: {
  placeholder: string;
  suggest: (query: string) => Promise<T[]>;
  render: (item: T, el: HTMLElement) => void;
  signal?: AbortSignal;
  /** Said when there is nothing to suggest; "Nothing matches." by default. */
  empty?: (query: string) => string;
}): Promise<T | null> {
  if (o.signal?.aborted) return Promise.resolve(null);
  return dialog<T | null>({
    title: o.placeholder,
    hideTitle: true,
    dismissed: null,
    build: (content, buttons, done) => {
      const n = ++suggestions;
      content.classList.add("scholay-suggest");
      const listId = `scholay-suggest-${n}`;
      const input = createEl(content, "input", {
        type: "text",
        cls: "prompt-input",
        placeholder: o.placeholder,
        attr: { autofocus: "", "aria-label": o.placeholder, role: "combobox", "aria-controls": listId, "aria-expanded": "true", "aria-autocomplete": "list", autocomplete: "off" },
      });
      const results = createDiv(content, { cls: "prompt-results", attr: { role: "listbox", id: listId, "aria-label": o.placeholder } });
      buttons.remove();
      // As Obsidian's SuggestModal: no close button over the field; a click outside closes it, as Escape does.
      const box = content.closest("dialog");
      box?.querySelector(".modal-close-button")?.remove();
      box?.addEventListener("click", (ev) => {
        if (ev.target === box) finish(null);
      });
      const finish = (v: T | null) => {
        o.signal?.removeEventListener("abort", aborted);
        done(v);
      };
      const aborted = () => finish(null);
      o.signal?.addEventListener("abort", aborted);
      let items: T[] = [];
      let selected = 0;
      let asked = 0;
      const mark = () => {
        [...results.querySelectorAll<HTMLElement>(".suggestion-item")].forEach((el, i) => {
          el.classList.toggle("is-selected", i === selected);
          el.setAttribute("aria-selected", String(i === selected));
        });
        const on = items.length ? results.querySelector<HTMLElement>(`#${listId}-${selected}`) : null;
        if (on) {
          input.setAttribute("aria-activedescendant", on.id);
          on.scrollIntoView?.({ block: "nearest" });
        } else input.removeAttribute("aria-activedescendant");
      };
      const draw = () => {
        results.replaceChildren();
        if (!items.length) createDiv(results, { cls: "suggestion-empty", text: o.empty?.(input.value) ?? t("Nothing matches.") });
        items.forEach((item, i) => {
          const el = createDiv(results, { cls: "suggestion-item", attr: { role: "option", id: `${listId}-${i}`, "aria-selected": "false" } });
          o.render(item, el);
          el.onpointermove = () => {
            if (selected !== i) {
              selected = i;
              mark();
            }
          };
          el.onclick = () => finish(item);
        });
        mark();
      };
      const ask = async () => {
        const k = ++asked;
        const found = await o.suggest(input.value).catch(() => [] as T[]);
        if (k !== asked) return;
        items = found;
        selected = 0;
        draw();
      };
      let wait: ReturnType<typeof setTimeout> | undefined;
      input.oninput = () => {
        clearTimeout(wait);
        wait = setTimeout(() => void ask(), 120);
      };
      input.onkeydown = (ev) => {
        if (ev.isComposing) return;
        if (ev.key === "Escape") {
          ev.preventDefault();
          finish(null);
        } else if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
          ev.preventDefault();
          if (!items.length) return;
          selected = (selected + (ev.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
          mark();
        } else if (ev.key === "Enter" && items[selected] !== undefined) {
          ev.preventDefault();
          finish(items[selected]);
        }
      };
      void ask();
    },
  });
}
