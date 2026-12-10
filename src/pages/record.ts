/**
 * One record (plugin's views/record.ts, RecordModal), as a page of its own reached from the Library: what it says of
 * the work, its citation key, its kind and a patent's numbers, where its fields came from, each file with its page
 * offset, and whether the current project draws on it and in which role. Each change is one catalogue operation.
 *
 * Beyond the plugin's dialog, the page also shows what the engine already holds for the record and the plugin shows
 * elsewhere or not at all: the reading notes on each file (`notes.list`) and every project that draws on it, with its
 * role (the snapshot's links). Both are shown as they come; nothing is written from them.
 *
 * Layout: a form, as the plugin's dialog (`scholay-record-modal`): each field with its label above it at full width,
 * then the files, the uses, and Save.
 */
import type { PageContext, PageMeta } from "../shell/context.ts";
import { button, iconButton, page, pageNotice } from "../ui/components.ts";
import { createDiv, createEl, createSpan } from "../ui/dom.ts";
import { clickable, literatureRoles, patentFields, roleLabel, run, type Asset, type Note, type Snapshot } from "./library-parts.ts";

export const meta: PageMeta = { id: "record", title: /* i18n */ "Record", icon: "book-text", section: "none", needsProject: false };

export async function mount(container: HTMLElement, ctx: PageContext) {
  const itemId = ctx.params.item ?? "";
  let gen = 0;
  let shown: Drawn | null = null;
  // Each drawing is built apart and put in place only if no later one began meanwhile.
  const redraw = async () => {
    const mine = ++gen;
    const frag = document.createDocumentFragment();
    const drawn = await draw(frag, ctx, itemId, () => void redraw());
    if (mine !== gen || ctx.signal.aborted) return;
    container.replaceChildren(frag);
    shown = drawn;
  };
  ctx.onEvent((e) => {
    if (e.type !== "library/changed" || (e.ids && !e.ids.includes(itemId))) return;
    // Nothing drawn yet (the engine could not be reached, or the record was not there): try again.
    if (!shown) return void redraw();
    // Another change to this record (an undo, the assistant): show it as it is now, unless the person has begun changing it.
    if (!shown.dirty() && !shown.el.contains(document.activeElement)) void redraw();
  });
  await redraw();
}

type Drawn = { el: HTMLElement; dirty: () => boolean };

async function draw(container: DocumentFragment, ctx: PageContext, itemId: string, done: () => void): Promise<Drawn | null> {
  const { t, tc } = ctx;
  const head = (title: string) => page(container as unknown as HTMLElement, meta.icon, title);
  let snapshot: Snapshot;
  try {
    snapshot = await ctx.call<Snapshot>("library.snapshot");
  } catch (e) {
    if (ctx.signal.aborted) return null;
    const p = head(t(meta.title));
    pageNotice(p.body, t("The engine could not be reached: {reason}", { reason: ctx.tError(e) }), { tone: "error", action: { text: t("Try again"), run: done } });
    return null;
  }
  if (ctx.signal.aborted) return null;
  const item = snapshot.items.find((i) => i.id === itemId);
  if (!item) {
    const p = head(t(meta.title));
    pageNotice(p.body, t("There is no such record"), { tone: "warning", action: { text: t("Library"), run: () => ctx.navigate("library") } });
    return null;
  }
  ctx.setTitle(item.title || t("Untitled"));
  const p = head(item.title || t("Untitled"));
  iconButton(p.actions, "library", t("Library"), () => ctx.navigate("library"));
  const el = createDiv(p.body, "scholay-record-modal scholay-record-page");
  // A removed record is reached only by its address (the Library does not list it); say so.
  if (item.removed) pageNotice(el, t("Removed from the library"), { tone: "warning" });

  // Text fields with their label above them, at the page's full width: a title or a list of authors is read whole.
  const draft = {
    title: item.title,
    authors: item.authors,
    doi: item.doi,
    citekey: item.citekey ?? "",
    year: String(item.metadata.year ?? ""),
    venue: String(item.metadata.venue ?? item.metadata.journal ?? ""),
  };
  // The fields the person has changed. Once there is one, a change made elsewhere does not redraw the page over their
  // draft, and Save writes only these over the record as it is at that moment.
  const edited = new Set<string>();
  const dirty = () => edited.size > 0;
  const field = (parent: HTMLElement, key: string, name: string, value: string, set: (v: string) => void, desc = "", placeholder = "") => {
    const s = setting(parent, name, desc);
    s.item.classList.add("scholay-field");
    const input = createEl(s.control, "input", { type: "text", value, placeholder, attr: { "aria-label": name } });
    input.oninput = () => {
      edited.add(key);
      set(input.value);
    };
    return input;
  };
  field(el, "title", t("Title"), draft.title, (v) => (draft.title = v));
  field(el, "authors", t("Authors"), draft.authors, (v) => (draft.authors = v), t("Separated by a semicolon"));
  field(el, "year", t("Year"), draft.year, (v) => (draft.year = v));
  field(el, "venue", t("Published in"), draft.venue, (v) => (draft.venue = v));
  field(el, "doi", t("DOI"), draft.doi, (v) => (draft.doi = v));
  field(el, "citekey", t("Citation key"), draft.citekey, (v) => (draft.citekey = v), t("What a manuscript cites it by: [@key, p. 22]"));

  // A patent document is a form of its own, with its numbers (R11). A record moved to another collection keeps its form.
  let form = item.form === "patent" ? "patent" : "publication";
  const patent: Record<string, string> = Object.fromEntries(patentFields.map((f) => [f, String(item.metadata[f] ?? "")]));
  const patentBox = createDiv(null);
  const renderPatent = () => {
    patentBox.replaceChildren();
    if (form !== "patent") return;
    const labels: Record<string, string> = {
      applicationNumber: t("Application number"),
      publicationNumber: t("Publication number"),
      classification: t("Classification"),
      publicationDate: t("Publication date"),
      office: t("Office"),
    };
    for (const f of patentFields)
      field(patentBox, f, labels[f], patent[f], (v) => (patent[f] = v), f === "publicationDate" ? "YYYY-MM-DD" : f === "classification" ? t("IPC or CPC symbols, separated by a semicolon") : "");
  };
  if (!item.moved && (item.form === undefined || item.form === "publication" || item.form === "patent")) {
    const s = setting(el, t("Kind of work"));
    const select = createEl(s.control, "select", { attr: { "aria-label": t("Kind of work") } });
    createEl(select, "option", { value: "publication", text: t("Publication") });
    createEl(select, "option", { value: "patent", text: t("Patent document") });
    select.value = form;
    select.onchange = () => {
      edited.add("form");
      form = select.value;
      renderPatent();
    };
  }
  el.appendChild(patentBox);
  renderPatent();
  const where = Object.entries(item.provenance ?? {}).filter(([, v]) => v !== "user");
  if (where.length)
    createDiv(el, {
      cls: "scholay-meta scholay-record-where",
      text: t("Where its fields came from: {list}", { list: where.map(([k, v]) => `${k.replace(/^metadata\./, "")} (${v})`).join(", ") }),
    });

  // Its files, each with its page offset and the reading notes made on it.
  const files = snapshot.assets.filter((a) => a.itemId === item.id && !a.deleted);
  heading(el, tc(files.length, "{count} file", "{count} files"));
  if (!files.length) createDiv(el, { cls: "scholay-meta", text: t("No file: this record is a reference only.") });
  for (const a of files) fileRow(ctx, el, a);

  // The projects that draw on it, each with the role the record plays there, and whether the current project does.
  // Drawn in a box of their own, so that a change of scope or role shows without touching a draft in the fields above.
  const usesBox = createDiv(el, "scholay-record-uses-box");
  const renderUses = (links: Snapshot["links"]) => {
    usesBox.replaceChildren();
    const mine = links.filter((l) => l.itemId === item.id);
    heading(usesBox, tc(mine.length, "{count} project use", "{count} project uses"));
    if (mine.length) {
      const list = createDiv(usesBox, "scholay-list scholay-record-uses");
      for (const l of mine) {
        const project = snapshot.projects.find((x) => x.id === l.projectId);
        const r = createDiv(list, { cls: ["scholay-row", l.projectId === ctx.project?.id ? "is-current" : ""] });
        const body = createDiv(r, "scholay-row-body");
        createDiv(body, { cls: "scholay-title", text: project?.name ?? t("no project") });
        createDiv(body, { cls: "scholay-meta", text: [l.role ? t(roleLabel[l.role] ?? l.role) : "", l.path ?? ""].filter(Boolean).join(" · ") });
        if (l.missing) createDiv(body, { cls: "scholay-warning", text: t("A file is missing") });
      }
    }
    if (ctx.project && !item.moved) scope(ctx.project.id, mine.find((l) => l.projectId === ctx.project!.id));
  };
  // After a change of scope or role: the whole page again if the person has no draft, else only this box, from the
  // engine's record as it is now.
  const changed = async () => {
    if (!dirty()) return done();
    const fresh = await run(ctx, () => ctx.call<Snapshot>("library.snapshot"));
    if (fresh && !ctx.signal.aborted) renderUses(fresh.links);
  };
  const scope = (projectId: string, link: Snapshot["links"][number] | undefined) => {
    const inScope = !!link;
    if (link) {
      const s = setting(usesBox, t("Its role in this project"), t("Cited is set by the citation check; the others are yours to choose."));
      const select = createEl(s.control, "select", { attr: { "aria-label": t("Its role in this project") } });
      for (const r of literatureRoles) createEl(select, "option", { value: r, text: t(roleLabel[r]) });
      select.value = link.role && (literatureRoles as readonly string[]).includes(link.role) ? link.role : "consulted";
      select.onchange = async () => {
        await run(ctx, () => ctx.call("scope.setRole", { projectId, ids: [item.id], role: select.value }));
        await changed();
      };
    }
    const s = setting(usesBox, inScope ? t("This project draws on it") : t("This project does not draw on it"), t("Drawing on a record copies nothing; releasing it deletes nothing."));
    button(s.control, inScope ? t("Release from this project") : t("Add to this project"), async () => {
      const r = await run(ctx, () => (inScope ? ctx.call("scope.remove", { projectId, ids: [item.id] }) : ctx.call("scope.add", { projectId, ids: [item.id] })));
      if (r !== undefined) await changed();
    });
  };
  renderUses(snapshot.links);

  const save = setting(el, "");
  save.item.classList.add("scholay-record-save");
  button(
    save.control,
    t("Save"),
    async () => {
      try {
        // The record as the engine holds it now: what changed elsewhere since the page was drawn (a tag, a note, the
        // assistant's correction) is kept, and only the fields the person changed here are written over it.
        const now = (await ctx.call<Snapshot>("library.snapshot")).items.find((i) => i.id === item.id);
        if (!now) return void ctx.notice(t("There is no such record"));
        const take = (key: string, mine: string, theirs: string) => (edited.has(key) ? mine.trim() : theirs);
        const metadata = { ...now.metadata };
        if (edited.has("year")) {
          if (draft.year.trim()) metadata.year = draft.year.trim();
          else delete metadata.year;
        }
        if (edited.has("venue") && draft.venue.trim()) metadata.venue = draft.venue.trim();
        if (form === "patent")
          for (const f of patentFields) {
            if (!edited.has(f)) continue;
            if (patent[f].trim()) metadata[f] = patent[f].trim();
            else delete metadata[f];
          }
        const keepsForm = now.moved || (now.form && now.form !== "publication" && now.form !== "patent");
        const r = await ctx.call<{ duplicate: boolean }>("library.save", {
          item: {
            id: now.id,
            title: take("title", draft.title, now.title),
            authors: take("authors", draft.authors, now.authors),
            doi: take("doi", draft.doi, now.doi),
            keywords: now.keywords,
            annotation: now.annotation,
            metadata,
            citekey: edited.has("citekey") ? draft.citekey.trim() || undefined : now.citekey,
            tagIds: now.tagIds,
            form: keepsForm || !edited.has("form") ? now.form : form,
            origin: now.origin,
            visibility: now.visibility,
          },
        });
        if (r.duplicate) return void ctx.notice(t("Another record already has that DOI; nothing was changed"));
        // The plugin's dialog closes here, back to the list it was opened from.
        ctx.navigate("library");
      } catch (e) {
        ctx.notice(ctx.tError(e), { error: true });
      }
    },
    { cta: true },
  );

  return { el, dirty };
}

/** One file: its name, its page offset (a PDF's), opening it, and the reading notes on it by page. */
function fileRow(ctx: PageContext, el: HTMLElement, a: Asset) {
  const { t, tc } = ctx;
  const s = setting(el, a.name, /\.pdf$/i.test(a.name) ? t("Page offset: the PDF's page is the printed page plus this number.") : "");
  s.item.classList.add("scholay-record-file");
  if (a.missing) createDiv(s.info, { cls: "scholay-warning", text: t("A file is missing") });
  if (/\.pdf$/i.test(a.name)) {
    const input = createEl(s.control, "input", { type: "text", placeholder: "0", value: a.pageOffset ? String(a.pageOffset) : "", attr: { "aria-label": t("Page offset: the PDF's page is the printed page plus this number."), inputmode: "numeric" } });
    input.classList.add("scholay-record-offset");
    input.onchange = async () => {
      const n = Number(input.value.trim() || 0);
      if (!Number.isInteger(n)) return;
      await run(ctx, () => ctx.call("sources.setPageOffset", { assetId: a.id, offset: n }));
    };
    if (!a.missing) iconButton(s.control, "book-open", t("Open the source"), () => ctx.navigate("source", { asset: a.id }));
  }
  if (!a.missing) iconButton(s.control, "external-link", t("Open the file"), () => void run(ctx, () => ctx.call("library.open", { assetId: a.id })));

  const notesBox = createDiv(el, "scholay-record-notes");
  void ctx
    .call<Note[]>("notes.list", { assetId: a.id })
    .then((notes) => {
      if (ctx.signal.aborted || !notes.length) return;
      createDiv(notesBox, { cls: "scholay-meta", text: tc(notes.length, "{count} reading note", "{count} reading notes") });
      const list = createDiv(notesBox, "scholay-list");
      for (const n of [...notes].sort((x, y) => x.page - y.page || x.createdAt - y.createdAt)) {
        const r = createDiv(list, "scholay-row");
        const body = createDiv(r, "scholay-row-body");
        clickable(body, () => ctx.navigate("source", { asset: a.id, page: String(n.page) }));
        createDiv(body, { cls: "scholay-meta", text: t("page {n}", { n: n.page }) });
        if (n.quote) createEl(body, "blockquote", { cls: "scholay-record-quote", text: n.quote });
        if (n.note) createDiv(body, { text: n.note });
      }
    })
    .catch((e) => {
      if (!ctx.signal.aborted) createDiv(notesBox, { cls: "scholay-warning", text: ctx.tError(e) });
    });
}

/** A row as Obsidian's Setting: its name and description on the left, its control on the right. */
function setting(parent: HTMLElement, name: string, desc = "") {
  const item = createDiv(parent, "setting-item");
  const info = createDiv(item, "setting-item-info");
  if (name) createDiv(info, { cls: "setting-item-name", text: name });
  if (desc) createDiv(info, { cls: "setting-item-description", text: desc });
  const control = createDiv(item, "setting-item-control");
  return { item, info, control };
}

function heading(parent: HTMLElement, text: string) {
  const item = createDiv(parent, "setting-item setting-item-heading");
  createSpan(createDiv(item, "setting-item-info"), { cls: "setting-item-name", text });
}

