/**
 * Data (plugin, views/data.ts): everything of the project that is not the manuscript. The datasets registered for
 * analysis and writing as cards, data registered outside the vault, records moved to the project's collections,
 * then the files kept in the project's data, notes and figures folders. A kind of file gets a page of its own only
 * when it proves to matter.
 *
 * The plugin reads the project's folders through Obsidian's vault; the panel reads them through the engine
 * (`project.files`, one folder page at a time), and shows a file's text through `project.readFile`.
 */
import type { PageContext, PageMeta } from "../shell/context.ts";
import { t, tc, tError } from "../i18n/index.ts";
import { button, dialog, loading, notice, page, pathBox, suggest } from "../ui/components.ts";
import { createDiv, createEl, createSpan } from "../ui/dom.ts";
import { setIcon } from "../ui/icons.ts";
import { day, selectField, textField } from "./output-shared.ts";

export const meta: PageMeta = { id: "data", title: /* i18n */ "Data", icon: "database", section: "contents", needsProject: true };

type DatasetVersion = {
  id: string;
  title: string;
  sourcePath: string;
  rows: number;
  columns: string[];
  registeredAt: number;
  selectedForWriting?: boolean;
  link?: { url: string; pin?: { kind: string; value: string }; openUrl: string; exact: boolean };
};

type OutsideRecord = {
  id: string;
  title: string;
  path: string;
  kind: "file" | "folder";
  files: number;
  bytes: number;
  registeredAt: number;
  supersedes?: string;
  skipped: string[];
  lastCheck?: { at: number; state: "same" | "changed" | "missing" | "unreadable"; full: boolean; changed: number; added: number; removed: number; examples: { changed: string[]; added: string[]; removed: string[] } };
};

type Moved = { itemId: string; title: string; collection: string; to: { kind: string; path?: string }; reason: string; files: number };
type Entry = { name: string; path: string; kind: "file" | "folder" };

/** The names of the library's collections (plugin, library.ts `collectionLabel`). */
const collectionLabel: Record<string, string> = { manuscripts: /*i18n*/ "Manuscripts", data: /*i18n*/ "Data", works: /*i18n*/ "Works" };

/**
 * The web address a linked dataset's Open button may go to: http or https only. The panel opens no file itself (a
 * file is opened or shown only through the engine's `open` and `reveal` host requests, which the engine checks and
 * the host carries out), so an address of any other scheme (`file:`, `javascript:`, an application's own) gets no
 * button, whatever the record holds.
 */
export function webLink(url: string): string | null {
  try {
    const u = new URL(url.trim());
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

/** A size in bytes as KB, MB or GB (plugin's `sizeText`). */
function sizeText(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let n = bytes / 1024;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(n < 10 ? 1 : 0)} ${units[i]}`;
}

/** The folders of a project that are not its manuscript, shown with their files (the plugin's list). */
const folders = ["data", "notes", "figures"];

/**
 * Every file under a folder of the project, through the engine's one-folder pages. Null when the folder is not
 * there. At most `limit` folder pages are read, so a huge tree cannot hold the page.
 */
async function walk(ctx: PageContext, projectId: string, dir: string, limit = 200): Promise<Entry[] | null> {
  const files: Entry[] = [];
  const queue = [dir];
  let calls = 0;
  while (queue.length && calls < limit) {
    const d = queue.shift()!;
    for (let pageNo = 1; calls < limit; pageNo++) {
      calls++;
      let r: { entries: Entry[]; more: boolean };
      try {
        r = await ctx.call("project.files", { projectId, dir: d, page: pageNo });
      } catch (e) {
        if (d === dir && (e as { code?: string })?.code === "not_found") return null;
        throw e;
      }
      for (const e of r.entries) if (e.kind === "file") files.push(e);
      else queue.push(e.path);
      if (!r.more) break;
    }
  }
  return files;
}

/** Choose a CSV file of the project (the plugin's CsvPicker): its project path, or null. */
export async function pickProjectCsv(ctx: PageContext, projectId: string): Promise<string | null> {
  const csv = ((await walk(ctx, projectId, "").catch((e) => (notice(tError(e), { error: true }), [] as Entry[]))) ?? []).filter((f) => /\.csv$/i.test(f.name));
  csv.sort((a, b) => a.path.localeCompare(b.path));
  const chosen = await suggest<Entry>({
    placeholder: t("A CSV file of this project"),
    suggest: async (query) => {
      const q = query.trim().toLowerCase();
      return csv.filter((f) => f.path.toLowerCase().includes(q));
    },
    render: (f, el) => createDiv(el, { cls: "scholay-title", text: f.path }),
    empty: () => (csv.length ? t("Nothing matches.") : t("No CSV file is in this project.")),
    signal: ctx.signal,
  });
  return chosen?.path ?? null;
}

export async function mount(container: HTMLElement, ctx: PageContext) {
  const projectId = ctx.project!.id;
  let turn = 0;

  const refresh = async () => {
    const mine = ++turn;
    const wait = container.firstChild ? null : loading(container);
    let versions: DatasetVersion[] = [];
    let outside: OutsideRecord[] = [];
    let moved: Moved[] = [];
    let files: { name: string; files: Entry[] }[] = [];
    let error: unknown = null;
    try {
      versions = (await ctx.call<{ versions: DatasetVersion[] }>("datasets.list", { projectId })).versions;
      [outside, moved, files] = await Promise.all([
        ctx.call<{ records: OutsideRecord[] }>("outside.list", { projectId }).then((r) => r.records, () => [] as OutsideRecord[]),
        ctx.call<Moved[]>("collections.of", { projectId }).catch(() => [] as Moved[]),
        Promise.all(folders.map(async (name) => ({ name, files: await walk(ctx, projectId, name) }))).then((l) =>
          l.filter((x): x is { name: string; files: Entry[] } => x.files !== null),
        ),
      ]);
    } catch (e) {
      error = e;
    }
    if (mine !== turn || ctx.signal.aborted) return;
    wait?.remove();
    const scroll = container.querySelector(".scholay-page-body")?.scrollTop ?? 0;
    container.replaceChildren();
    const p = page(container, "database", t("Data"));
    p.root.classList.add("scholay-data");
    const body = p.body;
    if (error) {
      createEl(body, "p", { cls: "scholay-error", text: tError(error) });
      return;
    }

    // Datasets: one card per file, its latest version first.
    const head = createDiv(body, "scholay-section-head scholay-data-head");
    createSpan(head, { text: t("Registered datasets") });
    button(head, t("Add a link"), () => void addLink());
    const bySource = new Map<string, DatasetVersion[]>();
    const grid = createDiv(body, "scholay-data-cards");
    for (const v of [...versions].sort((a, b) => b.registeredAt - a.registeredAt)) bySource.set(v.sourcePath, [...(bySource.get(v.sourcePath) ?? []), v]);
    if (!bySource.size) createDiv(body, { cls: "scholay-meta scholay-note", text: t("No dataset is registered yet. Register one from the Output page to use it in an analysis.") });
    // One card a dataset: its name and size; the file by its name, its folder on hover; whether writing uses it.
    for (const [source, list] of bySource) {
      const v = list[0];
      const card = createDiv(grid, "scholay-data-card");
      const top = createDiv(card, "scholay-data-card-head");
      setIcon(createSpan(top, "scholay-data-icon"), v.link ? "link" : "table");
      createSpan(top, { cls: "scholay-title", text: v.title || source, attr: { title: v.title || source } });
      const what = v.link
        ? [hostOf(v.link.url), v.link.pin ? v.link.pin.value.slice(0, 12) : t("version not given"), v.link.pin && !v.link.exact ? t("the page may have changed") : ""]
        : [tc(v.rows, "{count} row", "{count} rows"), tc(v.columns.length, "{count} column", "{count} columns")];
      createDiv(card, { cls: "scholay-meta", text: [...what, tc(list.length, "{count} version", "{count} versions")].filter(Boolean).join(" · ") });
      const foot = createDiv(card, "scholay-data-card-line");
      if (!v.link) createSpan(foot, { cls: "scholay-data-path", text: source.split("/").pop()!, attr: { title: source } });
      if (v.selectedForWriting) createSpan(foot, { cls: "scholay-data-used", text: t("used for writing") });
      const url = v.link ? webLink(v.link.openUrl) : null;
      if (url) {
        const open = button(createDiv(card, "scholay-data-card-foot"), t("Open"), () => window.open(url, "_blank", "noopener,noreferrer"));
        open.title = url;
      }
    }

    // Data outside the vault: registered by path and digest, never copied.
    outsideSection(body, outside);

    // Records moved out of the library to this project's collections: data whose files the library keeps,
    // manuscripts and works with where they are now.
    if (moved.length) {
      createDiv(body, { cls: "scholay-section-head", text: t("Records in this project's collections") });
      // Records moved for the same reason share it: said once above them, not under each.
      const byReason = new Map<string, Moved[]>();
      for (const m of moved) byReason.set(m.reason, [...(byReason.get(m.reason) ?? []), m]);
      for (const [reason, group] of byReason) {
        createDiv(body, { cls: "scholay-meta scholay-note scholay-data-reason", text: t(reason) });
        const list = createDiv(body, "scholay-data-list");
        for (const m of group) {
          const row = createDiv(list, "scholay-data-row");
          setIcon(createSpan(row, "scholay-data-icon"), m.collection === "data" ? "database" : m.collection === "works" ? "package" : "file-text");
          const main = createDiv(row, "scholay-data-main");
          createDiv(main, { cls: "scholay-title", text: m.title });
          // A path named by its digest is cut to the digest's first characters; the whole path on hover.
          const where = m.to.path ? m.to.path.replace(/[0-9a-f]{16,}/g, (h) => `${h.slice(0, 8)}…`) : "";
          const meta = createDiv(main, {
            cls: "scholay-meta",
            text: [collectionLabel[m.collection] ? t(collectionLabel[m.collection]) : m.collection, where, m.files ? tc(m.files, "{count} file", "{count} files") : ""].filter(Boolean).join(" · "),
          });
          if (m.to.path) meta.title = m.to.path;
        }
      }
    }

    // The other files of the project, by folder.
    createDiv(body, { cls: "scholay-section-head", text: t("Files in the project") });
    let any = false;
    for (const { name, files: list } of files) {
      const group = createDiv(body, "scholay-data-group");
      const fh = createDiv(group, "scholay-data-folder");
      setIcon(createSpan(fh, "scholay-data-icon"), "folder");
      createSpan(fh, { cls: "scholay-title", text: `${name}/` });
      createSpan(fh, { cls: "scholay-meta", text: tc(list.length, "{count} file", "{count} files") });
      if (list.length) any = true;
      for (const f of [...list].sort((a, b) => a.path.localeCompare(b.path)).slice(0, 200)) {
        const link = createEl(group, "a", { cls: "scholay-data-file", href: "#", text: f.path.slice(name.length + 1) });
        link.onclick = (ev) => {
          ev.preventDefault();
          void showFile(f);
        };
      }
    }
    if (!any) createDiv(body, { cls: "scholay-empty", text: t("The project's data, notes and figures folders are empty.") });
    body.scrollTop = scroll;
  };

  const hostOf = (url: string) => {
    try {
      return new URL(url).hostname;
    } catch {
      return url;
    }
  };

  /**
   * A file of the project, where the plugin opens it in a tab: its full path to copy, and its text as the engine
   * reads it (`project.readFile`); a file the engine does not read as text shows its path alone.
   */
  function showFile(f: Entry) {
    const full = `${ctx.project!.root.replace(/\/$/, "")}/${f.path}`;
    return dialog<void>({
      title: f.name,
      wide: true,
      dismissed: undefined,
      build: (content) => {
        pathBox(content, full);
        const wait = loading(content);
        void ctx.call<{ lines: string; more: boolean }>("project.readFile", { projectId, path: f.path }).then(
          (r) => {
            wait.remove();
            createEl(content, "pre", { cls: "scholay-version-text", text: r.more ? `${r.lines}\n…` : r.lines });
          },
          (e) => {
            wait.remove();
            createDiv(content, { cls: "scholay-meta", text: tError(e) });
          },
        );
      },
    });
  }

  /** Each registration outside the vault with its place, size and last check, and what can be done with it. */
  function outsideSection(body: HTMLElement, records: OutsideRecord[]) {
    const head = createDiv(body, "scholay-section-head scholay-data-head");
    createSpan(head, { text: t("Outside the vault") });
    button(head, t("Register a file or folder"), () => void outsideCall("outside.register", { projectId }));
    if (!records.length)
      createDiv(body, {
        cls: "scholay-meta scholay-note",
        text: t("Large files that stay where they are, such as engineering models, circuits and firmware, can be registered by their path. Scholay reads them for their digests and never copies or changes them."),
      });
    for (const r of records) {
      const row = createDiv(body, "scholay-data-row scholay-outside-row");
      setIcon(createSpan(row, "scholay-data-icon"), r.kind === "folder" ? "folder-symlink" : "file-symlink");
      const main = createDiv(row, "scholay-data-main");
      createDiv(main, { cls: "scholay-title", text: r.title });
      // The path is cut at its start when long, so its end stays in view; the inner span keeps it read left to right.
      const where = createDiv(main, { cls: "scholay-meta scholay-outside-path", attr: { title: r.path } });
      createSpan(where, { text: r.path, attr: { dir: "ltr" } });
      createDiv(main, {
        cls: "scholay-meta",
        text: [
          r.kind === "folder" ? tc(r.files, "{count} file", "{count} files") : "",
          sizeText(r.bytes),
          t("registered {date}", { date: day(r.registeredAt) }),
          r.supersedes ? t("a newer version") : "",
          r.skipped.length ? tc(r.skipped.length, "{count} link not followed", "{count} links not followed") : "",
        ]
          .filter(Boolean)
          .join(" · "),
      });
      const c = r.lastCheck;
      if (c) {
        const state = createDiv(main, { cls: `scholay-meta scholay-outside-state is-${c.state}` });
        const at = new Date(c.at).toLocaleString(ctx.localeTag());
        state.textContent =
          c.state === "same"
            ? c.full
              ? t("The same, every file read ({when})", { when: at })
              : t("The same by size and time ({when})", { when: at })
            : c.state === "changed"
              ? t("Changed: {changed} changed, {added} added, {removed} removed ({when})", { changed: String(c.changed), added: String(c.added), removed: String(c.removed), when: at })
              : c.state === "missing"
                ? t("Nothing is at this path any more ({when}); if it moved, say where", { when: at })
                : t("This path cannot be read ({when})", { when: at });
        const examples = [...c.examples.changed, ...c.examples.added, ...c.examples.removed].slice(0, 8);
        if (c.state === "changed" && examples.length) state.title = examples.join("\n");
      }
      const actions = createDiv(row, "scholay-outside-actions");
      button(actions, t("Check"), () => void outsideCall("outside.check", { projectId, id: r.id, full: false }));
      button(actions, t("Read every file"), () => void outsideCall("outside.check", { projectId, id: r.id, full: true }));
      if (c?.state === "changed") button(actions, t("Register as a newer version"), () => void outsideCall("outside.register", { projectId, path: r.path, replaces: r.id }));
      if (c?.state === "missing") button(actions, t("It moved…"), () => void outsideCall("outside.relocate", { projectId, id: r.id }));
      else button(actions, t("Show"), () => void ctx.call("outside.reveal", { projectId, id: r.id }).catch((e) => notice(tError(e), { error: true })));
      button(actions, t("Stop listing"), async () => {
        try {
          await ctx.call("outside.forget", { projectId, id: r.id, forget: true });
          notice(t("{title} is no longer listed. Click to list it again.", { title: r.title }), {
            timeout: 8000,
            action: { text: t("Undo"), run: () => void ctx.call("outside.forget", { projectId, id: r.id, forget: false }).catch((e) => notice(tError(e), { error: true })) },
          });
        } catch (e) {
          notice(tError(e), { error: true });
        }
      });
    }
  }

  /** Registering and checking read every file, which takes a while for a large folder: say so while it runs. */
  async function outsideCall(name: string, input: Record<string, unknown>) {
    const close = name === "outside.check" && !input.full ? null : notice(t("Reading the files; a large folder can take a minute"), { timeout: 0 });
    try {
      await ctx.call(name, input);
    } catch (e) {
      notice(tError(e), { timeout: 10000, error: true });
    } finally {
      close?.();
      void refresh();
    }
  }

  /**
   * A web address as a dataset version: the address, then the version read (a commit, tag, release or date; may be
   * left empty). The plugin tells the version's kind from its text with a rule of the core (web-links.ts `pinFrom`);
   * the panel holds no rule, so the person says which kind it is.
   */
  async function addLink() {
    const answer = await dialog<{ url: string; value: string; kind: string } | null>({
      title: t("Add a link"),
      dismissed: null,
      build: (content, buttons, done) => {
        const url = textField(content, t("Add a link"), { placeholder: "https://" });
        url.setAttribute("autofocus", "");
        const value = textField(content, t("The version you read: a commit, tag, release or date (optional)"), { placeholder: "a1b2c3d / v1.2 / 2026-12-03" });
        const kind = selectField(content, t("Kind"), [
          ["commit", t("Commit")],
          ["tag", t("Tag")],
          ["version", t("Version")],
          ["date", t("Date")],
        ], "commit");
        button(buttons, t("Cancel"), () => done(null));
        button(buttons, t("Add"), () => (url.value.trim() ? done({ url: url.value.trim(), value: value.value.trim(), kind: kind.value }) : url.focus()), { cta: true });
      },
    });
    if (!answer) return;
    try {
      await ctx.call("datasets.register", { projectId, url: answer.url, ...(answer.value ? { pin: { kind: answer.kind, value: answer.value } } : {}) });
    } catch (e) {
      notice(tError(e), { error: true });
    }
  }

  ctx.onEvent((e: any) => {
    if (e?.type === "project/changed" && e.projectId === projectId) void refresh();
  });
  await refresh();
}
