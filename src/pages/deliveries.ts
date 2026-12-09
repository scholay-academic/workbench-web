/**
 * The deliveries on the Output page (plugin, views/progress.ts `renderDeliveries`, `DeliveryModal`, `PublishModal`):
 * what was handed over, fixed; making one from reviewed candidates; taking in the releases folder; marking one
 * published. Every write is the engine's operation (deliveries.make, deliveries.importReleases, deliveries.export,
 * deliveries.publish).
 */
import type { PageContext } from "../shell/context.ts";
import { t, tc } from "../i18n/index.ts";
import { button, dialog, iconButton, notice } from "../ui/components.ts";
import { createDiv, createEl } from "../ui/dom.ts";
import { setIcon } from "../ui/icons.ts";
import { showMenu } from "../ui/menu.ts";
import { act, day, field, selectField, size, textField, when } from "./output-shared.ts";

type Occasion = { id: string; kind: string; title: string; date: string };
type Delivery = {
  id: string;
  createdAt: number;
  title: string;
  occasion?: string;
  recipients: string[];
  purposes: { name: string; buildId: string; formats: string[] }[];
  files: { path: string; size: number; role: string }[];
  from?: { release: string; packaged?: { file: string; size: number } };
  publishedAt?: number;
  published?: { itemId: string };
};
export type Deliverable = { id: string; label: string };

/** Today as YYYY-MM-DD, in local time (plugin, progress.ts `today`). */
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** The deliveries: what was handed over, fixed, with making one from reviewed candidates and marking one published. */
export async function renderDeliveries(ctx: PageContext, root: HTMLElement, projectId: string, deliverable: Deliverable[]) {
  const [occ, del] = await Promise.all([
    ctx.call<{ kinds: string[]; occasions: Occasion[] }>("occasions.list", { projectId }).catch(() => ({ kinds: ["other"], occasions: [] as Occasion[] })),
    ctx
      .call<{ deliveries: Delivery[]; storage: Record<string, number>; pendingReleases: string[] }>("deliveries.list", { projectId })
      .catch(() => ({ deliveries: [] as Delivery[], storage: {} as Record<string, number>, pendingReleases: [] as string[] })),
  ]);
  if (ctx.signal.aborted) return;
  const dhead = createDiv(root, "scholay-toolbar");
  createDiv(dhead, { cls: "scholay-section-head", text: t("Deliveries") });
  createDiv(dhead, "scholay-spacer");
  if (deliverable.length) button(dhead, t("Make a delivery…"), () => void deliveryDialog(ctx, projectId, deliverable, occ.occasions, []));
  if (del.pendingReleases.length) {
    const take = button(dhead, t("Take in the releases folder"), async () => {
      take.disabled = true;
      const r = await act(() => ctx.call<{ entries: { entry: string; kept: boolean }[]; storage: Record<string, number> }>("deliveries.importReleases", { projectId }));
      take.disabled = false;
      if (r) notice(t("{count} entries taken in; every file is kept. You may move releases/ to the Trash yourself.", { count: r.entries.length }), { timeout: 10000 });
    });
    createDiv(root, {
      cls: "scholay-meta scholay-note",
      text: tc(del.pendingReleases.length, "{count} entry of the releases folder is not yet a delivery", "{count} entries of the releases folder are not yet deliveries"),
    });
  }
  const occName = new Map(occ.occasions.map((o) => [o.id, o.title]));
  // One line a delivery: what, when and how much first, where it came from under it; what can be done with it behind "…".
  const list = del.deliveries.length ? createDiv(root, "scholay-delivery-list") : null;
  for (const d of del.deliveries) {
    const row = createDiv(list!, { cls: ["scholay-delivery", d.published ? "is-published" : ""] });
    setIcon(createEl(row, "span", "scholay-delivery-icon"), d.published ? "book-check" : "package");
    const body = createDiv(row, "scholay-row-body");
    createDiv(body, { cls: "scholay-title", text: d.title });
    const bytes = d.files.reduce((s, f) => s + f.size, 0);
    createDiv(body, {
      cls: "scholay-meta",
      text: [
        when(d.createdAt),
        `${tc(d.files.length, "{count} file", "{count} files")}, ${size(bytes)}`,
        d.occasion ? (occName.get(d.occasion) ?? "") : "",
        d.recipients.length ? t("to {names}", { names: d.recipients.join(", ") }) : "",
        d.purposes.map((p) => t(p.name)).join(", "),
      ]
        .filter(Boolean)
        .join(" · "),
    });
    const origin = [
      d.from ? t("from releases/{name}", { name: d.from.release }) : "",
      d.from?.packaged ? t("handed over as {zip}", { zip: d.from.packaged.file }) : "",
      d.publishedAt ? t("published {date}, in the library", { date: day(d.publishedAt) }) : "",
    ].filter(Boolean);
    if (origin.length) createDiv(body, { cls: "scholay-meta scholay-delivery-origin", text: origin.join(" · ") });
    const more = iconButton(row, "more-horizontal", t("More"), () =>
      showMenu(more, [
        { title: t("Export"), run: () => void act(() => ctx.call("deliveries.export", { projectId, deliveryId: d.id })) },
        ...(d.published ? [] : [{ title: t("Mark published…"), run: () => void publishDialog(ctx, projectId, d) }]),
      ], { signal: ctx.signal, align: "end" }),
    );
    if (!d.published) more.setAttribute("title", t("When the work has appeared: it is added to the library as your own, and other projects can cite it"));
  }
  if (!del.deliveries.length) createDiv(root, { cls: "scholay-meta", text: t("Nothing has been delivered yet.") });
  else if (del.storage.bytesNamed)
    createDiv(root, {
      cls: "scholay-meta scholay-note",
      text: t("The deliveries name {named} in files; kept by content, they take {kept}.", { named: size(del.storage.bytesNamed), kept: size(del.storage.bytesKept ?? 0) }),
    });
}

/** Make a delivery: the reviewed candidates to hand over, the occasion, the recipients (plugin's DeliveryModal). */
export function deliveryDialog(ctx: PageContext, projectId: string, deliverable: Deliverable[], occasions: Occasion[], chosen: string[]) {
  return dialog<void>({
    title: t("Make a delivery"),
    dismissed: undefined,
    build: (content, buttons, done) => {
      const picked = new Set(chosen.length ? chosen : deliverable.slice(0, 1).map((d) => d.id));
      createDiv(content, { cls: "scholay-meta", text: t("A delivery is fixed when it is made: its files are kept as they are, with the text they were built from.") });
      const builds = createDiv(content, "scholay-deliver-builds");
      for (const d of deliverable) {
        const label = createEl(builds, "label", "scholay-check");
        const box = createEl(label, "input", { type: "checkbox" });
        box.checked = picked.has(d.id);
        box.onchange = () => (box.checked ? picked.add(d.id) : picked.delete(d.id));
        label.append(d.label);
      }
      const title = textField(content, t("Title"), { placeholder: t("Review copy for the supervisor") });
      const occasion = selectField(content, t("Occasion"), [["", t("None")], ...occasions.map((o): [string, string] => [o.id, `${o.date} · ${o.title}`])]);
      const recipients = textField(content, t("Recipients"), { desc: t("Separated by commas; one copy to three reviewers is one delivery") });
      const note = createEl(field(content, t("Note")), "textarea", { attr: { rows: 3 } });
      button(
        buttons,
        t("Deliver"),
        async () => {
          const r = await act(() =>
            ctx.call<{ id: string; files: unknown[] }>("deliveries.make", {
              projectId,
              buildIds: [...picked],
              title: title.value,
              ...(occasion.value ? { occasion: occasion.value } : {}),
              // The names as the person separated them, split as the plugin splits them.
              recipients: recipients.value
                .split(/[,，、]/)
                .map((s) => s.trim())
                .filter(Boolean),
              ...(note.value.trim() ? { note: note.value } : {}),
            }),
          );
          if (r) {
            notice(tc(r.files.length, "Delivered: {count} file kept", "Delivered: {count} files kept"));
            done();
          }
        },
        { cta: true },
      );
    },
  });
}

/** Mark a delivery published: the published work becomes a library record, the person's own (plugin's PublishModal). */
function publishDialog(ctx: PageContext, projectId: string, delivery: Delivery) {
  return dialog<void>({
    title: t("Mark published"),
    dismissed: undefined,
    build: (el, buttons, done) => {
      createDiv(el, { cls: "scholay-meta", text: t("The published work is added to the library as your own, linked to this delivery; its file is copied there. The delivery does not change.") });
      // A delivery taken in from releases/ records its files without roles: its PDFs are offered then.
      const made = delivery.files.filter((f) => f.role === "output");
      const outputs = made.length ? made : delivery.files.filter((f) => /\.pdf$/i.test(f.path));
      const kind = selectField(el, t("What was published"), [
        ["paper", t("A paper or another publication")],
        ["patent", t("A patent application or patent")],
      ], "paper");
      const title = textField(el, t("Title"), { desc: t("As it was published"), value: delivery.title });
      const authors = textField(el, t("Authors"), { desc: t("Separated by a semicolon") });
      const date = textField(el, t("Date"), { desc: "YYYY-MM-DD", value: today() });
      const venue = textField(el, t("Published in"), { desc: t("The journal, the proceedings, or for a patent the office") });
      const doi = textField(el, t("DOI"));
      const citekey = textField(el, t("Citation key"), { desc: t("Leave empty to have one made") });
      const patentBox = createDiv(el);
      const patent = {
        applicationNumber: textField(patentBox, t("Application number")),
        publicationNumber: textField(patentBox, t("Publication number")),
        classification: textField(patentBox, t("Classification"), { desc: t("IPC or CPC symbols, separated by a semicolon") }),
      };
      patentBox.hidden = true;
      kind.onchange = () => (patentBox.hidden = kind.value !== "patent");
      const firstPdf = (outputs.find((f) => /\.pdf$/i.test(f.path)) ?? outputs[0])?.path ?? "";
      const file = outputs.length > 1 ? selectField(el, t("File for the library"), outputs.map((f): [string, string] => [f.path, f.path]), firstPdf) : null;
      button(
        buttons,
        t("Mark published"),
        async () => {
          const filled = Object.fromEntries(
            Object.entries(patent)
              .filter(([, x]) => x.value.trim())
              .map(([k, x]) => [k, x.value.trim()]),
          );
          const chosenFile = file ? file.value : firstPdf;
          const r = await act(() =>
            ctx.call<{ itemId: string }>("deliveries.publish", {
              projectId,
              deliveryId: delivery.id,
              title: title.value,
              authors: authors.value,
              date: date.value,
              ...(venue.value.trim() ? { venue: venue.value } : {}),
              ...(doi.value.trim() ? { doi: doi.value.trim() } : {}),
              ...(citekey.value.trim() ? { citekey: citekey.value.trim() } : {}),
              ...(chosenFile ? { file: chosenFile } : {}),
              ...(kind.value === "patent" ? { patent: { ...filled, publicationDate: date.value } } : {}),
            }),
          );
          if (r) {
            notice(t("Published: the work is in the library"));
            done();
          }
        },
        { cta: true },
      );
    },
  });
}
