/**
 * The host functions the engine may ask the panel for (protocol README, "Host requests"), as a browser allows them.
 * Each answers one request and decides nothing; the text a confirmation shows is the engine's, translated here.
 *
 * A browser has no file manager, no system file dialogs and no way to open a local file with its application:
 * where a request needs one, the panel says so plainly and shows the path to copy, or lets the person type the path
 * the engine needs (the engine runs on the same computer, so a path typed is one it can read). A host with real
 * dialogs (the desktop application, VS Code; ROADMAP W5) gives its own handlers in place of these.
 */
import type { HostHandlers } from "@scholay-workbench/protocol";
import { t } from "../i18n/index.ts";
import { button, confirmDialog, dialog, pathBox } from "../ui/components.ts";
import { createEl } from "../ui/dom.ts";

/** A host function a browser cannot carry out; the engine refuses the operation with `unavailable`. */
export class NotInBrowser extends Error {}

function cannot(title: string, detail: string, path: string, extra?: (content: HTMLElement, done: (v: boolean) => void) => void) {
  return dialog<boolean>({
    title,
    dismissed: false,
    build: (content, buttons, done) => {
      createEl(content, "p", { text: detail });
      pathBox(content, path);
      extra?.(content, done);
      button(buttons, t("OK"), () => done(false), { cta: true });
    },
  });
}

function lines(text: string) {
  return text
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean);
}

export function browserHost(): HostHandlers {
  return {
    confirm(p: { message: string; detail?: string; vars?: Record<string, string>; action?: string }) {
      return confirmDialog({
        title: t(p.message, p.vars),
        detail: p.detail ? t(p.detail, p.vars) : undefined,
        action: t(p.action ?? "OK"),
      });
    },

    async pickFiles(p: { multiple?: boolean; folders?: boolean }) {
      const multiple = p.multiple !== false;
      const answer = await dialog<string[] | null>({
        title: multiple ? t("Choose files") : t("Choose a file"),
        dismissed: null,
        build: (content, buttons, done) => {
          createEl(content, "p", {
            text: t("A browser cannot show the system's file picker or tell Scholay where a file is. Type or paste the full path as it is on this computer."),
          });
          if (multiple) createEl(content, "p", { cls: "scholay-meta", text: t("One path a line.") });
          if (p.folders) createEl(content, "p", { cls: "scholay-meta", text: t("A folder may be given as well as a file.") });
          const input = multiple
            ? createEl(content, "textarea", { cls: "scholay-text-input", attr: { rows: 4, autofocus: true, spellcheck: "false" } })
            : createEl(content, "input", { type: "text", cls: "scholay-text-input", attr: { autofocus: true, spellcheck: "false" } });
          const answer = () => {
            const paths = lines(input.value);
            done(paths.length ? (multiple ? paths : paths.slice(0, 1)) : null);
          };
          button(buttons, t("Cancel"), () => done(null));
          button(buttons, t("OK"), answer, { cta: true });
        },
      });
      return answer;
    },

    async pickSavePath(p: { defaultName?: string; extensions?: string[] }) {
      return dialog<string | null>({
        title: t("Where to save"),
        dismissed: null,
        build: (content, buttons, done) => {
          createEl(content, "p", {
            text: t("A browser cannot show the system's save dialog. Type the full path to save to, as it is on this computer."),
          });
          if (p.extensions?.length) createEl(content, "p", { cls: "scholay-meta", text: t("Ending in: {extensions}", { extensions: p.extensions.map((e) => `.${e}`).join(", ") }) });
          const input = createEl(content, "input", { type: "text", cls: "scholay-text-input", value: p.defaultName ?? "", attr: { autofocus: true, spellcheck: "false" } });
          const answer = () => done(input.value.trim() || null);
          input.addEventListener("keydown", (ev) => {
            if (ev.key === "Enter" && !ev.isComposing) answer();
          });
          button(buttons, t("Cancel"), () => done(null));
          button(buttons, t("OK"), answer, { cta: true });
        },
      });
    },

    async open(p: { path: string }) {
      await cannot(t("Open"), t("A browser cannot open a file on this computer with its application. Open it yourself from this path."), p.path);
      throw new NotInBrowser("A browser cannot open a file with its application");
    },

    async reveal(p: { path: string }) {
      await cannot(t("Show in the file manager"), t("A browser cannot show a file in the file manager. It is at this path."), p.path);
      throw new NotInBrowser("A browser cannot show a file in the file manager");
    },

    async openVault(p: { path: string }) {
      let opened = false;
      await cannot(t("Open in Obsidian"), t("A browser cannot open a folder as an Obsidian vault by itself. Open it in Obsidian from this path, or with the link below if Obsidian is installed."), p.path, (content, done) => {
        const a = createEl(content, "a", { text: t("Open in Obsidian"), href: `obsidian://open?path=${encodeURIComponent(p.path)}` });
        a.onclick = () => {
          opened = true;
          setTimeout(() => done(true), 0);
        };
      });
      if (!opened) throw new NotInBrowser("The folder was not opened as a vault");
      return true;
    },
  };
}
