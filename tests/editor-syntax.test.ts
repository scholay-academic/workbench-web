// The chapter editor's colouring of Scholay Markdown (src/pages/editor/syntax.ts): which stretches of a chapter it
// marks as citations, notes, spans and cross-references, and when it asks the engine for citation keys. Colouring
// only: nothing here says which record a key stands for.
import assert from "node:assert/strict";
import { test } from "node:test";
import { scholayParser, typedKey } from "../src/pages/editor/syntax.ts";

const nodes = (text: string) => {
  const out: string[] = [];
  scholayParser.parse(text).iterate({
    enter: (n) => {
      if (!["Document", "Paragraph"].includes(n.name)) out.push(`${n.name}:${text.slice(n.from, n.to)}`);
    },
  });
  return out;
};

test("a bracketed citation, its keys and its marks", () => {
  assert.deepEqual(nodes("Towns [@smith2020, p. 22] keep."), ["Citation:[@smith2020, p. 22]", "CitationMark:[", "CitationKey:@smith2020", "CitationMark:]"]);
  const several = nodes("[see @a; -@b, pp. 3–4]");
  assert.ok(several.includes("CitationKey:@a") && several.includes("CitationKey:@b"), several.join(" "));
});

test("an in-text citation and a cross-reference; an address is neither", () => {
  assert.ok(nodes("As @smith2020 says.").includes("Citation:@smith2020"));
  assert.ok(nodes("See @tbl:towns.").includes("CrossRef:@tbl:towns"));
  assert.ok(!nodes("Write to ann@example.org now.").some((n) => n.startsWith("Citation")));
  // The key ends before trailing punctuation.
  assert.ok(nodes("As @smith2020.").includes("Citation:@smith2020"));
});

test("an inline note holds text and citations; a note's mark and its definition", () => {
  const n = nodes("A note^[With [@smith2020, p. 5] in it.] and [^n1].\n\n[^n1]: The note.");
  assert.ok(n.includes("InlineNote:^[With [@smith2020, p. 5] in it.]"), n.join(" "));
  assert.ok(n.includes("CitationKey:@smith2020"));
  assert.equal(n.filter((x) => x === "NoteRef:[^n1]").length, 2);
});

test("a source-language span and a numeral span; a link stays a link", () => {
  const n = nodes("[ສະຖາປັດຕະຍະກຳ]{lang=lo} and [磁吸模块]{ref=12}, [a link](http://x).");
  assert.ok(n.includes("Span:[ສະຖາປັດຕະຍະກຳ]{lang=lo}") && n.includes("SpanMark:]{lang=lo}"), n.join(" "));
  assert.ok(n.includes("Span:[磁吸模块]{ref=12}"));
  assert.ok(n.includes("Link:[a link](http://x)"));
  assert.ok(nodes("^[see [a](u) here] end").includes("InlineNote:^[see [a](u) here]"));
});

test("a key being typed is asked for in a citation, not elsewhere", () => {
  assert.deepEqual(typedKey("Towns [@smi"), { query: "smi", start: 8 });
  assert.deepEqual(typedKey("[see @a; @"), { query: "", start: 10 });
  assert.deepEqual(typedKey("As @smi"), { query: "smi", start: 4 });
  assert.equal(typedKey("ann@exam"), null);
  assert.equal(typedKey("[@smith2020, p. 2"), null);
});
