/**
 * An edition's Markdown shown in a browser, where the plugin has Obsidian's MarkdownRenderer. The engine writes an
 * edition with a small part of Markdown only (the main repository's core/edition.ts): headings, paragraphs whose lines
 * are kept as lines, quoted notes, figures (`![caption](figures/p0012-1.jpg)`) with a caption in emphasis, backslash
 * escapes of every mark it does not mean, HTML comments for pages without text, and a page marker
 * (`<span class="scholay-page" data-page="12" data-printed="10"></span>`) at every page break. This reads that part and
 * nothing more: any other HTML stays text, so nothing in a source's text can run in the page. It decides nothing about
 * the edition; it only sets it.
 *
 * `parseEdition` is pure (tested without a browser); `renderBlocks` builds the DOM.
 */
import { createEl } from "../ui/dom.ts";

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "em"; children: Inline[] }
  | { kind: "figure"; alt: string; file: string }
  | { kind: "page"; page: number; printed?: string }
  | { kind: "break" };
export type EditionBlock = { kind: "heading"; level: number; children: Inline[] } | { kind: "paragraph"; children: Inline[] } | { kind: "quote"; children: Inline[] };

/** The figures an edition names, and nothing else, are fetched (as the plugin's view does). */
const figureFile = /^figures\/p\d{4}-\d+\.jpg$/u;
const pageMarker = /^<span class="scholay-page" data-page="(\d+)"(?: data-printed="(-?\d+)")?><\/span>/u;
const punctuation = /[!-/:-@[-`{-~]/u;

/** The edition's blocks, split at blank lines as CommonMark does for these. */
export function parseEdition(markdown: string): EditionBlock[] {
  const out: EditionBlock[] = [];
  for (const raw of markdown.split(/\n[ \t]*\n+/u)) {
    const block = raw.replace(/^\n+|\n+$/gu, "");
    if (!block.trim()) continue;
    if (/^\s*<!--[\s\S]*-->\s*$/u.test(block)) continue;
    const heading = /^(#{1,6})[ \t]+(.*)$/u.exec(block);
    if (heading && !block.includes("\n")) {
      out.push({ kind: "heading", level: heading[1].length, children: parseInline(heading[2].replace(/[ \t]+#+[ \t]*$/u, "")) });
      continue;
    }
    const lines = block.split("\n");
    if (lines.every((l) => /^\s*>/u.test(l))) {
      out.push({ kind: "quote", children: parseLines(lines.map((l) => l.replace(/^\s*> ?/u, ""))) });
      continue;
    }
    out.push({ kind: "paragraph", children: parseLines(lines) });
  }
  return out;
}

/** The lines of a paragraph: each kept as a line (Obsidian's reading view breaks where the source breaks). */
function parseLines(lines: string[]): Inline[] {
  const out: Inline[] = [];
  lines.forEach((l, i) => {
    if (i) out.push({ kind: "break" });
    out.push(...parseInline(l.trim()));
  });
  return out;
}

/** The marks inside a line: escapes, emphasis, figures and page markers. */
export function parseInline(s: string): Inline[] {
  const out: Inline[] = [];
  let text = "";
  const flush = () => {
    if (text) out.push({ kind: "text", text });
    text = "";
  };
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "\\" && i + 1 < s.length && punctuation.test(s[i + 1])) {
      text += s[i + 1];
      i += 2;
      continue;
    }
    if (c === "<") {
      const m = pageMarker.exec(s.slice(i));
      if (m) {
        flush();
        out.push({ kind: "page", page: Number(m[1]), ...(m[2] !== undefined ? { printed: m[2] } : {}) });
        i += m[0].length;
        continue;
      }
    }
    if (c === "!" && s[i + 1] === "[") {
      const close = closing(s, i + 2, "]");
      if (close > 0 && s[close + 1] === "(") {
        const end = s.indexOf(")", close + 2);
        const file = end > 0 ? s.slice(close + 2, end) : "";
        if (figureFile.test(file)) {
          flush();
          out.push({ kind: "figure", alt: unescape(s.slice(i + 2, close)), file });
          i = end + 1;
          continue;
        }
      }
    }
    if (c === "*" && s[i + 1] && !/\s/u.test(s[i + 1])) {
      const close = closing(s, i + 1, "*");
      if (close > i + 1 && !/\s/u.test(s[close - 1])) {
        flush();
        out.push({ kind: "em", children: parseInline(s.slice(i + 1, close)) });
        i = close + 1;
        continue;
      }
    }
    text += c;
    i++;
  }
  flush();
  return out;
}

/** Where the next unescaped `ch` is, from `from`; -1 when there is none. */
function closing(s: string, from: number, ch: string) {
  for (let j = from; j < s.length; j++) {
    if (s[j] === "\\") {
      j++;
      continue;
    }
    if (s[j] === ch) return j;
  }
  return -1;
}

const unescape = (s: string) => s.replace(/\\([!-/:-@[-`{-~])/gu, "$1");

/** What the page does with the parts that act: a figure to fetch, a page marker to open the original. */
export type RenderHooks = { figure: (img: HTMLImageElement, file: string) => void; page: (mark: HTMLElement, page: number, printed?: string) => void };

export function renderBlocks(parent: HTMLElement, blocks: EditionBlock[], hooks: RenderHooks) {
  for (const b of blocks) {
    if (b.kind === "heading") inline(createEl(parent, `h${b.level}` as "h1", {}), b.children, hooks);
    else if (b.kind === "quote") inline(createEl(createEl(parent, "blockquote"), "p"), b.children, hooks);
    else inline(createEl(parent, "p"), b.children, hooks);
  }
}

function inline(el: HTMLElement, parts: Inline[], hooks: RenderHooks) {
  for (const p of parts) {
    if (p.kind === "text") el.append(p.text);
    else if (p.kind === "break") createEl(el, "br");
    else if (p.kind === "em") inline(createEl(el, "em"), p.children, hooks);
    else if (p.kind === "figure") {
      const img = createEl(el, "img", { attr: { alt: p.alt } });
      hooks.figure(img, p.file);
    } else {
      const mark = createEl(el, "span", { cls: "scholay-page", attr: { "data-page": p.page, "data-printed": p.printed } });
      hooks.page(mark, p.page, p.printed);
    }
  }
}
