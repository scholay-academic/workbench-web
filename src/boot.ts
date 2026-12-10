/**
 * Starting the panel: the theme, the language, the link to the engine and the frame. Each entry calls it with what
 * its place gives: the page the served door served (`main.ts`: the door's address, session storage, and the host's
 * functions from `window.scholayHost` or the browser's), or a VS Code webview (`webview.ts`: all of it from the
 * extension). docs/embedding.md says what a host gives.
 */
import "./ui/index.css";
import type { HostHandlers } from "@scholay-workbench/protocol";
import { Engine, addressOfPage, sessionTokenStore, type Connector, type DoorAddress, type TokenStore } from "./client/engine.ts";
import { askHostOnRefusal } from "./client/embed.ts";
import { browserHost } from "./client/host.ts";
import { locale } from "./i18n/index.ts";
import { Frame } from "./shell/frame.ts";

/** Light or dark: the host's word on the body (`data-theme`) when it gives one, else the system's, as Obsidian's "Adapt to system" does. */
export function applyTheme() {
  const dark = window.matchMedia?.("(prefers-color-scheme: dark)");
  const given = document.body.dataset.theme;
  const isDark = given === "dark" || (given !== "light" && !!dark?.matches);
  document.body.classList.toggle("theme-dark", isDark);
  document.body.classList.toggle("theme-light", !isDark);
}

function followTheme() {
  applyTheme();
  window.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener("change", applyTheme);
}

export type BootOptions = {
  root?: HTMLElement;
  address?: DoorAddress;
  tokens?: TokenStore;
  host?: HostHandlers;
  connect?: Connector;
  /**
   * A fresh token from the host, asked when the door refuses the one kept (after the engine restarted). Only a token
   * other than the last one tried is given; otherwise the panel's token form is shown, as in a browser.
   */
  refreshToken?: () => Promise<string | null>;
  /** What this client calls itself in the engine's record of connections. */
  name?: string;
};

export function boot(o: BootOptions = {}) {
  followTheme();
  document.documentElement.lang = locale();
  const tokens = o.tokens ?? sessionTokenStore();
  const engine = new Engine({
    address: o.address ?? addressOfPage(),
    tokens,
    host: o.host ?? browserHost(),
    connect: o.connect,
    name: o.name ?? "panel",
  });
  if (o.refreshToken) askHostOnRefusal(engine, tokens.get(), o.refreshToken);
  new Frame(o.root ?? document.body, engine);
  engine.start();
  return engine;
}
