/**
 * A patent application's checks and its amendments since filing (plugin, views/patent.ts), each a list the person
 * reads. The panel holds no rule: the engine's `patent.check` and `patent.amendments` say what is wrong and what
 * changed. The plugin opens a row's part in its editor; the panel has no editor yet, so a row names the part and
 * line and opens nothing. Offered from the Output page's head when the project's summary says it is an application.
 */
import type { PageContext } from "../shell/context.ts";
import { day } from "./output-shared.ts";
import { dialog, loading } from "../ui/components.ts";
import { createDiv, createEl, createSpan } from "../ui/dom.ts";

type Values = Record<string, string | number>;
type Problem = { check: "claims" | "numerals" | "form"; part: string; line: number; message: string; values?: Values };
type Check = { kind: string; claims: { n: number }[]; independent: number[]; numerals: { ref: string; name: string; uses: number; figures: string[] }[]; views: { name: string; file: string }[]; problems: Problem[] };
type Amendments = {
  delivery: { title: string; createdAt: number };
  parts: { path: string; role: string; status: string; added: { line: number; text: string }[]; removed: string[] }[];
  views: { index: number; name: string; status: string; filedName?: string }[];
  flags: { path: string; line: number; message: string; values?: Values; certain: boolean }[];
  changed: boolean;
};

const checkNames: Record<Problem["check"], string> = { claims: /*i18n*/ "Claims", numerals: /*i18n*/ "Reference numerals", form: /*i18n*/ "Form" };
const statusNames: Record<string, string> = {
  changed: /*i18n*/ "changed",
  added: /*i18n*/ "added",
  removed: /*i18n*/ "removed",
  replaced: /*i18n*/ "replaced",
  renamed: /*i18n*/ "renamed",
};
/** The names of a manuscript's part roles, as the plugin shows them (packages/core/genres.ts `partRoleNames`). */
const partRoleNames: Record<string, string> = {
  chapter: /*i18n*/ "Chapter",
  abstract: /*i18n*/ "Abstract",
  appendix: /*i18n*/ "Appendix",
  section: /*i18n*/ "Section",
  claims: /*i18n*/ "Claims",
  description: /*i18n*/ "Description",
  drawings: /*i18n*/ "Drawings",
  "abstract-drawing": /*i18n*/ "Abstract drawing",
  views: /*i18n*/ "Views",
  "brief-description": /*i18n*/ "Brief description",
  request: /*i18n*/ "Request",
};
const fileName = (p: string) => p.split("/").pop() ?? p;

/** The checks of the application's form, grouped by check. */
export function patentChecksDialog(ctx: PageContext, projectId: string) {
  const { t, tError } = ctx;
  return dialog<void>({
    title: t("The application's checks"),
    wide: true,
    dismissed: undefined,
    build: (el) => {
      el.classList.add("scholay-patent-modal");
      const wait = loading(el);
      void ctx.call<Check>("patent.check", { projectId }).then(
        (c) => {
          wait.remove();
          const facts =
            c.kind === "design"
              ? t("{count} views", { count: c.views.length })
              : `${t("{count} claims, {independent} independent", { count: c.claims.length, independent: c.independent.length })} · ${t("{count} reference numerals", { count: c.numerals.length })}`;
          createDiv(el, { cls: "scholay-meta", text: facts });
          createDiv(el, { cls: "scholay-meta", text: t("These are the checks of the application's form. Whether a claim is new, inventive or supported is yours to judge.") });
          if (!c.problems.length) createEl(el, "p", { text: t("Nothing to look at.") });
          for (const check of ["claims", "numerals", "form"] as const) {
            const list = c.problems.filter((p) => p.check === check);
            if (!list.length) continue;
            createEl(el, "h4", { text: `${t(checkNames[check])} (${list.length})` });
            const ul = createEl(el, "ul", "scholay-patent-list");
            for (const p of list) {
              const li = createEl(ul, "li");
              createSpan(li, { cls: "scholay-patent-where", text: `${fileName(p.part)}:${p.line}`, attr: { title: p.part } });
              createSpan(li, { text: t(p.message, p.values) });
            }
          }
          if (c.numerals.length) {
            createEl(el, "h4", { text: t("Reference numerals") });
            const table = createEl(el, "table", "scholay-patent-table");
            for (const n of c.numerals) {
              const tr = createEl(table, "tr");
              createEl(tr, "td", { text: n.ref });
              createEl(tr, "td", { text: n.name });
              createEl(tr, "td", { text: n.figures.join(", ") || "–", cls: n.figures.length ? "" : "is-warning" });
            }
          }
        },
        (e) => {
          wait.remove();
          createDiv(el, { cls: "scholay-meta is-warning", text: tError(e) });
        },
      );
    },
  });
}

/** What changed since the filed delivery, and what needs the person's judgement. */
export function amendmentsDialog(ctx: PageContext, projectId: string) {
  const { t, tError } = ctx;
  return dialog<void>({
    title: t("Since filing"),
    wide: true,
    dismissed: undefined,
    build: (el) => {
      el.classList.add("scholay-patent-modal");
      const wait = loading(el);
      void ctx.call<Amendments>("patent.amendments", { projectId }).then(
        (a) => {
          wait.remove();
          createDiv(el, { cls: "scholay-meta", text: t("Compared with {title}, delivered {date}.", { title: a.delivery.title, date: day(a.delivery.createdAt) }) });
          createDiv(el, { cls: "scholay-meta", text: t("An amendment may not go beyond what was filed. What is certainly beyond it is marked in red; the rest is for you to judge.") });
          if (!a.changed) {
            createEl(el, "p", { text: t("Nothing has changed since filing.") });
            return;
          }
          const ul = createEl(el, "ul", "scholay-patent-list");
          for (const v of a.views.filter((x) => x.status !== "same")) {
            const li = createEl(ul, "li");
            createSpan(li, { cls: "scholay-patent-where", text: t("View {index}", { index: v.index }) });
            createSpan(li, { text: `${v.name}${v.filedName ? ` (${v.filedName})` : ""}: ${t(statusNames[v.status] ?? v.status)}` });
          }
          for (const p of a.parts.filter((x) => x.status !== "same")) {
            const li = createEl(ul, "li");
            createSpan(li, { cls: "scholay-patent-where", text: partRoleNames[p.role] ? t(partRoleNames[p.role]) : p.role });
            createSpan(li, { text: `${fileName(p.path)}: ${t(statusNames[p.status] ?? p.status)}${p.added.length || p.removed.length ? ` (+${p.added.length} −${p.removed.length})` : ""}` });
          }
          if (a.flags.length) {
            createEl(el, "h4", { text: t("For your judgement") });
            const fl = createEl(el, "ul", "scholay-patent-list");
            for (const f of a.flags) {
              const li = createEl(fl, "li", { cls: f.certain ? "is-warning" : "" });
              createSpan(li, { cls: "scholay-patent-where", text: `${fileName(f.path)}:${f.line}`, attr: { title: f.path } });
              createSpan(li, { text: t(f.message, f.values) });
            }
          }
        },
        (e) => {
          wait.remove();
          createDiv(el, { cls: "scholay-meta is-warning", text: tError(e) });
        },
      );
    },
  });
}
