/**
 * The page a VS Code extension gives its webview to show the panel (docs/embedding.md, "VS Code"): the built
 * `webview/app.js` and `webview/app.css` from a base the extension sets at run time (`webview.asWebviewUri` of the
 * package's `dist/webview/`), under a strict content security policy whose nonce the extension makes fresh for each
 * page. It runs in the extension (Node), not in the panel; it is built to `dist/webview-html.js`.
 *
 * The policy: scripts only with the nonce; styles from the extension's resources or with the nonce (CodeMirror's,
 * which the editor gives the nonce); images from the resources or `data:` (an edition's page images); connections
 * only to the served door at the loopback address and port the extension names. Nothing else: no frames, no forms, no
 * `<base>`, no other site.
 */

export type WebviewPage = {
  /** Where `app.js` and `app.css` are: the webview URI of the package's `dist/webview/` folder, ending in `/`. */
  base: string;
  /** `webview.cspSource`. */
  cspSource: string;
  /** A fresh random value for this page, at least 16 characters of base64 or hex. */
  nonce: string;
  /** The served door's port on 127.0.0.1 (`serve.json`'s address). */
  port: number;
  /** The page's language, `en`, `zh` or `ja`; the panel chooses its own language from the person's choice otherwise. */
  lang?: string;
};

const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function webviewCsp(o: Pick<WebviewPage, "cspSource" | "nonce" | "port">) {
  check(o);
  const door = `http://127.0.0.1:${o.port} ws://127.0.0.1:${o.port} http://localhost:${o.port} ws://localhost:${o.port}`;
  return [
    "default-src 'none'",
    `script-src 'nonce-${o.nonce}'`,
    `style-src ${o.cspSource} 'nonce-${o.nonce}'`,
    `img-src ${o.cspSource} data:`,
    `font-src ${o.cspSource}`,
    `connect-src ${door}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    "object-src 'none'",
  ].join("; ");
}

function check(o: Partial<WebviewPage>) {
  if (o.nonce !== undefined && !/^[A-Za-z0-9+/_=-]{16,}$/.test(o.nonce)) throw new Error("The nonce is at least 16 characters of base64 or hex");
  if (o.port !== undefined && !(Number.isInteger(o.port) && o.port >= 1024 && o.port <= 65535)) throw new Error("The door's port is a number from 1024 to 65535");
  if (o.cspSource !== undefined && (!o.cspSource || /[\s;,'"<>]/.test(o.cspSource))) throw new Error("cspSource is one source, as webview.cspSource gives it");
  if (o.base !== undefined) {
    let u: URL;
    try {
      u = new URL(o.base);
    } catch {
      throw new Error("The base is an absolute URI");
    }
    if (!o.base.endsWith("/") || u.search || u.hash || /["<>\s]/.test(o.base)) throw new Error("The base is the folder's URI, ending in /");
  }
  if (o.lang !== undefined && !/^(en|zh|ja)$/.test(o.lang)) throw new Error("The language is en, zh or ja");
}

export function webviewHtml(o: WebviewPage): string {
  check(o);
  const csp = webviewCsp(o);
  return `<!doctype html>
<html lang="${o.lang ?? "en"}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${attr(csp)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Scholay Workbench</title>
<link rel="stylesheet" href="${attr(o.base)}app.css" nonce="${o.nonce}">
<script type="module" src="${attr(o.base)}app.js" nonce="${o.nonce}"></script>
</head>
<body class="theme-light"></body>
</html>
`;
}
