/**
 * What the Projects page and the Project page share, as the plugin's views/projects.ts and views/progress.ts have it:
 * the names and icons of a project's kind and genre, of a part's role and of an occasion's kind (the plugin's tables,
 * all English strings the catalogues translate); how a date and a number of words are shown; and the dialogs that
 * ask what an operation needs (a new project, a part, a companion, an occasion). A dialog only asks: the page calls
 * the operation with the answer.
 */
import { t } from "../i18n/index.ts";
import { button, dialog } from "../ui/components.ts";
import { createDiv, createEl } from "../ui/dom.ts";

export type Kind = "thesis" | "paper" | "analysis";
export type Genre = "thesis" | "paper" | "patent" | "general";

/** A project as `projects.cards` gives it. */
export type Card = {
  id: string;
  name: string;
  root: string;
  state: string;
  hidden?: boolean;
  kind?: string;
  genre?: string | null;
  title: string | null;
  lastChangedAt: number | null;
  cited: number | null;
  missing: number | null;
  datasets: number | null;
  versions: number | null;
  proposals: number | null;
};

/** The kinds a person says a project is (`projects.setKind`), with the plugin's icons and names. */
export const kinds: { kind: Kind; icon: string; label: string }[] = [
  { kind: "thesis", icon: "graduation-cap", label: /* i18n */ "Thesis" },
  { kind: "paper", icon: "file-text", label: /* i18n */ "Paper" },
  { kind: "analysis", icon: "chart-column", label: /* i18n */ "Analysis" },
];
const genreIcons: Record<string, string> = { patent: "scroll-text", general: "folder" };
export const genreNames: Record<Genre, string> = { thesis: /* i18n */ "Thesis", paper: /* i18n */ "Paper", patent: /* i18n */ "Patent", general: /* i18n */ "General" };
export const patentKinds: [string, string][] = [
  ["invention", /* i18n */ "Invention"],
  ["utility", /* i18n */ "Utility model"],
  ["design", /* i18n */ "Design"],
];

/** How a project shows its kind (plugin, kindOf): a patent or a general project by its genre, the others by the kind chosen on its card. */
export function kindOf(p: { kind?: string; genre?: string | null }): { icon: string; label: string } {
  if (p.genre === "patent" || (p.genre === "general" && !kinds.some((k) => k.kind === p.kind)))
    return { icon: genreIcons[p.genre], label: genreNames[p.genre as Genre] };
  return kinds.find((k) => k.kind === (p.kind ?? "paper")) ?? kinds[1];
}

/** A part's role as the interface names it (core/genres.ts, partRoleNames). */
const partRoleNames: Record<string, string> = {
  chapter: /* i18n */ "Chapter",
  abstract: /* i18n */ "Abstract",
  appendix: /* i18n */ "Appendix",
  section: /* i18n */ "Section",
  claims: /* i18n */ "Claims",
  description: /* i18n */ "Description",
  drawings: /* i18n */ "Drawings",
  "abstract-drawing": /* i18n */ "Abstract drawing",
  views: /* i18n */ "Views",
  "brief-description": /* i18n */ "Brief description",
  request: /* i18n */ "Request",
};
export const roleName = (role: string) => (partRoleNames[role] ? t(partRoleNames[role]) : role);

/** The names of occasion kinds, as the genres declare them (plugin, progress.ts kindLabel). */
const occasionKinds: Record<string, string> = {
  proposal: /* i18n */ "Proposal",
  "group-meeting": /* i18n */ "Group meeting",
  "mid-term": /* i18n */ "Mid-term check",
  "supervisor-reading": /* i18n */ "Supervisor's reading",
  "plagiarism-check": /* i18n */ "Plagiarism check",
  "blind-review": /* i18n */ "Blind review",
  defence: /* i18n */ "Defence",
  submission: /* i18n */ "Submission",
  review: /* i18n */ "Review",
  revision: /* i18n */ "Revision",
  acceptance: /* i18n */ "Acceptance",
  presentation: /* i18n */ "Presentation",
  filing: /* i18n */ "Filing",
  notice: /* i18n */ "Office notice",
  correction: /* i18n */ "Correction",
  reply: /* i18n */ "Reply",
  fee: /* i18n */ "Fee",
  publication: /* i18n */ "Publication by the office",
  grant: /* i18n */ "Grant",
  delivery: /* i18n */ "Delivery",
  other: /* i18n */ "Other",
};
export const kindLabel = (k: string) => (occasionKinds[k] ? t(occasionKinds[k]) : k);

/** A file type as a short mark beside a purpose's name (plugin, formatMark). */
export const formatMark = (f: string) => (f === "pdf" ? "PDF" : f === "word" ? "Word" : f === "html" ? "HTML" : f === "ppt" ? t("Slides") : f === "filing" ? "ZIP" : f);
/** A purpose's icon by its file types (plugin, formatIcon). */
export const formatIcon = (formats: string[]) =>
  formats.includes("filing") ? "package" : formats.includes("ppt") ? "presentation" : formats.includes("html") ? "globe" : formats.includes("word") && !formats.includes("pdf") ? "file-pen-line" : "file-text";

/** A date as the plugin shows it: the time today, the day this year, the full date before. */
export function when(at: number) {
  const d = new Date(at),
    now = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  if (d.toDateString() === now.toDateString()) return `${two(d.getHours())}:${two(d.getMinutes())}`;
  if (d.getFullYear() === now.getFullYear()) return `${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** Words as the plugin shows them: short, in the interface's own way of counting (106K, 10.6万). */
export function words(n: number, localeTag: string) {
  const count = n >= 10000 ? new Intl.NumberFormat(localeTag, { notation: "compact", maximumFractionDigits: 1 }).format(n) : n.toLocaleString(localeTag);
  return t("{count} words", { count });
}

/** Today as YYYY-MM-DD, in local time. */
export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// ── Dialogs ─────────────────────────────────────────────────────────────

/** One labelled row of a dialog, as Obsidian's Setting: its name, a line saying what it is for, and its control. */
function setting(parent: HTMLElement, name: string, desc?: string) {
  const row = createDiv(parent, "scholay-setting");
  const info = createDiv(row, "scholay-setting-info");
  const label = createEl(info, "label", { cls: "scholay-setting-name", text: name });
  if (desc) createDiv(info, { cls: "scholay-setting-desc", text: desc });
  const control = createDiv(row, "scholay-setting-control");
  let n = 0;
  return {
    row,
    control,
    input(type = "text", value = "") {
      const id = `scholay-field-${Math.random().toString(36).slice(2)}-${n++}`;
      const i = createEl(control, "input", { type, value, attr: { id } });
      label.htmlFor = id;
      return i;
    },
    textarea() {
      const id = `scholay-field-${Math.random().toString(36).slice(2)}-${n++}`;
      const a = createEl(control, "textarea", { attr: { id, rows: 3 } });
      label.htmlFor = id;
      return a;
    },
    select(options: [string, string][], value: string) {
      const id = `scholay-field-${Math.random().toString(36).slice(2)}-${n++}`;
      const s = createEl(control, "select", { cls: "dropdown", attr: { id } });
      for (const [v, text] of options) createEl(s, "option", { value: v, text });
      s.value = value;
      label.htmlFor = id;
      return s;
    },
  };
}

/** Enter in a one-line field answers, unless an input method is composing. */
function onEnter(input: HTMLInputElement, run: () => void) {
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.isComposing) {
      ev.preventDefault();
      run();
    }
  });
}

/** A new project (plugin, NewProjectModal): its name, and its genre, which decides its parts and outputs and is not changed later. */
export function askNewProject() {
  return dialog<{ name: string; genre: Genre; kind?: string } | null>({
    title: t("New project"),
    dismissed: null,
    build: (content, buttons, done) => {
      const v = { genre: "general" as Genre, kind: "invention" };
      const name = setting(content, t("Project name")).input();
      name.setAttribute("autofocus", "");
      const genre = setting(content, t("Genre"), t("Decides the manuscript's parts and the outputs it starts with; a project keeps its genre.")).select(
        (["thesis", "paper", "patent", "general"] as Genre[]).map((g) => [g, t(genreNames[g])]),
        v.genre,
      );
      // A patent is an invention, a utility model or a design: its parts and outputs differ, and it keeps its kind.
      const kindRow = setting(content, t("Kind of patent"), t("An invention or a utility model has claims, a description and drawings; a design has views and a brief description."));
      const kind = kindRow.select(patentKinds.map(([k, n]) => [k, t(n)]), v.kind);
      kindRow.row.hidden = true;
      genre.onchange = () => {
        v.genre = genre.value as Genre;
        kindRow.row.hidden = v.genre !== "patent";
      };
      kind.onchange = () => (v.kind = kind.value);
      const finish = () => {
        const n = name.value.trim();
        if (!n) return name.focus();
        done({ name: n, genre: v.genre, ...(v.genre === "patent" ? { kind: v.kind } : {}) });
      };
      onEnter(name, finish);
      button(buttons, t("Create"), finish, { cta: true });
    },
  });
}

/** A new part of a manuscript (plugin, askPart): its role where the genre has several, and its title. */
export function askPart(roles: string[]) {
  const several = roles.length > 1;
  return dialog<{ title: string; role: string } | null>({
    title: several ? t("New part") : t("New chapter"),
    dismissed: null,
    build: (content, buttons, done) => {
      let role = roles[0] ?? "chapter";
      if (several) {
        const s = setting(content, t("Kind of part")).select(roles.map((r) => [r, roleName(r)]), role);
        s.onchange = () => (role = s.value);
      }
      const title = setting(content, several ? t("Title") : t("Chapter title")).input();
      title.setAttribute("autofocus", "");
      const finish = () => {
        if (!title.value.trim()) return title.focus();
        done({ title: title.value.trim(), role });
      };
      onEnter(title, finish);
      button(buttons, t("Add"), finish, { cta: true });
    },
  });
}

/**
 * The answer is given to `submit`, which calls the operation; the dialog closes once it says the call went through,
 * and stays open with what was typed when it did not (the plugin's modals do the same).
 */
type Submit<T> = (value: T) => Promise<boolean>;

/** Run a dialog's submit once at a time: its button is disabled while the call runs. */
function submitting<T>(b: HTMLButtonElement, submit: Submit<T>, done: (v: boolean) => void) {
  return async (value: T) => {
    if (b.disabled) return;
    b.disabled = true;
    const ok = await submit(value).catch(() => false);
    b.disabled = false;
    if (ok) done(true);
  };
}

/** A companion manuscript (plugin, CompanionModal): a new Markdown manuscript, or a file already in the project. */
export function askCompanion(submit: Submit<{ title: string; format: "markdown" | "file"; file?: string }>) {
  return dialog<boolean>({
    title: t("Add a companion"),
    dismissed: false,
    build: (content, buttons, done) => {
      createDiv(content, { cls: "scholay-meta", text: t("Written against the project's latest version; shown out of date when the main manuscript moves on.") });
      const title = setting(content, t("Title")).input();
      title.setAttribute("autofocus", "");
      const format = setting(content, t("Kind")).select(
        [
          ["markdown", t("A new Markdown manuscript")],
          ["file", t("A file already in the project")],
        ],
        "markdown",
      );
      const fileRow = setting(content, t("File"), t("Its path in the project, such as slides/group-meeting.pptx"));
      const file = fileRow.input();
      fileRow.row.hidden = true;
      format.onchange = () => (fileRow.row.hidden = format.value !== "file");
      const add = button(buttons, t("Add"), () => {
        if (!title.value.trim()) return title.focus();
        const f = format.value as "markdown" | "file";
        void send({ title: title.value, format: f, ...(f === "file" ? { file: file.value.trim() } : {}) });
      }, { cta: true });
      const send = submitting(add, submit, done);
    },
  });
}

/** An occasion (plugin, OccasionModal): of a kind the project's genre has, with its date, counterpart, deadline and note. */
export function askOccasion(occasionKinds: string[], submit: Submit<{ kind: string; title: string; date: string; counterpart?: string; deadline?: string; note?: string }>) {
  return dialog<boolean>({
    title: t("Add an occasion"),
    dismissed: false,
    build: (content, buttons, done) => {
      const kind = setting(content, t("Kind")).select(occasionKinds.map((k) => [k, kindLabel(k)]), occasionKinds[0] ?? "other");
      const title = setting(content, t("Title")).input();
      title.setAttribute("autofocus", "");
      const date = setting(content, t("Date")).input("date", today());
      const counterpart = setting(content, t("Counterpart"), t("Who it is with: a supervisor, a panel, a journal, an office")).input();
      const deadline = setting(content, t("Deadline")).input("date");
      const note = setting(content, t("Note")).textarea();
      // The engine says what is wrong with an answer (an empty title, a date it cannot read); nothing is checked here.
      const add = button(buttons, t("Add"), () =>
        void send({
          kind: kind.value,
          title: title.value,
          date: date.value,
          ...(counterpart.value.trim() ? { counterpart: counterpart.value } : {}),
          ...(deadline.value ? { deadline: deadline.value } : {}),
          ...(note.value.trim() ? { note: note.value } : {}),
        }), { cta: true });
      const send = submitting(add, submit, done);
    },
  });
}
