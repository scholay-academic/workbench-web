// The manuscript's Markdown, drawn and cleaned (src/ui/markdown.ts, renderMarkdown): the only thing between a chapter's
// text and the page's DOM. Run on happy-dom, a DOM the test runner can load; the real-engine browser check
// (scripts/check-manuscript.mjs) draws the same in Chromium.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";

const window = new Window({ url: "http://127.0.0.1/" });
Object.assign(globalThis, { DOMParser: window.DOMParser, document: window.document, Node: window.Node });
const { renderMarkdown, newNotes } = await import("../src/ui/markdown.ts");

const draw = (md: string, notes = newNotes()) => {
  const el = window.document.createElement("div") as unknown as HTMLElement;
  window.document.body.appendChild(el as never);
  const unshown = renderMarkdown(el, md, notes);
  return { el, html: el.innerHTML, unshown };
};

test("script, style, svg and math are taken out with what they hold", () => {
  const { el } = draw("Text <script>window.__pwned = 1</script><style>body{display:none}</style> end");
  assert.equal(el.querySelector("script, style"), null);
  assert.ok(!el.textContent!.includes("__pwned"));
  assert.ok(!el.textContent!.includes("display:none"));
  assert.ok(el.textContent!.includes("Text"));
  assert.ok(el.textContent!.includes("end"));
  // happy-dom parses foreign content less faithfully than a browser (it may drop what follows); the browser check
  // draws the same in Chromium.
  for (const md of ['<svg><script>x()</script><a href="javascript:y()">s</a></svg>', "<math><mi>q</mi><mtext>t</mtext></math>"]) {
    const d = draw(md);
    assert.equal(d.el.querySelector("svg, math, script, mi, mtext"), null, md);
    assert.equal(d.el.querySelector("[href]"), null, md);
  }
});

test("an unknown element is unwrapped, and what it holds is cleaned too", () => {
  const { el } = draw('<custom-thing><script>bad()</script><b onclick="bad()">kept</b><iframe src="https://x"></iframe></custom-thing>');
  assert.equal(el.querySelector("custom-thing, script, iframe"), null);
  assert.equal(el.querySelector("b")?.textContent, "kept");
  assert.equal(el.querySelector("b")?.getAttribute("onclick"), null);
});

test("handlers, style and attributes a reading has no use for are removed", () => {
  const { el } = draw('<p onclick="a()" style="color:red" id="x" class="k">p</p><img src="https://example.org/a.png" onerror="b()" srcset="javascript:c() 1x"><a href="https://example.org" formaction="javascript:d()" onmouseover="e()">w</a>');
  const p = el.querySelector("p")!;
  assert.equal(p.getAttribute("onclick"), null);
  assert.equal(p.getAttribute("style"), null);
  assert.equal(p.getAttribute("id"), null);
  assert.equal(p.getAttribute("class"), "k");
  const img = el.querySelector("img")!;
  assert.equal(img.getAttribute("onerror"), null);
  assert.equal(img.getAttribute("srcset"), null);
  assert.equal(img.getAttribute("src"), "https://example.org/a.png");
  const a = el.querySelector("a")!;
  assert.equal(a.getAttribute("formaction"), null);
  assert.equal(a.getAttribute("onmouseover"), null);
});

test("an address that is not a web one or mail is taken off a link, a leading space or not", () => {
  const { el } = draw('<a href="javascript:a()">1</a> <a href=" javascript:b()">2</a> <a href="JaVaScRiPt:c()">3</a> <a href="data:text/html,<b>x</b>">4</a> <a href="vbscript:d">5</a> [6](#comments) [7](#/projects) <a href="mailto:a@b.org">8</a>');
  const links = Array.from(el.querySelectorAll("a"));
  assert.equal(links.length, 8);
  for (const a of links.slice(0, 7)) assert.equal(a.getAttribute("href"), null, a.textContent!);
  assert.equal(links[7].getAttribute("href"), "mailto:a@b.org");
});

test("a web link opens apart from the panel", () => {
  const { el } = draw("[site](https://example.org/x)");
  const a = el.querySelector("a")!;
  assert.equal(a.getAttribute("href"), "https://example.org/x");
  assert.equal(a.getAttribute("target"), "_blank");
  assert.equal(a.getAttribute("rel"), "noopener noreferrer");
});

test("an image whose address is not a web one or a raster data image is not loaded, and its file is named", () => {
  const { el, unshown } = draw('![fig](figures/market.png) <img src="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="> <img src="data:image/png;base64,iVBORw0KGgo="> <img src="file:///etc/passwd">');
  const imgs = Array.from(el.querySelectorAll("img"));
  assert.equal(imgs.length, 4);
  assert.equal(imgs[0].getAttribute("src"), null);
  assert.equal(imgs[0].getAttribute("data-unshown-src"), "figures/market.png");
  assert.equal(imgs[1].getAttribute("src"), null);
  assert.equal(imgs[2].getAttribute("src"), "data:image/png;base64,iVBORw0KGgo=");
  assert.equal(imgs[3].getAttribute("src"), null);
  assert.equal(unshown.images.length, 3);
});

test("only a task list's box is kept of the inputs, and it cannot be used", () => {
  const { el } = draw('- [x] done\n- [ ] open\n\n<input type="text" value="x"><input type="password"><input type="image" src="https://x/a.png"><input>');
  const inputs = Array.from(el.querySelectorAll("input"));
  assert.equal(inputs.length, 2);
  for (const i of inputs) {
    assert.equal(i.getAttribute("type"), "checkbox");
    assert.ok(i.hasAttribute("disabled"));
  }
});

test("footnotes are drawn as marks and a list of notes, numbered in the order referred to", () => {
  const { el } = draw("A claim.[^b] Another.[^a] And inline.^[Inline *note* text.]\n\n[^a]: Note A.\n[^b]: Note B,\n    continued.\n");
  assert.ok(!el.textContent!.includes("[^"));
  assert.ok(!el.textContent!.includes("^["));
  const marks = Array.from(el.querySelectorAll("sup.footnote-ref")).map((s) => s.textContent);
  assert.deepEqual(marks, ["1", "2", "3"]);
  const notes = Array.from(el.querySelectorAll(".footnotes li"));
  assert.deepEqual(
    notes.map((li) => [li.getAttribute("value"), li.innerHTML.replace(/<br>/g, " ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()]),
    [
      ["1", "Note B, continued."],
      ["2", "Note A."],
      ["3", "Inline note text."],
    ],
  );
  assert.equal(el.querySelector(".footnotes em")?.textContent, "note");
});

test("in Source text a chapter's notes are numbered across its blocks and shown where written", () => {
  const notes = newNotes(true);
  const a = draw("One.[^n1] Two.[^n2]", notes);
  const b = draw("[^n2]: The second.", notes);
  const c = draw("[^n1]: The first.", notes);
  assert.deepEqual(Array.from(a.el.querySelectorAll("sup.footnote-ref")).map((s) => s.textContent), ["1", "2"]);
  assert.equal(b.el.querySelector(".footnote-def")?.getAttribute("data-footnote-def"), "2");
  assert.equal(c.el.querySelector(".footnote-def")?.getAttribute("data-footnote-def"), "1");
  assert.equal(a.el.querySelector(".footnotes"), null);
});

test("math is kept as written, set apart; a dollar amount is not math", () => {
  const { el } = draw("Energy $E = mc^2$ costs $5 and $10.\n\n$$\n\\int_0^1 x\\,dx\n$$\n");
  const inline = Array.from(el.querySelectorAll("code.scholay-math")).map((c) => c.textContent);
  assert.deepEqual(inline, ["E = mc^2"]);
  assert.ok(el.textContent!.includes("$5 and $10"));
  assert.equal(el.querySelector("pre.scholay-math-block")?.textContent, "\\int_0^1 x\\,dx");
});

test("an Obsidian embed is a place the page says it cannot show", () => {
  const { el, unshown } = draw("Before ![[figures/market.png|300]] after ![[notes/interview.md]].");
  assert.deepEqual(
    unshown.embeds.map((e) => e.dataset.embed),
    ["figures/market.png", "notes/interview.md"],
  );
  assert.ok(!el.textContent!.includes("![["));
});

test("an embed's name cannot break out of its attribute", () => {
  const { el } = draw('![["><img src=x onerror=alert(1)>]]');
  assert.equal(el.querySelector("[onerror]"), null);
});
