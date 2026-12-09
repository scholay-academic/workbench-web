/**
 * The Assistant (plan, 5; design, 4): a project's conversations with an agent, shown from Scholay's own transcript,
 * laid out as a chat, as the plugin's views/assistant.ts lays it out in Obsidian's right sidebar: a head with the
 * conversations as tabs (New, History, More), the turns as messages with their tool calls, what each turn did (from
 * the ledger), its changes to review, its build and candidate cards, the asks and questions that wait on the person,
 * and a composer with the agent, its settings, the task and scope of the turn. An outside agent's conversation shows
 * its session in place of the composer.
 *
 * Every action is an operation of the engine's catalogue (`assistant.*`, `changes.*`, `manuscript.accept`, ...);
 * the page decides nothing. What it works out itself, as the plugin does, is said where it does it: the grouping of
 * the transcript into turns, how long a turn worked, the ledger's counts, and whether a failed turn's error reads as
 * a missing sign-in.
 */
import type { EngineEvent } from "@scholay-workbench/protocol";
import type { PageContext, PageMeta } from "../shell/context.ts";
import { askText, button, dialog, page } from "../ui/components.ts";
import { createDiv, createEl, createSpan } from "../ui/dom.ts";
import { setIcon } from "../ui/icons.ts";
import { drawAgentMark } from "./agent-marks.ts";
import { ComposerSuggest, renderToolBody, safeMime, type Suggestion, type ToolCall } from "./assistant-parts.ts";
import { renderBrought, renderChangeReview, renderEdits, type Proposal } from "./change-review.ts";
import { renderAgentMarkdown } from "../ui/markdown.ts";
import { showMenu, type MenuEntry } from "../ui/menu.ts";
import { showProjectFile } from "./project-file.ts";


/** A control drawn as a span (inside a tab, inside a chip) that a keyboard reaches and works as a button. */
function pressable(el: HTMLElement, run: () => void) {
  el.onclick = (ev) => {
    ev.stopPropagation();
    run();
  };
  el.onkeydown = (ev) => {
    if (ev.key !== "Enter" && ev.key !== " ") return;
    ev.preventDefault();
    ev.stopPropagation();
    run();
  };
}

/** A path as one word for a POSIX shell: in single quotes, where nothing expands. */
const shellQuote = (path: string) => `'${path.replace(/'/g, `'\\''`)}'`;

let pickers = 0;
export const meta: PageMeta = { id: "assistant", title: /* i18n */ "Assistant", icon: "bot", section: "top", needsProject: true };

type Scope = "read" | "propose" | "apply" | "full";
type Conversation = { id: string; projectId: string; title: string; agentId: string; updatedAt: number };
type Agent = { id: string; name: string; command?: string; recommended?: string; install?: string };
type Job = {
  id: string;
  state: string;
  scope: Scope;
  stopReason?: string;
  refused?: string;
  error?: string;
  /** "outside" for an outside agent's session; a turn has none. */
  kind?: string;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  gate?: { held: string[]; adopted: string | null };
  /** The change set the turn gathered its writes in. */
  changes?: string;
};
type Line = { at: number; jobId: string; kind: string; [k: string]: any };
type Ask = { id: string; jobId: string; tool: string; action: string; operation: string; input: Record<string, unknown>; said?: { text: string; vars?: Record<string, string | number>; items?: string[] } };
type Entry = { id: string; tool: string; action: string; operation: string | null; decision: string; ok: boolean; error?: string; effects: { kind: string; id: string }[] };
type Config = { id: string; name: string; category: string; current: string | null; values: { value: string; name: string }[] };
type AuthMethod = { id: string; name: string; description?: string };
type Status = { ok: boolean; error?: string; stderr?: string; name?: string; version?: string; authMethods?: AuthMethod[] };
type Question = {
  id: string;
  jobId: string;
  question: string;
  options?: { id: string; label: string; description?: string; image?: string }[];
  multiple?: boolean;
  fields?: { id: string; label: string; type: "text" | "number" | "choice"; options?: string[]; required?: boolean }[];
  allowText?: boolean;
};
type Command = { name: string; description?: string; input?: { hint?: string } | null };
type Build = { id: string; status: string; formats: string[]; steps: { name: string; status: string; detail?: string }[]; outputs: { path: string; format?: string; size: number }[]; error?: string; review?: unknown };
type Task = { id: string; name: string; summary: string; scope: Scope };
/** What ends an outside session besides Close: two hours after the agent's last tool call, or nothing until closed (a day at the most). The engine enforces it. */
type Until = "idle" | "closed";
/** The project's last outside session, open or ended (assistant.lastOutside). */
type LastOutside = { jobId: string; scope: Scope; until: Until; state: string; open: boolean; endedAt: number | null; endedBy: "person" | "agent" | "expired" | "limit" | "engine" | "failed" | null; held: number };
type OutsideSession = { jobId: string; conversationId: string; projectId: string; root: string; scope: Scope; openedAt: number; until: Until; endsAt: number };
/** An uncertain job of the project (assistant.uncertain): it holds every other job of the project until the person ends it. */
type Uncertain = { jobId: string; conversationId: string; kind: "turn" | "outside" };

/**
 * A failed turn that the agent refused for want of a sign-in. Worked out by the page from the agent's error text,
 * as the plugin does; it only decides whether the agent's own sign-in buttons are offered under the error.
 */
const needsSignIn = (text: string | undefined) => !!text && /auth(entication|orization)? required|not (logged|signed) in|log ?in|sign ?in|unauthori[sz]ed|\b401\b|credential|api key/i.test(text);

const scopes: Scope[] = ["read", "propose", "apply"];
const open = (state: string) => ["queued", "starting", "running"].includes(state);
/** How long an ask takes no answer after its card appears or the window comes forward. */
const answerDelayMs = 1000;
/** The agent of a conversation that holds outside-agent sessions (outside-agent-sessions.md). */
const OUTSIDE = "outside";
/** Kept in the browser, as the plugin keeps them in its view's state: the tabs taken off the strip, and the scope chosen. */
const closedKey = "scholay.assistant.closedTabs";
const scopeKey = "scholay.assistant.scope";
/** The agent last chosen for a new conversation; the plugin's own key. */
const agentKey = "scholay-assistant-agent";
const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* a convenience only */
    }
  },
};
/** The icon of a tool call, by the kind the agent gives it. */
const toolIcon = (kind?: string) =>
  ({ read: "file-text", edit: "pencil", delete: "trash", move: "move", search: "search", execute: "terminal", think: "brain", fetch: "globe", switch_mode: "toggle-left" })[kind ?? ""] ?? "wrench";
/** Suggestions offered in an empty conversation: what a turn in this project is usually for. */
const suggestions: { text: string; scope: Scope }[] = [
  { text: /* i18n */ "Summarise the argument of the chapter I have open", scope: "read" },
  { text: /* i18n */ "Check the citations of this chapter: which have no page, no record or no file?", scope: "read" },
  { text: /* i18n */ "Suggest a clearer wording for the paragraph I point to, as a proposal", scope: "propose" },
  { text: /* i18n */ "Which figures and tables does the manuscript have, and where are they referred to?", scope: "read" },
];

/** A path inside a folder, relative to it, or null when it lies outside (the plugin's relativeInside, for display). */
function relativeInside(root: string, p: string): string | null {
  const r = root.replace(/\/+$/, "");
  if (p === r) return "";
  return p.startsWith(`${r}/`) ? p.slice(r.length + 1) : null;
}

class AssistantPage {
  private readonly t: PageContext["t"];
  private readonly projectId: string;
  private readonly root: string;
  private conversationId: string | null;
  /** Tabs taken off the strip, with when: the conversation stays, and its tab comes back when it has news (`renderHeader`). */
  private closedTabs = new Map<string, number>();
  /** When each open ask was first drawn, and when the window last came forward (see `settle`). */
  private seen = new Map<string, number>();
  private settling = new Map<string, () => void>();
  private frontAt = 0;
  private turnScope: Scope = "propose";
  /** Whether the project allows the scope full (its setting); the engine decides, this only hides the choice. */
  private fullAllowed = false;
  /** The task of the next turn only; it goes back to General once a turn is sent. */
  private task = "general";
  private tasks: Task[] | null = null;
  private draft = "";
  private attached: string[] = [];
  private logEl: HTMLElement | null = null;
  private inputEl: HTMLTextAreaElement | null = null;
  /** Whether each agent answered when last asked; asked once per agent while the page is open, or on Retry. */
  private status = new Map<string, Status | "checking">();
  /** Turns that have ended, kept rendered; a turn is drawn again only when what it shows has changed. */
  private turns = new Map<string, { key: string; el: HTMLElement }>();
  /** Running turns whose earlier steps the reader chose to see. */
  private unfolded = new Set<string>();
  /** Counts changes to the manuscript, which can change how a turn's proposals read. */
  private manuscriptTick = 0;
  /** Counts changes to builds and candidates, which change a turn's result cards. */
  private outputsTick = 0;
  /** The slash commands the agent offers in this conversation, from its last announcement. */
  private commands: Command[] = [];
  /** This render's builds of the project, read once when a turn shows one. */
  private builds: Promise<Build[]> | null = null;
  /** The chapters of the project, for `@`; read once. */
  private chapters: Promise<{ path: string; title: string }[]> | null = null;
  /** The project's files, for `@` and the file picker; read once, folder by folder. */
  private files: Promise<string[]> | null = null;
  /** Answers being written to a question: choices and fields, kept across renders. */
  private drafts = new Map<string, { choices: Set<string>; values: Record<string, string>; text: string }>();
  private refreshing: Promise<void> | null = null;
  private again = false;
  private timer: number | null = null;
  /**
   * The head and the box, kept on screen while what they show is unchanged: drawn again on each streamed chunk,
   * they would close a picker the person has open and break text being typed through an input method.
   */
  private kept = new Map<string, { key: string; el: HTMLElement }>();
  /** Folds the person opened or closed (a tool call, a thought, the steps), kept across renders. */
  private folds = new Map<string, boolean>();
  /** The person's messages unfolded in full; a long one shows its first lines. */
  private expanded = new Set<string>();
  private grow: (() => void) | null = null;
  /** What waits on the person that the address asked to bring into view (from the waiting mark). */
  private waitingId: string | null;

  constructor(
    private readonly ctx: PageContext,
    private readonly contentEl: HTMLElement,
  ) {
    this.t = ctx.t;
    this.projectId = ctx.project!.id;
    this.root = ctx.project!.root;
    this.conversationId = ctx.params.conversation ?? null;
    this.waitingId = ctx.params.waiting ?? null;
    try {
      const closed = JSON.parse(store.get(closedKey) ?? "[]");
      if (Array.isArray(closed)) this.closedTabs = new Map(closed.filter((x: unknown) => Array.isArray(x) && typeof x[0] === "string" && typeof x[1] === "number"));
    } catch {
      /* none kept */
    }
    const scope = store.get(scopeKey) as Scope | null;
    if (scope && scopes.includes(scope)) this.turnScope = scope;
  }

  /** What the plugin keeps in its view's state: the conversation in front (in the address), the closed tabs and the scope. */
  private save() {
    store.set(closedKey, JSON.stringify([...this.closedTabs].slice(-200)));
    store.set(scopeKey, this.turnScope === "full" ? "apply" : this.turnScope);
    const params: Record<string, string> = {};
    if (this.conversationId) params.conversation = this.conversationId;
    this.ctx.replaceParams(params);
  }

  start() {
    const signal = this.ctx.signal;
    window.addEventListener("focus", () => this.cameForward(), { signal });
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "visible") this.cameForward();
      },
      { signal },
    );
    signal.addEventListener("abort", () => {
      if (this.timer) window.clearTimeout(this.timer);
    });
    this.ctx.onEvent((e) => this.onEvent(e));
    return this.refresh();
  }

  private onEvent(e: EngineEvent) {
    const x = e as EngineEvent & { projectId?: string; what?: string; conversationId?: string };
    if (x.type === "manuscript/changed" && x.projectId === this.projectId) {
      this.manuscriptTick++;
      this.chapters = null;
      this.files = null;
      this.schedule();
    }
    if ((x.type === "outputs/changed" || (x.type === "project/changed" && x.what === "analyses")) && x.projectId === this.projectId) {
      this.outputsTick++;
      this.schedule();
    }
    // What an agent offers (its models) became known or a choice was made.
    if (x.type === "assistant/agent") this.schedule();
    if (!this.conversationId) {
      if (x.type === "assistant/changed") this.schedule();
      return;
    }
    if ((x.type === "assistant/line" || x.type === "assistant/changed") && x.conversationId === this.conversationId) this.schedule();
    // Another conversation of the project changed: its tab may come back, or a callout of this one change.
    else if (x.type === "assistant/changed") this.schedule();
  }

  private schedule() {
    if (this.ctx.signal.aborted) return;
    if (this.timer) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.refresh(), 120);
  }

  /**
   * An ask takes no answer in the first second after its card appears or the window comes forward: a click or a
   * key meant for something else then cannot answer a card the person has not looked at.
   */
  private settle(box: HTMLElement, id: string) {
    if (!this.seen.has(id)) this.seen.set(id, Date.now());
    // The card is drawn before it is put on screen, so it is held from the start, not once it is seen there.
    const apply = () => {
      if (this.ctx.signal.aborted) return;
      const wait = answerDelayMs - (Date.now() - Math.max(this.seen.get(id) ?? 0, this.frontAt));
      const hold = wait > 0;
      for (const b of Array.from(box.querySelectorAll<HTMLButtonElement>(".scholay-toolbar button"))) b.disabled = hold;
      box.classList.toggle("is-settling", hold);
      if (hold) window.setTimeout(apply, wait + 20);
    };
    // One card an ask: drawn again, it takes the place of the one before.
    this.settling.set(id, apply);
    apply();
  }
  /** The window came forward: every ask shown waits its second again. */
  private cameForward() {
    this.frontAt = Date.now();
    for (const [id, apply] of [...this.settling]) {
      if (this.seen.has(id)) apply();
      else this.settling.delete(id);
    }
  }
  private async run<T>(fn: () => Promise<T>) {
    try {
      return await fn();
    } catch (e) {
      this.ctx.notice(this.ctx.tError(e), { error: true });
      return undefined;
    }
  }
  private call<T = any>(method: string, params?: unknown) {
    return this.ctx.call<T>(method, params);
  }

  /** Draw a part of the page, or keep the one on screen when its key is unchanged (see `kept`). */
  private async part(root: HTMLElement, spots: Map<Node, HTMLElement>, name: string, key: string, draw: () => void | Promise<void>) {
    const old = this.kept.get(name);
    if (old && old.key === key && old.el.parentElement === this.contentEl) {
      spots.set(createDiv(root), old.el);
      return;
    }
    const before = root.lastElementChild;
    await draw();
    const el = root.lastElementChild as HTMLElement | null;
    if (el && el !== before) this.kept.set(name, { key, el });
    else this.kept.delete(name);
  }
  /** Keep a fold as the person left it; only their own clicks count, not the default a render sets. */
  private keepFold(d: HTMLElement, key: string) {
    const known = this.folds.get(key);
    if (known !== undefined) d.toggleAttribute("open", known);
    // On the fold itself, since a tool call's summary is drawn again as the call goes on.
    d.addEventListener("click", (ev) => {
      if ((ev.target as Element | null)?.closest("summary")?.parentElement === d) window.setTimeout(() => this.folds.set(key, d.hasAttribute("open")));
    });
  }

  /** One render at a time; a refresh asked during one runs once it ends. */
  refresh(): Promise<void> {
    if (this.ctx.signal.aborted) return Promise.resolve();
    if (this.refreshing) {
      this.again = true;
      return this.refreshing;
    }
    this.refreshing = this.render()
      .catch((e) => console.error(e))
      .finally(() => {
        this.refreshing = null;
        if (this.again) {
          this.again = false;
          void this.refresh();
        }
      });
    return this.refreshing;
  }

  /** Ask an agent whether it answers, once; the composer shows the result. */
  private checkAgent(agent: Agent, force = false) {
    if (!force && this.status.has(agent.id)) return;
    this.status.set(agent.id, "checking");
    void this.call<any>("assistant.agentStatus", { id: agent.id, refresh: force })
      .then(
        (r) =>
          r.ok
            ? { ok: true, name: r.info?.agentInfo?.title ?? r.info?.agentInfo?.name, version: r.info?.agentInfo?.version, authMethods: r.info?.authMethods ?? [] }
            : { ok: false, error: r.error, stderr: r.stderr },
        (e) => ({ ok: false, error: this.ctx.tError(e) }),
      )
      .then((s: Status) => {
        this.status.set(agent.id, s);
        void this.refresh();
      });
  }

  private async render() {
    const t = this.t;
    const projectId = this.projectId;
    let conversations: Conversation[], agents: Agent[];
    try {
      [conversations, agents] = await Promise.all([this.call<Conversation[]>("assistant.conversations", { projectId }), this.call<Agent[]>("assistant.agents", {})]);
    } catch (e) {
      if (this.ctx.signal.aborted) return;
      this.contentEl.replaceChildren();
      createEl(this.contentEl, "p", { cls: "scholay-error", text: this.ctx.tError(e) });
      return;
    }
    if (this.ctx.signal.aborted) return;
    if (this.conversationId && !conversations.some((c) => c.id === this.conversationId)) this.conversationId = null;
    // A closed tab comes back when its conversation has news, or when it is put in front (from the list, a notice, an ask).
    for (const [id, at] of [...this.closedTabs]) {
      const x = conversations.find((c) => c.id === id);
      if (!x || x.updatedAt > at || id === this.conversationId) this.closedTabs.delete(id);
    }
    const chosen = this.conversationId;
    this.conversationId ??= conversations.find((x) => !this.closedTabs.has(x.id))?.id ?? null;
    if (this.conversationId !== chosen) this.save();
    const c = conversations.find((x) => x.id === this.conversationId) ?? null;
    let [lines, jobs, asks, config, questions] = c
      ? await Promise.all([
          this.call<Line[]>("assistant.transcript", { conversationId: c.id }),
          this.call<Job[]>("assistant.jobs", { conversationId: c.id }),
          this.call<Ask[]>("assistant.pending", { conversationId: c.id }),
          this.call<Config[]>("assistant.config", { conversationId: c.id }),
          this.call<Question[]>("assistant.questions", { conversationId: c.id }).catch(() => [] as Question[]),
        ]).catch((e) => {
          this.ctx.notice(this.ctx.tError(e), { error: true });
          return [[], [], [], [], []] as [Line[], Job[], Ask[], Config[], Question[]];
        })
      : [[], [], [], [], []];
    // The agent announces its slash commands as a session update; the last one holds.
    const announced = [...lines].reverse().find((l) => l.kind === "update" && l.update?.sessionUpdate === "available_commands_update");
    this.commands = Array.isArray(announced?.update?.availableCommands) ? announced!.update.availableCommands : [];
    this.builds = null;
    this.tasks ??= await this.call<Task[]>("assistant.tasks", {}).catch(() => null);
    // The scope full is offered only where the person allowed it for the project; the engine refuses it elsewhere.
    this.fullAllowed = await this.call<{ allowed: boolean }>("assistant.fullAccess", { projectId }).then(
      (x) => x.allowed,
      () => false,
    );
    if (!this.fullAllowed && this.turnScope === "full") this.turnScope = "apply";
    const offline = await this.call<{ offline: boolean }>("engine.info", {}).then(
      (i) => !!i.offline,
      () => false,
    );
    if (this.ctx.signal.aborted) return;

    // The page is built off screen and put in place whole: drawn piece by piece, with engine calls awaited
    // between, it flickers on every streamed chunk.
    const shown = this.contentEl;
    const oldLog = this.logEl;
    const oldInput = this.inputEl;
    const root = createDiv(null);
    const reuse: [HTMLElement, HTMLElement][] = [];

    const outside = c?.agentId === OUTSIDE;
    const agentId = c && !outside ? c.agentId : this.pickedAgent(agents);
    const agent = agents.find((a) => a.id === agentId) ?? null;
    // With no conversation yet, the box offers what the agent chosen for one reported it offers.
    if (!c && agent) config = await this.call<Config[]>("assistant.agentConfig", { agentId: agent.id }).catch(() => [] as Config[]);
    if (agent && !offline && !outside) this.checkAgent(agent);

    const spots = new Map<Node, HTMLElement>();
    const order = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt).map((x) => [x.id, x.title, x.agentId]);
    // The tabs closed are part of what the head shows: closing one that is not in front changes nothing else in the key.
    const closed = conversations.filter((x) => this.closedTabs.has(x.id)).map((x) => x.id);
    await this.part(root, spots, "head", JSON.stringify([projectId, order, closed, c?.id, agent?.id, agent ? this.statusKey(agent) : ""]), () =>
      this.renderHeader(root, conversations, c, agent),
    );
    const banner = outside ? false : this.renderAgentBanner(root, agent, offline);

    // The conversation.
    const body = createDiv(root, "scholay-chat-body");
    const log = (this.logEl = createDiv(body, "scholay-assistant-log"));
    const toBottom = createEl(body, "button", { cls: "scholay-chat-to-bottom clickable-icon", attr: { "aria-label": t("Scroll to the latest message"), title: t("Scroll to the latest message") } });
    setIcon(toBottom, "arrow-down");
    toBottom.onclick = () => log.scrollTo({ top: log.scrollHeight, behavior: "smooth" });
    log.onscroll = () => toBottom.classList.toggle("is-shown", log.scrollHeight - log.scrollTop - log.clientHeight > 120);

    if (!lines.length) this.renderWelcome(log, agent);
    const byJob = new Map(jobs.map((j) => [j.id, j]));
    // One block per turn. A message sent while the last turn still ran is written before that turn's later lines,
    // so a line goes to its own turn's block, wherever it falls in the record. (Worked out here, as the plugin does.)
    const groups: { jobId: string; lines: Line[] }[] = [];
    const groupOf = new Map<string, { jobId: string; lines: Line[] }>();
    for (const l of lines) {
      const mine = l.jobId ? groupOf.get(l.jobId) : undefined;
      if (mine) {
        mine.lines.push(l);
        continue;
      }
      const last = groups.at(-1);
      if (l.kind === "user" || !last || (l.jobId && last.jobId !== l.jobId)) {
        const g = { jobId: l.jobId, lines: [l] };
        groups.push(g);
        if (l.jobId) groupOf.set(l.jobId, g);
      } else last.lines.push(l);
    }
    const live = new Set<string>();
    for (const g of groups) {
      const job = byJob.get(g.jobId) ?? null;
      const cached = g.jobId ? this.turns.get(g.jobId) : undefined;
      // A turn with result cards is drawn again when builds or candidates change.
      const key = `${g.lines.length}|${job?.state ?? ""}|${this.manuscriptTick}${cached?.el.dataset.outputs ? `|${this.outputsTick}` : ""}`;
      if (cached && cached.key === key && job && !open(job.state)) {
        // Still on screen in the page shown now; it moves over when the new one goes in.
        reuse.push([createDiv(log), cached.el]);
      } else {
        const el = createDiv(log, "scholay-turn");
        await this.renderTurn(el, g.lines, job, agent, c?.id ?? null);
        if (g.jobId && job && !open(job.state)) this.turns.set(g.jobId, { key: `${g.lines.length}|${job.state}|${this.manuscriptTick}${el.dataset.outputs ? `|${this.outputsTick}` : ""}`, el });
      }
      if (g.jobId) live.add(g.jobId);
    }
    for (const id of [...this.turns.keys()]) if (!live.has(id)) this.turns.delete(id);
    for (const id of [...this.seen.keys()]) if (!asks.some((a) => a.id === id)) this.seen.delete(id);
    for (const a of asks) await this.renderAsk(log, a);
    for (const q of questions) this.renderQuestion(log, q);
    for (const id of [...this.drafts.keys()]) if (!questions.some((q) => q.id === id)) this.drafts.delete(id);

    // What blocks the conversation.
    const uncertain = jobs.find((j) => j.state === "uncertain");
    if (uncertain) {
      const box = createDiv(log, "scholay-chat-callout is-warning");
      const session = uncertain.kind === "outside";
      createDiv(box, {
        text: session
          ? t("This session was cut off when the engine stopped. See its tool calls above, then end it. Until it is ended, no session opens and no turn runs in this project.")
          : t("The last turn is uncertain: the agent went away before it answered. See what it did above, then end it. It is never sent again."),
      });
      const end = createEl(box, "button", { text: session ? t("End the session") : t("End this turn"), cls: "mod-warning" });
      end.onclick = () => void this.run(() => this.call("assistant.settle", { jobId: uncertain.id }));
    }

    // An uncertain job in another conversation holds this one too: say which, and show it.
    const elsewhereUncertain = await this.call<Uncertain[]>("assistant.uncertain", { projectId }).catch(() => [] as Uncertain[]);
    for (const u of elsewhereUncertain) {
      if (u.conversationId === c?.id) continue;
      const box = createDiv(log, "scholay-chat-callout is-warning");
      createDiv(box, {
        text:
          u.kind === "outside"
            ? t("An outside agent's session in this project was cut off when the engine stopped. Until it is ended, no session opens and no turn runs here.")
            : t("A turn in another conversation of this project is uncertain. Until it is ended, no session opens and no turn runs here."),
      });
      const show = createEl(box, "button", { text: u.kind === "outside" ? t("Show the session") : t("Show the conversation") });
      show.onclick = () => this.show(u.conversationId);
    }

    // An outside session open in this project is shown from every conversation of it: it keeps the project busy.
    if (!outside) {
      const elsewhere = await this.call<OutsideSession[]>("assistant.outsideSessions", { projectId }).catch(() => [] as OutsideSession[]);
      for (const o of elsewhere) {
        const box = createDiv(log, "scholay-chat-callout");
        createDiv(box, {
          text:
            o.until === "closed"
              ? t("An outside agent's session is open in this project until it is closed, at the latest until {time}. Turns here wait until it ends.", { time: this.when(o.endsAt) })
              : t("An outside agent's session is open in this project. Turns here wait until it ends."),
        });
        const show = createEl(box, "button", { text: t("Show the session") });
        show.onclick = () => this.show(o.conversationId);
      }
    }

    const running = jobs.find((j) => open(j.state)) ?? null;
    if (outside) await this.renderOutside(root, running, uncertain ?? null);
    else
      await this.part(
        root,
        spots,
        "composer",
        JSON.stringify([projectId, c?.id, agents.map((a) => a.id), agent?.id, agent ? this.statusKey(agent) : "", config, running?.id, running?.state, !!uncertain, offline, banner, this.attached, this.task, this.turnScope, this.fullAllowed, this.tasks?.length ?? 0]),
        () => this.renderComposer(root, agents, agent, running, !!uncertain, offline, banner, c, config),
      );
    if (this.ctx.signal.aborted) return;

    // Read the page shown now at the last moment, then swap.
    const wasNearBottom = !oldLog || !oldLog.isConnected || oldLog.scrollHeight - oldLog.scrollTop - oldLog.clientHeight < 60;
    const keepScroll = oldLog?.scrollTop ?? 0;
    const hadFocus = !!oldInput && document.activeElement === oldInput;
    const caret = oldInput?.selectionStart ?? null;
    const caretEnd = oldInput?.selectionEnd ?? caret;
    for (const [spot, el] of reuse) spot.replaceWith(el);
    // Swap everything but the parts kept on screen, which never leave the document.
    const keep = new Set(spots.values());
    const wanted = Array.from(root.childNodes).map((n) => spots.get(n) ?? n);
    for (const n of Array.from(shown.childNodes)) if (!keep.has(n as HTMLElement)) n.remove();
    let prev: Node | null = null;
    for (const n of wanted) {
      if (!keep.has(n as HTMLElement)) shown.insertBefore(n, prev ? prev.nextSibling : shown.firstChild);
      prev = n;
    }
    if (this.inputEl && this.inputEl.value !== this.draft) {
      this.inputEl.value = this.draft;
      this.grow?.();
    }
    if (hadFocus && this.inputEl && document.activeElement !== this.inputEl) {
      this.inputEl.focus();
      if (caret !== null) this.inputEl.setSelectionRange(caret, caretEnd ?? caret);
    }
    // Follow the stream unless the reader has scrolled up.
    log.scrollTop = wasNearBottom ? log.scrollHeight : keepScroll;
    toBottom.classList.toggle("is-shown", !wasNearBottom);
    // Brought here to answer something that waits (the waiting mark): its card into view, once.
    if (this.waitingId) {
      const card = log.querySelector<HTMLElement>(`[data-waiting-id="${CSS.escape(this.waitingId)}"]`);
      if (card) {
        this.waitingId = null;
        card.scrollIntoView({ block: "center" });
        this.save();
      }
    }
  }

  /** A time the page names: the clock today, with the date on another day. */
  private when(at: number) {
    const tag = this.ctx.localeTag();
    return new Date(at).toDateString() === new Date().toDateString()
      ? this.clock(at)
      : new Date(at).toLocaleString(tag, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }
  private clock(at?: number) {
    return at ? new Date(at).toLocaleTimeString(this.ctx.localeTag(), { hour: "2-digit", minute: "2-digit" }) : "";
  }
  /** How long ago, as Cursor writes it under a reply: now, 5m ago, 3h ago, 8d ago. */
  private ago(at: number) {
    const t = this.t;
    const m = Math.floor((Date.now() - at) / 60000);
    if (m < 1) return t("now");
    if (m < 60) return t("{n}m ago", { n: m });
    const h = Math.floor(m / 60);
    if (h < 24) return t("{n}h ago", { n: h });
    return t("{n}d ago", { n: Math.floor(h / 24) });
  }
  /** How long a turn worked, in the interface's language: "12 sec", "3 hr, 54 min", "3小时54分钟". */
  private duration(seconds: number) {
    const parts = seconds >= 3600 ? { hours: Math.floor(seconds / 3600), minutes: Math.floor((seconds % 3600) / 60) } : seconds >= 60 ? { minutes: Math.floor(seconds / 60), seconds: seconds % 60 } : { seconds };
    const DurationFormat = (Intl as any).DurationFormat;
    if (DurationFormat) return new DurationFormat(this.ctx.localeTag(), { style: "short" }).format(parts) as string;
    return Object.entries(parts)
      .map(([unit, n]) => `${n}${unit[0]}`)
      .join(" ");
  }
  private scopeLabel(s: Scope) {
    const t = this.t;
    return s === "read" ? t("Read") : s === "propose" ? t("Propose") : s === "full" ? t("Full access") : t("Apply");
  }
  private scopeHelp(s: Scope) {
    const t = this.t;
    return s === "read"
      ? t("Answer, review and comment; nothing is applied")
      : s === "propose"
        ? t("Suggest changes as proposals for you to decide")
        : s === "full"
          ? t("Nothing is asked of you but a delivery: the agent's own tools run, and the changes are applied when it ends. Every change is a version; files Scholay does not watch cannot be brought back")
          : t("You asked for the change: it may be proposed and applied");
  }
  private offered(): Scope[] {
    return this.fullAllowed ? [...scopes, "full"] : scopes;
  }

  private statusKey(agent: Agent) {
    const s = this.status.get(agent.id);
    return s === undefined || s === "checking" ? String(s) : s.ok ? "ok" : `down:${s.error ?? ""}`;
  }

  /** The agent a new conversation would use: the one last chosen here, or the first. */
  private pickedAgent(agents: Agent[]) {
    const chosen = store.get(agentKey);
    return agents.find((a) => a.id === chosen)?.id ?? agents[0]?.id ?? "";
  }

  private show(id: string | null) {
    this.conversationId = id;
    this.save();
    void this.refresh();
  }

  /**
   * The head, as Cursor's chat has it: the conversations as tabs, the one shown in front; then New, History (every
   * conversation) and More. The agent and its settings are chosen in the box below.
   */
  private renderHeader(root: HTMLElement, conversations: Conversation[], c: Conversation | null, agent: Agent | null) {
    const t = this.t;
    const head = createDiv(root, "scholay-chat-head");
    const tabs = createDiv(head, { cls: "scholay-chat-tabs", attr: { role: "tablist", "aria-label": t("Conversations") } });
    // The most recent first, as many as the strip shows, less those closed; the one in front is always among them.
    const listed = [...conversations].filter((x) => !this.closedTabs.has(x.id)).sort((a, b) => b.updatedAt - a.updatedAt);
    const recent = listed.slice(0, 8);
    if (c && !recent.includes(c)) recent.push(c);
    /**
     * Closing a tab takes it off the strip only: the conversation, its session and its turns go on, the list of
     * conversations still has it, and it comes back when it has news. The tab in front gives way to the next one,
     * or to a new conversation.
     */
    const close = (x: Conversation) => {
      this.closedTabs.set(x.id, Date.now());
      if (x === c) {
        const i = listed.indexOf(x);
        this.conversationId = (listed[i + 1] ?? listed[i - 1])?.id ?? null;
      }
      this.save();
      void this.refresh();
    };
    for (const x of recent) {
      const name = x.agentId === OUTSIDE ? t("Outside agent") : x.title || t("New conversation");
      const tab = createDiv(tabs, { cls: ["scholay-chat-tab", x === c ? "is-active" : ""], attr: { role: "tab", title: name, "aria-selected": String(x === c), tabindex: "0" } });
      drawAgentMark(createSpan(tab, "scholay-chat-tab-mark"), x.agentId, (el) => setIcon(el, x.agentId === OUTSIDE ? "terminal" : "bot"));
      createSpan(tab, { cls: "scholay-chat-tab-name", text: name });
      const shut = createSpan(tab, { cls: "scholay-chat-tab-close", attr: { role: "button", tabindex: "0", "aria-label": t("Close this tab"), title: t("Close this tab") } });
      setIcon(shut, "x");
      pressable(shut, () => close(x));
      tab.onclick = () => this.show(x.id);
      tab.onkeydown = (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          this.show(x.id);
        }
      };
      // The middle button closes a tab, as in Obsidian's own tab bar.
      tab.addEventListener("auxclick", (ev) => {
        if (ev.button !== 1) return;
        ev.preventDefault();
        close(x);
      });
    }
    if (!c) createDiv(tabs, { cls: "scholay-chat-tab is-active", text: t("New conversation") });
    // The tabs keep a short name each and the strip scrolls; a mouse wheel turned up or down scrolls it sideways.
    tabs.addEventListener(
      "wheel",
      (ev) => {
        if (Math.abs(ev.deltaY) <= Math.abs(ev.deltaX) || tabs.scrollWidth <= tabs.clientWidth) return;
        tabs.scrollLeft += ev.deltaY;
        ev.preventDefault();
      },
      { passive: false },
    );
    window.requestAnimationFrame(() => tabs.querySelector(".is-active")?.scrollIntoView({ block: "nearest", inline: "nearest" }));

    const headIcon = (icon: string, label: string) => {
      const b = createEl(head, "button", { cls: "clickable-icon scholay-chat-head-icon", attr: { "aria-label": label, title: label } });
      setIcon(b, icon);
      return b;
    };
    headIcon("plus", t("New conversation")).onclick = async () => {
      if (!agent) return;
      const made = await this.run(() => this.call<Conversation>("assistant.start", { projectId: this.projectId, agentId: agent.id }));
      if (made) {
        this.conversationId = made.id;
        this.save();
        await this.refresh();
        this.inputEl?.focus();
      }
    };
    const history = headIcon("history", t("Conversations"));
    history.onclick = () => {
      const items: MenuEntry[] = [...conversations]
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((x) => ({ title: x.agentId === OUTSIDE ? t("Outside agent") : x.title || t("New conversation"), checked: x === c, run: () => this.show(x.id) }));
      if (!conversations.length) items.push({ title: t("No conversation yet"), disabled: true });
      showMenu(history, items);
    };
    const more = headIcon("more-horizontal", t("More"));
    more.onclick = () => {
      const items: MenuEntry[] = [];
      if (c) {
        items.push({
          title: t("Rename this conversation"),
          icon: "pencil",
          run: async () => {
            const title = await askText({ title: t("Rename this conversation"), value: c.title });
            if (title?.trim()) await this.run(() => this.call("assistant.rename", { conversationId: c.id, title }));
            await this.refresh();
          },
        });
        items.push({ title: t("Archive this conversation"), icon: "archive", run: () => void this.run(() => this.call("assistant.archive", { conversationId: c.id })).then(() => this.refresh()) });
        items.push("separator");
      }
      items.push({ title: t("Open a session for an outside agent"), icon: "terminal", run: () => void this.pickOutside() });
      items.push("separator");
      if (agent && c?.agentId !== OUTSIDE) {
        items.push({ title: t("Check {agent} again", { agent: agent.name }), icon: "refresh-cw", run: () => this.checkAgent(agent, true) });
        const st = this.status.get(agent.id);
        for (const m of st && st !== "checking" ? (st.authMethods ?? []) : []) items.push({ title: t("Sign in: {method}", { method: m.name }), icon: "log-in", run: () => void this.signIn(agent, m) });
        if (agent.recommended) items.push({ title: t("About {agent}", { agent: agent.name }), icon: "info", run: () => this.ctx.notice(t(agent.recommended!), { timeout: 12000 }) });
      }
      showMenu(more, items);
    };
  }

  /** The agent of the conversation and its settings (model, effort; its mode shown), as the box's own pickers. */
  private renderAgentPickers(bar: HTMLElement, c: Conversation | null, agents: Agent[], agent: Agent | null, config: Config[]) {
    const t = this.t;
    const pill = createDiv(bar, "scholay-chat-pick is-pill");
    // The maker's mark, with the agent's state as a dot on its corner.
    const mark = createSpan(pill, "scholay-chat-pick-mark");
    drawAgentMark(mark, agent?.id, (el) => setIcon(el, "bot"));
    const dot = createSpan(mark, "scholay-chat-dot");
    const s = agent ? this.status.get(agent.id) : undefined;
    dot.classList.add(s === "checking" || s === undefined ? "is-checking" : s.ok ? "is-ok" : "is-down");
    const said = s === "checking" || s === undefined ? t("Starting the agent…") : s.ok ? t("Answers: {name} {version}", { name: s.name ?? agent?.name ?? "", version: s.version ?? "" }) : t("Does not answer");
    dot.setAttribute("aria-label", said);
    dot.setAttribute("title", said);
    const agentPick = createEl(pill, "select", { attr: { "aria-label": t("Agent") } });
    for (const a of agents) createEl(agentPick, "option", { value: a.id, text: a.name });
    agentPick.value = agent?.id ?? "";
    agentPick.onchange = () => {
      store.set(agentKey, agentPick.value);
      if (!c) return void this.refresh();
      void this.run(() => this.call("assistant.setAgent", { conversationId: c.id, agentId: agentPick.value })).then(() => this.refresh());
    };
    setIcon(createSpan(pill, "scholay-chat-chevron"), "chevron-down");
    for (const o of config) {
      if (o.category === "mode") {
        const name = o.values.find((v) => v.value === o.current)?.name ?? o.current ?? "";
        createSpan(bar, { cls: "scholay-chat-pick is-label", text: name, attr: { title: t("Mode: {mode}", { mode: name }) } });
        continue;
      }
      if (!["model", "thought_level"].includes(o.category) || o.values.length < 2) continue;
      const wrap = createDiv(bar, "scholay-chat-pick");
      const sel = createEl(wrap, "select", { attr: { "aria-label": o.name } });
      for (const v of o.values) createEl(sel, "option", { value: v.value, text: v.name });
      sel.value = o.current ?? "";
      sel.title = `${o.name}: ${o.values.find((v) => v.value === sel.value)?.name ?? sel.value}`;
      sel.onchange = () =>
        void this.run(() =>
          c
            ? this.call("assistant.setConfig", { conversationId: c.id, configId: o.id, value: sel.value })
            : agent
              ? this.call("assistant.chooseConfig", { agentId: agent.id, configId: o.id, value: sel.value })
              : Promise.resolve(),
        ).then(() => this.refresh());
      setIcon(createSpan(wrap, "scholay-chat-chevron"), "chevron-down");
    }
  }

  private renderAgentBanner(root: HTMLElement, agent: Agent | null, offline: boolean) {
    const t = this.t;
    if (offline) {
      createDiv(root, { cls: "scholay-chat-callout is-warning", text: t("Scholay is offline: no turn is sent to an agent. Go online in Scholay's settings to use the assistant.") });
      return true;
    }
    if (!agent) {
      createDiv(root, { cls: "scholay-chat-callout is-warning", text: t("No agent is set up. Add one in Scholay's settings.") });
      return true;
    }
    const s = this.status.get(agent.id);
    if (!s || s === "checking" || s.ok) return false;
    const box = createDiv(root, "scholay-chat-callout is-error");
    createDiv(box, { cls: "scholay-title", text: t("{agent} does not answer", { agent: agent.name }) });
    createDiv(box, { cls: "scholay-meta", text: `${s.error ?? ""}${s.stderr ? ` — ${s.stderr.slice(-300)}` : ""}` });
    if (agent.install) {
      createDiv(box, { text: t("Install its ACP command in a terminal, then retry:") });
      this.codeLine(box, agent.install);
    }
    createEl(box, "button", { text: t("Retry") }).onclick = () => this.checkAgent(agent, true);
    return true;
  }

  /** A command to copy: what the person runs in a terminal. */
  private codeLine(parent: HTMLElement, text: string) {
    const code = createDiv(parent, "scholay-chat-code");
    createEl(code, "code", { text });
    const copy = createEl(code, "button", { cls: "clickable-icon", attr: { "aria-label": this.t("Copy"), title: this.t("Copy") } });
    setIcon(copy, "copy");
    copy.onclick = () => this.copy(text);
  }
  private copy(text: string) {
    void navigator.clipboard?.writeText(text).then(
      () => this.ctx.notice(this.t("Copied")),
      () => undefined,
    );
  }

  /** An empty conversation: what the assistant can do here, and a few things to ask. */
  private renderWelcome(log: HTMLElement, agent: Agent | null) {
    const t = this.t;
    const w = createDiv(log, "scholay-chat-welcome");
    drawAgentMark(createDiv(w, "scholay-chat-welcome-icon"), agent?.id, (el) => setIcon(el, "bot"));
    createDiv(w, { cls: "scholay-chat-welcome-title", text: agent ? t("Ask {agent} about this project", { agent: agent.name }) : t("Assistant") });
    createDiv(w, { cls: "scholay-meta", text: t("It reads the manuscript, the library and the sources through Scholay's tools. Changes come back as proposals for you to accept or discard.") });
    const list = createDiv(w, "scholay-chat-suggestions");
    for (const s of suggestions) {
      const b = createEl(list, "button", { cls: "scholay-chat-suggestion", text: t(s.text) });
      b.onclick = () => {
        this.draft = t(s.text);
        this.turnScope = s.scope;
        this.save();
        void this.refresh().then(() => this.inputEl?.focus());
      };
    }
  }

  /** Choose the scope of an outside agent's session and how long it stays open, then open it. */
  async pickOutside(scope?: Scope) {
    // The dialog starts from the project's last session, not from the defaults.
    const last = await this.call<LastOutside | null>("assistant.lastOutside", { projectId: this.projectId }).catch(() => null);
    const allowed = await this.call<{ allowed: boolean }>("assistant.fullAccess", { projectId: this.projectId }).then(
      (x) => x.allowed,
      () => false,
    );
    const offered: Scope[] = allowed ? [...scopes, "full"] : scopes;
    // Full access is never taken over from the last session: it is chosen each time.
    const start = scope ?? (last && last.scope !== "full" ? last.scope : "propose");
    const chosen = await this.outsideDialog(offered.includes(start) ? start : "propose", last?.until ?? "idle", offered);
    if (chosen) await this.openOutside(chosen.scope, chosen.until);
  }

  /** Open a session for an outside agent: its scope, and how long it stays open (the plugin's OutsideDialog). */
  private outsideDialog(scope: Scope, until: Until, offered: Scope[]) {
    const t = this.t;
    return dialog<{ scope: Scope; until: Until } | null>({
      title: t("Open a session for an outside agent"),
      dismissed: null,
      build: (content, buttons, done) => {
        const draw = () => {
          content.replaceChildren();
          if (scope === "full") until = "idle";
          const row = (name: string, desc: string) => {
            const item = createDiv(content, "setting-item scholay-dialog-setting");
            const info = createDiv(item, "setting-item-info");
            createDiv(info, { cls: "setting-item-name", text: name });
            const d = createDiv(info, { cls: "setting-item-description", text: desc });
            return { control: createDiv(item, "setting-item-control"), desc: d };
          };
          const s = row(t("Scope of the outside agent's session"), this.scopeHelp(scope));
          const scopeSel = createEl(s.control, "select", { cls: "dropdown", attr: { "aria-label": t("Scope of the outside agent's session") } });
          for (const x of offered) createEl(scopeSel, "option", { value: x, text: this.scopeLabel(x) });
          scopeSel.value = scope;
          // A session with full access closes two hours after its last tool call; it is not kept open until closed.
          scopeSel.onchange = () => {
            scope = scopeSel.value as Scope;
            draw();
          };
          const help = (u: Until) => (u === "closed" ? t("At the latest a day after it is opened. While it is open, Assistant turns in this project wait.") : t("It closes by itself two hours after the agent's last tool call."));
          const l = row(t("How long it stays open"), help(until));
          const untilSel = createEl(l.control, "select", { cls: "dropdown", attr: { "aria-label": t("How long it stays open") } });
          createEl(untilSel, "option", { value: "idle", text: t("Two hours after the last tool call") });
          if (scope !== "full") createEl(untilSel, "option", { value: "closed", text: t("Until I close it") });
          untilSel.value = until;
          untilSel.onchange = () => {
            until = untilSel.value as Until;
            l.desc.textContent = help(until);
          };
          createDiv(content, {
            cls: "setting-item-description",
            text:
              scope === "full"
                ? t("It also ends when you close it, when the agent closes it, or when the engine stops. Its changes are applied when it closes, without a review.")
                : t("It also ends when you close it, when the agent closes it, or when the engine stops. Its changes wait for your review."),
          });
        };
        draw();
        button(buttons, t("Cancel"), () => done(null));
        button(buttons, t("Open the session"), () => done({ scope, until }), { cta: true });
      },
    });
  }

  /** Open a session for an outside agent in the project. */
  async openOutside(scope: Scope, until: Until) {
    const made = await this.run(() => this.call<{ conversation: Conversation }>("assistant.openOutside", { projectId: this.projectId, scope, until }));
    if (!made) return;
    this.show(made.conversation.id);
  }

  /**
   * In place of the composer, for an outside agent's conversation: the open session with its scope, how to start
   * the agent in the project's folder, and Close; or, when none is open, a way to open one again.
   */
  private async renderOutside(root: HTMLElement, running: Job | null, uncertain: Job | null) {
    const t = this.t;
    const panel = createDiv(root, "scholay-assistant-composer scholay-chat-composer scholay-outside");
    const sessions = await this.call<OutsideSession[]>("assistant.outsideSessions", { projectId: this.projectId }).catch(() => [] as OutsideSession[]);
    const s = running ? sessions.find((x) => x.jobId === running.id) : undefined;
    if (running && s) {
      createDiv(panel, { cls: "scholay-title", text: t("An outside agent's session is open, in scope {scope}", { scope: this.scopeLabel(s.scope) }) });
      createDiv(panel, {
        cls: "scholay-outside-ends",
        text:
          s.until === "closed"
            ? t("Open until you or the agent close it, and at the latest until {time}.", { time: this.when(s.endsAt) })
            : t("Closes at {time} unless the agent calls a tool before; each call keeps it open two more hours.", { time: this.when(s.endsAt) }),
        attr: { title: new Date(s.endsAt).toLocaleString(this.ctx.localeTag()) },
      });
      createDiv(panel, {
        cls: "scholay-meta",
        text: t("Start the agent in this project's folder, with Scholay's tools added to it. Its tool calls and questions appear here; its changes wait for your review when the session closes."),
      });
      this.codeLine(panel, `cd ${shellQuote(s.root)} && claude`);
      const close = createEl(panel, "button", { text: t("Close the session"), cls: "mod-warning" });
      close.onclick = () => void this.run(() => this.call("assistant.closeOutside", { jobId: s.jobId })).then(() => this.refresh());
      return;
    }
    if (running) {
      createDiv(panel, { cls: "scholay-meta", text: t("Waiting for another job in this project to end") });
      return;
    }
    createDiv(panel, { cls: "scholay-meta", text: t("No session for an outside agent is open in this project.") });
    const last = await this.call<LastOutside | null>("assistant.lastOutside", { projectId: this.projectId }).catch(() => null);
    const row = createDiv(panel, "scholay-outside-scopes");
    // A project that never had a session: a button for each scope, each opening the dialog.
    if (!last || last.open) {
      for (const scope of this.offered()) {
        const b = createEl(row, "button", { text: t("Open in scope {scope}", { scope: this.scopeLabel(scope) }), attr: { title: this.scopeHelp(scope) } });
        b.onclick = () => void this.pickOutside(scope);
      }
      return;
    }
    // Why the last one ended, then the way to open one as it was.
    const at = last.endedAt ? this.when(last.endedAt) : "";
    const why =
      last.endedBy === "person"
        ? t("You closed the last session at {time}.", { time: at })
        : last.endedBy === "agent"
          ? t("The agent closed the last session at {time}.", { time: at })
          : last.endedBy === "expired"
            ? t("The last session ended at {time}, two hours after its last tool call.", { time: at })
            : last.endedBy === "limit"
              ? t("The last session ended at {time}, a day after it was opened.", { time: at })
              : last.endedBy === "engine"
                ? // Its record holds when the engine started again, not when it stopped: no time is said.
                  t("The last session ended when the engine stopped.")
                : t("The last session could not be opened.");
    row.before(createDiv(null, { cls: "scholay-outside-ends", text: why, attr: last.endedAt && last.endedBy !== "engine" ? { title: new Date(last.endedAt).toLocaleString(this.ctx.localeTag()) } : {} }));
    const blocked = uncertain?.id === last.jobId;
    // One click opens Read and Propose again; Apply and Full access are chosen in the dialog each time.
    if (last.scope !== "apply" && last.scope !== "full" && (!blocked || !last.held)) {
      const as = { scope: this.scopeLabel(last.scope), until: last.until === "closed" ? t("until I close it") : t("two hours after the last tool call") };
      const again = createEl(row, "button", { cls: "mod-cta", text: blocked ? t("End it and open again: {scope}, {until}", as) : t("Open again: {scope}, {until}", as), attr: { title: this.scopeHelp(last.scope) } });
      again.onclick = async () => {
        again.disabled = true;
        // A session the engine's stop cut off is ended first: no other opens while it stands.
        if (blocked && !(await this.run(() => this.call("assistant.settle", { jobId: last.jobId })))) return void this.refresh();
        await this.openOutside(last.scope, last.until);
      };
    }
    if (blocked) {
      if (last.held) createDiv(panel, { cls: "scholay-meta", text: t("A change is held at the gate: decide it under Versions, then end the session above.") });
      return;
    }
    createEl(row, "button", { text: t("Open with other choices…") }).onclick = () => void this.pickOutside();
  }

  /** The composer: the text, files sent with it, the task and scope of the turn, and Send or Stop. */
  private renderComposer(root: HTMLElement, agents: Agent[], agent: Agent | null, running: Job | null, uncertain: boolean, offline: boolean, blocked: boolean, c: Conversation | null, config: Config[]) {
    const t = this.t;
    const composer = createDiv(root, "scholay-assistant-composer scholay-chat-composer");
    const box = createDiv(composer, "scholay-chat-input");
    // What goes with the turn: files sent with it. (The plugin also names the page in front; the panel has none beside it.)
    const chips = createDiv(box, "scholay-chat-context");
    for (const f of this.attached) {
      const chip = createSpan(chips, "scholay-chat-file");
      setIcon(createSpan(chip), "paperclip");
      createSpan(chip, { text: f.split("/").pop() ?? f, attr: { title: f } });
      const x = createSpan(chip, { cls: "is-clickable", text: "×", attr: { "aria-label": t("Do not send this file"), title: t("Do not send this file"), role: "button", tabindex: "0" } });
      pressable(x, () => {
        this.attached = this.attached.filter((p) => p !== f);
        void this.refresh();
      });
    }
    const input = (this.inputEl = createEl(box, "textarea", { attr: { rows: "1", placeholder: t("Ask the assistant… (@ to refer, / for commands, ⌘↩ for a new line)"), "aria-label": t("Assistant") } }));
    input.value = this.draft;
    const grow = () => {
      input.style.height = "auto";
      input.style.height = `${Math.min(input.scrollHeight, 260)}px`;
    };
    input.oninput = () => {
      this.draft = input.value;
      grow();
    };
    this.grow = grow;
    window.requestAnimationFrame(grow);
    const suggest = new ComposerSuggest(
      input,
      box,
      (trigger, query) => this.suggestions(trigger, query),
      () => {
        this.draft = input.value;
        grow();
      },
    );

    // The pickers wrap to a second row in a narrow panel; the buttons stay together at the right of the last.
    const barRow = createDiv(box, "scholay-chat-input-bar");
    const bar = createDiv(barRow, "scholay-chat-picks");
    this.renderAgentPickers(bar, c, agents, agent, config);
    // The task holds for this turn only: its requirements and entry skill go with the turn, and it sets the scope the turn starts with.
    const taskWrap = createDiv(bar, "scholay-chat-pick");
    const taskSel = createEl(taskWrap, "select", { attr: { "aria-label": t("Task of this turn") } });
    for (const x of this.tasks ?? []) createEl(taskSel, "option", { value: x.id, text: t(x.name), attr: { title: t(x.summary) } });
    taskSel.value = this.task;
    setIcon(createSpan(taskWrap, "scholay-chat-chevron"), "chevron-down");
    const scopeWrap = createDiv(bar, "scholay-chat-pick");
    const scopeSel = createEl(scopeWrap, "select", { attr: { "aria-label": t("Scope of this turn") } });
    for (const s of this.offered()) createEl(scopeSel, "option", { value: s, text: this.scopeLabel(s) });
    scopeSel.value = this.turnScope;
    scopeSel.title = this.scopeHelp(this.turnScope);
    scopeWrap.classList.toggle("is-full", this.turnScope === "full");
    setIcon(createSpan(scopeWrap, "scholay-chat-chevron"), "chevron-down");
    scopeSel.onchange = () => {
      this.turnScope = scopeSel.value as Scope;
      scopeSel.title = this.scopeHelp(this.turnScope);
      scopeWrap.classList.toggle("is-full", this.turnScope === "full");
      this.save();
    };
    taskSel.onchange = () => {
      this.task = taskSel.value;
      const chosen = this.tasks?.find((x) => x.id === this.task);
      if (chosen) {
        this.turnScope = scopeSel.value = chosen.scope;
        scopeSel.title = this.scopeHelp(this.turnScope);
      }
    };
    const end = createDiv(barRow, "scholay-chat-bar-end");
    const barIcon = (icon: string, label: string) => {
      const b = createEl(end, "button", { cls: "clickable-icon scholay-chat-bar-icon", attr: { "aria-label": label, title: label } });
      setIcon(b, icon);
      return b;
    };
    barIcon("paperclip", t("Send a file of the project with this turn")).onclick = () =>
      void this.pickFile().then((rel) => {
        if (rel && !this.attached.includes(rel) && this.attached.length < 10) this.attached.push(rel);
        if (rel) void this.refresh();
      });
    // Texts saved to use again: one goes into the box; the text in the box can be saved.
    const saved = barIcon("bookmark", t("Saved texts"));
    saved.onclick = async () => {
      const prompts = await this.call<{ id: string; title: string; text: string }[]>("prompts.list", {}).catch(() => []);
      const items: MenuEntry[] = prompts.map((p) => ({
        title: p.title,
        run: () => {
          input.value = this.draft = input.value ? `${input.value}\n${p.text}` : p.text;
          grow();
          input.focus();
        },
      }));
      items.push("separator");
      items.push({
        title: t("Save the text in the box"),
        icon: "plus",
        disabled: !input.value.trim(),
        run: () => void this.run(() => this.call("prompts.save", { title: "", text: input.value.trim() })).then((r) => r !== undefined && this.ctx.notice(t("Saved to use again"))),
      });
      for (const p of prompts) items.push({ title: t("Remove: {title}", { title: p.title }), icon: "trash", run: () => void this.run(() => this.call("prompts.remove", { id: p.id })) });
      showMenu(saved, items);
    };
    if (running) {
      const stop = createEl(end, "button", { cls: "scholay-chat-send is-stop", attr: { "aria-label": t("Stop"), title: t("Stop") } });
      setIcon(stop, "square");
      stop.onclick = () => void this.run(() => this.call("assistant.stop", { jobId: running.id }));
    }
    const sendBtn = createEl(end, "button", { cls: "scholay-chat-send", attr: { "aria-label": running ? t("Queue") : t("Send"), title: running ? t("Queue") : t("Send") } });
    setIcon(sendBtn, running ? "list-plus" : "arrow-up");
    const send = async () => {
      const text = input.value.trim();
      if (!text || sendBtn.disabled) return;
      let conversationId = this.conversationId;
      if (!conversationId) {
        const made = await this.run(() => this.call<Conversation>("assistant.start", { projectId: this.projectId, agentId: agent?.id ?? agents[0]?.id }));
        if (!made) return;
        conversationId = this.conversationId = made.id;
        this.save();
      }
      sendBtn.disabled = true;
      const job = await this.run(() =>
        this.call<Job>("assistant.send", { conversationId, text, scope: this.turnScope, files: this.attached, ...(this.task !== "general" ? { task: this.task } : {}) }),
      );
      if (job) {
        this.draft = "";
        this.attached = [];
        this.task = "general";
        input.value = "";
      } else sendBtn.disabled = false;
      await this.refresh();
    };
    sendBtn.onclick = () => void send();
    sendBtn.disabled = uncertain || !agents.length || offline || blocked;
    input.onkeydown = (ev) => {
      if (suggest.key(ev)) return;
      if (ev.key !== "Enter" || ev.isComposing || ev.keyCode === 229) return;
      if (ev.metaKey || ev.ctrlKey) {
        // ⌘↩ breaks the line.
        ev.preventDefault();
        input.setRangeText("\n", input.selectionStart, input.selectionEnd, "end");
        input.dispatchEvent(new Event("input"));
      } else if (!ev.shiftKey && !ev.altKey) {
        ev.preventDefault();
        void send();
      }
    };
    if (running?.state === "queued") createDiv(composer, { cls: "scholay-meta", text: t("Waiting for another job in this project to end") });
  }

  /** One turn: the user's message, the agent's stream folded into messages and tool calls, and what the turn did. */
  private async renderTurn(turn: HTMLElement, lines: Line[], job: Job | null, agent: Agent | null, conversationId: string | null) {
    const t = this.t;
    let text = "";
    let thought = "";
    let reply: HTMLElement | null = null;
    let work: HTMLDetailsElement | null = null;
    let lastText: { el: HTMLElement; text: string } | null = null;
    // Thoughts with only tool calls between them are one "Thought"; a turn shows its latest plan only.
    let thoughtEl: HTMLElement | null = null;
    let planEl: HTMLElement | null = null;
    const tools = new Map<string, ToolCall>();
    let thoughts = 0;
    // As Cursor's chat: what the agent did on the way (thoughts, tool calls, notes, what it said meanwhile) is one
    // fold, open while the turn runs and closed when it ends; its last words stand below it.
    const workEl = () => {
      if (work) return work;
      work = createEl(turn, "details", "scholay-chat-work");
      createEl(work, "summary");
      return work;
    };
    const replyEl = () => {
      if (reply && reply.parentElement === work) return reply;
      reply = createDiv(workEl(), "scholay-message is-agent");
      return reply;
    };
    const step = (label: string, detail: string, warning = false) => {
      const el = createDiv(workEl(), { cls: ["scholay-chat-step-line", warning ? "is-warning" : ""] });
      createSpan(el, { cls: "scholay-chat-step-label", text: label });
      if (detail) createSpan(el, { cls: "scholay-chat-step-detail", text: ` ${detail}` });
      reply = null;
      thoughtEl = null;
      return el;
    };
    const flush = () => {
      if (thought) {
        if (thoughtEl) thoughtEl.append(`\n\n${thought}`);
        else {
          const d = createEl(replyEl(), "details", "scholay-thought");
          createEl(d, "summary", { text: t("Thought") });
          this.keepFold(d, `${job?.id ?? ""}:thought:${++thoughts}`);
          thoughtEl = createDiv(d, { cls: "scholay-thought-text", text: thought });
        }
        thought = "";
      }
      if (text) {
        thoughtEl = null;
        const body = createDiv(replyEl(), "scholay-message-text");
        renderAgentMarkdown(body, text);
        lastText = { el: body, text };
        text = "";
      }
    };
    for (const l of lines) {
      if (l.kind === "user") {
        const u = createDiv(turn, "scholay-message is-user");
        const how = [this.scopeLabel(l.scope), l.task ? t(this.tasks?.find((x) => x.id === l.task)?.name ?? l.task) : "", this.clock(l.at)].filter(Boolean).join(" · ");
        u.setAttribute("title", how);
        // A long message shows its first lines, above all while it stays at the top; a click unfolds it.
        const said = createDiv(u, { cls: "scholay-message-text", text: l.text });
        const id = `${l.jobId ?? ""}:${l.at}`;
        said.classList.toggle("is-expanded", this.expanded.has(id));
        said.onclick = () => {
          if (window.getSelection()?.toString()) return;
          if (this.expanded.has(id)) this.expanded.delete(id);
          else this.expanded.add(id);
          said.classList.toggle("is-expanded", this.expanded.has(id));
        };
        if (Array.isArray(l.files) && l.files.length) {
          const files = createDiv(u, "scholay-tags");
          for (const f of l.files) {
            const chip = createSpan(files, { cls: "scholay-chip scholay-chat-file", attr: { title: f } });
            setIcon(createSpan(chip), "paperclip");
            createSpan(chip, { text: String(f).split("/").pop() ?? f });
          }
        }
        this.userActions(u, l, agent, conversationId);
        continue;
      }
      if (l.kind === "update") {
        const u = l.update ?? {};
        if (u.sessionUpdate === "agent_message_chunk" && u.content?.type === "image" && u.content.data) {
          flush();
          thoughtEl = null;
          createEl(replyEl(), "img", { cls: "scholay-chat-image", attr: { src: `data:${safeMime(u.content.mimeType)};base64,${String(u.content.data)}` } });
        } else if (u.sessionUpdate === "agent_message_chunk") text += u.content?.text ?? "";
        else if (u.sessionUpdate === "agent_thought_chunk") thought += u.content?.text ?? "";
        else if (u.sessionUpdate === "tool_call") {
          flush();
          const entry: ToolCall = {
            title: u.title ?? "",
            status: u.status ?? "pending",
            kind: u.kind,
            content: Array.isArray(u.content) ? u.content : [],
            rawInput: u.rawInput,
            locations: Array.isArray(u.locations) ? u.locations.filter((x: any) => typeof x?.path === "string") : [],
          };
          entry.el = createEl(workEl(), "details", "scholay-tool");
          reply = null;
          tools.set(u.toolCallId, entry);
          this.paintTool(entry);
          this.keepFold(entry.el, `${job?.id ?? ""}:tool:${u.toolCallId}`);
        } else if (u.sessionUpdate === "tool_call_update") {
          const entry = tools.get(u.toolCallId);
          if (entry) {
            if (u.status) entry.status = u.status;
            if (u.title) entry.title = u.title;
            if (u.kind) entry.kind = u.kind;
            if (Array.isArray(u.content) && u.content.length) entry.content = u.content;
            if (u.rawInput !== undefined) entry.rawInput = u.rawInput;
            if (Array.isArray(u.locations) && u.locations.length) entry.locations = u.locations.filter((x: any) => typeof x?.path === "string");
            this.paintTool(entry);
          }
        } else if (u.sessionUpdate === "plan" && Array.isArray(u.entries)) {
          flush();
          planEl?.remove();
          const p = (planEl = createDiv(workEl(), "scholay-plan"));
          reply = null;
          thoughtEl = null;
          createDiv(p, { cls: "scholay-message-label", text: t("Plan") });
          for (const e of u.entries) {
            const row = createDiv(p, `scholay-plan-item is-${e.status ?? "pending"}`);
            setIcon(createSpan(row), e.status === "completed" ? "check-circle-2" : e.status === "in_progress" ? "loader" : "circle");
            createSpan(row, { text: e.content });
          }
        }
        continue;
      }
      flush();
      // An allowed call to a Scholay tool is in the transcript and the ledger; only the rest is shown here.
      if (l.kind === "permission" && !/^allowed: a Scholay tool/.test(l.decision)) step(l.title, l.decision, /^refused|^asked-no/.test(l.decision));
      else if (l.kind === "file") step(`${l.method} ${l.path}`, l.decision, /refused/.test(l.decision));
      else if (l.kind === "system") step(l.text, "", /Held at the gate|failed|lost|outside the project/.test(l.text));
      else if (l.kind === "question") {
        const qa = createDiv(workEl(), "scholay-chat-qa");
        reply = null;
        thoughtEl = null;
        setIcon(createSpan(qa, "scholay-chat-qa-icon"), "message-circle-question");
        const body = createDiv(qa);
        createDiv(body, { cls: "scholay-meta", text: l.question });
        createDiv(body, { cls: "scholay-chat-qa-answer", text: l.answer === "No answer" ? t("No answer") : l.answer });
      }
    }
    flush();
    const running = !!job && open(job.state);
    const seconds = job?.endedAt && (job.startedAt ?? job.createdAt) ? Math.max(1, Math.round((job.endedAt - (job.startedAt ?? job.createdAt)) / 1000)) : null;
    // The last words stand below the fold once the turn has ended.
    const final = !running ? (lastText as { el: HTMLElement; text: string } | null) : null;
    if (final) {
      const parent = final.el.parentElement;
      turn.appendChild(final.el);
      final.el.classList.add("is-final");
      if (parent && !parent.childElementCount) parent.remove();
    }
    const w = work as HTMLDetailsElement | null;
    if (w) {
      const summary = w.querySelector("summary")!;
      if (w.childElementCount <= 1) w.remove();
      else if (running) {
        w.open = true;
        this.keepFold(w, `${job?.id ?? ""}:work:running`);
        summary.textContent = t("Working");
        w.classList.add("is-running");
        // While it runs, only the latest steps show; the earlier ones wait behind one line.
        const steps = Array.from(w.children).filter((x) => x.tagName !== "SUMMARY");
        const hidden = steps.length - 4;
        if (hidden > 1 && job && !this.unfolded.has(job.id)) {
          for (const x of steps.slice(0, hidden)) x.classList.add("is-folded");
          const more = createEl(null, "button", { cls: "scholay-chat-earlier", text: t("{count} earlier steps", { count: hidden }) });
          more.onclick = () => {
            this.unfolded.add(job.id);
            for (const x of steps) x.classList.remove("is-folded");
            more.remove();
          };
          summary.insertAdjacentElement("afterend", more);
        }
      } else {
        summary.textContent = seconds ? t("Worked for {duration}", { duration: this.duration(seconds) }) : t("Worked");
        this.keepFold(w, `${job?.id ?? ""}:work`);
      }
    }
    if (!job) return;
    if (running) {
      const typing = createDiv(turn, { cls: "scholay-typing", attr: { "aria-label": job.state === "queued" ? t("Queued") : t("Running…") } });
      for (let i = 0; i < 3; i++) createSpan(typing);
      if (job.state === "queued") createSpan(typing, { cls: "scholay-meta", text: t("Queued") });
      return;
    }
    // Under the last words: copy them, how the turn ended when it did not complete, and when.
    const foot = createDiv(turn, "scholay-turn-foot");
    if (final) {
      const copy = createEl(foot, "button", { cls: "clickable-icon", attr: { "aria-label": t("Copy"), title: t("Copy") } });
      setIcon(copy, "copy");
      copy.onclick = () => this.copy(final.text);
    }
    if (job.state !== "completed") {
      const state =
        job.state === "interrupted" ? (job.stopReason === "cancelled" ? t("Stopped") : job.stopReason === "refused" ? t("Ended after a refusal") : t("Not run")) : job.state === "failed" ? t("Failed") : t("Uncertain");
      createSpan(foot, { cls: `scholay-chat-pill is-${job.state}`, text: state });
    }
    createSpan(foot, { cls: "scholay-turn-time", text: this.ago(job.endedAt ?? job.createdAt), attr: { title: new Date(job.endedAt ?? job.createdAt).toLocaleString(this.ctx.localeTag()) } });
    if (job.stopReason === "refused")
      createDiv(turn, { cls: "scholay-chat-note is-warning", text: t("The agent ended this turn itself, after a tool of its own was not allowed: {tool}.", { tool: job.refused ?? "" }) });
    if (job.error) {
      createDiv(turn, { cls: "scholay-chat-note is-warning", text: job.error });
      const st = agent ? this.status.get(agent.id) : undefined;
      const methods = st && st !== "checking" ? (st.authMethods ?? []) : [];
      if (agent && methods.length && needsSignIn(job.error)) {
        const bar = createDiv(turn, "scholay-toolbar");
        for (const m of methods) {
          const b = createEl(bar, "button", { text: t("Sign in: {method}", { method: m.name }), attr: m.description ? { title: m.description } : {} });
          b.onclick = () => void this.signIn(agent, m);
        }
      }
    }
    // What the turn did, from the ledger: a line in the fold. (Its counts are worked out here, as the plugin does.)
    const ledger = await this.call<Entry[]>("assistant.ledger", { jobId: job.id }).catch(() => [] as Entry[]);
    if (ledger.length) {
      const host = (turn.querySelector(".scholay-chat-work") as HTMLElement | null) ?? turn;
      const d = createEl(null, "details", "scholay-ledger scholay-chat-step-line");
      if (host === turn) turn.insertBefore(d, turn.querySelector(".is-final") ?? foot);
      else host.appendChild(d);
      const changed = ledger.filter((e) => e.ok && e.effects.length).length;
      const refused = ledger.filter((e) => e.decision === "refused" || e.decision === "asked-no").length;
      const sum = createEl(d, "summary");
      this.keepFold(d, `${job.id}:ledger`);
      createSpan(sum, { cls: "scholay-chat-step-label", text: t("Scholay tools") });
      createSpan(sum, { cls: "scholay-chat-step-detail", text: ` ${t("{calls} tool calls · {changed} changed records · {refused} refused", { calls: ledger.length, changed, refused })}` });
      for (const e of ledger)
        createDiv(d, {
          cls: e.ok ? "scholay-meta" : "scholay-warning",
          text: `${e.tool}.${e.action} → ${e.operation ?? "?"} · ${e.decision}${e.ok ? "" : ` · ${e.error ?? ""}`}${e.effects.map((x) => ` · ${x.kind}`).join("")}`,
        });
    }
    // What the turn changed: its change set to review, and any proposal its tools made.
    const changed = new Set(ledger.filter((e) => e.ok).flatMap((e) => e.effects.filter((x) => x.kind === "proposal" || x.kind === "version").map((x) => x.id)));
    if (job.changes) changed.add(job.changes);
    for (const id of changed) await this.renderProposal(turn, id, id === job.changes);
    await this.renderResults(turn, ledger);
    if (job.gate?.held.length) createDiv(turn, { cls: "scholay-chat-note is-warning", text: t("Held at the gate: {paths}. Decide in the Manuscript panel.", { paths: job.gate.held.join(", ") }) });
  }

  private paintTool(entry: ToolCall) {
    const t = this.t;
    const el = entry.el!;
    const wasOpen = el.open;
    el.replaceChildren();
    const outside = entry.locations.some((l) => this.isOutside(l.path));
    const summary = createEl(el, "summary");
    setIcon(createSpan(summary, "scholay-tool-kind"), toolIcon(entry.kind));
    createSpan(summary, { cls: "scholay-tool-title", text: entry.title || t("Tool call") });
    if (outside) createSpan(summary, { cls: "scholay-chat-pill is-warning", text: t("Outside the project") });
    const state = createSpan(summary, `scholay-tool-icon is-${entry.status}`);
    setIcon(state, entry.status === "completed" ? "check" : entry.status === "failed" ? "x" : "loader");
    const body = createDiv(el, "scholay-tool-body");
    renderToolBody(body, entry, {
      open: (p, line) => void this.openPath(p, line),
      outside: (p) => this.isOutside(p),
      label: (p) => (p.startsWith("/") ? (relativeInside(this.root, p) ?? p) : p),
    });
    if (wasOpen) el.open = true;
    el.classList.toggle("is-failed", entry.status === "failed");
    el.classList.toggle("is-outside", outside);
    el.classList.toggle("is-empty", !body.childElementCount);
  }

  /** Whether a path the agent names lies outside the current project. */
  private isOutside(p: string) {
    if (!p.startsWith("/")) return false;
    return relativeInside(this.root, p) === null;
  }

  /** Show a file the agent named: the project's in the file view, otherwise say where it is. */
  private async openPath(p: string, line?: number) {
    const rel = p.startsWith("/") ? relativeInside(this.root, p) : p;
    if (rel === null) return void this.ctx.notice(this.t("Outside the project: {path}", { path: p }));
    await showProjectFile(this.ctx.call, this.projectId, rel, line);
  }

  /** Sign in to an agent by one of its own methods; the agent runs the sign-in and keeps it. */
  private async signIn(agent: Agent, m: AuthMethod) {
    this.ctx.notice(this.t("Signing in to {agent}: follow its own window or browser.", { agent: agent.name }), { timeout: 8000 });
    const r = await this.run(() => this.call("assistant.authenticate", { agentId: agent.id, methodId: m.id }));
    if (r !== undefined) this.ctx.notice(this.t("Signed in to {agent}", { agent: agent.name }));
    this.checkAgent(agent, true);
  }

  /** Under a message of the person's: send it again, put it back in the box to change, or start a new conversation from it. */
  private userActions(u: HTMLElement, l: Line, agent: Agent | null, conversationId: string | null) {
    const t = this.t;
    const actions = createDiv(u, "scholay-message-actions is-user");
    const action = (icon: string, label: string, act: () => void) => {
      const b = createEl(actions, "button", { cls: "clickable-icon", attr: { "aria-label": label, title: label } });
      setIcon(b, icon);
      b.onclick = (ev) => {
        ev.stopPropagation();
        act();
      };
    };
    action("rotate-ccw", t("Send again"), () => {
      if (!conversationId) return;
      void this.run(() => this.call("assistant.send", { conversationId, text: l.text, scope: l.scope, files: Array.isArray(l.files) ? l.files : [], ...(l.task ? { task: l.task } : {}) })).then(() => this.refresh());
    });
    action("pencil", t("Edit and send again"), () => {
      this.reuse(l);
      void this.refresh().then(() => this.inputEl?.focus());
    });
    action("git-branch", t("New conversation from this message"), async () => {
      if (!agent) return;
      const made = await this.run(() => this.call<Conversation>("assistant.start", { projectId: this.projectId, agentId: agent.id }));
      if (!made) return;
      this.conversationId = made.id;
      this.reuse(l);
      this.ctx.notice(t("A new conversation starts without the earlier turns; the message is in the box to change or send."), { timeout: 8000 });
      this.save();
      await this.refresh();
      this.inputEl?.focus();
    });
    action("copy", t("Copy"), () => this.copy(l.text));
  }
  /** Put a sent message back in the composer, with its scope, task and files. */
  private reuse(l: Line) {
    this.draft = l.text;
    if (scopes.includes(l.scope)) this.turnScope = l.scope;
    this.task = l.task ?? "general";
    this.attached = Array.isArray(l.files) ? [...l.files] : [];
  }

  /**
   * The project's files, read through `project.files` folder by folder (the plugin reads them from the vault). At
   * most 40 folders are read, once per page and again after the manuscript changes; hidden entries are the engine's to leave out.
   */
  private projectFiles() {
    this.files ??= (async () => {
      const out: string[] = [];
      const queue = [""];
      let read = 0;
      while (queue.length && read < 40) {
        const dir = queue.shift()!;
        read++;
        for (let page = 1; page <= 5; page++) {
          const r = await this.call<{ more: boolean; entries: { path: string; kind: "file" | "folder" }[] }>("project.files", { projectId: this.projectId, dir, page }).catch(() => null);
          if (!r) break;
          for (const e of r.entries) (e.kind === "folder" ? queue : out).push(e.path);
          if (!r.more) break;
        }
      }
      return out;
    })();
    return this.files;
  }

  /** Choose a file of the project to send with a turn (the plugin's FilePicker): filtered as one types. */
  private async pickFile() {
    const t = this.t;
    const files = await this.projectFiles();
    return dialog<string | null>({
      title: t("Send a file of the project with this turn"),
      dismissed: null,
      wide: true,
      build: (content, buttons, done) => {
        const listId = `scholay-file-pick-${++pickers}`;
        const input = createEl(content, "input", {
          type: "text",
          cls: "scholay-text-input",
          placeholder: t("A file of this project"),
          attr: { autofocus: true, "aria-label": t("A file of this project"), role: "combobox", "aria-expanded": "true", "aria-controls": listId, "aria-autocomplete": "list" },
        });
        const list = createDiv(content, { cls: "scholay-file-pick", attr: { role: "listbox", id: listId } });
        let active = 0;
        let shown: string[] = [];
        const draw = () => {
          const q = input.value.toLowerCase();
          shown = files.filter((f) => !q || f.toLowerCase().includes(q)).slice(0, 200);
          active = Math.min(active, Math.max(0, shown.length - 1));
          list.replaceChildren();
          shown.forEach((f, i) => {
            const row = createDiv(list, { cls: ["scholay-file-pick-item", i === active ? "is-selected" : ""], text: f, attr: { role: "option", id: `${listId}-${i}`, "aria-selected": String(i === active) } });
            row.onclick = () => done(f);
          });
          if (shown.length) input.setAttribute("aria-activedescendant", `${listId}-${active}`);
          else input.removeAttribute("aria-activedescendant");
          list.querySelector(".is-selected")?.scrollIntoView({ block: "nearest" });
        };
        input.oninput = () => {
          active = 0;
          draw();
        };
        input.onkeydown = (ev) => {
          if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
            ev.preventDefault();
            active = Math.max(0, Math.min(shown.length - 1, active + (ev.key === "ArrowDown" ? 1 : -1)));
            draw();
          } else if (ev.key === "Enter" && !ev.isComposing && shown[active]) {
            ev.preventDefault();
            done(shown[active]);
          }
        };
        draw();
        button(buttons, t("Cancel"), () => done(null));
      },
    });
  }

  /** What the composer offers after `/` (the agent's commands) and `@` (chapters, library records, figures and files). */
  private async suggestions(trigger: "@" | "/", query: string): Promise<Suggestion[]> {
    const t = this.t;
    const q = query.toLowerCase();
    if (trigger === "/")
      return this.commands
        .filter((c) => c.name.toLowerCase().startsWith(q))
        .map((c) => ({ icon: "square-slash", label: `/${c.name}`, detail: c.description ?? c.input?.hint ?? undefined, group: t("The agent's commands"), insert: `/${c.name} ` }));
    this.chapters ??= this.call<{ chapters: { path: string; title: string; missing?: boolean }[] }>("manuscript.overview", { projectId: this.projectId })
      .then((o) => o.chapters.filter((c) => !c.missing).map((c) => ({ path: c.path, title: c.title })))
      .catch(() => []);
    const out: Suggestion[] = [];
    for (const ch of (await this.chapters).filter((c) => !q || c.title.toLowerCase().includes(q) || c.path.toLowerCase().includes(q)).slice(0, 8))
      out.push({ icon: "scroll-text", label: ch.title, detail: ch.path, group: t("Chapters"), insert: `@${ch.title} `, then: () => this.attach(ch.path) });
    if (q) {
      const found = await this.call<{ citekey: string; title: string; authors: string; year: string; inScope: boolean }[]>("citations.candidates", { projectId: this.projectId, query, limit: 8 }).catch(() => []);
      for (const r of found) out.push({ icon: "book-open", label: r.title || r.citekey, detail: [`@${r.citekey}`, r.authors, r.year].filter(Boolean).join(" · "), group: t("Library"), insert: `[@${r.citekey}] ` });
    }
    const files = (await this.projectFiles()).filter((rel) => !rel.startsWith("manuscript/chapters/") && (!q || rel.toLowerCase().includes(q)));
    const name = (rel: string) => rel.split("/").pop() ?? rel;
    const isImage = (rel: string) => /\.(png|jpe?g|gif|svg|webp|tiff?|bmp)$/i.test(rel);
    for (const rel of files.filter(isImage).slice(0, 8)) out.push({ icon: "image", label: name(rel), detail: rel, group: t("Figures and images"), insert: `@${name(rel)} `, then: () => this.attach(rel) });
    for (const rel of files.filter((x) => !isImage(x)).slice(0, 8)) out.push({ icon: "file", label: name(rel), detail: rel, group: t("Files"), insert: `@${name(rel)} `, then: () => this.attach(rel) });
    return out;
  }
  private attach(rel: string) {
    if (this.attached.includes(rel) || this.attached.length >= 10) return;
    this.attached.push(rel);
    void this.refresh();
  }

  /** A question an agent put to the person: choices (with pictures), fields, own words; answered here. */
  private renderQuestion(log: HTMLElement, q: Question) {
    const t = this.t;
    const d = this.drafts.get(q.id) ?? { choices: new Set<string>(), values: {}, text: "" };
    this.drafts.set(q.id, d);
    const box = createDiv(log, { cls: "scholay-chat-card scholay-chat-question is-asking", attr: { "data-waiting-id": q.id } });
    const head = createDiv(box, "scholay-chat-card-head");
    setIcon(createSpan(head), "message-circle-question");
    createSpan(head, { cls: "scholay-title", text: q.question });
    const reply = (answer: { choices?: string[]; values?: Record<string, string>; text?: string } | null) =>
      void this.run(() => this.call("assistant.reply", { questionId: q.id, answer })).then(() => this.refresh());
    const words = !!q.allowText || (!q.options?.length && !q.fields?.length);
    const oneClick = !q.multiple && !q.fields?.length && !words;
    if (q.options?.length) {
      // A choice's picture is a file of the project; the panel cannot show a project's image yet, so its label stands alone.
      const grid = createDiv(box, "scholay-chat-options");
      for (const o of q.options) {
        const b = createEl(grid, "button", { cls: ["scholay-chat-option", d.choices.has(o.id) ? "is-chosen" : ""], attr: o.image ? { title: o.image } : {} });
        createDiv(b, { cls: "scholay-chat-option-label", text: o.label });
        if (o.description) createDiv(b, { cls: "scholay-meta", text: o.description });
        b.onclick = () => {
          if (oneClick) return reply({ choices: [o.id] });
          if (d.choices.has(o.id)) d.choices.delete(o.id);
          else {
            if (!q.multiple) d.choices.clear();
            d.choices.add(o.id);
          }
          void this.refresh();
        };
      }
    }
    for (const f of q.fields ?? []) {
      const row = createDiv(box, "scholay-chat-field");
      createEl(row, "label", { text: f.label + (f.required ? " *" : "") });
      if (f.type === "choice" && f.options?.length) {
        const sel = createEl(row, "select", { cls: "dropdown", attr: { "aria-label": f.label } });
        createEl(sel, "option", { value: "", text: "—" });
        for (const v of f.options) createEl(sel, "option", { value: v, text: v });
        sel.value = d.values[f.id] ?? "";
        sel.onchange = () => (d.values[f.id] = sel.value);
      } else {
        const input = createEl(row, "input", { type: f.type === "number" ? "number" : "text", attr: { "aria-label": f.label } });
        input.value = d.values[f.id] ?? "";
        input.oninput = () => (d.values[f.id] = input.value);
      }
    }
    if (words) {
      const area = createEl(box, "textarea", { cls: "scholay-chat-answer", attr: { rows: "2", placeholder: t("Your answer"), "aria-label": t("Your answer") } });
      area.value = d.text;
      area.oninput = () => (d.text = area.value);
    }
    const bar = createDiv(box, "scholay-toolbar");
    if (!oneClick) createEl(bar, "button", { text: t("Send the answer"), cls: "mod-cta" }).onclick = () => reply({ choices: [...d.choices], values: d.values, text: d.text });
    createEl(bar, "button", { text: t("Decline") }).onclick = () => reply(null);
  }

  /** Cards for what a turn made: a build with its outputs, a deck, artefacts or an analysis run, each with Open. */
  private async renderResults(turn: HTMLElement, ledger: Entry[]) {
    let any = false;
    for (const e of ledger) {
      if (!e.ok) continue;
      for (const x of e.effects) {
        if (e.operation === "outputs.build" && x.kind === "build") any = (await this.renderBuildCard(turn, x.id)) || any;
        else if (e.operation === "artefacts.deck" || e.operation === "artefacts.create" || e.operation === "analysis.run") {
          const prefix = e.operation === "artefacts.deck" ? "deck" : e.operation === "analysis.run" ? "analysis" : "artifact";
          await this.renderCandidateCard(turn, `${prefix}-${x.id}`, e.operation);
          any = true;
        }
      }
    }
    if (any) turn.dataset.outputs = "1";
  }
  private async renderBuildCard(turn: HTMLElement, buildId: string) {
    const t = this.t;
    const projectId = this.projectId;
    this.builds ??= this.call<{ builds: Build[] }>("outputs.builds", { projectId }).then(
      (r) => r.builds,
      () => [],
    );
    const b = (await this.builds).find((x) => x.id === buildId);
    if (!b) return false;
    const card = createDiv(turn, `scholay-chat-card scholay-chat-result is-${b.status}`);
    const head = createDiv(card, "scholay-chat-card-head");
    setIcon(createSpan(head, b.status === "running" ? "scholay-spin" : ""), b.status === "running" ? "loader" : b.status === "failed" ? "alert-triangle" : "file-check-2");
    createSpan(head, { cls: "scholay-title", text: t("Build: {formats}", { formats: b.formats.map((f) => f.toUpperCase()).join(", ") }) });
    createSpan(head, { cls: `scholay-chat-pill is-${b.status}`, text: b.status === "candidate" ? t("Candidate") : b.status === "running" ? t("Running…") : b.status === "failed" ? t("Failed") : b.status });
    const steps = createDiv(card, "scholay-chat-steps");
    for (const s of b.steps) {
      const row = createDiv(steps, `scholay-chat-step is-${s.status}`);
      setIcon(createSpan(row), s.status === "passed" ? "check" : s.status === "failed" ? "x" : s.status === "running" ? "loader" : "circle");
      createSpan(row, { text: s.detail ? `${s.name} — ${s.detail.split("\n")[0]}` : s.name });
    }
    if (b.error) createDiv(card, { cls: "scholay-chat-note is-warning", text: b.error });
    for (const o of b.outputs) {
      const row = createDiv(card, "scholay-chat-file-row");
      setIcon(createSpan(row), /\.pdf$/i.test(o.path) ? "file-text" : /\.docx?$/i.test(o.path) ? "file-type" : "file");
      createSpan(row, { cls: "scholay-chat-file-name", text: o.path.split("/").pop() ?? o.path });
      createEl(row, "button", { text: t("Open") }).onclick = () => void this.run(() => this.call("outputs.open", { projectId, buildId: b.id, path: o.path }));
      const reveal = createEl(row, "button", { cls: "clickable-icon", attr: { "aria-label": t("Show in folder"), title: t("Show in folder") } });
      setIcon(reveal, "folder-open");
      reveal.onclick = () => void this.run(() => this.call("outputs.reveal", { projectId, buildId: b.id, path: o.path }));
    }
    createEl(card, "button", { cls: "scholay-chat-link", text: t("Review in the Output panel") }).onclick = () => this.ctx.navigate("output");
    return true;
  }
  private async renderCandidateCard(turn: HTMLElement, folder: string, operation: string) {
    const t = this.t;
    const projectId = this.projectId;
    const m = await this.call<{ title?: string; files?: { path: string; size?: number }[]; slides?: number }>("candidates.manifest", { projectId, folder }).catch(() => null);
    const card = createDiv(turn, "scholay-chat-card scholay-chat-result");
    const head = createDiv(card, "scholay-chat-card-head");
    setIcon(createSpan(head), operation === "artefacts.deck" ? "presentation" : operation === "analysis.run" ? "flask-conical" : "files");
    createSpan(head, { cls: "scholay-title", text: m?.title || (operation === "analysis.run" ? t("Analysis run") : t("Artefacts")) });
    if (m?.slides) createSpan(head, { cls: "scholay-chat-pill", text: t("{count} slides", { count: m.slides }) });
    const files = [...(m?.files ?? [])].sort((a, b) => Number(/preview\.html$/.test(b.path)) - Number(/preview\.html$/.test(a.path)));
    for (const f of files.slice(0, 12)) {
      const row = createDiv(card, "scholay-chat-file-row");
      setIcon(createSpan(row), /\.pptx$/i.test(f.path) ? "presentation" : /\.html?$/i.test(f.path) ? "globe" : "file");
      createSpan(row, { cls: "scholay-chat-file-name", text: f.path });
      createEl(row, "button", { text: t("Open") }).onclick = () => void this.run(() => this.call("candidates.open", { projectId, folder, path: f.path }));
    }
    createEl(card, "button", { cls: "scholay-chat-link", text: t("Show the folder") }).onclick = () => void this.run(() => this.call("candidates.reveal", { projectId, folder }));
  }

  /** A proposal as a difference, with Accept and Discard while it is open; a turn's change set by file and by hunk. */
  private async renderProposal(turn: HTMLElement, changeId: string, turnSet = false) {
    const t = this.t;
    const projectId = this.projectId;
    const change = await this.call<Proposal>("manuscript.proposal", { projectId, changeId }).catch(() => null);
    // A turn's change set that is all decided is gone from the records: said in a line.
    if (!change) {
      if (turnSet) createDiv(turn, { cls: "scholay-chat-note", text: t("These changes are settled") });
      return;
    }
    // A turn's change set: reviewed by file and by hunk.
    if (change.turn) {
      const card = createDiv(turn, "scholay-chat-card");
      await renderChangeReview(card, { call: this.ctx.call, projectId, changeId, openFile: (rel) => void this.openPath(rel) });
      return;
    }
    const box = createDiv(turn, `scholay-proposal scholay-chat-card is-${change.status}`);
    const head = createDiv(box, "scholay-chat-card-head");
    setIcon(createSpan(head), change.status === "accepted" ? "check-circle-2" : change.status === "conflict" ? "alert-triangle" : "git-pull-request");
    const status = change.status === "accepted" ? t("Applied") : change.status === "conflict" ? t("No longer applies") : t("Open proposal");
    createSpan(head, { cls: "scholay-title", text: status });
    if (change.reason) createDiv(box, { cls: "scholay-meta", text: change.reason });
    renderEdits(box, change);
    renderBrought(box, change);
    if (change.status === "proposed") {
      const bar = createDiv(box, "scholay-toolbar");
      createEl(bar, "button", { text: t("Accept"), cls: "mod-cta" }).onclick = () => void this.run(() => this.call("manuscript.accept", { projectId, changeId })).then(() => this.refresh());
      createEl(bar, "button", { text: t("Discard") }).onclick = () => void this.run(() => this.call("manuscript.discard", { projectId, changeId })).then(() => this.refresh());
    }
  }

  /** A question the policy put to the user during a turn; an acceptance shows its difference. */
  private async renderAsk(log: HTMLElement, a: Ask) {
    const t = this.t;
    const box = createDiv(log, { cls: "scholay-chat-card scholay-ask is-asking", attr: { "data-waiting-id": a.id } });
    const head = createDiv(box, "scholay-chat-card-head");
    setIcon(createSpan(head), "shield-question");
    // The engine says what the call will do (the catalogue's `ask`); the operation's name is the fallback.
    const what = a.said ? t(a.said.text, a.said.vars) : t("The assistant asks to run {operation}.", { operation: a.operation });
    createSpan(head, { cls: "scholay-title", text: what });
    if (a.said?.items?.length) {
      const list = createEl(box, "ul", "scholay-ask-items");
      for (const item of a.said.items.slice(0, 20)) createEl(list, "li", { text: item });
      if (a.said.items.length > 20) createEl(list, "li", { text: t("and {count} more", { count: a.said.items.length - 20 }) });
    }
    const change =
      a.operation === "manuscript.accept" && typeof a.input.changeId === "string" ? await this.call<Proposal>("manuscript.proposal", { projectId: this.projectId, changeId: a.input.changeId }).catch(() => null) : null;
    if (change) {
      if (change.reason) createDiv(box, { cls: "scholay-meta", text: change.reason });
      renderEdits(box, change);
      renderBrought(box, change);
    }
    // The call as the agent made it, for whoever wants to check it.
    const details = createEl(box, "details", "scholay-ask-details");
    createEl(details, "summary", { text: t("Details") });
    createEl(details, "pre", { cls: "scholay-version-text", text: `${a.operation === "agent.ownTool" ? "" : `${a.operation}\n`}${JSON.stringify(a.input, null, 1).slice(0, 2000)}` });
    const bar = createDiv(box, "scholay-toolbar");
    const answer = (yes: boolean, always = false) => () => void this.run(() => this.call("assistant.answer", { askId: a.id, yes, ...(always ? { always: true } : {}) }));
    createEl(bar, "button", { text: t("Allow"), cls: "mod-cta" }).onclick = answer(true);
    // An acceptance is asked each time; anything else may be allowed for the rest of the turn or session.
    if (a.operation !== "manuscript.accept" && a.operation !== "changes.accept") createEl(bar, "button", { text: t("Allow for this conversation") }).onclick = answer(true, true);
    createEl(bar, "button", { text: t("Decline") }).onclick = answer(false);
    this.settle(box, a.id);
  }
}

export async function mount(container: HTMLElement, ctx: PageContext) {
  const p = page(container, meta.icon, ctx.t(meta.title));
  p.body.classList.add("view-content", "scholay-assistant", "scholay-chat");
  await new AssistantPage(ctx, p.body).start();
}
