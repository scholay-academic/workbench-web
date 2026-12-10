/**
 * The panel's link to the engine: the served door's WebSocket through `@scholay-workbench/protocol`, kept open.
 * It calls operations by name, passes the engine's events to whoever listens, answers host requests with the
 * handlers it is given, and connects again when the connection drops. It knows nothing of the operations.
 *
 * The token reaches it as the served door defines (protocol README, "The served door"): never in an address. On a
 * page the door served, the door's sign-in page left it in session storage; otherwise the person gives it once in
 * the panel's own form, and it is kept there too.
 */
import { EngineCallError, type EngineEvent, type HostHandlers } from "@scholay-workbench/protocol";
import { connectWebSocket } from "@scholay-workbench/protocol/websocket";

/** Where the served door is: its WebSocket and the base of its HTTP paths. */
export type DoorAddress = { rpc: string; http: string };

/** Where the token is kept between connections. */
export interface TokenStore {
  get(): string | null;
  set(token: string): void;
  clear(): void;
}

/** The part of a protocol connection the panel uses; a test gives a fake one. */
export interface Connection {
  call<T = any>(method: string, params?: unknown): Promise<T>;
  onEvent(listener: (event: EngineEvent) => void): unknown;
  onClose(fn: () => void): void;
  close(): void;
}

export type Connector = (
  url: string,
  options: { token: string; host: HostHandlers; name: string },
) => Promise<{ client: Connection; engine: unknown; connection: string; key?: string }>;

/**
 * Why a connection could not be made: `token` when the door refuses the token, `down` when nothing answers,
 * `up` when the door takes the token (the WebSocket failed for another reason).
 */
export type ProbeResult = "up" | "token" | "down";
export type Probe = (address: DoorAddress, token: string) => Promise<ProbeResult>;

/**
 * `idle` before start; `connecting`; `open`; `down` while it waits to try again; `needs-token` when there is no
 * token or the door refuses it (after the engine restarted, its door has a fresh one); `stopped` after stop().
 */
export type EngineState = "idle" | "connecting" | "open" | "down" | "needs-token" | "stopped";

export type EngineOptions = {
  address: DoorAddress;
  tokens: TokenStore;
  host: HostHandlers;
  /** What this client calls itself in the engine's record of connections. */
  name?: string;
  connect?: Connector;
  probe?: Probe;
  /** The waits between attempts, in ms; the last repeats. */
  delays?: number[];
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
};

const defaultConnect: Connector = (url, o) => connectWebSocket(url, { token: o.token, host: o.host, name: o.name });

/** Ask the door's HTTP path whether it takes the token: a cheap query with the token in the header. */
export const httpProbe: Probe = async (address, token) => {
  try {
    const res = await fetch(new URL("rpc", address.http), {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "engine.info", params: {} }),
      cache: "no-store",
    });
    if (res.status === 401) return "token";
    return res.ok ? "up" : "down";
  } catch {
    return "down";
  }
};

export class Engine {
  private conn: Connection | null = null;
  private current: EngineState = "idle";
  private attempt = 0;
  private timer: unknown = null;
  private generation = 0;
  private readonly eventListeners = new Set<(event: EngineEvent) => void>();
  private readonly stateListeners = new Set<(state: EngineState) => void>();
  private readonly openListeners = new Set<(again: boolean) => void>();
  private opened = 0;
  /** What the engine said of itself when the connection opened (`engine.info`). */
  info: any = null;
  /** The id the engine recorded this connection under. */
  connectionId = "";
  /**
   * The key the engine gave this connection (`initialize`, protocol 1.1): with the id, it lets the host that showed
   * the page ask which host requests wait on this connection (`host.pending`). Given to that host only.
   */
  connectionKey = "";
  /** The last reason a connection failed, in English as the protocol says it. */
  lastError = "";

  private readonly connector: Connector;
  private readonly probe: Probe;
  private readonly delays: number[];
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(private readonly o: EngineOptions) {
    this.connector = o.connect ?? defaultConnect;
    this.probe = o.probe ?? httpProbe;
    this.delays = o.delays?.length ? o.delays : [500, 1000, 2000, 4000, 8000, 10000];
    this.setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = o.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  get state() {
    return this.current;
  }

  private setState(s: EngineState) {
    if (s === this.current) return;
    this.current = s;
    for (const l of this.stateListeners) l(s);
  }

  /** Begin: connect now, and again whenever the connection drops, until stop(). */
  start() {
    if (this.current !== "idle" && this.current !== "stopped") return;
    void this.connect();
  }

  /** Give a token (from the panel's form): kept, and a connection is tried with it at once. */
  giveToken(token: string) {
    const clean = token.trim();
    if (!clean) return;
    this.o.tokens.set(clean);
    this.retryNow();
  }

  /** Try again now rather than after the wait. */
  retryNow() {
    if (this.current === "open" || this.current === "connecting" || this.current === "stopped") return;
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
    this.attempt = 0;
    void this.connect();
  }

  stop() {
    this.generation++;
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
    const c = this.conn;
    this.conn = null;
    this.setState("stopped");
    c?.close();
  }

  private async connect() {
    const token = this.o.tokens.get();
    if (!token) {
      this.lastError = "";
      return this.setState("needs-token");
    }
    const gen = ++this.generation;
    this.setState("connecting");
    try {
      const r = await this.connector(this.o.address.rpc, { token, host: this.o.host, name: this.o.name ?? "panel" });
      if (gen !== this.generation) return void r.client.close();
      this.conn = r.client;
      this.info = r.engine;
      this.connectionId = r.connection;
      this.connectionKey = r.key ?? "";
      this.attempt = 0;
      this.lastError = "";
      r.client.onEvent((e) => {
        for (const l of this.eventListeners) l(e);
      });
      r.client.onClose(() => {
        if (gen !== this.generation || this.conn !== r.client) return;
        this.conn = null;
        this.lastError = "The engine went away";
        this.later();
      });
      this.setState("open");
      const again = this.opened++ > 0;
      for (const l of this.openListeners) l(again);
    } catch (e) {
      if (gen !== this.generation) return;
      this.lastError = e instanceof Error ? e.message : String(e);
      // A browser does not say why a WebSocket was refused; the door's HTTP path does.
      const why = await this.probe(this.o.address, token);
      if (gen !== this.generation) return;
      if (why === "token") {
        this.o.tokens.clear();
        return this.setState("needs-token");
      }
      this.later();
    }
  }

  private later() {
    this.setState("down");
    const ms = this.delays[Math.min(this.attempt, this.delays.length - 1)];
    this.attempt++;
    this.timer = this.setTimer(() => {
      this.timer = null;
      void this.connect();
    }, ms);
  }

  /** Call an operation by its catalogue name. Rejects with an EngineCallError carrying the engine's code. */
  call<T = any>(method: string, params: unknown = {}): Promise<T> {
    if (!this.conn || this.current !== "open")
      return Promise.reject(new EngineCallError("Scholay's engine cannot be reached", "unavailable"));
    return this.conn.call<T>(method, params);
  }

  /** Hear every event the engine sends, across reconnections. Returns the function that stops listening. */
  onEvent(listener: (event: EngineEvent) => void) {
    this.eventListeners.add(listener);
    return () => void this.eventListeners.delete(listener);
  }

  onState(listener: (state: EngineState) => void) {
    this.stateListeners.add(listener);
    return () => void this.stateListeners.delete(listener);
  }

  /** Each time a connection opens; `again` after the first, when what a page showed may be out of date. */
  onOpen(listener: (again: boolean) => void) {
    this.openListeners.add(listener);
    return () => void this.openListeners.delete(listener);
  }
}

/** Where the served door left the token for a page it served (`pageTokenKey` in the door's server.ts). */
export const pageTokenKey = "scholay.sessionToken";

/** The token in this page's session storage, which is kept per origin (the door's port included). */
export function sessionTokenStore(storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null = globalThis.sessionStorage ?? null): TokenStore {
  let memory: string | null = null;
  return {
    get: () => {
      try {
        return storage?.getItem(pageTokenKey) || memory;
      } catch {
        return memory;
      }
    },
    set: (token) => {
      memory = token;
      try {
        storage?.setItem(pageTokenKey, token);
      } catch {
        // Kept in memory only.
      }
    },
    clear: () => {
      memory = null;
      try {
        storage?.removeItem(pageTokenKey);
      } catch {
        // Nothing kept.
      }
    },
  };
}

/** The served door this page came from: ws(s)://<host>/rpc and http(s)://<host>/. */
export function addressOfPage(loc: Pick<Location, "protocol" | "host"> = location): DoorAddress {
  const secure = loc.protocol === "https:";
  return { rpc: `${secure ? "wss" : "ws"}://${loc.host}/rpc`, http: `${secure ? "https" : "http"}://${loc.host}/` };
}
