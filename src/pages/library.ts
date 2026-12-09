/**
 * The library (plugin's views/library.ts): every record once, with its files, tags and the projects that draw on it,
 * as a list. Search, the tags to filter by, import, a work by its DOI, tag, remove with undo, and BibTeX export, each
 * through one catalogue operation. A record is edited on its own page (record.ts), as the plugin's RecordModal.
 *
 * What the page works out itself, as the plugin's view does: the filter by the search words (title, authors, DOI,
 * keywords, year), by the chosen tags and by removed or moved, the order by title, the counts above the list, and which
 * file a row opens (a PDF in Sources, else the first file there).
 */
import type { PageContext, PageMeta } from "../shell/context.ts";
import { askText, page } from "../ui/components.ts";
import { createDiv, createEl, createSpan } from "../ui/dom.ts";
import { setIcon } from "../ui/icons.ts";
import {
  clickable,
  collectionLabel,
  displayResourceForm,
  formLabel,
  popupMenu,
  run,
  searchSources,
  shortTagName,
  undoNotice,
  type Item,
  type MenuEntry,
  type Snapshot,
  type Tag,
} from "./library-parts.ts";

export const meta: PageMeta = { id: "library", title: /* i18n */ "Library", icon: "library", section: "top", needsProject: false };

export async function mount(container: HTMLElement, ctx: PageContext) {
  const p = page(container, meta.icon, ctx.t(meta.title));
  const root = p.body;
  root.classList.add("scholay-library");
  const { t, tc } = ctx;

  let snapshot: Snapshot | null = null;
  let query = "";
  const tagFilter = new Set<string>();
  const selected = new Set<string>();
  const showRemoved = false;
  /** The library is literature; records moved to a project's manuscripts, data or works are shown only on asking (R11). */
  let showMoved = false;
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;

  // Each reading is numbered: one that comes back after a later one began is dropped, so an older snapshot never
  // replaces a newer one.
  let reading = 0;
  const refresh = async () => {
    const mine = ++reading;
    let next: Snapshot;
    try {
      next = await ctx.call<Snapshot>("library.snapshot");
    } catch (e) {
      if (ctx.signal.aborted || mine !== reading) return;
      snapshot = null;
      renderError(e);
      return;
    }
    if (ctx.signal.aborted || mine !== reading) return;
    snapshot = next;
    // A record taken away since is no longer selected.
    for (const id of [...selected]) if (!snapshot.items.some((i) => i.id === id)) selected.delete(id);
    render();
  };
  const scheduleRefresh = () => {
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => void refresh(), 150);
  };
  ctx.signal.addEventListener("abort", () => refreshTimer && clearTimeout(refreshTimer));

  const renderError = (e: unknown) => {
    root.replaceChildren();
    createEl(root, "p", { cls: "scholay-error", text: t("The engine could not be reached: {reason}", { reason: ctx.tError(e) }) });
    const retry = createEl(root, "button", { text: t("Try again") });
    retry.onclick = () => void refresh();
  };

  const visibleItems = (s: Snapshot) => {
    const q = query.trim().toLocaleLowerCase();
    return s.items
      .filter((i) => showRemoved || !i.removed)
      .filter((i) => (showMoved ? !!i.moved : !i.moved))
      .filter((i) => [...tagFilter].every((tag) => i.tagIds.includes(tag)))
      .filter((i) => !q || [i.title, i.authors, i.doi, i.keywords, String(i.metadata.year ?? "")].join(" ").toLocaleLowerCase().includes(q))
      .sort((a, b) => a.title.localeCompare(b.title));
  };

  const iconButton = (parent: HTMLElement, icon: string, label: string, onClick: (ev: MouseEvent) => void) => {
    const b = createEl(parent, "button", { cls: "clickable-icon", attr: { "aria-label": label, title: label } });
    setIcon(b, icon);
    b.onclick = onClick;
    return b;
  };

  const render = () => {
    const s = snapshot;
    if (!s) return;
    root.replaceChildren();

    const live = s.items.filter((i) => !i.removed && !i.moved);
    const moved = s.items.filter((i) => !i.removed && i.moved).length;
    const counts = createDiv(root, { cls: "scholay-counts" });
    counts.textContent = [
      tc(live.length, "{count} record", "{count} records"),
      tc(s.assets.length, "{count} file", "{count} files"),
      tc(s.tags.length, "{count} tag", "{count} tags"),
      tc(s.links.length, "{count} use in projects", "{count} uses in projects"),
    ].join(" · ");
    const missing = s.assets.filter((a) => a.missing).length;
    if (missing) createSpan(counts, { cls: "scholay-warning", text: " · " + tc(missing, "{count} file missing", "{count} files missing") });

    // The search on a line of its own, the icons under it; the switch to other collections wraps rather than runs off the edge.
    const bar = createDiv(root, { cls: "scholay-toolbar scholay-library-bar" });
    const search = createEl(bar, "input", { type: "search", placeholder: t("Search titles, authors, DOI"), value: query });
    search.oninput = () => {
      query = search.value;
      renderList();
    };
    iconButton(bar, "text-search", t("Search the text of the sources…"), () => void openSearch(s));
    iconButton(bar, "file-plus", t("Import files…"), () => void importFiles());
    iconButton(bar, "link", t("Add a work by its DOI…"), () => void addByDoi());
    iconButton(bar, "tag", t("Tag…"), (ev) => tagMenu(ev));
    iconButton(bar, "trash", t("Remove"), () => void remove());
    iconButton(bar, "download", t("Export BibTeX…"), () => void exportBibtex());
    if (moved || showMoved) {
      const other = createEl(bar, "button", {
        cls: "scholay-library-other" + (showMoved ? " mod-cta" : ""),
        text: showMoved ? t("Back to the literature") : tc(moved, "{count} record in other collections", "{count} records in other collections"),
        attr: { title: t("Manuscripts, data and outputs moved out of the library: their files stay where they were") },
      });
      other.onclick = () => {
        showMoved = !showMoved;
        selected.clear();
        render();
      };
    }

    const tags = createDiv(root, { cls: "scholay-tags" });
    for (const tag of [...s.tags].sort((a, b) => a.name.localeCompare(b.name))) {
      const n = live.filter((i) => i.tagIds.includes(tag.id)).length;
      const chip = createEl(tags, "button", {
        cls: "scholay-tag" + (tagFilter.has(tag.id) ? " is-active" : ""),
        text: `${shortTagName(tag.name)} ${n}`,
        attr: { "data-tone": tag.color ?? "", title: tag.name, "aria-pressed": String(tagFilter.has(tag.id)) },
      });
      chip.onclick = () => {
        if (tagFilter.has(tag.id)) tagFilter.delete(tag.id);
        else tagFilter.add(tag.id);
        render();
      };
    }

    createDiv(root, { cls: "scholay-list" });
    renderList();
  };

  const renderList = () => {
    const s = snapshot;
    const list = root.querySelector<HTMLElement>(".scholay-list");
    if (!s || !list) return;
    list.replaceChildren();
    const items = visibleItems(s);
    const tagsById = new Map(s.tags.map((x) => [x.id, x]));
    const head = createDiv(list, { cls: "scholay-list-head" });
    const all = createEl(head, "input", { type: "checkbox", attr: { "aria-label": t("Select all") } });
    all.checked = items.length > 0 && items.every((i) => selected.has(i.id));
    all.onchange = () => {
      for (const i of items) all.checked ? selected.add(i.id) : selected.delete(i.id);
      renderList();
    };
    createSpan(head, {
      text: tc(items.length, "{count} shown", "{count} shown") + (selected.size ? " · " + tc(selected.size, "{count} selected", "{count} selected") : ""),
    });
    for (const item of items) row(list, item, s, tagsById);
    if (!items.length) createEl(list, "p", { cls: "scholay-empty", text: t("Nothing matches.") });
  };

  const row = (list: HTMLElement, item: Item, s: Snapshot, tagsById: Map<string, Tag>) => {
    const r = createDiv(list, { cls: "scholay-row" + (item.removed ? " is-removed" : "") });
    const box = createEl(r, "input", { type: "checkbox", attr: { "aria-label": item.title || t("Untitled") } });
    box.checked = selected.has(item.id);
    box.onchange = () => {
      box.checked ? selected.add(item.id) : selected.delete(item.id);
      renderList();
    };
    const body = createDiv(r, { cls: "scholay-row-body" });
    createDiv(body, { cls: "scholay-title", text: item.title || t("Untitled") });
    const year = item.metadata.year ? String(item.metadata.year) : "";
    const files = s.assets.filter((a) => a.itemId === item.id);
    const uses = s.links.filter((l) => l.itemId === item.id).length;
    const metaLine = [
      item.authors,
      year,
      t(formLabel[displayResourceForm(item.form)] ?? "Other"),
      // A work known only by its reference has a record and no file.
      files.length ? tc(files.length, "{count} file", "{count} files") : item.moved ? "" : t("no file: a reference only"),
      uses ? tc(uses, "{count} project use", "{count} project uses") : "",
    ].filter(Boolean);
    createDiv(body, { cls: "scholay-meta", text: metaLine.join(" · ") });
    if (item.tagIds.length) {
      const chips = createDiv(body, { cls: "scholay-row-tags" });
      for (const id of item.tagIds) {
        const tag = tagsById.get(id);
        if (tag) createSpan(chips, { cls: "scholay-tag", text: shortTagName(tag.name), attr: { "data-tone": tag.color ?? "" } });
      }
    }
    if (files.some((f) => f.missing)) createDiv(body, { cls: "scholay-warning", text: t("A file is missing") });
    if (item.removed) createDiv(body, { cls: "scholay-meta", text: t("Removed from the library") });
    if (item.moved) {
      const project = s.projects.find((x) => x.id === item.moved!.projectId)?.name;
      createDiv(body, {
        cls: "scholay-meta",
        text: [t(collectionLabel[item.moved.collection]), project ?? t("no project"), item.moved.to.path ?? ""].filter(Boolean).join(" · "),
      });
      createDiv(body, { cls: "scholay-meta", text: t(item.moved.reason) });
      iconButton(r, "undo-2", t("Put back in the library"), () =>
        void run(ctx, async () => {
          await ctx.call("collections.moveBack", { itemId: item.id });
          await refresh();
        }),
      );
    }
    const open = files.find((f) => !f.missing);
    const pdf = files.find((f) => !f.missing && /\.pdf$/i.test(f.name));
    const go = pdf
      ? // A PDF is read in Sources: its pages beside their text.
        () => ctx.navigate("source", { asset: pdf.id })
      : open
        ? () => void run(ctx, () => ctx.call("library.open", { assetId: open.id }))
        : null;
    if (go) clickable(body, go);
    if (open) iconButton(r, "external-link", t("Open the file"), () => void run(ctx, () => ctx.call("library.open", { assetId: open.id })));
    iconButton(r, "pencil", t("Edit the record…"), () => ctx.navigate("record", { item: item.id }));
  };

  const openSearch = async (s: Snapshot) => {
    const hit = await searchSources(ctx, new Map(s.items.map((i) => [i.id, i.title])));
    if (hit && !ctx.signal.aborted) ctx.navigate("source", { asset: hit.assetId, page: String(hit.page) });
  };

  /** A work by its DOI: a record without a file, from the DOI's own registration data. It goes to the network, so it is asked first. */
  const addByDoi = async () => {
    const doi = await askText({ title: t("Add a work by its DOI"), placeholder: "10.1234/…" });
    if (!doi) return;
    const projectId = ctx.project?.id;
    const r = await run(ctx, () => ctx.call<{ title: string; existing: boolean; undo?: string }>("library.fetchByDoi", { doi, ...(projectId ? { projectId } : {}) }));
    if (!r) return;
    if (r.existing) ctx.notice(t("The library already has it: {title}", { title: r.title }));
    else if (r.undo) undoNotice(ctx, t("Added, without a file: {title}", { title: r.title }), [r.undo]);
    await refresh();
  };

  const chosen = () => {
    if (selected.size) return [...selected];
    ctx.notice(t("Select records first"));
    return null;
  };

  const importFiles = async () => {
    // The engine asks for the files (pickFiles); a browser has the person type their paths (client/host.ts).
    const r = await run(ctx, () => ctx.call<{ itemIds: string[]; duplicates: string[] } | null>("library.import", {}));
    if (!r) return;
    const added = r.itemIds.length - r.duplicates.length;
    ctx.notice(
      tc(added, "{count} record added", "{count} records added") +
        (r.duplicates.length ? " · " + tc(r.duplicates.length, "{count} already in the library", "{count} already in the library") : ""),
    );
  };

  const tagMenu = (ev: MouseEvent) => {
    const s = snapshot;
    const ids = chosen();
    if (!s || !ids) return;
    const entries: MenuEntry[] = [];
    for (const tag of [...s.tags].sort((a, b) => a.name.localeCompare(b.name))) {
      const all = ids.every((id) => s.items.find((i) => i.id === id)?.tagIds.includes(tag.id));
      entries.push({
        title: tag.name,
        checked: all,
        run: () =>
          void (async () => {
            const change = await run(ctx, () => ctx.call<{ affected: number; undo: string }>("tags.assign", { ids, tagId: tag.id, add: !all }));
            if (change)
              undoNotice(
                ctx,
                all
                  ? tc(change.affected, "Tag taken off {count} record", "Tag taken off {count} records")
                  : tc(change.affected, "Tag given to {count} record", "Tag given to {count} records"),
                [change.undo],
              );
          })(),
      });
    }
    if (entries.length) entries.push("separator");
    entries.push({
      title: t("New tag…"),
      run: () =>
        void (async () => {
          const name = await askText({ title: t("New tag"), placeholder: t("Tag name") });
          if (!name) return;
          const tag = await run(ctx, () => ctx.call<Tag>("tags.save", { name }));
          if (!tag) return;
          const change = await run(ctx, () => ctx.call<{ affected: number; undo: string }>("tags.assign", { ids, tagId: tag.id, add: true }));
          if (change) undoNotice(ctx, tc(change.affected, "Tag given to {count} record", "Tag given to {count} records"), [change.undo]);
        })(),
    });
    popupMenu(ev, entries, ctx.signal);
  };

  const remove = async () => {
    const ids = chosen();
    if (!ids) return;
    // A record a project draws on is asked about first, by the engine (confirm).
    const r = await run(ctx, () => ctx.call<{ removed: number; undo: string } | null>("library.remove", { ids }));
    if (!r) return;
    selected.clear();
    undoNotice(ctx, tc(r.removed, "{count} record removed; files stay", "{count} records removed; files stay"), [r.undo]);
  };

  const exportBibtex = async () => {
    const s = snapshot;
    if (!s) return;
    const ids = selected.size ? [...selected] : visibleItems(s).map((i) => i.id);
    if (!ids.length) return void ctx.notice(t("Nothing to export"));
    // The engine asks where to save (pickSavePath).
    const r = await run(ctx, () => ctx.call<{ path: string; entries: number } | null>("library.exportBibtex", { ids }));
    if (r) ctx.notice(tc(r.entries, "{count} entry written to {path}", "{count} entries written to {path}", { path: r.path }));
  };

  ctx.onEvent((e) => {
    if (e.type === "library/changed") scheduleRefresh();
  });
  await refresh();
}
