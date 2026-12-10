/**
 * Output (plugin, views/output.ts): make each purpose from fixed inputs, see what was built and checked, record
 * your own review of each format's layout, and deliver. The three records are shown apart: a build that passed its
 * checks has not been looked at by anyone until a person says so here. Only the latest build of a purpose keeps
 * its files. Below them, the project's named checks, its datasets and its analysis runs, as the plugin's page has
 * them; for a patent application, its checks and its amendments since filing (patent.ts).
 *
 * Layout as the plugin's: the purposes as cards, the builds as framed blocks (the earlier ones as a list that opens
 * one at a time), the deliveries, checks, datasets and runs as lists.
 */
import type { PageContext, PageMeta } from "../shell/context.ts";
import { askText, button, iconButton, notice, page } from "../ui/components.ts";
import { createDiv, createEl, createSpan } from "../ui/dom.ts";
import { setIcon } from "../ui/icons.ts";
import { locale, t, tc, tError } from "../i18n/index.ts";
import { type Deliverable, deliveryDialog, renderDeliveries } from "./deliveries.ts";
import { act, formatIcon, formatLabel, statusChip, when, size } from "./output-shared.ts";
import { amendmentsDialog, patentChecksDialog } from "./patent.ts";
import { pickProjectCsv } from "./data.ts";

export const meta: PageMeta = { id: "output", title: /* i18n */ "Output", icon: "package-check", section: "works", needsProject: true };

type Step = { name: string; status: string; detail?: string };
type Check = { id: string; format?: string; ok: boolean; detail: string };
type Build = {
  id: string;
  createdAt: number;
  endedAt?: number;
  status: string;
  formats: string[];
  inputs: Record<string, string>;
  steps: Step[];
  outputs: { path: string; size: number; format?: string }[];
  outputRoot?: string;
  error?: string;
  template?: string;
  templateVersion?: string;
  review?: { structural?: { at: number; ok: boolean; checks: Check[] }; layout: Record<string, { at: number; note: string }> };
  manualReview?: string;
  release?: string;
  purpose?: string;
  purposeName?: string;
  delivery?: string;
  cleared?: number;
};
type Latest = { buildId: string; status: string; at: number; cleared: boolean; olderThanText: boolean; rebuild: "can" | "text-only"; delivery?: string };
type Purpose = { id: string; name: string; manuscript?: string; parts?: string[]; formats: string[]; template?: string; latest: Latest | null };
type NamedCheck = { id: string; title: string; script: string; inputs: string[]; runs: { id: string; createdAt: number; status: string; report: string }[] };
type DatasetVersion = { id: string; title: string; sourcePath: string; rows: number; columns: string[]; registeredAt: number; supersedes?: string; selectedForWriting: boolean };
type Run = { id: string; title?: string; status?: string; createdAt: number; inputs?: Record<string, string>; outputs?: unknown[]; folder?: string };
type PatentRow = { kind: string | null; filed: { id: string; title: string; at: number } | null; error: string | null } | null;

/** How long a build took, in the interface's language: "1 min, 3 sec", "1分钟3秒" (plugin's `duration`). */
const duration = (ms: number) => {
  const total = Math.max(1, Math.round(ms / 1000));
  const parts = total >= 3600 ? { hours: Math.floor(total / 3600), minutes: Math.floor((total % 3600) / 60) } : total >= 60 ? { minutes: Math.floor(total / 60), seconds: total % 60 } : { seconds: total };
  const DurationFormat = (Intl as any).DurationFormat;
  if (DurationFormat) return new DurationFormat(locale(), { style: "short" }).format(parts) as string;
  return Object.entries(parts)
    .map(([unit, n]) => `${n}${unit[0]}`)
    .join(" ");
};
const statusLabel = (s: string, delivered = false) =>
  delivered
    ? t("Delivered")
    : s === "running"
      ? t("Building…")
      : s === "candidate"
        ? t("Candidate")
        : s === "sealed"
          ? t("Sealed release")
          : s === "failed"
            ? t("Failed")
            : s === "cancelled"
              ? t("Stopped")
              : t("Interrupted");
/** The engine's names for a build's steps, as the page shows them; a format's own name (PDF, Word, HTML) stays as it is. */
const stepNames: Record<string, string> = {
  "Input preflight": /*i18n*/ "Inputs fixed",
  "Citation check": /*i18n*/ "Citations",
  "Patent check": /*i18n*/ "Checks of the form",
  "Format check": /*i18n*/ "Checks",
  "Manual check": /*i18n*/ "Your review",
  Slides: /*i18n*/ "Slides",
  "Filing package": /*i18n*/ "Filing package",
};
const stepLabel = (name: string) => (stepNames[name] ? t(stepNames[name]) : name);
/** An analysis run's status: the engine's word as a label (an earlier app's run may still say "candidate"). */
const runLabel = (s?: string) => (s === "completed" ? t("Finished") : s === "failed" ? t("Failed") : s === "timed-out" ? t("Stopped") : s === "candidate" ? t("Candidate") : (s ?? ""));

export async function mount(container: HTMLElement, ctx: PageContext) {
  const projectId = ctx.project!.id;
  let all = false;
  // Counts refreshes: one overtaken by a later one draws nothing, so the page is never drawn twice or from older data.
  let turn = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const draw = () => {
    const made = page(container, "file-output", t("Output"));
    made.root.classList.add("scholay-output");
    return made;
  };
  let p = draw();

  const message = (cls: string, text: string) => {
    container.replaceChildren();
    p = draw();
    createEl(p.body, "p", { cls, text });
  };

  const refresh = async () => {
    const mine = ++turn;
    let data: { builds: Build[]; running: string | null }, tools: Record<string, string | null>, purposes: { purposes: Purpose[]; source: string };
    let patent: PatentRow = null;
    try {
      [data, tools, purposes] = await Promise.all([
        ctx.call<{ builds: Build[]; running: string | null }>("outputs.builds", { projectId }),
        ctx.call<Record<string, string | null>>("outputs.tools", {}),
        ctx.call<{ purposes: Purpose[]; source: string }>("purposes.list", { projectId }),
      ]);
      // A patent application's checks and amendments: the project's summary says whether it is one.
      patent = await ctx
        .call<{ patent?: PatentRow }>("project.summary", { projectId })
        .then((s) => s.patent ?? null)
        .catch(() => null);
    } catch (e) {
      if (mine === turn && !ctx.signal.aborted) message("scholay-error", tError(e));
      return;
    }
    if (mine !== turn || ctx.signal.aborted) return;
    const scroll = container.querySelector(".scholay-page-body")?.scrollTop ?? 0;
    container.replaceChildren();
    // The header: the template the outputs are typeset with, inspected on its own page.
    p = draw();
    if (patent && !patent.error) {
      button(p.actions, t("The application's checks"), () => void patentChecksDialog(ctx, projectId));
      if (patent.filed) button(p.actions, t("Since filing"), () => void amendmentsDialog(ctx, projectId));
    }
    button(p.actions, t("Template inspection"), () => ctx.navigate("template"));
    const body = p.body;
    body.classList.add("scholay-output-body");

    // Purposes: one card each, named by what it is for, its file types only as marks beside it.
    createDiv(body, { cls: "scholay-section-head", text: t("Purposes") });
    const grid = createDiv(body, "scholay-purposes");
    for (const pu of purposes.purposes) renderPurpose(grid, pu, !!data.running);
    createDiv(body, {
      cls: "scholay-meta scholay-note",
      text: purposes.source === "project" ? t("These purposes are listed in the project's purposes.yaml.") : t("These are the purposes of the project's genre; list your own in purposes.yaml."),
    });
    if (data.running) {
      const bar = createDiv(body, "scholay-toolbar");
      createDiv(bar, { cls: "scholay-meta", text: t("Building…") });
      createDiv(bar, "scholay-spacer");
      const running = data.running;
      button(bar, t("Stop"), () => void act(() => ctx.call("outputs.stop", { projectId, buildId: running })));
    }
    const missing = Object.entries(tools)
      .filter(([, v]) => !v)
      .map(([k]) => k);
    if (missing.length) createDiv(body, { cls: "scholay-warning scholay-note", text: t("Not found on this computer: {tools}. Builds that need them will say so.", { tools: missing.join(", ") }) });
    createDiv(body, {
      cls: "scholay-meta scholay-note",
      text: t("A build reads fixed inputs, works outside the project and leaves a candidate. Nothing is handed over until you have reviewed its layout and made a delivery. Only the latest build of each purpose keeps its files."),
    });

    // Builds: the latest of each purpose, and one running, in full; the earlier ones as a list that opens one at a time.
    const latest = new Set(purposes.purposes.map((x) => x.latest?.buildId).filter((id): id is string => !!id));
    if (data.running) latest.add(data.running);
    const current = data.builds.filter((b) => latest.has(b.id));
    const earlier = data.builds.filter((b) => !latest.has(b.id));
    if (current.length) createDiv(body, { cls: "scholay-section-head", text: t("Builds") });
    for (const b of current) renderBuild(body, b, data.builds);
    if (earlier.length) {
      createDiv(body, { cls: "scholay-section-head", text: t("Earlier builds") });
      const list = createDiv(body, "scholay-build-list");
      const shown = all ? earlier : earlier.slice(0, 8);
      for (const b of shown) renderBuild(list, b, data.builds, true);
      if (earlier.length > shown.length) {
        const more = createEl(list, "button", { cls: "scholay-build-more", text: tc(earlier.length - shown.length, "Show {count} earlier build", "Show {count} earlier builds") });
        more.onclick = () => {
          all = true;
          void refresh();
        };
      }
    }
    if (!data.builds.length) createEl(body, "p", { cls: "scholay-empty", text: t("Nothing has been built yet.") });
    await renderDeliveries(ctx, body, projectId, deliverable(data.builds));
    if (mine !== turn || ctx.signal.aborted) return;
    await renderData(body, mine);
    body.scrollTop = scroll;
  };

  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void refresh(), 200);
  };
  ctx.signal.addEventListener("abort", () => timer && clearTimeout(timer));
  ctx.onEvent((e: any) => {
    if (e?.type === "outputs/changed" || (e?.type === "project/changed" && e.projectId === projectId && e.what !== "comments")) schedule();
  });

  /** A purpose as a card: what it is for, how its latest build stands, and "Make it". */
  function renderPurpose(grid: HTMLElement, pu: Purpose, running: boolean) {
    const l = pu.latest;
    const card = createDiv(grid, { cls: ["scholay-purpose-card", l ? "" : "is-unbuilt"] });
    const head = createDiv(card, "scholay-purpose-card-head");
    setIcon(createSpan(head, "scholay-purpose-card-icon"), formatIcon(pu.formats));
    createSpan(head, { cls: "scholay-title", text: t(pu.name) });
    // A mark only where it adds something: a purpose called "PDF" needs no PDF mark beside it.
    for (const f of pu.formats) if (formatLabel(f) !== t(pu.name)) createSpan(head, { cls: "scholay-format-mark", text: formatLabel(f) });
    const status = createDiv(card, "scholay-purpose-card-status");
    if (l) {
      statusChip(status, l.delivery ? "delivered" : l.status, statusLabel(l.status, !!l.delivery));
      // The time leads to the build itself, further down the page.
      const at = createEl(status, "a", { cls: "scholay-meta", text: when(l.at), href: "#" });
      at.onclick = (ev) => {
        ev.preventDefault();
        container.querySelector(`[data-build="${l.buildId}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
      };
    } else createSpan(status, { cls: "scholay-meta", text: t("not built yet") });
    const meta = [l ? (l.rebuild === "can" ? t("can be rebuilt") : t("text only")) : "", pu.manuscript ? t("from {manuscript}", { manuscript: pu.manuscript }) : "", pu.template ?? ""].filter(Boolean);
    if (meta.length) createDiv(card, { cls: "scholay-meta", text: meta.join(" · ") });
    if (l?.olderThanText) createDiv(card, { cls: "scholay-warning scholay-note", text: t("Older than the text: it was built before the latest changes") });
    if (running) return;
    const foot = createDiv(card, "scholay-purpose-card-foot");
    button(foot, t("Make it"), () => void act(() => ctx.call("outputs.build", { projectId, purpose: pu.id })));
  }

  /**
   * Candidates that may be delivered: checks passed, every format reviewed, files kept. The plugin works this out
   * from the builds' records itself (output.ts `deliverable`); the panel does the same.
   */
  function deliverable(builds: Build[]): Deliverable[] {
    return builds
      .filter((b) => b.status === "candidate" && b.outputRoot === "data" && !b.cleared && b.review?.structural?.ok && b.outputs.every((o) => b.review?.layout?.[o.format ?? ""]))
      .map((b) => ({ id: b.id, label: `${b.purposeName ? t(b.purposeName) : b.formats.map(formatLabel).join(", ")} · ${when(b.endedAt ?? b.createdAt)}` }));
  }

  /**
   * A build: in full as a block, or folded into one line of the earlier builds' list. The time shown is when it
   * ended, as the purpose's card shows it, with how long it took.
   */
  function renderBuild(parent: HTMLElement, b: Build, allBuilds: Build[], folded = false) {
    const marks = b.formats.map(formatLabel).join(", ");
    const name = b.purposeName ? (t(b.purposeName) === marks ? marks : `${t(b.purposeName)} (${marks})`) : marks;
    const tone = b.delivery ? "delivered" : b.status;
    const meta = [
      b.endedAt ? t("took {duration}", { duration: duration(b.endedAt - b.createdAt) }) : "",
      tc(Object.keys(b.inputs).length, "{count} input file", "{count} input files"),
      b.template ?? b.templateVersion ?? "",
      b.release ?? "",
    ].filter(Boolean);
    let box: HTMLElement;
    if (folded) {
      const row = createEl(parent, "details", { cls: `scholay-build-row is-${b.status}` });
      const line = createEl(row, "summary");
      setIcon(createSpan(line, "scholay-build-row-chevron"), "chevron-right");
      // A build whose files were cleared keeps its status, in grey: nothing of it is left to open.
      statusChip(line, b.cleared ? "cleared" : tone, statusLabel(b.status, !!b.delivery));
      createSpan(line, { cls: "scholay-title", text: name });
      createSpan(line, { cls: "scholay-meta", text: when(b.endedAt ?? b.createdAt) });
      box = createDiv(row, "scholay-build-detail");
      createDiv(box, { cls: "scholay-meta", text: meta.join(" · ") });
    } else {
      box = createDiv(parent, { cls: `scholay-build is-${b.status}`, attr: { "data-build": b.id } });
      const head = createDiv(box, "scholay-build-head");
      createSpan(head, { cls: "scholay-title", text: name });
      statusChip(head, tone, statusLabel(b.status, !!b.delivery));
      createDiv(box, { cls: "scholay-meta", text: [when(b.endedAt ?? b.createdAt), ...meta].join(" · ") });
    }

    // 1. Built: the steps.
    if (b.steps.length) {
      const steps = createDiv(box, "scholay-steps");
      for (const s of b.steps) {
        const el = createSpan(steps, { cls: `scholay-step is-${s.status}`, attr: s.detail ? { "aria-label": t(s.detail), title: t(s.detail) } : {} });
        setIcon(createSpan(el, "scholay-tool-icon"), s.status === "passed" ? "check" : s.status === "failed" ? "x" : s.status === "running" ? "loader" : "circle");
        el.append(stepLabel(s.name));
      }
    }
    // A build's error and its checks' details are kept as the engine wrote them, in English; one the catalogues hold is translated.
    if (b.error) createEl(box, "pre", { cls: "scholay-version-text scholay-build-error", text: t(b.error) });

    // The outputs, unless a newer build of the purpose took their place.
    if (b.cleared) createDiv(box, { cls: "scholay-meta scholay-note", text: t("Its files were cleared when a newer build of this purpose was made; its record stays.") });
    const outputs = b.cleared ? [] : b.outputs;
    if (outputs.length) {
      const files = createDiv(box, "scholay-build-files");
      for (const o of outputs) {
        const row = createDiv(files, "scholay-output-file");
        setIcon(createSpan(row, "scholay-output-file-icon"), formatIcon([o.format ?? ""]));
        createSpan(row, { cls: "scholay-output-file-name", text: o.path.split("/").pop()!, attr: { title: o.path } });
        createSpan(row, { cls: "scholay-meta", text: size(o.size) });
        button(row, t("Open"), () => void act(() => ctx.call("outputs.open", { projectId, buildId: b.id, path: o.path })));
        iconButton(row, "folder-search", t("Show in the file manager"), () => void act(() => ctx.call("outputs.reveal", { projectId, buildId: b.id, path: o.path })));
      }
    }

    // 2. Structurally checked: the automatic checks.
    const checks = b.review?.structural;
    if (checks) {
      const d = createEl(box, "details", "scholay-ledger");
      d.open = !checks.ok;
      createEl(d, "summary", {
        text: checks.ok
          ? tc(checks.checks.length, "{count} automatic check passed", "{count} automatic checks passed")
          : t("{failed} of {count} automatic checks failed", { failed: checks.checks.filter((c) => !c.ok).length, count: checks.checks.length }),
      });
      for (const c of checks.checks) createDiv(d, { cls: c.ok ? "scholay-meta" : "scholay-warning", text: `${c.ok ? "✓" : "✗"} ${c.id} — ${t(c.detail)}` });
      createDiv(d, { cls: "scholay-meta", text: t("These checks count and compare; they do not look at a page.") });
    }

    // 3. Layout reviewed by a person, per format: one line each, with its note under it. A build whose files were
    // cleared can no longer be looked at, so it is neither offered for review nor marked as waiting for one.
    if (b.status === "candidate" || b.status === "sealed") {
      const kept = b.outputRoot === "data" && !b.cleared;
      const reviewable = kept && b.status === "candidate";
      const made = [...new Set(b.outputs.map((o) => o.format ?? ""))].filter(Boolean);
      for (const f of made) {
        const r = b.review?.layout?.[f];
        if (!r && !kept) continue;
        const row = createDiv(box, { cls: ["scholay-layout-review", r ? "is-reviewed" : "is-waiting"] });
        setIcon(createSpan(row, "scholay-layout-review-icon"), r ? "check-circle-2" : "alert-circle");
        createSpan(row, {
          cls: r ? "scholay-layout-review-text" : "scholay-layout-review-text scholay-warning",
          text: r
            ? t("{format}: layout reviewed by you, {when}", { format: formatLabel(f), when: when(r.at) })
            : t("{format}: its layout has not been reviewed by a person", { format: formatLabel(f) }),
        });
        if (reviewable)
          button(row, r ? t("Review again") : t("I reviewed the layout…"), async () => {
            // Several lines, and when reviewed before, the earlier note to change rather than type again.
            const note = await askText({
              title: t("What did you check in the {format} layout?", { format: formatLabel(f) }),
              placeholder: t("Notes, fonts, spacing, captions, headers, page breaks, contents…"),
              lines: 5,
              value: r?.note,
            });
            if (note) await act(() => ctx.call("outputs.review", { projectId, buildId: b.id, format: f, note }));
          });
        if (r?.note) createDiv(row, { cls: "scholay-layout-review-note", text: r.note });
      }
      if (b.manualReview) createDiv(box, { cls: "scholay-meta scholay-note", text: t("Review recorded by the earlier app: {text}", { text: b.manualReview }) });
    }

    const actions = createDiv(box, "scholay-build-actions");
    if (b.outputRoot === "data")
      button(actions, t("Log"), async () => {
        const r = await act(() => ctx.call<{ text: string }>("outputs.log", { projectId, buildId: b.id }));
        if (!r) return;
        const existing = box.querySelector(".scholay-build-log");
        if (existing) return void existing.remove();
        actions.before(createEl(null, "pre", { cls: "scholay-version-text scholay-build-log", text: r.text || t("The log is empty") }));
      });
    if (b.status === "candidate" && b.outputRoot === "data" && !b.cleared)
      button(actions, t("Deliver…"), async () => {
        const occasions = await act(() => ctx.call<{ occasions: { id: string; kind: string; title: string; date: string }[] }>("occasions.list", { projectId }));
        const choices = deliverable(allBuilds);
        if (!choices.some((c) => c.id === b.id)) return void notice(t("Review the layout of every format before delivering it"));
        void deliveryDialog(ctx, projectId, choices, occasions?.occasions ?? [], [b.id]);
      });
    if (!actions.childElementCount) actions.remove();
  }

  /** Named checks, datasets used for writing, and the analysis runs: what the figures and numbers of an output stand on. */
  async function renderData(root: HTMLElement, mine: number) {
    const [datasets, runs, checks] = await Promise.all([
      ctx.call<{ versions: DatasetVersion[]; note: string }>("datasets.list", { projectId }).catch(() => ({ versions: [] as DatasetVersion[], note: "" })),
      ctx.call<Run[]>("analysis.list", { projectId }).catch(() => [] as Run[]),
      ctx.call<NamedCheck[]>("analysis.checks", { projectId }).catch(() => [] as NamedCheck[]),
    ]);
    if (mine !== turn || ctx.signal.aborted) return;
    // Named checks: a script the project names, run in isolation on copies of the files it reads.
    if (checks.length) {
      createDiv(root, { cls: "scholay-section-head", text: t("Checks") });
      for (const c of checks) {
        const row = createDiv(root, "scholay-row");
        const body = createDiv(row, "scholay-row-body");
        createDiv(body, { cls: "scholay-title", text: c.title || c.id });
        const last = c.runs[0];
        createDiv(body, {
          cls: ["scholay-meta", last?.status === "failed" || last?.status === "timed-out" ? "scholay-warning" : ""],
          text: [
            last ? `${last.status === "passed" ? t("passed") : last.status === "timed-out" ? t("stopped at the time limit") : t("failed")} · ${when(last.createdAt)}` : t("never run"),
            tc(c.inputs.length, "reads {count} file", "reads {count} files"),
            tc(c.runs.length, "{count} run", "{count} runs"),
          ].join(" · "),
        });
        createDiv(body, { cls: "scholay-path", text: c.script });
        if (last?.report) {
          const d = createEl(body, "details");
          createEl(d, "summary", { cls: "scholay-meta", text: t("What the last run reported") });
          createEl(d, "pre", { cls: "scholay-build-log", text: last.report });
        }
        const go = button(row, t("Run"), async () => {
          go.disabled = true;
          const r = await act(() => ctx.call<{ status: string }>("analysis.check", { projectId, id: c.id }));
          if (r) notice(r.status === "passed" ? t("The check passed") : t("The check did not pass; see what it reported"));
          go.disabled = false;
          await refresh();
        });
      }
    }
    const head = createDiv(root, "scholay-toolbar");
    createDiv(head, { cls: "scholay-section-head", text: t("Datasets") });
    createDiv(head, "scholay-spacer");
    button(head, t("Register a CSV…"), async () => {
      const path = await pickProjectCsv(ctx, projectId);
      if (path) await act(() => ctx.call("datasets.register", { projectId, path }));
      void refresh();
    });
    if (datasets.versions.length)
      createDiv(root, { cls: "scholay-meta scholay-note", text: t("A version is the exact bytes of a file at one moment. Using one for writing checks no value and clears no gate.") });
    for (const v of [...datasets.versions].sort((a, b) => b.registeredAt - a.registeredAt)) {
      const row = createDiv(root, "scholay-row");
      const body = createDiv(row, "scholay-row-body");
      createDiv(body, { cls: "scholay-title", text: v.title });
      createDiv(body, {
        cls: "scholay-meta",
        text: [tc(v.rows, "{count} row", "{count} rows"), tc(v.columns.length, "{count} column", "{count} columns"), when(v.registeredAt), v.supersedes ? t("a newer version of an earlier one") : ""]
          .filter(Boolean)
          .join(" · "),
      });
      createDiv(body, { cls: "scholay-path", text: v.sourcePath });
      const label = createEl(row, "label", "scholay-check");
      const box = createEl(label, "input", { type: "checkbox" });
      box.checked = v.selectedForWriting;
      box.onchange = () => void act(() => ctx.call("datasets.select", { projectId, id: v.id, selected: box.checked })).then(() => refresh());
      label.append(t("Used for writing"));
    }
    if (!datasets.versions.length) createDiv(root, { cls: "scholay-meta", text: t("No dataset is registered.") });
    if (!runs.length) return;
    createDiv(root, { cls: "scholay-section-head", text: t("Analysis runs") });
    const list = createDiv(root, "scholay-run-list");
    for (const r of runs.slice(0, 12)) {
      const row = createDiv(list, "scholay-run-row");
      statusChip(row, r.status ?? "", runLabel(r.status), r.status === "timed-out" ? t("stopped at the time limit") : undefined);
      const body = createDiv(row, "scholay-row-body");
      createDiv(body, { cls: "scholay-title", text: r.title || r.id });
      createDiv(body, {
        cls: "scholay-meta",
        text: [when(r.createdAt), tc(Object.keys(r.inputs ?? {}).length, "{count} input file", "{count} input files"), tc((r.outputs ?? []).length, "{count} output", "{count} outputs")]
          .filter(Boolean)
          .join(" · "),
      });
      const folder = r.folder;
      if (folder) iconButton(row, "folder-search", t("Show in the file manager"), () => void act(() => ctx.call("candidates.reveal", { projectId, folder })));
    }
  }

  await refresh();
}
