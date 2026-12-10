/**
 * What agents wait on the person for, in every project (`assistant.waiting`), said whichever page is open: a mark in
 * the sidebar's foot with how many, where the plugin has its mark in Obsidian's status bar, and a notice when an ask
 * or a question is put, unless its conversation is in front of the person. Both lead to the Assistant, in the
 * project of what waits, with its card in view. The list, its order and each sentence are the engine's.
 */
import type { EngineEvent } from "@scholay-workbench/protocol";
import type { Engine } from "../client/engine.ts";
import { t } from "../i18n/index.ts";
import { notice } from "../ui/components.ts";
import { createEl, createSpan } from "../ui/dom.ts";
import { setIcon } from "../ui/icons.ts";
import { formatRoute, parseRoute } from "./route.ts";

/** Something an agent waits on the person for: a call the policy asks about, or a question the agent put. */
type Waiting = {
  kind: "ask" | "question";
  id: string;
  projectId: string;
  conversationId: string;
  at: number;
  said?: { text: string; vars?: Record<string, string | number> };
  operation?: string;
  question?: string;
};

export class WaitingMark {
  private waiting: Waiting[] = [];
  private el: HTMLElement | null = null;
  private turn = 0;
  /** Asks and questions just put, not yet said in a notice. */
  private put = new Set<string>();

  constructor(private readonly engine: Engine) {
    engine.onEvent((e: EngineEvent) => {
      const x = e as EngineEvent & { jobId?: string; ask?: unknown; question?: unknown };
      if (x.type !== "assistant/changed" || x.jobId) return;
      const id = typeof x.ask === "string" ? x.ask : typeof x.question === "string" ? x.question : null;
      if (id) this.put.add(id);
      void this.refresh();
    });
    engine.onOpen(() => void this.refresh());
  }

  /** Put the mark in the sidebar (drawn again with it). */
  mount(parent: HTMLElement) {
    this.el = createEl(parent, "button", { cls: "scholay-waiting is-hidden" });
    this.el.onclick = () => void this.goTo();
    this.draw();
  }

  /** The sentence of something an agent waits on: what the engine says of it, or the question itself. */
  private text(w: Waiting) {
    return w.kind === "question" ? (w.question ?? "") : w.said ? t(w.said.text, w.said.vars) : t("The assistant asks to run {operation}.", { operation: w.operation ?? "" });
  }

  private draw() {
    const el = this.el;
    if (!el || !el.isConnected) return;
    el.replaceChildren();
    el.classList.toggle("is-hidden", !this.waiting.length);
    if (!this.waiting.length) return;
    setIcon(createSpan(el, "scholay-waiting-icon"), "shield-question");
    createSpan(el, { text: t("{count} waiting for you", { count: this.waiting.length }) });
    el.setAttribute("title", this.text(this.waiting[0]));
    el.setAttribute("aria-label", `${t("Go to what waits for me")}: ${this.text(this.waiting[0])}`);
  }

  /** Whether the person has this conversation in front of them: the window is theirs, and the Assistant shows it. */
  private showing(conversationId: string) {
    const r = parseRoute(location.hash);
    return document.hasFocus() && r.page === "assistant" && r.params.conversation === conversationId;
  }

  /**
   * Read what agents wait on, and say it. Events come in bursts: a read overtaken by a later one leaves the notice
   * to it.
   */
  async refresh() {
    const turn = ++this.turn;
    const list = await this.engine.call<Waiting[]>("assistant.waiting", {}).catch(() => null);
    if (turn !== this.turn) return;
    this.waiting = list ?? [];
    this.draw();
    if (!list) return;
    for (const id of [...this.put]) {
      this.put.delete(id);
      const w = this.waiting.find((x) => x.id === id);
      if (!w || this.showing(w.conversationId)) continue;
      notice(t("The assistant waits for your answer: {what}", { what: this.text(w) }), { timeout: 10_000, action: { text: t("Go to what waits for me"), run: () => void this.goTo(w.id) } });
    }
  }

  /** Open the Assistant on something an agent waits on (the oldest, unless one is named), in its project. */
  async goTo(id?: string) {
    await this.refresh();
    const w = (id && this.waiting.find((x) => x.id === id)) || this.waiting[0];
    if (!w) return void notice(t("Nothing waits for you"));
    location.hash = formatRoute({ page: "assistant", project: w.projectId, params: { conversation: w.conversationId, waiting: w.id } });
  }
}
