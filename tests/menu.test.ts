/** The panel's one menu (src/ui/menu.ts), in happy-dom's document. */
import "./support/dom.ts";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { $$, click, key, settle } from "./support/dom.ts";
import { Menu, showMenu } from "../src/ui/menu.ts";

beforeEach(() => {
  document.body.replaceChildren();
});

const opener = () => {
  const b = document.createElement("button");
  document.body.append(b);
  b.focus();
  return b;
};

test("a menu opened from the keyboard sits under its button and gives focus back when closed", async () => {
  const b = opener();
  let ran = 0;
  b.onclick = (ev) => void showMenu(ev, [{ title: "One", run: () => ran++ }]);
  b.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0, clientX: 0, clientY: 0 }));
  const box = $$(".menu")[0];
  assert.ok(box);
  assert.equal(document.activeElement, box.querySelector(".menu-item"));
  await settle();
  key(box.querySelector(".menu-item")!, "Escape");
  assert.equal($$(".menu").length, 0);
  assert.equal(document.activeElement, b);
  assert.equal(ran, 0);
});

test("choosing an item closes the menu, then runs it; only one menu is open at a time", () => {
  const b = opener();
  const ran: string[] = [];
  showMenu(b, [{ title: "One", run: () => ran.push("one") }]);
  showMenu(b, [{ title: "Two", run: () => ran.push("two") }]);
  assert.deepEqual($$(".menu .menu-item").map((i) => i.textContent), ["Two"]);
  click($$(".menu .menu-item")[0]);
  assert.equal($$(".menu").length, 0);
  assert.deepEqual(ran, ["two"]);
});

test("separators come between sections and where asked, never first, last or twice", () => {
  showMenu(opener(), [
    "separator",
    { title: "A", section: "kind" },
    { title: "B", section: "kind" },
    { title: "C", section: "list" },
    "separator",
    "separator",
    { title: "D", section: "list" },
    "separator",
  ]);
  const shown = [...$$(".menu")[0].children].map((c) => (c.classList.contains("menu-separator") ? "|" : c.textContent));
  assert.deepEqual(shown, ["A", "B", "|", "C", "|", "D"]);
});

test("a disabled item is shown but not chosen, and the arrows pass over it", () => {
  let ran = 0;
  showMenu(opener(), [{ title: "One", run: () => ran++ }, { title: "Off", disabled: true, run: () => ran++ }, { title: "Three", run: () => ran++ }]);
  const [one, off, three] = $$(".menu .menu-item");
  assert.equal(off.getAttribute("aria-disabled"), "true");
  click(off);
  assert.equal(ran, 0);
  assert.equal(document.activeElement, one);
  key(one, "ArrowDown");
  assert.equal(document.activeElement, three);
  key(three, "Enter");
  assert.equal(ran, 1);
});

test("a check takes the icon's place when an item has no icon, and goes at the end when it has one", () => {
  new Menu()
    .addItem({ title: "Plain", checked: true })
    .addItem({ title: "Other", checked: false })
    .addItem({ title: "With icon", icon: "eye", checked: true })
    .showAtElement(opener());
  const [plain, other, withIcon] = $$(".menu .menu-item");
  assert.equal(plain.getAttribute("role"), "menuitemcheckbox");
  assert.equal(plain.getAttribute("aria-checked"), "true");
  assert.ok(plain.querySelector(".menu-item-icon svg"));
  assert.equal(other.getAttribute("aria-checked"), "false");
  assert.equal(other.querySelector(".menu-item-icon svg"), null);
  assert.ok(withIcon.querySelector(".menu-item-check svg"));
});

test("leaving the page closes the menu, and an item is not run afterwards", () => {
  const c = new AbortController();
  let ran = 0;
  showMenu(opener(), [{ title: "One", run: () => ran++ }], { signal: c.signal });
  const one = $$(".menu .menu-item")[0];
  c.abort();
  assert.equal($$(".menu").length, 0);
  click(one);
  assert.equal(ran, 0);
});
