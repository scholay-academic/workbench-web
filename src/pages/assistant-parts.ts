/**
 * Parts of the Assistant that are drawn the same for every agent: the difference of two texts, the body of a tool
 * call (its content, input and the files it reached), and the suggestions the composer offers after `@` or `/`.
 * Rebuilt from the plugin's views/assistant-parts.ts with the panel's DOM helpers; the same classes and wording.
 */
import { t } from "../i18n/index.ts";
import { createDiv, createEl, createSpan } from "../ui/dom.ts";
import { setIcon } from "../ui/icons.ts";

/** A line-by-line difference by longest common subsequence; texts beyond `limit` lines are compared as whole blocks. */
export function lineDiff(before: string, after: string, limit = 600): { kind: " " | "-" | "+"; text: string }[] {
  const a = before.split("\n");
  const b = after.split("\n");
  if (a.length > limit || b.length > limit) return [...a.map((text) => ({ kind: "-" as const, text })), ...b.map((text) => ({ kind: "+" as const, text }))];
  const n = a.length;
  const m = b.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const out: { kind: " " | "-" | "+"; text: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: " ", text: a[i] });
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) out.push({ kind: "-", text: a[i++] });
    else out.push({ kind: "+", text: b[j++] });
  }
  while (i < n) out.push({ kind: "-", text: a[i++] });
  while (j < m) out.push({ kind: "+", text: b[j++] });
  return out;
}

/** A difference drawn as removed and added lines, with long unchanged runs folded to their ends. */
export function renderDiff(el: HTMLElement, before: string | null | undefined, after: string) {
  const box = createDiv(el, "scholay-chat-diff");
  const rows = lineDiff(before ?? "", after);
  const context = 2;
  for (let k = 0; k < rows.length; k++) {
    const r = rows[k];
    if (r.kind === " ") {
      const near = rows.slice(Math.max(0, k - context), k + context + 1).some((x) => x.kind !== " ");
      if (!near) {
        // A folded run: one marker for the lines between changes.
        let end = k;
        while (end + 1 < rows.length && rows[end + 1].kind === " " && !rows.slice(end + 1, end + 2 + context).some((x) => x.kind !== " ")) end++;
        createDiv(box, { cls: "scholay-chat-diff-fold", text: t("{count} unchanged lines", { count: end - k + 1 }) });
        k = end;
        continue;
      }
    }
    createDiv(box, { cls: `scholay-chat-diff-line is-${r.kind === "+" ? "add" : r.kind === "-" ? "remove" : "same"}`, text: `${r.kind} ${r.text}` });
  }
}

export type ToolCall = {
  title: string;
  status: string;
  kind?: string;
  content: any[];
  rawInput?: unknown;
  locations: { path: string; line?: number }[];
  el?: HTMLDetailsElement;
};

/** What a tool call's body can do: open a file, and say whether a path lies outside the project. */
export type ToolContext = { open(path: string, line?: number): void; outside(path: string): boolean; label(path: string): string };

/** The body of a tool call: the files it reached, what it returned (text, differences, images, links), and its input. */
export function renderToolBody(el: HTMLElement, call: ToolCall, ctx: ToolContext) {
  if (call.locations.length) {
    const where = createDiv(el, "scholay-tool-locations");
    for (const loc of call.locations.slice(0, 12)) {
      const outside = ctx.outside(loc.path);
      const a = createEl(where, "a", { cls: ["scholay-tool-location", outside ? "is-outside" : ""], text: ctx.label(loc.path) + (loc.line ? `:${loc.line}` : ""), href: "#" });
      if (outside) a.setAttribute("title", t("Outside the project"));
      a.onclick = (ev) => {
        ev.preventDefault();
        ctx.open(loc.path, loc.line);
      };
    }
  }
  for (const block of call.content.slice(0, 20)) {
    if (block?.type === "diff") {
      createDiv(el, { cls: "scholay-path", text: block.path ?? "" });
      renderDiff(el, block.oldText, block.newText ?? "");
    } else if (block?.type === "terminal") {
      createDiv(el, { cls: "scholay-meta", text: t("Terminal output is kept by the agent") });
    } else {
      const c = block?.type === "content" ? block.content : block;
      if (!c) continue;
      if (c.type === "text" && c.text) createEl(el, "pre", { cls: "scholay-tool-detail", text: String(c.text).slice(0, 6000) });
      else if (c.type === "image" && c.data) createEl(el, "img", { cls: "scholay-chat-image", attr: { src: `data:${safeMime(c.mimeType)};base64,${String(c.data)}` } });
      else if (c.type === "resource_link") {
        const a = createEl(el, "a", { cls: "scholay-tool-location", text: c.name ?? c.uri, href: "#" });
        a.onclick = (ev) => {
          ev.preventDefault();
          // An agent's address may be badly escaped: then it is opened as written.
          const raw = String(c.uri ?? "").replace(/^file:\/\//, "");
          let path = raw;
          try {
            path = decodeURIComponent(raw);
          } catch {
            /* kept as written */
          }
          ctx.open(path);
        };
      } else if (c.type === "resource" && c.resource?.text) createEl(el, "pre", { cls: "scholay-tool-detail", text: String(c.resource.text).slice(0, 6000) });
    }
  }
  if (call.rawInput !== undefined && call.rawInput !== null && !(typeof call.rawInput === "object" && !Object.keys(call.rawInput as object).length)) {
    const d = createEl(el, "details", "scholay-tool-input");
    createEl(d, "summary", { text: t("Input") });
    createEl(d, "pre", { cls: "scholay-tool-detail", text: JSON.stringify(call.rawInput, null, 1).slice(0, 6000) });
  }
}

/** An image's type as an agent gave it, kept to an image type so a data address cannot become something else. */
export const safeMime = (m: unknown) => (typeof m === "string" && /^image\/[\w.+-]+$/.test(m) ? m : "image/png");

export type Suggestion = { icon: string; label: string; detail?: string; group?: string; insert: string; then?: () => void };

/**
 * Suggestions in the composer: after `@` (anywhere, after a space) or `/` (at the start), a list filtered by what
 * follows, chosen with the arrows and Enter or Tab, or a click; Escape closes it.
 */
export class ComposerSuggest {
  private box: HTMLElement;
  private items: Suggestion[] = [];
  private active = 0;
  private token: { trigger: "@" | "/"; start: number; query: string } | null = null;
  private asked = 0;

  constructor(
    private readonly input: HTMLTextAreaElement,
    host: HTMLElement,
    private readonly source: (trigger: "@" | "/", query: string) => Promise<Suggestion[]> | Suggestion[],
    private readonly changed: () => void,
  ) {
    this.box = createDiv(host, "scholay-chat-suggest");
    this.box.style.display = "none";
    input.addEventListener("input", () => void this.update());
    input.addEventListener("click", () => void this.update());
    input.addEventListener("blur", () => window.setTimeout(() => this.close(), 150));
  }

  get open() {
    return this.box.style.display !== "none" && this.items.length > 0;
  }

  /** Keys while the list is open; true when the key was used here. */
  key(ev: KeyboardEvent) {
    if (!this.open) return false;
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      this.active = (this.active + (ev.key === "ArrowDown" ? 1 : this.items.length - 1)) % this.items.length;
      this.draw();
    } else if ((ev.key === "Enter" && !ev.metaKey && !ev.ctrlKey && !ev.isComposing) || ev.key === "Tab") this.choose(this.items[this.active]);
    else if (ev.key === "Escape") this.close();
    else return false;
    ev.preventDefault();
    return true;
  }

  private find() {
    const caret = this.input.selectionStart ?? this.input.value.length;
    const before = this.input.value.slice(0, caret);
    const m = /(^|\s)([@/])([^\s@]*)$/.exec(before);
    if (!m) return null;
    const trigger = m[2] as "@" | "/";
    const start = before.length - m[3].length - 1;
    if (trigger === "/" && before.slice(0, start).trim()) return null;
    return { trigger, start, query: m[3] };
  }

  private async update() {
    this.token = this.find();
    if (!this.token) return this.close();
    const asked = ++this.asked;
    const items = await this.source(this.token.trigger, this.token.query);
    if (asked !== this.asked) return;
    this.items = items.slice(0, 30);
    this.active = 0;
    if (!this.items.length) return this.close();
    this.draw();
    this.box.style.display = "";
  }

  private draw() {
    this.box.replaceChildren();
    let group = "";
    this.items.forEach((s, k) => {
      if (s.group && s.group !== group) {
        group = s.group;
        createDiv(this.box, { cls: "scholay-chat-suggest-group", text: group });
      }
      const row = createDiv(this.box, { cls: ["scholay-chat-suggest-item", k === this.active ? "is-active" : ""] });
      setIcon(createSpan(row, "scholay-chat-suggest-icon"), s.icon);
      const text = createDiv(row, "scholay-chat-suggest-text");
      createDiv(text, { cls: "scholay-chat-suggest-label", text: s.label });
      if (s.detail) createDiv(text, { cls: "scholay-chat-suggest-detail", text: s.detail });
      row.onmousedown = (ev) => {
        ev.preventDefault();
        this.choose(s);
      };
      if (k === this.active) row.scrollIntoView({ block: "nearest" });
    });
  }

  private choose(s: Suggestion | undefined) {
    if (!s || !this.token) return;
    const caret = this.input.selectionStart ?? this.input.value.length;
    const value = this.input.value;
    this.input.value = value.slice(0, this.token.start) + s.insert + value.slice(caret);
    const at = this.token.start + s.insert.length;
    this.input.setSelectionRange(at, at);
    this.close();
    this.changed();
    s.then?.();
    this.input.focus();
  }

  close() {
    this.items = [];
    this.box.style.display = "none";
  }
}
