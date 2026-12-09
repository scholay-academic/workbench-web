/**
 * The panel's entry in a VS Code webview (docs/embedding.md, "VS Code"). The page is the extension's
 * (`webview-html.ts`); the door's address and token come from the extension over `postMessage`, and so do the
 * answers to the engine's host requests (`client/vscode.ts`). Light or dark follows the body classes VS Code sets.
 */
import "./ui/webview.css";
import { connectWebSocket } from "@scholay-workbench/protocol/websocket";
import { applyTheme, boot } from "./boot.ts";
import { RequestTap } from "./client/embed.ts";
import { sessionTokenStore, type Connector, type Engine } from "./client/engine.ts";
import { VsCodeBridge, type VsCodeApi } from "./client/vscode.ts";
import { t, tError } from "./i18n/index.ts";
import { createEl, empty } from "./ui/dom.ts";

declare function acquireVsCodeApi(): VsCodeApi;

/** VS Code marks the body `vscode-light`, `vscode-dark`, `vscode-high-contrast` or `vscode-high-contrast-light`. */
function followVsCodeTheme() {
  const body = document.body;
  const sync = () => {
    const c = body.classList;
    const theme = c.contains("vscode-high-contrast-light") || c.contains("vscode-light") ? "light" : c.contains("vscode-dark") || c.contains("vscode-high-contrast") ? "dark" : "";
    if (!theme || body.dataset.theme === theme) return;
    body.dataset.theme = theme;
    applyTheme();
  };
  sync();
  new MutationObserver(sync).observe(body, { attributes: true, attributeFilter: ["class"] });
}

async function start() {
  const bridge = new VsCodeBridge(acquireVsCodeApi(), window);
  followVsCodeTheme();
  const origin = location.origin;
  let door;
  try {
    door = await bridge.door(origin);
  } catch (e) {
    empty(document.body);
    const box = createEl(document.body, "div", "scholay-token");
    createEl(box, "h1", { text: "Scholay Workbench" });
    createEl(box, "p", { text: t("VS Code did not give the panel the engine's address.") });
    createEl(box, "p", { cls: "scholay-error", text: tError(e), attr: { role: "alert" } });
    createEl(box, "button", { cls: "mod-cta", text: t("Try again") }).onclick = () => location.reload();
    return;
  }
  const tap = new RequestTap();
  let engine: Engine | null = null;
  // Kept in memory only: the extension gives it again whenever the panel loads.
  const tokens = sessionTokenStore(null);
  tokens.set(door.token);
  const connect: Connector = (url, o) => connectWebSocket(url, { token: o.token, host: o.host, name: o.name, WebSocket: tap.webSocket(WebSocket) });
  engine = boot({
    address: { rpc: door.rpc, http: door.http },
    tokens,
    host: bridge.handlers(tap, () => engine?.connectionId ?? ""),
    connect,
    refreshToken: async () => {
      const again = await bridge.door(origin);
      return again.rpc === door.rpc ? again.token : null;
    },
    name: "panel (VS Code)",
  });
}

void start();
