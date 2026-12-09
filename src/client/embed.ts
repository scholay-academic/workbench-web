/**
 * The panel inside a host (docs/embedding.md): which host functions answer the engine's host requests, and how the
 * request each call answers is named to the host.
 *
 * A host that embeds the panel in a window of its own (the desktop application) puts `window.scholayHost` in the
 * page before the panel loads; each of its functions takes the host request's params and the request itself
 * (`{ id, name, connection }`), so the host can tell which request of the engine it answers. A function the host does
 * not give falls back to the browser's (`client/host.ts`). The VS Code webview has no `window.scholayHost`: its entry
 * builds the same functions over `postMessage` (`client/vscode.ts`).
 *
 * Nothing here decides anything: the engine asks, the host answers.
 */
import type { HostHandlers } from "@scholay-workbench/protocol";

/** The host functions the protocol names (protocol README, "Host requests"). */
export const hostNames = ["pickFiles", "pickSavePath", "confirm", "open", "reveal", "openVault"] as const;
export type HostName = (typeof hostNames)[number];

/** The engine's request a host function answers: its JSON-RPC id, its name, and the connection it came on. */
export type HostRequest = { id: string | number | null; name: HostName; connection: string };

export type HostFunction = (params: any, request: HostRequest) => unknown;

/** What a host may put in the page as `window.scholayHost`. Every member is optional. */
export interface ScholayHost {
  pickFiles?: HostFunction;
  pickSavePath?: HostFunction;
  confirm?: HostFunction;
  open?: HostFunction;
  reveal?: HostFunction;
  openVault?: HostFunction;
  /**
   * The served door's session token, when the host holds it and has not left it in session storage
   * (`scholay.sessionToken`). Asked before the first connection, and again when the door refuses the token kept.
   */
  sessionToken?: () => string | null | undefined | Promise<string | null | undefined>;
}

/** Where each host function came from, for the record and for tests. */
export type HostChoice = { handlers: HostHandlers; from: Record<HostName, "host" | "browser">; token: (() => Promise<string | null>) | null };

/**
 * The host request being handed to a handler, set while the protocol's client dispatches it. The protocol's client
 * calls a host handler synchronously from the message it received (core.ts, `answerHost`), so the request read here
 * is that message's; outside a dispatch it is null.
 */
export class RequestTap {
  current: { id: string | number; name: string } | null = null;

  /** Note a message the engine sent, while `deliver` hands it on. */
  pass(data: unknown, deliver: () => void) {
    let m: any = null;
    if (typeof data === "string" && data.includes('"host/')) {
      try {
        m = JSON.parse(data);
      } catch {
        m = null;
      }
    }
    const isHost = m && typeof m.method === "string" && m.method.startsWith("host/") && m.id !== undefined && m.id !== null;
    const before = this.current;
    if (isHost) this.current = { id: m.id, name: m.method.slice(5) };
    try {
      deliver();
    } finally {
      if (isHost) this.current = before;
    }
  }

  /** A WebSocket class whose message listeners pass through this tap; the protocol's `connectWebSocket` takes it. */
  webSocket<C extends new (...args: any[]) => any>(Base: C): C {
    const tap = this;
    return class extends Base {
      addEventListener(type: string, listener: (event: any) => void, options?: unknown) {
        if (type !== "message") return super.addEventListener(type, listener, options);
        return super.addEventListener(type, (event: { data: unknown }) => tap.pass(event?.data, () => listener(event)), options);
      }
    };
  }
}

/**
 * Wrap a host's function so it gets the request it answers. `connection` is read when the request comes (the id the
 * engine recorded the connection under, known once it opened).
 */
export function withRequest(name: HostName, fn: HostFunction, tap: RequestTap, connection: () => string) {
  return (params: unknown) => {
    const r = tap.current && tap.current.name === name ? tap.current : null;
    return fn(params, { id: r ? r.id : null, name, connection: connection() });
  };
}

/** The host the page was given, if any: `window.scholayHost` when it is an object. */
export function pageHost(win: object | undefined = globalThis): ScholayHost | null {
  const h = (win as { scholayHost?: unknown } | undefined)?.scholayHost;
  return h && (typeof h === "object" || typeof h === "function") ? (h as ScholayHost) : null;
}

/**
 * Choose the handler for each host function: the host's when it gives a function of that name, otherwise the
 * browser's. A host's member that is not a function is ignored, as if absent.
 */
export function selectHost(o: { host: ScholayHost | null; browser: HostHandlers; tap: RequestTap; connection: () => string }): HostChoice {
  const handlers: HostHandlers = {};
  const from = {} as Record<HostName, "host" | "browser">;
  for (const name of hostNames) {
    const fn = o.host?.[name];
    if (typeof fn === "function") {
      handlers[name] = withRequest(name, fn.bind(o.host), o.tap, o.connection);
      from[name] = "host";
    } else if (typeof o.browser[name] === "function") {
      handlers[name] = o.browser[name];
      from[name] = "browser";
    }
  }
  const give = o.host?.sessionToken;
  const token =
    typeof give === "function"
      ? async () => {
          try {
            const v = await give.call(o.host);
            return typeof v === "string" && v.trim() ? v.trim() : null;
          } catch {
            return null;
          }
        }
      : null;
  return { handlers, from, token };
}

/**
 * When the door refuses the token kept (the engine restarted, its door has a fresh token), ask the host for one and
 * give it, once per token: a token the host gives again after it was refused is not tried again, and the panel's
 * token form stays, as in a browser.
 */
export function askHostOnRefusal(
  engine: { readonly state: string; onState(l: (s: any) => void): unknown; giveToken(token: string): void },
  first: string | null,
  refresh: () => Promise<string | null>,
) {
  let tried = first;
  let asking = false;
  engine.onState((s: string) => {
    if (s !== "needs-token" || asking) return;
    asking = true;
    void refresh()
      .catch(() => null)
      .then((fresh) => {
        asking = false;
        if (!fresh || fresh === tried || engine.state !== "needs-token") return;
        tried = fresh;
        engine.giveToken(fresh);
      });
  });
}
