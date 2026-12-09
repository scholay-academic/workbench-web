import assert from "node:assert/strict";
import { test } from "node:test";
import { parseEdition, parseInline } from "../src/pages/edition-markdown.ts";
import { parseRange } from "../src/pages/source-parts.ts";

// What the engine writes (core/edition.ts in the main repository): a marker at each page break, escaped marks,
// headings, notes quoted, figures with a caption in emphasis, a comment for a page without text.
const edition = [
  '<span class="scholay-page" data-page="1"></span>',
  "# 1 Introduction",
  'The towns grew around their temples\\* and kept records<span class="scholay-page" data-page="2" data-printed="1"></span>of the households.',
  "> 1\\. A note at the foot of the page.",
  "![Figure 3\\. A temple](figures/p0002-1.jpg)",
  "*Figure 3\\. A temple*",
  "<!-- page 3: no readable text -->",
  "Row one\nRow two",
  '<img src=x onerror="alert(1)"> and ![x](https://example.com/a.png)',
].join("\n\n");

test("an edition's blocks: headings, paragraphs, quoted notes; a page without text is left out", () => {
  const blocks = parseEdition(edition);
  assert.deepEqual(
    blocks.map((b) => b.kind),
    ["paragraph", "heading", "paragraph", "quote", "paragraph", "paragraph", "paragraph", "paragraph"],
  );
  assert.deepEqual(blocks[1], { kind: "heading", level: 1, children: [{ kind: "text", text: "1 Introduction" }] });
  assert.deepEqual(blocks[3].children, [{ kind: "text", text: "1. A note at the foot of the page." }]);
  assert.deepEqual(blocks[6].children, [{ kind: "text", text: "Row one" }, { kind: "break" }, { kind: "text", text: "Row two" }]);
});

test("page markers, escapes, figures and emphasis inside a line", () => {
  const [, , para, , figure, caption] = parseEdition(edition);
  assert.deepEqual(para.children, [
    { kind: "text", text: "The towns grew around their temples* and kept records" },
    { kind: "page", page: 2, printed: "1" },
    { kind: "text", text: "of the households." },
  ]);
  assert.deepEqual(figure.children, [{ kind: "figure", alt: "Figure 3. A temple", file: "figures/p0002-1.jpg" }]);
  assert.deepEqual(caption.children, [{ kind: "em", children: [{ kind: "text", text: "Figure 3. A temple" }] }]);
  assert.deepEqual(parseEdition(edition)[0].children, [{ kind: "page", page: 1 }]);
});

test("other HTML and images from elsewhere stay text", () => {
  const last = parseEdition(edition).at(-1)!;
  assert.deepEqual(last.children, [{ kind: "text", text: '<img src=x onerror="alert(1)"> and ![x](https://example.com/a.png)' }]);
  assert.deepEqual(parseInline("a * b"), [{ kind: "text", text: "a * b" }]);
});

test("the pages named in the OCR dialog", () => {
  assert.deepEqual(parseRange("1-3, 5，9 x 2", 6), [1, 2, 3, 5]);
  assert.deepEqual(parseRange("4–2", 10), [2, 3, 4]);
  assert.deepEqual(parseRange("", 10), []);
});
