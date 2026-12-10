/**
 * What the Source and Edition pages share (the plugin's views/source.ts and views/edition.ts): the shapes of what
 * `sources.overview` and `sources.page` return, the notice of an incomplete record, and the page list of the OCR
 * dialog. The notice with Undo is the panel's one, in src/ui/undo-notice.ts.
 */
import type { PageContext } from "../shell/context.ts";
import { createDiv, createEl, createSpan } from "../ui/dom.ts";
import { setIcon } from "../ui/icons.ts";

export type Box = { x: number; y: number; w: number; h: number };
export type Place = { page: number; offset: number };
export type Mark = { id: string; kind: "checked" | "hidden"; at: number };
export type Slice = {
  id: string;
  level: "section" | "paragraph" | "page" | "region";
  start: Place;
  end: Place;
  region?: { page: number; box: Box };
  boxes?: { page: number; box: Box }[];
  title?: string;
  text: string;
  note?: string;
  maker: "finder" | "person" | "assistant" | "import";
  foundFrom?: string;
  unreadable?: boolean;
};
export type Task = { id: string; kind: string; state: string; progress?: { done: number; total: number }; error?: string; params?: { assetId?: string } };

/** `sources.overview`. */
export type Overview = {
  assetId: string;
  itemId: string;
  name: string;
  title: string;
  incomplete: boolean;
  pages: { page: number; inUse: string | null; readable: boolean; why?: string }[];
  outline: { id: string; title: string; depth: number; page: number; endPage: number; basis?: string }[];
  stats: Record<string, any>;
  made: number;
  checks: number;
  checksHolding: number;
  tasks: Task[];
};
export type Check = { id: string; holds: boolean; at: number };
export type Made = Slice & { current: boolean; hidden: Mark | null; checks: Check[] };
/** `sources.page`. */
export type PageDetail = {
  page: {
    page: number;
    inUse: string | null;
    text: string;
    digest: string;
    readable: boolean;
    why?: string;
    lines?: { start: number; end: number; box: Box }[];
    layers: { layer: string; engine: string; languages?: string[]; readable: boolean; why?: string; confidence?: number }[];
  };
  count: number;
  found: Slice[];
  made: Made[];
  checks: Check[];
};

/** Is this event about this source: a change to it, or one of its background tasks? */
export function aboutSource(e: { type: string; [k: string]: unknown }, assetId: string, kind?: string) {
  if (e.type === "sources/changed" && e.assetId === assetId) return true;
  if (e.type !== "tasks/changed") return false;
  const task = e.task as Task | undefined;
  return task?.params?.assetId === assetId && (!kind || task.kind === kind);
}

/**
 * A record that still lacks its title or its authors says so on its source's page, with the way to complete it
 * (plugin: `incompleteNotice`). The link opens the record's own page (`#/record?item=<itemId>`, the plugin's RecordModal), where it is completed.
 */
export function incompleteNotice(root: HTMLElement, ctx: PageContext, open: () => void) {
  const box = createDiv(root, "scholay-notice");
  setIcon(createSpan(box), "info");
  createSpan(box, { text: ctx.t("This record is not complete yet: its title is the file's name, or it has no authors.") });
  const link = createEl(box, "a", { text: ctx.t("Complete the record"), href: "#" });
  link.onclick = (ev) => {
    ev.preventDefault();
    open();
  };
}

/** The pages a person names in the OCR dialog ("1-10, 15"), within the source (the plugin's `parseRange`). */
export function parseRange(text: string, max: number) {
  const out = new Set<number>();
  for (const part of text.split(/[,，\s]+/u)) {
    const m = /^(\d+)(?:\s*[-–]\s*(\d+))?$/u.exec(part.trim());
    if (!m) continue;
    const a = Number(m[1]),
      b = Number(m[2] ?? m[1]);
    for (let n = Math.min(a, b); n <= Math.max(a, b); n++) if (n >= 1 && n <= max) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}
