/**
 * The VS Code webview's link to its extension (docs/embedding.md, "VS Code"): the message format both ways, the
 * door's address as the panel accepts it, and the page the extension makes for the webview.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { RequestTap } from "../src/client/embed.ts";
import { bridgeTag, checkDoor, fromHostFrame, HostRefused, VsCodeBridge } from "../src/client/vscode.ts";
import { catalogues } from "../src/i18n/index.ts";
import { translateError } from "../src/i18n/translate.ts";
import { webviewCsp, webviewHtml } from "../src/webview-html.ts";

function fakeWebview() {
  const posted: any[] = [];
  let listener: (e: { data: unknown }) => void = () => undefined;
  const win = { addEventListener: (type: string, l: any) => type === "message" && (listener = l) } as any;
  return { posted, win, api: { postMessage: (m: unknown) => void posted.push(m) }, deliver: (data: unknown) => listener({ data }) };
}

const door = { rpc: "ws://127.0.0.1:41234/rpc", http: "http://127.0.0.1:41234/", token: "abc123" };

test("the door: asked with the webview's origin, answered by id", async () => {
  const w = fakeWebview();
  const bridge = new VsCodeBridge(w.api, w.win);
  const p = bridge.door("vscode-webview://0a1b2c");
  assert.deepEqual(w.posted, [{ scholay: "panel/1", id: 1, method: "door", params: { origin: "vscode-webview://0a1b2c" } }]);
  w.deliver({ scholay: bridgeTag, id: 1, result: door });
  assert.deepEqual(await p, door);
});

test("a host request goes to the extension as host/<name> with the engine's request named, and its answer comes back", async () => {
  const w = fakeWebview();
  const bridge = new VsCodeBridge(w.api, w.win);
  const tap = new RequestTap();
  const h = bridge.handlers(tap, () => "conn-7");
  assert.deepEqual(Object.keys(h).sort(), ["confirm", "open", "openVault", "pickFiles", "pickSavePath", "reveal"]);
  let picked!: Promise<unknown>;
  tap.pass(JSON.stringify({ jsonrpc: "2.0", id: 12, method: "host/pickFiles", params: { multiple: true } }), () => (picked = h.pickFiles({ multiple: true }) as Promise<unknown>));
  assert.deepEqual(w.posted[0], {
    scholay: "panel/1",
    id: 1,
    method: "host/pickFiles",
    params: { multiple: true },
    request: { id: 12, name: "pickFiles", connection: "conn-7" },
  });
  w.deliver({ scholay: "panel/1", id: 1, result: ["/Users/x/a.pdf"] });
  assert.deepEqual(await picked, ["/Users/x/a.pdf"]);

  const revealed = h.reveal({ path: "/p" }) as Promise<unknown>;
  w.deliver({ scholay: "panel/1", id: 2, error: { message: "No such file" } });
  await assert.rejects(revealed, (e: unknown) => e instanceof HostRefused && e.message === "No such file");
});

test("messages the panel did not ask for, or not tagged, are ignored", async () => {
  const w = fakeWebview();
  const bridge = new VsCodeBridge(w.api, w.win);
  const p = bridge.request("host/confirm", { message: "Go?" });
  for (const m of [null, "x", { id: 1, result: true }, { scholay: "panel/2", id: 1, result: true }, { scholay: "panel/1", id: "1", result: true }, { scholay: "panel/1", id: 99, result: true }]) w.deliver(m);
  let settled = false;
  void p.then(() => (settled = true));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(settled, false);
  w.deliver({ scholay: "panel/1", id: 1, result: false });
  assert.equal(await p, false);
  // An answer given twice is taken once.
  w.deliver({ scholay: "panel/1", id: 1, result: true });
});

test("the door's request times out; a host request waits as long as the person takes", async () => {
  const w = fakeWebview();
  const due: (() => void)[] = [];
  const bridge = new VsCodeBridge(w.api, w.win, { timeoutMs: 50, setTimer: (fn) => (due.push(fn), due.length), clearTimer: () => undefined });
  const d = bridge.door("vscode-webview://x");
  void bridge.request("host/confirm", {});
  assert.equal(due.length, 1, "only the door has a timer");
  due[0]();
  await assert.rejects(d, (e: any) => e.message === "The extension did not answer {method}" && e.detail?.method === "door");
});

test("the door the panel accepts: ws and http on one loopback host and port, a token without spaces", () => {
  assert.deepEqual(checkDoor(door), door);
  assert.deepEqual(checkDoor({ ...door, rpc: "ws://localhost:41234/rpc", http: "http://localhost:41234/" }).http, "http://localhost:41234/");
  const bad = [
    { ...door, rpc: "ws://192.168.1.2:41234/rpc", http: "http://192.168.1.2:41234/" },
    { ...door, rpc: "ws://[::1]:41234/rpc", http: "http://[::1]:41234/" },
    { ...door, rpc: "wss://127.0.0.1:41234/rpc" },
    { ...door, rpc: "ws://127.0.0.1:41234/other" },
    { ...door, rpc: "ws://127.0.0.1:41234/rpc?token=abc" },
    { ...door, http: "http://127.0.0.1:9/" },
    { ...door, http: "https://127.0.0.1:41234/" },
    { ...door, rpc: "ws://user:pw@127.0.0.1:41234/rpc" },
    { ...door, token: "" },
    { ...door, token: "a b" },
    { ...door, token: 5 },
    { rpc: door.rpc },
    null,
    "ws://127.0.0.1:41234/rpc",
  ];
  for (const b of bad) assert.throws(() => checkDoor(b), Error, JSON.stringify(b));
});

test("the webview's page: assets from the base, nonce on script and style, a strict policy naming the door's port", () => {
  const nonce = "AbCdEfGhIjKlMnOp0123";
  const html = webviewHtml({ base: "https://file+.vscode-resource.vscode-cdn.net/ext/dist/webview/", cspSource: "https://*.vscode-cdn.net", nonce, port: 41234, lang: "zh" });
  assert.match(html, /<html lang="zh">/);
  assert.match(html, /<script type="module" src="https:\/\/file\+\.vscode-resource\.vscode-cdn\.net\/ext\/dist\/webview\/app\.js" nonce="AbCdEfGhIjKlMnOp0123"><\/script>/);
  assert.match(html, /<link rel="stylesheet" href="https:\/\/file\+\.vscode-resource\.vscode-cdn\.net\/ext\/dist\/webview\/app\.css" nonce="AbCdEfGhIjKlMnOp0123">/);
  assert.ok(!/<base\b/.test(html), "no <base>: the panel's own links are after #");
  const csp = webviewCsp({ cspSource: "https://*.vscode-cdn.net", nonce, port: 41234 });
  assert.ok(html.includes(`<meta http-equiv="Content-Security-Policy" content="${csp}">`));
  const directives = Object.fromEntries(csp.split("; ").map((d) => [d.split(" ")[0], d.split(" ").slice(1)]));
  assert.deepEqual(directives["default-src"], ["'none'"]);
  assert.deepEqual(directives["script-src"], [`'nonce-${nonce}'`]);
  assert.deepEqual(directives["style-src"], ["https://*.vscode-cdn.net", `'nonce-${nonce}'`]);
  assert.deepEqual(directives["connect-src"], ["http://127.0.0.1:41234", "ws://127.0.0.1:41234", "http://localhost:41234", "ws://localhost:41234"]);
  assert.ok(!csp.includes("unsafe"), "nothing unsafe");
});

test("the page refuses values it would not put in a policy or an attribute", () => {
  const ok = { base: "https://x.vscode-cdn.net/d/", cspSource: "https://*.vscode-cdn.net", nonce: "0123456789abcdef", port: 41234 };
  assert.doesNotThrow(() => webviewHtml(ok));
  for (const bad of [
    { nonce: "short" },
    { nonce: "0123456789abcdef'; script-src *" },
    { port: 80 },
    { port: 41234.5 },
    { cspSource: "https://a; script-src *" },
    { cspSource: "" },
    { base: "https://x.vscode-cdn.net/d" },
    { base: "relative/" },
    { base: 'https://x.vscode-cdn.net/"><script>/' },
    { lang: "fr" },
  ])
    assert.throws(() => webviewHtml({ ...ok, ...bad } as any), Error, JSON.stringify(bad));
});

test("an answer from a window other than the page or its parent is refused; one with no source is taken", async () => {
  const self = {} as any;
  const parent = {} as any;
  let listener: (e: { data: unknown; source?: unknown }) => void = () => undefined;
  const win = { parent, addEventListener: (type: string, l: any) => type === "message" && (listener = l) } as any;
  Object.assign(win, { self });
  assert.equal(fromHostFrame({ source: parent }, win), true);
  assert.equal(fromHostFrame({ source: win }, win), true);
  assert.equal(fromHostFrame({ source: null }, win), true);
  assert.equal(fromHostFrame({}, win), true);
  assert.equal(fromHostFrame({ source: {} }, win), false);
  const posted: any[] = [];
  const bridge = new VsCodeBridge({ postMessage: (m) => void posted.push(m) }, win);
  const p = bridge.request("host/confirm", {});
  let settled = false;
  void p.then(() => (settled = true));
  listener({ data: { scholay: "panel/1", id: 1, result: true }, source: { other: "popup" } });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(settled, false, "a popup's message is not an answer");
  listener({ data: { scholay: "panel/1", id: 1, result: false }, source: parent });
  assert.equal(await p, false);
});

test("every error the webview's page can show is translated in zh and ja", async () => {
  const errors: unknown[] = [];
  for (const b of [null, { rpc: "x", http: "y", token: "t" }, { ...door, rpc: "wss://127.0.0.1:41234/rpc" }, { ...door, http: "https://127.0.0.1:41234/" }, { ...door, rpc: "ws://10.0.0.1:41234/rpc", http: "http://10.0.0.1:41234/" }, { ...door, token: " " }]) {
    try {
      checkDoor(b);
    } catch (e) {
      errors.push(e);
    }
  }
  const w = fakeWebview();
  const due: (() => void)[] = [];
  const bridge = new VsCodeBridge(w.api, w.win, { timeoutMs: 5, setTimer: (fn) => (due.push(fn), due.length), clearTimer: () => undefined });
  const d = bridge.door("vscode-webview://x");
  due[0]();
  await d.catch((e) => errors.push(e));
  const h = bridge.request("host/open", {});
  w.deliver({ scholay: "panel/1", id: 2, error: {} });
  await h.catch((e) => errors.push(e));
  assert.equal(errors.length, 8);
  assert.equal(new Set(errors.map((e: any) => e.message)).size, 8, "each check has its own message");
  for (const e of errors)
    for (const locale of ["zh", "ja"] as const) {
      const shown = translateError(catalogues, locale, e);
      assert.ok(catalogues[locale][(e as Error).message], `${locale}: ${(e as Error).message}`);
      assert.doesNotMatch(shown, /The extension|The door|\{method\}/, `${locale}: ${shown}`);
    }
  assert.match(translateError(catalogues, "zh", errors[6]), /door/, "the method named in the timeout is filled in");
});
