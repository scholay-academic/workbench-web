/**
 * A file of the project shown where the plugin opens it in Obsidian's editor (a file a change review or a tool call
 * names). The panel has no editor yet (ROADMAP W4): the file is read through `project.readFile` and shown, read only,
 * in a dialog. Nothing is written.
 */
import { t, tError } from "../i18n/index.ts";
import { button, dialog, notice } from "../ui/components.ts";
import { createDiv, createEl } from "../ui/dom.ts";

type Call = <T = any>(method: string, params?: unknown) => Promise<T>;

export async function showProjectFile(call: Call, projectId: string, rel: string, line?: number) {
  const from = line && line > 20 ? line - 20 : 1;
  let r: { path: string; from: number; lines: string; total: number; more: boolean };
  try {
    r = await call("project.readFile", { projectId, path: rel, from, lines: 2000 });
  } catch (e) {
    notice(tError(e), { error: true });
    return;
  }
  await dialog<null>({
    title: r.path,
    wide: true,
    dismissed: null,
    build: (content, buttons, done) => {
      const pre = createEl(createDiv(content, "scholay-file-view"), "pre", { cls: "scholay-tool-detail" });
      r.lines.split("\n").forEach((text, i) => {
        const n = r.from + i;
        const row = createDiv(pre, { cls: ["scholay-file-line", n === line ? "is-target" : ""] });
        createEl(row, "span", { cls: "scholay-file-line-number", text: String(n) });
        createEl(row, "span", { text: text || " " });
      });
      button(buttons, t("Close"), () => done(null), { cta: true });
      if (line) requestAnimationFrame(() => pre.querySelector(".is-target")?.scrollIntoView({ block: "center" }));
    },
  });
}
