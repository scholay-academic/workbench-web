/**
 * The panel inside a host (docs/embedding.md): which host functions answer the engine's host requests, and how the
 * request each call answers is named to the host.
 *
 * A host that embeds the panel in a window of its own (the desktop application) puts `window.scholayHost` in the
 * page before the panel loads; each of its functions takes the host request's params and the request itself
 * (`{ id, name, connection, key }`), so the host can check with the engine (`host.pending`) that the request is one
 * it sent and still waits on, and carry it out with the engine's params. A function the host does
 * not give falls back to the browser's (`client/host.ts`). The VS Code webview has no `window.scholayHost`: its entry
 * builds the same functions over `postMessage` (`client/vscode.ts`).
 *
 * Nothing here decides anything: the engine asks, the host answers.
 */
import type { HostHandlers } from "@scholay-workbench/protocol";

/** The host functions the protocol names (protocol README, "Host requests"). */
export const hostNames = ["pickFiles", "pickSavePath", "confirm", "open", "reveal", "openVault"] as const;
export type HostName = (typeof hostNames)[number];

/**
 * The engine's request a host function answers: its JSON-RPC id and name, as the protocol's client hands them to the
 * handler; the connection it came on; and that connection's key, which lets the host ask the engine which host
 * requests wait on it (`host.pending`, protocol 1.1). The key is given only to the host that showed the page.
 */
export type HostRequest = { id: string | number | null; name: HostName; connection: string; key: string };

export type HostFunction = (params: any, request: HostRequest) => unknown;

/** The panel's connection as the engine recorded it: its id, and the key the engine gave it in `initialize`. */
export type ConnectionLink = { connection: string; key: string };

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
 * Wrap a host's function so it gets the request it answers. The id is the one the protocol's client read from the
 * engine's message and handed to the handler (its second argument, protocol 1.1); `connection` and `key` are read
 * when the request comes (known once the connection opened).
 */
export function withRequest(name: HostName, fn: HostFunction, link: () => ConnectionLink) {
  return (params: unknown, request?: { id?: string | number | null; name?: string }) => {
    const id = request && request.name === name && request.id !== undefined ? request.id : null;
    const { connection, key } = link();
    return fn(params, { id, name, connection, key });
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
export function selectHost(o: { host: ScholayHost | null; browser: HostHandlers; link: () => ConnectionLink }): HostChoice {
  const handlers: HostHandlers = {};
  const from = {} as Record<HostName, "host" | "browser">;
  for (const name of hostNames) {
    const fn = o.host?.[name];
    if (typeof fn === "function") {
      handlers[name] = withRequest(name, fn.bind(o.host), o.link);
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
