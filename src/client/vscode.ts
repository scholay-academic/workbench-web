/**
 * The panel in a VS Code webview: its link to the extension over `acquireVsCodeApi().postMessage` (docs/embedding.md,
 * "VS Code"). A webview cannot read `serve.json` and has no session storage the door filled, so the extension gives
 * the door's address and token; and it has no `window.scholayHost`, so the engine's host requests are carried to the
 * extension as messages and answered there with VS Code's own dialogs.
 *
 * Every message either way is an object with `scholay: "panel/1"`. The panel sends requests; the extension answers
 * each by its id:
 *
 *   panel → extension  { scholay: "panel/1", id: 7, method: "door", params: { origin: "vscode-webview://…" } }
 *   extension → panel  { scholay: "panel/1", id: 7, result: { rpc: "ws://127.0.0.1:41234/rpc", http: "http://127.0.0.1:41234/", token: "…" } }
 *   panel → extension  { scholay: "panel/1", id: 8, method: "host/pickFiles", params: { multiple: true }, request: { id: 3, name: "pickFiles", connection: "c-…" } }
 *   extension → panel  { scholay: "panel/1", id: 8, result: ["/Users/…/a.pdf"] }      or  { …, id: 8, error: { message: "…" } }
 *
 * The panel never acts on a message it did not ask for.
 */
import type { HostHandlers } from "@scholay-workbench/protocol";
import type { DoorAddress } from "./engine.ts";
import { hostNames, withRequest, type RequestTap } from "./embed.ts";

export const bridgeTag = "panel/1";

/** What VS Code gives a webview's script once (`acquireVsCodeApi()`); only `postMessage` is used. */
export type VsCodeApi = { postMessage(message: unknown): void };

export type BridgeRequest = { scholay: typeof bridgeTag; id: number; method: string; params?: unknown; request?: { id: string | number | null; name: string; connection: string } };
export type BridgeResponse = { scholay: typeof bridgeTag; id: number; result?: unknown; error?: { message?: string } };

/** The door as the extension gives it: its WebSocket, its HTTP base and the session token. */
export type DoorGiven = DoorAddress & { token: string };

/** An error the extension answered with, in its words. */
export class HostRefused extends Error {}

/** The hosts the webview's policy lets it connect to (webview-html.ts, connect-src). */
const loopback = /^(127\.0\.0\.1|localhost):(\d{1,5})$/;

/**
 * Check what the extension says the door is: the panel connects only to the loopback address, ws:// at /rpc and
 * http:// at / on the same host and port, with a token that is a plain string.
 */
export function checkDoor(v: unknown): DoorGiven {
  const o = (v ?? {}) as Record<string, unknown>;
  if (typeof o.rpc !== "string" || typeof o.http !== "string" || typeof o.token !== "string") throw new Error(/* i18n */ "The extension did not give the door's address and token");
  let rpc: URL, http: URL;
  try {
    rpc = new URL(o.rpc);
    http = new URL(o.http);
  } catch {
    throw new Error(/* i18n */ "The extension gave an address that is not one");
  }
  const token = o.token.trim();
  if (rpc.protocol !== "ws:" || rpc.pathname !== "/rpc" || rpc.search || rpc.hash || rpc.username || rpc.password) throw new Error(/* i18n */ "The door's WebSocket is ws://<loopback>:<port>/rpc");
  if (http.protocol !== "http:" || http.pathname !== "/" || http.search || http.hash || http.username || http.password) throw new Error(/* i18n */ "The door's HTTP base is http://<loopback>:<port>/");
  if (!loopback.test(rpc.host) || rpc.host !== http.host) throw new Error(/* i18n */ "The door answers only at the loopback address");
  if (!token || /\s/.test(token)) throw new Error(/* i18n */ "The extension gave no session token");
  return { rpc: rpc.href, http: http.href, token };
}

/**
 * Whether a message event may carry the extension's answer. VS Code delivers the extension's messages to the webview
 * from its own outer frame, with no origin the panel could check against (the outer frame's origin is the same
 * vscode-webview:// one, and the source it reports is not stable across VS Code versions: the outer frame, the page
 * itself, or none). So no source is required; but an event whose source is some other window (a popup that kept a
 * reference to the page, a frame the page opened) is refused. The policy's frame-src 'none' and the panel's
 * `noopener` links already keep such windows out; this is the second lock.
 */
export function fromHostFrame(event: { source?: unknown }, win: { parent?: unknown }): boolean {
  const src = event.source;
  return src === null || src === undefined || src === win || src === win.parent;
}

export class VsCodeBridge {
  private next = 1;
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: unknown }>();

  constructor(
    private readonly api: VsCodeApi,
    win: Pick<Window, "addEventListener"> & { parent?: unknown },
    private readonly o: { timeoutMs?: number; setTimer?: (fn: () => void, ms: number) => unknown; clearTimer?: (h: unknown) => void } = {},
  ) {
    win.addEventListener("message", (event: MessageEvent) => {
      if (!fromHostFrame(event, win)) return;
      this.receive(event.data);
    });
  }

  /** Hand on an answer of the extension's; anything else is ignored. */
  receive(data: unknown) {
    const m = data as BridgeResponse;
    if (!m || typeof m !== "object" || m.scholay !== bridgeTag || typeof m.id !== "number") return;
    const waiting = this.pending.get(m.id);
    if (!waiting) return;
    this.pending.delete(m.id);
    if (waiting.timer !== null) (this.o.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>)))(waiting.timer);
    if (m.error !== undefined) waiting.reject(new HostRefused(typeof m.error?.message === "string" && m.error.message ? m.error.message : /* i18n */ "The extension refused"));
    else waiting.resolve(m.result ?? null);
  }

  /**
   * Ask the extension. `timeoutMs` bounds only requests that need no person (the door); a host request waits as long
   * as the person takes over a dialog.
   */
  request(method: string, params?: unknown, extra: { request?: BridgeRequest["request"]; timeoutMs?: number } = {}): Promise<unknown> {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      let timer: unknown = null;
      if (extra.timeoutMs) {
        timer = (this.o.setTimer ?? ((fn, ms) => setTimeout(fn, ms)))(() => {
          if (!this.pending.delete(id)) return;
          reject(Object.assign(new Error(/* i18n */ "The extension did not answer {method}"), { detail: { method } }));
        }, extra.timeoutMs);
      }
      this.pending.set(id, { resolve, reject, timer });
      const message: BridgeRequest = { scholay: bridgeTag, id, method, ...(params !== undefined ? { params } : {}), ...(extra.request ? { request: extra.request } : {}) };
      this.api.postMessage(message);
    });
  }

  /** The door's address and token, from the extension. `origin` is this webview's, which the door must be told to take. */
  async door(origin: string): Promise<DoorGiven> {
    return checkDoor(await this.request("door", { origin }, { timeoutMs: this.o.timeoutMs ?? 15000 }));
  }

  /** The host functions, each carried to the extension as `host/<name>` with the engine's request named. */
  handlers(tap: RequestTap, connection: () => string): HostHandlers {
    const out: HostHandlers = {};
    for (const name of hostNames)
      out[name] = withRequest(name, (params, request) => this.request(`host/${name}`, params ?? {}, { request }), tap, connection);
    return out;
  }
}

