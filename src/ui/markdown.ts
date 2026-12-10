/**
 * The panel's one Markdown renderer, where the plugin has Obsidian's MarkdownRenderer. It draws two kinds of text:
 * a chapter (the Whole text, its Source text) with `renderMarkdown`, and an agent's words in the Assistant with
 * `renderAgentMarkdown`. Both go through marked and the same cleaning; an agent's text is held more tightly (below).
 *
 * A chapter. The engine's reading of a chapter
 * (`manuscript.reading`) is Markdown with a few elements of its own written in as HTML (a citation's mark, a figure,
 * a caption, LaTeX kept); marked turns it into HTML, and what comes back is cleaned before it is put in the page:
 * only the elements and attributes a reading has, no script, no handler, no style, no address but a web one
 * (decisions, 7).
 *
 * Three things Obsidian draws and marked does not are added here as small extensions of marked, not as more
 * dependencies: footnotes (Pandoc's and Obsidian's `[^id]`, `[^id]: …` and `^[…]`), drawn as note marks and a list
 * of notes; math (`$…$`, `$$…$$`), which the panel has no typesetter for, kept as written and set apart; and an
 * Obsidian embed (`![[…]]`), whose file a browser cannot be given, kept as a place the page says it cannot show.
 *
 * Nothing is decided here: the text is shown as written. A figure's file cannot be shown, since no operation gives
 * a project's image to a browser; its place says where the file is.
 *
 * An agent's words. The text is the agent's and never trusted. HTML written in it is shown as text, never parsed;
 * only http and https links are made clickable (any other stays its words); an image is drawn only when it is a
 * raster image carried in the text itself (a `data:` address of PNG, JPEG, GIF or WebP), an image at an http(s)
 * address is a link to it, not fetched, so the agent's text cannot make the page load an address, and any other
 * image is its alternative text. A chapter's extensions (notes, math, embeds) are not read in it.
 */
import { Marked, type TokenizerAndRendererExtension, type Tokens } from "marked";

/** The notes of one chapter: numbered in the order first referred to, as Obsidian numbers them. */
export type Notes = {
  /** Source text: a definition is shown where it is written, an inline note at the end of its block. */
  inPlace: boolean;
  numbers: Map<string, number>;
  next: number;
  /** Notes waiting for the list at the end of what is drawn: number and HTML. */
  pending: Map<number, string>;
};

export const newNotes = (inPlace = false): Notes => ({ inPlace, numbers: new Map(), next: 1, pending: new Map() });

let notes: Notes = newNotes();

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const numberOf = (id: string) => {
  let n = notes.numbers.get(id);
  if (!n) notes.numbers.set(id, (n = notes.next++));
  return n;
};
const noteMark = (n: number) => `<sup class="footnote-ref" data-footnote-ref="${n}"><a>${n}</a></sup>`;
const at = (src: string, re: RegExp) => {
  const m = re.exec(src);
  return m ? m.index : undefined;
};

/** `[^id]: text`, with lines that follow it and paragraphs indented under it. */
const footnoteDef: TokenizerAndRendererExtension = {
  name: "footnoteDef",
  level: "block",
  start: (src) => at(src, /^\[\^[^\]\s]+\]:/m),
  tokenizer(src) {
    const m = /^\[\^([^\]\s]+)\]:[ \t]*([^\n]*(?:\n(?![ \t]*\n)(?!\[\^[^\]\s]+\]:)[^\n]*)*(?:\n+(?: {4}|\t)[^\n]*(?:\n(?![ \t]*\n)[^\n]*)*)*)\n*/.exec(src);
    if (!m) return undefined;
    const text = m[2].replace(/^(?: {1,4}|\t)/gm, "");
    const token: Tokens.Generic = { type: "footnoteDef", raw: m[0], id: m[1], tokens: [] };
    this.lexer.blockTokens(text, token.tokens!);
    return token;
  },
  renderer(token) {
    const n = numberOf(token.id);
    const html = this.parser.parse(token.tokens ?? []);
    if (notes.inPlace) return `<div class="footnote-def" data-footnote-def="${n}"><sup>${n}</sup>${html}</div>`;
    notes.pending.set(n, html);
    return "";
  },
};

/** `[^id]`, a mark referring to a note. */
const footnoteRef: TokenizerAndRendererExtension = {
  name: "footnoteRef",
  level: "inline",
  start: (src) => at(src, /\[\^/),
  tokenizer(src) {
    const m = /^\[\^([^\]\s]+)\](?!:)/.exec(src);
    return m ? { type: "footnoteRef", raw: m[0], id: m[1] } : undefined;
  },
  renderer: (token) => noteMark(numberOf(token.id)),
};

/** `^[text]`, a note written where it is referred to. */
const inlineNote: TokenizerAndRendererExtension = {
  name: "inlineNote",
  level: "inline",
  start: (src) => at(src, /\^\[/),
  tokenizer(src) {
    if (!src.startsWith("^[")) return undefined;
    let depth = 0;
    for (let i = 1; i < src.length; i++) {
      const c = src[i];
      if (c === "\\") i++;
      else if (c === "[") depth++;
      else if (c === "]" && --depth === 0) {
        const token: Tokens.Generic = { type: "inlineNote", raw: src.slice(0, i + 1), tokens: [] };
        this.lexer.inlineTokens(src.slice(2, i), token.tokens!);
        return token;
      }
      else if (c === "\n" && src[i + 1] === "\n") return undefined;
    }
    return undefined;
  },
  renderer(token) {
    const n = notes.next++;
    notes.pending.set(n, `<p>${this.parser.parseInline(token.tokens ?? [])}</p>`);
    return noteMark(n);
  },
};

/** Math, kept as written: the panel has no typesetter. */
const mathBlock: TokenizerAndRendererExtension = {
  name: "mathBlock",
  level: "block",
  start: (src) => at(src, /^\$\$/m),
  tokenizer(src) {
    const m = /^\$\$([\s\S]+?)\$\$[ \t]*(?:\n+|$)/.exec(src);
    return m ? { type: "mathBlock", raw: m[0], text: m[1].trim() } : undefined;
  },
  renderer: (token) => `<pre class="scholay-math-block"><code>${escape(token.text)}</code></pre>`,
};
const mathInline: TokenizerAndRendererExtension = {
  name: "mathInline",
  level: "inline",
  start: (src) => at(src, /\$/),
  tokenizer(src) {
    const m = /^\$\$([^$]+?)\$\$/.exec(src) ?? /^\$(?![\s$])((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/.exec(src);
    return m ? { type: "mathInline", raw: m[0], text: m[1] } : undefined;
  },
  renderer: (token) => `<code class="scholay-math">${escape(token.text)}</code>`,
};

/** `![[file]]` or `![[file|size]]`: Obsidian's embed of a file of the vault. */
const embed: TokenizerAndRendererExtension = {
  name: "obsidianEmbed",
  level: "inline",
  start: (src) => at(src, /!\[\[/),
  tokenizer(src) {
    const m = /^!\[\[([^\]\n]+?)\]\]/.exec(src);
    return m ? { type: "obsidianEmbed", raw: m[0], target: m[1].split("|")[0].trim() } : undefined;
  },
  renderer: (token) => `<span class="scholay-embed" data-embed="${escape(token.target)}"></span>`,
};

const marked = new Marked({ gfm: true, breaks: true, async: false, extensions: [footnoteDef, mathBlock, footnoteRef, inlineNote, mathInline, embed] });

/**
 * An agent's text: the same Markdown, but HTML in it is text, and only the Markdown the Assistant drew before it
 * shared this renderer: no bare address made a link (`www.…`, `<https://…>`), no strikethrough, no rule, no heading
 * underlined with `===` or `---`, and a task list's box is its `[ ]` or `[x]` as written. A tokenizer that returns
 * nothing is not used, so those stay their words.
 */
const off = () => undefined;
const agentMarked = new Marked({
  gfm: true,
  breaks: true,
  async: false,
  tokenizer: { url: off, autolink: off, del: off, hr: off, lheading: off },
  renderer: {
    html: ({ text, block }: { text: string; block?: boolean }) => (block ? `<p>${escape(text)}</p>` : escape(text)),
    checkbox: ({ checked }: { checked: boolean }) => (checked ? "[x] " : "[ ] "),
  },
});

/** Elements kept as they are. Others are taken out with what they hold (`dropped`) or left as their text. */
const allowed = new Set([
  "a", "abbr", "b", "blockquote", "br", "caption", "code", "col", "colgroup", "dd", "del", "details", "div", "dl", "dt", "em", "figcaption", "figure",
  "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "img", "input", "ins", "kbd", "li", "mark", "ol", "p", "pre", "q", "s", "small", "span", "strong",
  "sub", "summary", "sup", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "u", "ul",
]);
const dropped = new Set(["script", "style", "iframe", "object", "embed", "form", "link", "meta", "base", "noscript", "template", "frame", "frameset", "svg", "math", "textarea", "select", "button", "video", "audio", "source", "canvas"]);
const attributes = new Set(["class", "title", "alt", "href", "src", "colspan", "rowspan", "align", "start", "value", "open", "lang", "dir", "type", "checked", "disabled", "reversed"]);

/**
 * An address a link may keep: a web one or mail. A link within the page (`#…`) is not kept: the panel's own
 * address is after `#`, so following it would leave the page for another.
 */
const webAddress = (s: string) => /^(https?:|mailto:)/i.test(s.trim());
const imageAddress = (s: string) => /^(https?:|data:image\/(png|jpe?g|gif|webp);)/i.test(s.trim());

/** Takes out of `root` whatever a reading does not have. Exported for its tests. */
export function clean(root: Element, from: "chapter" | "agent" = "chapter") {
  for (const el of Array.from(root.querySelectorAll("*"))) {
    if (!el.isConnected || !root.contains(el)) continue;
    const tag = el.tagName.toLowerCase();
    if (dropped.has(tag)) {
      el.remove();
      continue;
    }
    if (!allowed.has(tag)) {
      el.replaceWith(...Array.from(el.childNodes));
      continue;
    }
    for (const a of Array.from(el.attributes)) {
      const name = a.name.toLowerCase();
      if (name.startsWith("data-")) continue;
      if (!attributes.has(name)) el.removeAttribute(a.name);
      else if (name === "href" && !(from === "agent" ? /^https?:/i.test(a.value.trim()) : webAddress(a.value))) el.removeAttribute(a.name);
      else if (name === "src" && (tag !== "img" || !imageAddress(a.value))) {
        // A file of the project, named as written: kept to say where it is.
        if (tag === "img") el.setAttribute("data-unshown-src", a.value);
        el.removeAttribute(a.name);
      }
    }
    // A task list's box is shown, never used.
    if (tag === "input") {
      if ((el.getAttribute("type") ?? "").toLowerCase() !== "checkbox") el.remove();
      else el.setAttribute("disabled", "");
    }
    if (tag === "a" && /^https?:/i.test(el.getAttribute("href") ?? "")) {
      el.setAttribute("target", "_blank");
      el.setAttribute("rel", "noopener noreferrer");
    }
  }
  // Something taken out may have left its children where the walk had not reached them: walk again until clean.
  if (Array.from(root.querySelectorAll("*")).some((el) => !allowed.has(el.tagName.toLowerCase()))) clean(root, from);
}

/** An agent's links and images, as said above: a link with no web address is its words; an image not carried in the text is not loaded. */
function holdAgentText(root: Element) {
  const doc = root.ownerDocument;
  for (const a of Array.from(root.querySelectorAll("a"))) if (!a.getAttribute("href")) a.replaceWith(...Array.from(a.childNodes));
  for (const img of Array.from(root.querySelectorAll("img"))) {
    const src = (img.getAttribute("src") ?? "").trim();
    const alt = img.getAttribute("alt") ?? "";
    if (dataImage.test(src)) continue;
    if (/^https?:\/\//i.test(src)) {
      const a = doc.createElement("a");
      a.setAttribute("href", src);
      a.setAttribute("target", "_blank");
      a.setAttribute("rel", "noopener noreferrer");
      a.textContent = alt || src;
      img.replaceWith(a);
    } else img.replaceWith(doc.createTextNode(alt));
  }
}
const dataImage = /^data:image\/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/]+=*$/i;

/** Draws an agent's words into an element (the Assistant's replies), held as said above. */
export function renderAgentMarkdown(el: HTMLElement, text: string) {
  const doc = new DOMParser().parseFromString(`<body>${agentMarked.parse(text) as string}</body>`, "text/html");
  clean(doc.body, "agent");
  holdAgentText(doc.body);
  el.append(...Array.from(doc.body.childNodes).map((n) => el.ownerDocument.importNode(n, true)));
  return el;
}

/** What a drawing leaves for its page to say: images and embeds whose file this page cannot show. */
export type Unshown = { images: HTMLImageElement[]; embeds: HTMLElement[] };

/**
 * Draws Markdown into an element, cleaned. Notes are numbered in `chapter` (a chapter drawn in parts shares one);
 * those not shown where written are listed at the end of what is drawn.
 */
export function renderMarkdown(el: HTMLElement, markdown: string, chapter: Notes = newNotes()): Unshown {
  notes = chapter;
  let html: string;
  try {
    html = marked.parse(markdown) as string;
    if (chapter.pending.size) {
      const list = [...chapter.pending].sort((a, b) => a[0] - b[0]);
      html += `<div class="footnotes"><hr><ol>${list.map(([n, h]) => `<li value="${n}" data-footnote-def="${n}">${h}</li>`).join("")}</ol></div>`;
      chapter.pending.clear();
    }
  } finally {
    notes = newNotes();
  }
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  clean(doc.body);
  const frag = el.ownerDocument.createDocumentFragment();
  frag.append(...Array.from(doc.body.childNodes).map((n) => el.ownerDocument.importNode(n, true)));
  const images = Array.from(frag.querySelectorAll<HTMLImageElement>("img")).filter((img) => !img.getAttribute("src"));
  const embeds = Array.from(frag.querySelectorAll<HTMLElement>("span.scholay-embed"));
  // A note's mark brings its note into view, within the chapter it belongs to.
  for (const a of Array.from(frag.querySelectorAll<HTMLElement>("sup[data-footnote-ref] > a"))) {
    const n = a.parentElement!.dataset.footnoteRef!;
    a.setAttribute("role", "link");
    a.tabIndex = 0;
    const go = (ev: Event) => {
      ev.preventDefault();
      const scope = a.closest("[data-path]") ?? el;
      const note = scope.querySelector<HTMLElement>(`[data-footnote-def="${n}"]`);
      if (!note) return;
      note.scrollIntoView({ block: "center" });
      note.classList.add("is-flash");
      setTimeout(() => note.classList.remove("is-flash"), 1600);
    };
    a.onclick = go;
    a.onkeydown = (ev) => {
      if (ev.key === "Enter") go(ev);
    };
  }
  el.append(frag);
  return { images, embeds };
}
