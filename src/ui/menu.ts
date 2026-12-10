/**
 * The panel's one menu, as Obsidian's `Menu`: items with an icon and a title, a check beside the one chosen, a
 * disabled item shown but not chosen, and separators (given as "separator", or between items of different
 * `section`s). It is shown at the pointer of a click, or under an element (from the keyboard a click has no pointer,
 * so the element that was clicked is used), kept inside the window.
 *
 * It closes when an item is chosen, on Escape or Tab, on a click or the focus going elsewhere, when the window loses
 * the focus or changes size, and when `signal` is aborted (the page that opened it is left); the focus goes back to
 * what opened it. The arrows, Home and End move between its items; Enter and Space choose. It decides nothing: each
 * item runs what the page gave it.
 */
import { createDiv, createSpan } from "./dom.ts";
import { setIcon } from "./icons.ts";

export type MenuItem = {
  title: string;
  icon?: string;
  /** Shown with a check when true; an item with `checked` set is a choice among several. */
  checked?: boolean;
  disabled?: boolean;
  warning?: boolean;
  /** Items of different sections are separated by a rule. */
  section?: string;
  run?: () => void;
};
export type MenuEntry = MenuItem | "separator";
export type MenuOptions = {
  /** Closes the menu when aborted; an item is not run after it. */
  signal?: AbortSignal;
  /** Under an element: line the menu up with its left edge ("start", the default) or its right edge ("end"). */
  align?: "start" | "end";
};

let closeOpen: (() => void) | null = null;

/** Show a menu at a click's pointer or under an element. Returns a function that closes it. */
export function showMenu(at: MouseEvent | HTMLElement, entries: MenuEntry[], o: MenuOptions = {}): () => void {
  closeOpen?.();
  if (o.signal?.aborted) return () => undefined;
  let anchor: HTMLElement | null = null;
  if (at instanceof MouseEvent) {
    at.preventDefault();
    at.stopPropagation();
    anchor = at.currentTarget instanceof HTMLElement ? at.currentTarget : null;
  } else anchor = at;
  const back = anchor ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);

  const box = createDiv(document.body, { cls: "menu", attr: { role: "menu", tabindex: "-1" } });
  const buttons: HTMLElement[] = [];
  let section: string | undefined;
  let rule = false;
  for (const entry of entries) {
    if (entry === "separator") {
      rule = true;
      continue;
    }
    if (box.firstChild && (rule || entry.section !== section)) createDiv(box, { cls: "menu-separator", attr: { role: "separator" } });
    rule = false;
    section = entry.section;
    const row = createDiv(box, {
      cls: ["menu-item", entry.warning ? "is-warning" : "", entry.disabled ? "is-disabled" : "", entry.checked ? "is-checked" : ""],
      attr: {
        role: entry.checked === undefined ? "menuitem" : "menuitemcheckbox",
        "aria-checked": entry.checked === undefined ? null : String(entry.checked),
        "aria-disabled": entry.disabled ? "true" : null,
        tabindex: "-1",
      },
    });
    // The check takes the icon's place when the item has none, and goes at the end when it has one.
    const icon = createSpan(row, "menu-item-icon");
    if (entry.icon) setIcon(icon, entry.icon);
    else if (entry.checked) setIcon(icon, "check");
    createSpan(row, { cls: "menu-item-title", text: entry.title });
    if (entry.icon && entry.checked !== undefined) {
      const check = createSpan(row, "menu-item-check");
      if (entry.checked) setIcon(check, "check");
    }
    if (entry.disabled) continue;
    buttons.push(row);
    row.onclick = (ev) => {
      ev.stopPropagation();
      close(true);
      if (!o.signal?.aborted) entry.run?.();
    };
  }

  // Placed at the pointer, or under the element; turned upwards when there is no room below; inside the window.
  const fromPointer = at instanceof MouseEvent && (at.detail > 0 || at.clientX !== 0 || at.clientY !== 0);
  const a = fromPointer ? null : anchor?.getBoundingClientRect();
  const r = box.getBoundingClientRect();
  let x = 0;
  let below = 0;
  let above = 0;
  if (at instanceof MouseEvent && fromPointer) [x, below, above] = [at.clientX, at.clientY, at.clientY];
  else if (a) [x, below, above] = [o.align === "end" ? a.right - r.width : a.left, a.bottom + 2, a.top - 2];
  const top = below + r.height + 4 <= window.innerHeight ? below : Math.max(4, above - r.height);
  box.style.left = `${Math.max(4, Math.min(x, window.innerWidth - r.width - 4))}px`;
  box.style.top = `${Math.max(4, top)}px`;

  let active = -1;
  const focus = (i: number) => {
    if (!buttons.length) return;
    active = (i + buttons.length) % buttons.length;
    buttons.forEach((b, k) => b.classList.toggle("is-selected", k === active));
    buttons[active].focus();
  };
  const key = (ev: KeyboardEvent) => {
    if (ev.isComposing) return;
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    if (at >= 0) active = at;
    if (ev.key === "Escape") close(true);
    else if (ev.key === "Tab") close(true);
    else if (ev.key === "ArrowDown") focus(active + 1);
    else if (ev.key === "ArrowUp") focus(active < 0 ? -1 : active - 1);
    else if (ev.key === "Home") focus(0);
    else if (ev.key === "End") focus(buttons.length - 1);
    else if ((ev.key === "Enter" || ev.key === " ") && active >= 0) buttons[active].click();
    else return;
    ev.preventDefault();
    ev.stopPropagation();
  };
  const outside = (ev: Event) => {
    if (!box.contains(ev.target as Node)) close(false);
  };
  const leave = (ev: FocusEvent) => {
    const to = ev.relatedTarget as Node | null;
    if (to && !box.contains(to)) close(false);
  };
  const shut = () => close(false);
  let listening = false;
  function close(refocus: boolean) {
    if (!box.isConnected) return;
    box.remove();
    document.removeEventListener("keydown", key, true);
    if (listening) document.removeEventListener("pointerdown", outside, true);
    window.removeEventListener("blur", shut);
    window.removeEventListener("resize", shut);
    o.signal?.removeEventListener("abort", shut);
    if (closeOpen === shut) closeOpen = null;
    if (refocus && back?.isConnected) back.focus();
  }
  closeOpen = shut;
  document.addEventListener("keydown", key, true);
  // Listened for after the click that opened the menu has passed.
  setTimeout(() => {
    if (!box.isConnected) return;
    listening = true;
    document.addEventListener("pointerdown", outside, true);
  });
  box.addEventListener("focusout", leave);
  window.addEventListener("blur", shut);
  window.addEventListener("resize", shut);
  o.signal?.addEventListener("abort", shut);
  if (buttons.length) focus(0);
  else box.focus();
  return shut;
}

/** Obsidian's `Menu` as a builder, for pages that read like the plugin's views: `new Menu().addItem(…).showAtMouseEvent(ev)`. */
export class Menu {
  private entries: MenuEntry[] = [];

  addItem(item: MenuItem) {
    this.entries.push(item);
    return this;
  }

  addSeparator() {
    this.entries.push("separator");
    return this;
  }

  /** At the pointer of a mouse event (a click on "…", a right click); under the clicked element when it came from the keyboard. */
  showAtMouseEvent(ev: MouseEvent, o: MenuOptions = {}) {
    return showMenu(ev, this.entries, o);
  }

  /** Under an element. */
  showAtElement(el: HTMLElement, o: MenuOptions = {}) {
    return showMenu(el, this.entries, o);
  }
}
