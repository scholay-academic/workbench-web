/**
 * The template, inspected by its sources (plugin, views/template.ts; distillation, 6.6): what is declared and what is
 * documented, each with where it stands. It is the same inspection an assistant gets (template.inspect), and it never
 * says what the built pages look like. The layout is the plugin's: the facts as marks, the notes in a box, then a
 * key/value table per file, folded by group; a row opens its source at its line (template.source). It writes nothing.
 */
import type { PageContext, PageMeta } from "../shell/context.ts";
import { dialog, pageHead } from "../ui/components.ts";
import { createDiv, createEl, createSpan } from "../ui/dom.ts";
import { setIcon } from "../ui/icons.ts";

export const meta: PageMeta = { id: "template", title: /* i18n */ "Template", icon: "ruler", section: "works", needsProject: true };

type Overview = {
  format: "latex" | "markdown";
  entry?: string;
  template?: string;
  templateVersion?: string;
  wordEngine: "native-thesis" | "pandoc";
  citationMode: "footnotes" | "numeric" | "author-date" | "unknown";
  parameters: { group: "declarations" | "documented" | "manuscript" | "defaults"; name: string; value: string; source: string; line?: number }[];
  sources: { path: string; role: string; version: string; bytes: number }[];
  issues: { message: string; text: string; vars?: Record<string, string> }[];
};

/** A dotted or underscored name (or a path), set so that a narrow column breaks it after a dot, an underscore or a slash rather than inside a word. */
function breakable(el: HTMLElement, name: string, after = /(?<=[._])/) {
  for (const part of name.split(after)) {
    el.append(part);
    createEl(el, "wbr");
  }
  el.lastChild?.remove();
  return el;
}

/** Where a path or a value may break: after a slash, a dot or an underscore. */
const pathBreaks = /(?<=[/._])/;

/** A row of the inspection that opens its source where it stands, by click or by the keyboard. */
function row(parent: HTMLElement, go: () => void, cls = "") {
  const r = createDiv(parent, { cls: `scholay-param-row ${cls}`.trim(), attr: { role: "button", tabindex: "0" } });
  r.onclick = (ev) => {
    if ((ev.target as HTMLElement).closest("a")) return;
    go();
  };
  r.onkeydown = (ev) => {
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      go();
    }
  };
  return r;
}

export async function mount(container: HTMLElement, ctx: PageContext) {
  const { t, tc } = ctx;
  const projectId = ctx.project?.id ?? null;
  const modeLabel = (m: Overview["citationMode"]) =>
    m === "footnotes" ? t("page-bottom footnotes") : m === "numeric" ? t("numbered references") : m === "author-date" ? t("author and date in the text") : t("not determined from the sources");
  const groupLabel = (g: string) =>
    g === "documented" ? t("Documented parameters") : g === "manuscript" ? t("The manuscript's settings") : g === "defaults" ? t("The template's defaults") : t("Declarations in the sources");
  const roleLabel = (r: string) =>
    ({
      entry: t("main entry"),
      included: t("included source"),
      package: t("local package"),
      documented: t("documented parameters"),
      stylesheet: t("HTML stylesheet"),
      manuscript: t("manuscript settings"),
      template: t("template source"),
      defaults: t("template defaults"),
      "citation-style": t("citation style"),
      "word-reference": t("Word reference document"),
      filter: t("filter"),
    })[r] ?? r;

  /** One inspected source, read from the engine a page at a time (the plugin's SourceModal). */
  const openSource = (path: string, line?: number) =>
    dialog<void>({
      title: path,
      wide: true,
      dismissed: undefined,
      build: (content, buttons) => {
        buttons.remove();
        const from = Math.max(1, (line ?? 1) - 8);
        ctx.call<{ from: number; lines: number; text: string; version: string }>("template.source", { projectId, path, from, lines: 400 }).then(
          (r) => {
            createDiv(content, { cls: "scholay-meta", text: t("Lines {from} to {to} of {lines} · digest {version}", { from: r.from, to: Math.min(r.lines, r.from + 399), lines: r.lines, version: r.version.slice(0, 12) }) });
            const pre = createEl(content, "pre", { cls: "scholay-version-text" });
            r.text.split("\n").forEach((text, i) => {
              const n = r.from + i;
              createDiv(pre, { cls: n === line ? "scholay-source-line is-here" : "scholay-source-line", text: `${String(n).padStart(5)}  ${text}` });
            });
            pre.querySelector(".is-here")?.scrollIntoView({ block: "center" });
          },
          (e) => void createEl(content, "p", { cls: "scholay-error", text: ctx.tError(e) }),
        );
      },
    });

  let filter = "";
  let drawing = 0;
  const root = createDiv(container, "scholay-page scholay-template");

  const refresh = async () => {
    const n = ++drawing;
    const fresh = createDiv(null);
    const show = () => {
      if (n !== drawing || ctx.signal.aborted) return false;
      root.replaceChildren(...fresh.childNodes);
      return true;
    };
    if (!projectId) {
      pageHead(fresh, "ruler", t("Template"));
      createEl(fresh, "p", { cls: "scholay-empty", text: t("No project is open. Choose one under Projects, on the left.") });
      show();
      return;
    }
    let r: Overview;
    try {
      r = await ctx.call<Overview>("template.inspect", { projectId });
    } catch (e) {
      pageHead(fresh, "ruler", t("Template"));
      createEl(fresh, "p", { cls: "scholay-error", text: ctx.tError(e) });
      show();
      return;
    }
    const scroll = root.querySelector<HTMLElement>(".scholay-page-body")?.scrollTop ?? 0;

    // The header: what is inspected, and inspecting it again.
    const title = r.format === "latex" ? r.entry || t("Template") : r.template ? t("Template {name}", { name: r.template }) : t("Template");
    const actions = pageHead(fresh, "ruler", title);
    createEl(actions, "button", { text: t("Inspect again") }).onclick = () => void refresh();

    const body = createDiv(fresh, "scholay-page-body scholay-template-body");
    // What the template does, as marks; then what the inspection cannot say.
    const facts = createDiv(body, "scholay-template-facts");
    for (const text of [
      t("Citations: {mode}", { mode: modeLabel(r.citationMode) }),
      r.wordEngine === "native-thesis" ? t("Word by the native thesis exporter") : t("Word through Pandoc"),
      r.templateVersion ? t("school formatting {version}", { version: r.templateVersion }) : "",
    ])
      if (text) createSpan(facts, { cls: "scholay-fact", text });
    if (r.issues.length) {
      const notes = createDiv(body, "scholay-template-notes");
      setIcon(createSpan(notes, "scholay-template-notes-icon"), "info");
      const list = createEl(notes, "ul");
      for (const i of r.issues) createEl(list, "li", { text: t(i.text, i.vars) });
    }

    const search = createEl(body, "input", { cls: "scholay-template-filter", type: "search", placeholder: t("Filter by name, value or file"), attr: { "aria-label": t("Filter by name, value or file") } });
    search.value = filter;
    const lists = createDiv(body, "scholay-template-lists");
    const render = () => {
      lists.replaceChildren();
      const q = filter.trim().toLocaleLowerCase();
      const shown = r.parameters.filter((p) => !q || `${p.name} ${p.value} ${p.source}`.toLocaleLowerCase().includes(q));
      for (const group of ["documented", "manuscript", "defaults", "declarations"] as const) {
        const of = shown.filter((p) => p.group === group);
        if (!of.length) continue;
        const d = createEl(lists, "details", { cls: "scholay-param-group", attr: group !== "declarations" || q ? { open: "" } : {} });
        createEl(d, "summary", { cls: "scholay-section-head", text: `${groupLabel(group)} (${of.length})` });
        // One box per file: its name once, then its entries.
        const byFile = new Map<string, Overview["parameters"]>();
        for (const p of of.slice(0, 400)) byFile.set(p.source, [...(byFile.get(p.source) ?? []), p]);
        for (const [source, params] of byFile) {
          const file = createDiv(d, "scholay-param-file");
          const head = createDiv(file, "scholay-param-file-head");
          setIcon(createSpan(head, "scholay-param-file-icon"), "file-text");
          const a = createEl(head, "a", { text: source, href: "#" });
          a.onclick = (ev) => {
            ev.preventDefault();
            void openSource(source);
          };
          createSpan(head, { cls: "scholay-meta", text: String(params.length) });
          if (group === "declarations") {
            for (const p of params) {
              const line = row(file, () => void openSource(p.source, p.line), "is-declaration");
              createSpan(line, { cls: "scholay-param-line is-shown", text: p.line ? `${p.line}` : "" });
              createEl(line, "pre", { cls: "scholay-param-code", text: p.value.length > 600 ? p.value.slice(0, 600) + " …" : p.value });
            }
            continue;
          }
          // Dotted names are set out under their first part (document., page.), where a file has more than one.
          const prefixOf = (name: string) => (name.includes(".") ? name.slice(0, name.indexOf(".")) : "");
          const prefixes = new Set(params.map((p) => prefixOf(p.name)));
          const split = prefixes.size > 1 || (prefixes.size === 1 && !prefixes.has("") && params.length > 1);
          let last: string | null = null;
          for (const p of split ? [...params].sort((a, b) => [...prefixes].indexOf(prefixOf(a.name)) - [...prefixes].indexOf(prefixOf(b.name))) : params) {
            const prefix = prefixOf(p.name);
            if (split && prefix !== last) {
              createDiv(file, { cls: "scholay-param-prefix", text: prefix ? `${prefix}.` : "" });
              last = prefix;
            }
            const line = row(file, () => void openSource(p.source, p.line));
            breakable(createSpan(line, { cls: "scholay-param-key", attr: { title: p.name } }), split && prefix ? p.name.slice(prefix.length + 1) : p.name);
            breakable(createSpan(line, { cls: "scholay-param-value" + (p.value.trim() ? "" : " is-empty") }), p.value.trim() ? p.value : "—", pathBreaks);
            createSpan(line, { cls: "scholay-param-line", text: p.line ? `${p.line}` : "" });
          }
        }
        if (of.length > 400) createDiv(d, { cls: "scholay-meta", text: t("Showing the first 400 of {count}", { count: of.length }) });
      }
      if (!shown.length) createEl(lists, "p", { cls: "scholay-empty", text: t("Nothing matches.") });
    };
    search.oninput = () => {
      filter = search.value;
      render();
    };
    render();

    const sources = createEl(body, "details", { cls: "scholay-param-group" });
    createEl(sources, "summary", { cls: "scholay-section-head", text: t("Inspected sources ({count})", { count: r.sources.length }) });
    const files = createDiv(sources, "scholay-param-file");
    for (const s of r.sources) {
      const line = row(
        files,
        () => {
          if (s.role === "word-reference") ctx.notice(t("A Word reference document is not text; open it in Word to see its styles"));
          else void openSource(s.path);
        },
        "is-source",
      );
      breakable(createSpan(line, "scholay-param-value"), s.path, pathBreaks);
      createSpan(line, { cls: "scholay-fact", text: roleLabel(s.role) });
      createSpan(line, { cls: "scholay-meta", text: [tc(s.bytes, "{count} byte", "{count} bytes"), s.version.slice(0, 12)].join(" · ") });
    }
    if (show()) body.scrollTop = scroll;
  };

  ctx.onEvent((e) => {
    if (projectId && e.type === "manuscript/changed" && e.projectId === projectId) void refresh();
  });
  await refresh();
}
