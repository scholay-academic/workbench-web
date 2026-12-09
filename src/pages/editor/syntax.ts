/**
 * How the chapter editor colours Scholay Markdown (docs/design/scholay-markdown.md of the main repository): Pandoc's
 * Markdown read by @lezer/markdown with GFM, and four constructions of Scholay's marked so they can be told apart
 * while writing: citations (`[@key, p. 22]`, `[see @a; @b, pp. 3–4]`, in-text `@key`), notes (`^[…]` and `[^id]`),
 * source-language and numeral spans (`[ສະຖາປັດຕະຍະກຳ]{lang=lo}`, `[磁吸模块]{ref=12}`) and cross-references
 * (`@tbl:id`, `@fig:id`).
 *
 * This is colouring only. It decides nothing: which record a key stands for, where a citation is, what a note says
 * and how anything is built are the engine's one reading (`packages/core/`), reached through operations
 * (`citations.list`, `citations.at`, `citations.candidates`). The editor's hover reads the engine's places, never
 * this tree.
 */
import { Language, defineLanguageFacet } from "@codemirror/language";
import { Tag, tagHighlighter, tags } from "@lezer/highlight";
import { GFM, parser as markdownParser, type InlineContext, type MarkdownConfig } from "@lezer/markdown";

/** The tags of Scholay's own constructions. */
export const scholayTags = {
  citation: Tag.define(),
  citationKey: Tag.define(),
  citationMark: Tag.define(),
  note: Tag.define(),
  noteMark: Tag.define(),
  span: Tag.define(),
  spanMark: Tag.define(),
  crossRef: Tag.define(),
};

const NoteDelim = { resolve: "InlineNote", mark: "NoteMark" };
const SpanDelim = { resolve: "Span", mark: "SpanMark" };

/** A citation key as Pandoc reads one: a word character, then word characters and inner punctuation. */
const KEY = /^[\p{L}\p{N}_](?:[\p{L}\p{N}_]|[:.#$%&\-+?<>~/](?=[\p{L}\p{N}_]))*/u;
const isWord = (c: number) => c >= 0 && /[\p{L}\p{N}_]/u.test(String.fromCharCode(c));

/** The position after the `]` that closes the `[` at `from`, brackets nested, or -1 within this inline section. */
function closing(cx: InlineContext, from: number) {
  let depth = 0;
  for (let i = from; i < cx.end; i++) {
    const c = cx.char(i);
    if (c === 92 /* \ */) {
      i++;
      continue;
    }
    if (c === 91) depth++;
    else if (c === 93 && --depth === 0) return i + 1;
  }
  return -1;
}

/** The end of `{…}` at `at` (a span's attributes), or -1. */
function attributes(cx: InlineContext, at: number) {
  if (cx.char(at) !== 123 /* { */) return -1;
  for (let i = at + 1; i < cx.end; i++) {
    const c = cx.char(i);
    if (c === 125) return i + 1;
    if (c === 10 || c === 123) return -1;
  }
  return -1;
}

/** The keys inside a bracketed citation, each `@key` (with a leading `-` for an author suppressed). */
function keysIn(cx: InlineContext, from: number, to: number) {
  const out: ReturnType<InlineContext["elt"]>[] = [];
  const text = cx.slice(from, to);
  const re = /(^|[\s;[\-])@/g;
  for (let m: RegExpExecArray | null; (m = re.exec(text)); ) {
    const at = m.index + m[1].length;
    const key = KEY.exec(text.slice(at + 1));
    if (key) out.push(cx.elt("CitationKey", from + at, from + at + 1 + key[0].length));
  }
  return out;
}

const scholay: MarkdownConfig = {
  defineNodes: [
    { name: "Citation", style: scholayTags.citation },
    { name: "CitationKey", style: scholayTags.citationKey },
    { name: "CitationMark", style: scholayTags.citationMark },
    { name: "InlineNote", style: scholayTags.note },
    { name: "NoteMark", style: scholayTags.noteMark },
    { name: "NoteRef", style: scholayTags.noteMark },
    { name: "Span", style: scholayTags.span },
    { name: "SpanMark", style: scholayTags.spanMark },
    { name: "CrossRef", style: scholayTags.crossRef },
  ],
  parseInline: [
    {
      // `^[` opens an inline note; what it holds is read as text, citations included.
      name: "InlineNoteStart",
      before: "Link",
      parse(cx, next, pos) {
        if (next !== 94 /* ^ */ || cx.char(pos + 1) !== 91) return -1;
        return cx.addDelimiter(NoteDelim, pos, pos + 2, true, false);
      },
    },
    {
      // `[^id]`: a note's mark, and at the start of its definition.
      name: "NoteRef",
      before: "Link",
      parse(cx, next, pos) {
        if (next !== 91 || cx.char(pos + 1) !== 94) return -1;
        const m = /^\[\^[^\]\s]+\]/.exec(cx.slice(pos, cx.end));
        return m ? cx.addElement(cx.elt("NoteRef", pos, pos + m[0].length)) : -1;
      },
    },
    {
      // `[…]{lang=lo}` or `[…]{ref=12}`: a span, its text read as text; otherwise `[` with a key in it is a citation.
      name: "ScholayBracket",
      before: "Link",
      parse(cx, next, pos) {
        if (next !== 91) return -1;
        const end = closing(cx, pos);
        if (end < 0) return -1;
        if (attributes(cx, end) > 0) return cx.addDelimiter(SpanDelim, pos, pos + 1, true, false);
        const after = cx.char(end);
        if (after === 40 /* ( */ || after === 91 /* [ */) return -1;
        const keys = keysIn(cx, pos + 1, end - 1);
        if (!keys.length) return -1;
        return cx.addElement(cx.elt("Citation", pos, end, [cx.elt("CitationMark", pos, pos + 1), ...keys, cx.elt("CitationMark", end - 1, end)]));
      },
    },
    {
      // The `]` that closes a note or a span, when no link is open inside it.
      name: "ScholayBracketEnd",
      before: "LinkEnd",
      parse(cx, next, pos) {
        if (next !== 93) return -1;
        // The parser's own list of open delimiters: a link or image opened after ours is closed by LinkEnd first.
        const parts = (cx as unknown as { parts: ({ type?: { resolve?: string }; side?: number } | null)[] }).parts;
        for (let i = parts.length - 1; i >= 0; i--) {
          const p = parts[i];
          if (!p || !p.type || !p.side || !(p.side & 1)) continue;
          if (p.type === NoteDelim) return cx.addDelimiter(NoteDelim, pos, pos + 1, false, true);
          if (p.type === SpanDelim) {
            const end = attributes(cx, pos + 1);
            return end > 0 ? cx.addDelimiter(SpanDelim, pos, end, false, true) : -1;
          }
          if (!p.type.resolve) return -1;
        }
        return -1;
      },
    },
    {
      // In-text `@key`, and `@tbl:id` / `@fig:id`; not an address's `name@host`.
      name: "InTextCitation",
      before: "Link",
      parse(cx, next, pos) {
        if (next !== 64 /* @ */ || isWord(cx.char(pos - 1))) return -1;
        const key = KEY.exec(cx.slice(pos + 1, cx.end));
        if (!key) return -1;
        const end = pos + 1 + key[0].length;
        if (/^(tbl|fig|sec|eq):/.test(key[0])) return cx.addElement(cx.elt("CrossRef", pos, end));
        return cx.addElement(cx.elt("Citation", pos, end, [cx.elt("CitationKey", pos, end)]));
      },
    },
  ],
};

/** Pandoc's Markdown as the editor reads it, Scholay's constructions marked. */
export const scholayParser = markdownParser.configure([GFM, scholay]);

export const scholayMarkdown = new Language(defineLanguageFacet({ commentTokens: { block: { open: "<!--", close: "-->" } } }), scholayParser, [], "scholay-markdown");

/** Classes for the editor's colours (src/pages/editor/editor.css). */
export const scholayHighlighter = tagHighlighter([
  { tag: [tags.heading1, tags.heading2, tags.heading3, tags.heading4, tags.heading5, tags.heading6, tags.heading], class: "sm-heading" },
  { tag: tags.emphasis, class: "sm-em" },
  { tag: tags.strong, class: "sm-strong" },
  { tag: tags.strikethrough, class: "sm-strike" },
  { tag: [tags.link, tags.url], class: "sm-link" },
  { tag: tags.monospace, class: "sm-code" },
  { tag: tags.quote, class: "sm-quote" },
  { tag: [tags.processingInstruction, tags.contentSeparator, tags.list], class: "sm-mark" },
  { tag: tags.comment, class: "sm-comment" },
  { tag: [tags.labelName, tags.string], class: "sm-label" },
  { tag: scholayTags.citation, class: "sm-cite" },
  { tag: scholayTags.citationKey, class: "sm-cite-key" },
  { tag: scholayTags.citationMark, class: "sm-cite-mark" },
  { tag: scholayTags.note, class: "sm-note" },
  { tag: scholayTags.noteMark, class: "sm-note-mark" },
  { tag: scholayTags.span, class: "sm-span" },
  { tag: scholayTags.spanMark, class: "sm-span-mark" },
  { tag: scholayTags.crossRef, class: "sm-xref" },
]);

/**
 * Where the key being typed starts, if the text before the cursor is inside a bracketed citation (`[@`, `[see @a; @`)
 * or an in-text one (` @`). It only tells the editor when to ask the engine for candidates (as the VS Code
 * extension's `typedKey`); it decides nothing about records.
 */
export function typedKey(before: string): { query: string; start: number } | null {
  const md = /(?:\[(?:[^\]]*[\s;])?-?|(?:^|[\s(]))@([^\s;\],@]*)$/u.exec(before);
  if (!md) return null;
  return { query: md[1], start: before.length - md[1].length };
}

/** A chapter's headings, from the editor's tree: the outline beside the editor. */
export type Heading = { level: number; text: string; from: number };
