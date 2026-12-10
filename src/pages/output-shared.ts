/**
 * What the Output and Data pages share, as the plugin's views have it (apps/obsidian/views/output.ts, progress.ts,
 * projects.ts): how a format, a size, a time and a status are shown, and the rows of a form in a dialog. Display
 * only: none of it decides anything.
 */
import { localeTag, t, tError } from "../i18n/index.ts";
import { notice } from "../ui/components.ts";
import { createDiv, createEl, createSpan } from "../ui/dom.ts";

/** A format's name as the page shows it (plugin, output.ts `formatLabel`). */
export const formatLabel = (f: string) => (f === "pdf" ? "PDF" : f === "word" ? "Word" : f === "html" ? "HTML" : f === "ppt" ? t("Slides") : f === "filing" ? "ZIP" : f);

/** The icon of a purpose or a file by its formats (plugin, projects.ts `formatIcon`). */
export const formatIcon = (formats: string[]) =>
  formats.includes("filing") ? "package" : formats.includes("ppt") ? "presentation" : formats.includes("html") ? "globe" : formats.includes("word") && !formats.includes("pdf") ? "file-pen-line" : "file-text";

/** A time as a date and hour in the interface's language; nothing for none. */
export const when = (at: number) => (at ? new Date(at).toLocaleString(localeTag()) : "");
export const day = (at: number) => new Date(at).toLocaleDateString(localeTag());

/** A size as the plugin's Output page writes it (KB or MB). */
export const size = (n: number) => (n > 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** A status as a small coloured label (plugin's `.scholay-status`). */
export const statusChip = (parent: HTMLElement, tone: string, text: string, title?: string) => createSpan(parent, { cls: `scholay-status is-${tone}`, text, attr: title ? { title } : {} });

/**
 * Call an operation that acts; an engine error is said in a notice and the call answers undefined, as the plugin's
 * `run` does with Obsidian's Notice.
 */
export async function act<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    notice(tError(e), { timeout: 8000, error: true });
    return undefined;
  }
}

/**
 * One row of a form in a dialog, as Obsidian's `Setting`: its name and description on the left, its control on
 * the right. Returns the element the control goes in.
 */
export function field(parent: HTMLElement, name: string, desc = "") {
  const item = createDiv(parent, "setting-item");
  const info = createDiv(item, "setting-item-info");
  if (name) createDiv(info, { cls: "setting-item-name", text: name });
  if (desc) createDiv(info, { cls: "setting-item-description", text: desc });
  return createDiv(item, "setting-item-control");
}

export function textField(parent: HTMLElement, name: string, o: { desc?: string; value?: string; placeholder?: string; type?: string } = {}) {
  const input = createEl(field(parent, name, o.desc), "input", { type: o.type ?? "text", placeholder: o.placeholder ?? "" });
  input.value = o.value ?? "";
  return input;
}

export function selectField(parent: HTMLElement, name: string, options: [string, string][], value = "", desc = "") {
  const select = createEl(field(parent, name, desc), "select", "dropdown");
  for (const [v, text] of options) createEl(select, "option", { value: v, text });
  select.value = value;
  return select;
}
