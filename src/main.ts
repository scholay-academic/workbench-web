/**
 * The panel's entry on a page the served door served: in a browser, and in a host's window that loads that page
 * (the desktop application). The door's address is the page's; the token is in session storage, where the door's
 * sign-in page or the host left it, or the host's `window.scholayHost.sessionToken()` gives it; the engine's host
 * requests are answered by `window.scholayHost`'s functions where the host gives them, else by the browser's
 * (docs/embedding.md).
 */
import { connectWebSocket } from "@scholay-workbench/protocol/websocket";
import { boot } from "./boot.ts";
import { pageHost, RequestTap, selectHost } from "./client/embed.ts";
import { sessionTokenStore, type Connector, type Engine } from "./client/engine.ts";
import { browserHost } from "./client/host.ts";

async function start() {
  const tap = new RequestTap();
  let engine: Engine | null = null;
  const chosen = selectHost({ host: pageHost(window), browser: browserHost(), tap, connection: () => engine?.connectionId ?? "" });
  const tokens = sessionTokenStore();
  if (chosen.token && !tokens.get()) {
    const given = await chosen.token();
    if (given) tokens.set(given);
  }
  const connect: Connector = (url, o) => connectWebSocket(url, { token: o.token, host: o.host, name: o.name, WebSocket: tap.webSocket(WebSocket) });
  engine = boot({ tokens, host: chosen.handlers, connect, refreshToken: chosen.token ?? undefined });
}

void start();
