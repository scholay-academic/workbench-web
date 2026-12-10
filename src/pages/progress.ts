/**
 * Progress (plugin, views/progress.ts, ProgressView and renderOccasions; writing model, 8): the project's timeline.
 * Its occasions in date order, the next thing due first, each with what went out and what came back and its things
 * to do; adding an occasion is the page's own action, adding a thing to do belongs to an occasion. The deliveries
 * stay with the outputs they were made from, on the Output page, as in the plugin.
 *
 * What the plugin works out itself is worked out here the same way, and only that: the occasions sorted by date,
 * the next one due (the first whose deadline, or else date, is today or later, by the computer's own day), which
 * are past, and how many days until it is due. Everything else is what `occasions.list` returns. Opened from the
 * Project page with `?occasion=<id>`, the page brings that occasion into view.
 */
import type { PageContext, PageMeta } from "../shell/context.ts";
import { askText, button, loading, page, pageNotice } from "../ui/components.ts";
import { createDiv, createEl } from "../ui/dom.ts";
import { askOccasion, kindLabel, today } from "./project-shared.ts";

export const meta: PageMeta = { id: "progress", title: /* i18n */ "Progress", navTitle: /* i18n */ "Whole timeline", icon: "calendar-clock", section: "progress", needsProject: true };

type Occasion = {
  id: string;
  kind: string;
  title: string;
  date: string;
  counterpart?: string;
  deadline?: string;
  note?: string;
  todos: { id: string; text: string; done: boolean }[];
  deliveries: { id: string; title: string; createdAt: number; recipients: string[] }[];
  comments: number;
};

/** When something is due, as days from today (plugin, dueText). */
export function dueText(ctx: Pick<PageContext, "t" | "tc">, date: string, now = today()) {
  const days = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${now}T00:00:00Z`)) / 86_400_000);
  return days === 0
    ? ctx.t("due today ({date})", { date })
    : days > 0
      ? ctx.tc(days, "due in {count} day ({date})", "due in {count} days ({date})", { date })
      : ctx.t("was due {date}", { date });
}

export async function mount(container: HTMLElement, ctx: PageContext) {
  const { t, tc } = ctx;
  const projectId = ctx.project!.id;
  const p = page(container, meta.icon, t(meta.title));
  p.root.classList.add("scholay-progress");
  /** The occasion to bring into view once drawn, as the Project page asked. */
  let focus: string | null = ctx.params.occasion ?? null;
  let kinds: string[] = ["other"];
  let turn = 0;

  const run = async (method: string, params: unknown) => {
    try {
      return await ctx.call(method, params);
    } catch (e) {
      ctx.notice(ctx.tError(e), { error: true, timeout: 8000 });
      return undefined;
    }
  };

  // Adding an occasion is the page's own action, in its head.
  button(p.actions, t("Add an occasion…"), () =>
    void askOccasion(kinds, async (v) => (await run("occasions.add", { projectId, ...v })) !== undefined),
  );

  const draw = (root: HTMLElement, occasions: Occasion[]) => {
    occasions.sort((a, b) => a.date.localeCompare(b.date));
    const now = today();
    const due = (o: Occasion) => o.deadline ?? o.date;
    const next = occasions.filter((o) => due(o) >= now).sort((a, b) => due(a).localeCompare(due(b)))[0];
    if (next) {
      const box = createDiv(root, "scholay-next-due");
      createDiv(box, { cls: "scholay-meta", text: t("Next due") });
      createDiv(box, { cls: "scholay-title", text: next.title });
      createDiv(box, { cls: "scholay-meta", text: [kindLabel(next.kind), dueText(ctx, due(next), now), next.counterpart ?? ""].filter(Boolean).join(" · ") });
    }

    // Occasions: dated events with a counterpart, as a timeline of cards.
    const head = createDiv(root, "scholay-toolbar");
    createDiv(head, { cls: "scholay-section-head", text: t("Occasions") });
    createDiv(head, "scholay-spacer");
    const line = createDiv(root, "scholay-occasions");
    for (const o of occasions) {
      const row = createDiv(line, { cls: ["scholay-occasion", due(o) < now ? "is-past" : "", o === next ? "is-next" : ""] });
      row.dataset.occasion = o.id;
      // The date on the left, its day and month large, as a timeline reads.
      const date = createDiv(row, "scholay-occasion-date");
      createDiv(date, { cls: "scholay-occasion-day", text: o.date.slice(5) });
      createDiv(date, { cls: "scholay-occasion-year", text: o.date.slice(0, 4) });
      const body = createDiv(row, "scholay-occasion-body");
      createDiv(body, { cls: "scholay-title", text: o.title });
      const done = o.todos.filter((x) => x.done).length;
      createDiv(body, {
        cls: "scholay-meta",
        text: [
          kindLabel(o.kind),
          o.counterpart ?? "",
          o.deadline ? t("due {date}", { date: o.deadline }) : "",
          o.todos.length ? t("{done} of {count} things done", { done, count: o.todos.length }) : "",
          o.deliveries.length ? tc(o.deliveries.length, "{count} delivery", "{count} deliveries") : "",
          o.comments ? tc(o.comments, "{count} comment came back", "{count} comments came back") : "",
        ]
          .filter(Boolean)
          .join(" · "),
      });
      if (o.note) createDiv(body, { cls: "scholay-note", text: o.note });
      const todos = createDiv(body, "scholay-occasion-todos");
      for (const todo of o.todos) {
        const label = createEl(todos, "label", "scholay-check");
        const box = createEl(label, "input", { type: "checkbox" });
        box.checked = todo.done;
        box.onchange = () => void run("occasions.update", { projectId, id: o.id, todo: { id: todo.id, done: box.checked } });
        label.append(todo.text);
      }
      // Adding a thing to do belongs to this occasion: at the foot of its card, as a quiet link.
      const more = createEl(body, "a", { cls: "scholay-occasion-add", text: t("Add a thing to do…"), attr: { role: "button", tabindex: "0" } });
      const addTodo = async () => {
        const text = (await askText({ title: t("What is there to do?") }))?.trim();
        if (text && !ctx.signal.aborted) await run("occasions.update", { projectId, id: o.id, addTodo: text });
      };
      more.onclick = (ev) => {
        ev.preventDefault();
        void addTodo();
      };
      more.onkeydown = (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          void addTodo();
        }
      };
    }
    if (!occasions.length) createDiv(line, { cls: "scholay-meta", text: t("No occasion is recorded.") });
  };

  const refresh = async () => {
    const mine = ++turn;
    const wait = p.body.firstChild ? null : loading(p.body);
    let occ: { kinds: string[]; occasions: Occasion[] } | null = null;
    let error: unknown = null;
    try {
      occ = await ctx.call<{ kinds: string[]; occasions: Occasion[] }>("occasions.list", { projectId });
    } catch (e) {
      error = e;
    }
    if (mine !== turn || ctx.signal.aborted) return;
    wait?.remove();
    const next = document.createElement("div");
    if (occ) {
      kinds = occ.kinds.length ? occ.kinds : ["other"];
      draw(next, occ.occasions);
    } else pageNotice(next, ctx.tError(error), { tone: "error", action: { text: t("Try again"), run: () => void refresh() } });
    const scroll = p.body.scrollTop;
    p.body.replaceChildren(...Array.from(next.childNodes));
    const target = focus ? Array.from(p.body.querySelectorAll<HTMLElement>("[data-occasion]")).find((r) => r.dataset.occasion === focus) : null;
    if (target) {
      target.scrollIntoView({ block: "center" });
      target.classList.add("is-focused");
      focus = null;
    } else p.body.scrollTop = scroll;
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  ctx.signal.addEventListener("abort", () => clearTimeout(timer));
  ctx.onEvent((e) => {
    if ((e.type === "project/changed" && e.projectId === projectId) || e.type === "outputs/changed") {
      clearTimeout(timer);
      timer = setTimeout(() => void refresh(), 200);
    }
  });
  await refresh();
}
