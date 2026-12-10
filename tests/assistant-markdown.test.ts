// An agent's words drawn in the Assistant (src/ui/markdown.ts, renderAgentMarkdown): held more tightly than a chapter.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";

const window = new Window({ url: "http://127.0.0.1/" });
Object.assign(globalThis, { DOMParser: window.DOMParser, document: window.document, Node: window.Node });
const { renderAgentMarkdown } = await import("../src/ui/markdown.ts");

const draw = (text: string) => renderAgentMarkdown(window.document.createElement("div") as unknown as HTMLElement, text);

test("only http and https links are made clickable", () => {
  const el = draw("[ok](https://example.org/a) [js](javascript:alert(1)) [data](data:text/html;base64,PHNjcmlwdD4=) [file](file:///etc/passwd)");
  const links = [...el.querySelectorAll("a")];
  assert.deepEqual(
    links.map((a) => a.getAttribute("href")),
    ["https://example.org/a"],
  );
  assert.equal(links[0].getAttribute("rel"), "noopener noreferrer");
  // The others stay as their words.
  assert.match(el.textContent!, /js/);
  assert.match(el.textContent!, /data/);
  assert.match(el.textContent!, /file/);
  assert.equal(el.innerHTML.includes("javascript:"), false);
});

test("HTML in an agent's text stays text", () => {
  const el = draw('Look: <img src=x onerror="alert(1)"> and <script>alert(2)</script>\n\n<b>bold?</b>');
  assert.equal(el.querySelector("img"), null);
  assert.equal(el.querySelector("script"), null);
  assert.equal(el.querySelector("b"), null);
  assert.match(el.textContent!, /<img src=x onerror="alert\(1\)">/);
  assert.match(el.textContent!, /<script>alert\(2\)<\/script>/);
});

test("images: a raster data image is drawn, a web image is a link, anything else its alternative text", () => {
  const png = "data:image/png;base64,iVBORw0KGgo=";
  const el = draw(`![a dot](${png}) ![web](https://example.org/x.png) ![svg](data:image/svg+xml;base64,PHN2Zz4=) ![js](javascript:alert(1))`);
  const imgs = [...el.querySelectorAll("img")];
  assert.equal(imgs.length, 1);
  assert.equal(imgs[0].getAttribute("src"), png);
  assert.equal(imgs[0].getAttribute("alt"), "a dot");
  assert.deepEqual(
    [...el.querySelectorAll("a")].map((a) => [a.getAttribute("href"), a.textContent]),
    [["https://example.org/x.png", "web"]],
  );
  assert.equal(el.innerHTML.includes("svg+xml"), false);
  assert.equal(el.innerHTML.includes("javascript:"), false);
  assert.equal(el.textContent!.includes("!"), false);
});

test("fenced code keeps its text, emphasis inside it is not read", () => {
  const el = draw("Before\n\n```ts\nconst a = **b** < c && `d`;\n<script>x</script>\n```\nAfter");
  const code = el.querySelector("pre > code")!;
  // marked ends a code block with a line break, which a <pre> does not show.
  assert.equal(code.textContent!.replace(/\n$/, ""), "const a = **b** < c && `d`;\n<script>x</script>");
  assert.equal(code.getAttribute("class"), "language-ts");
  assert.equal(el.querySelector("strong"), null);
  assert.equal(el.querySelectorAll("p").length, 2);
});

test("a table has its head and rows", () => {
  const el = draw("| Name | Count |\n| --- | ---: |\n| a | **1** |\n| b | 2 |");
  assert.deepEqual(
    [...el.querySelectorAll("thead th")].map((c) => c.textContent),
    ["Name", "Count"],
  );
  assert.deepEqual(
    [...el.querySelectorAll("tbody tr")].map((r) => [...r.querySelectorAll("td")].map((c) => c.textContent)),
    [
      ["a", "1"],
      ["b", "2"],
    ],
  );
  assert.ok(el.querySelector("tbody td strong"));
});

test("nested and ordered lists", () => {
  const el = draw("- one\n  - one.a\n  - one.b\n- two\n\n3. three\n4. four");
  const ul = el.querySelector("ul")!;
  assert.equal(ul.children.length, 2);
  const nested = ul.children[0].querySelector("ul")!;
  assert.deepEqual(
    [...nested.querySelectorAll("li")].map((li) => li.textContent),
    ["one.a", "one.b"],
  );
  const ol = el.querySelector("ol")!;
  assert.equal(ol.getAttribute("start"), "3");
  assert.equal(ol.children.length, 2);
});

test("headings, quotes and inline marks", () => {
  const el = draw("## Title ##\n> quoted *word*\n\nSome `code`, **bold** and _it_.");
  assert.equal(el.querySelector("h2")!.textContent, "Title");
  assert.equal(el.querySelector("blockquote em")!.textContent, "word");
  const p = [...el.children].find((c) => c.tagName === "P")!;
  assert.equal(p.querySelector("code")!.textContent, "code");
  assert.equal(p.querySelector("strong")!.textContent, "bold");
  assert.equal(p.querySelector("em")!.textContent, "it");
});

test("a chapter's notes, math and embeds are not read in an agent's text; mailto is not a link", () => {
  const el = draw("Costs $5 and $x$ here[^1] ![[photo.png]] [mail](mailto:a@b.c)\n\n[^1]: note");
  assert.equal(el.querySelector("sup, code, .scholay-embed, a"), null);
  assert.match(el.textContent!, /\$x\$/);
  assert.match(el.textContent!, /!\[\[photo\.png\]\]/);
});

test("only the Markdown the Assistant drew before: no bare address linked, no strikethrough, rule, underlined heading or task box", () => {
  const el = draw("See www.example.invalid and https://example.invalid/a and <https://example.invalid/b>, ~~gone~~.\n\nTitle\n===\n\n---\n\n- [ ] open\n- [x] done");
  assert.equal(el.querySelector("a, del, s, hr, h1, h2, input"), null);
  assert.match(el.textContent!, /www\.example\.invalid/);
  assert.match(el.textContent!, /~~gone~~/);
  assert.match(el.textContent!, /Title\s*===/);
  assert.deepEqual(
    [...el.querySelectorAll("li")].map((li) => li.textContent!.trim()),
    ["[ ] open", "[x] done"],
  );
});
