/**
 * The page's content security policy nonce, when its page has one (the VS Code webview's, `webview-html.ts`). The
 * chapter editor gives it to CodeMirror, whose styles are injected at run time and would otherwise be refused.
 */
export function pageNonce(doc: Pick<Document, "querySelector"> | null = globalThis.document ?? null): string | undefined {
  const el = doc?.querySelector("script[nonce]") as (HTMLScriptElement & { nonce?: string }) | null;
  const v = el?.nonce || el?.getAttribute("nonce") || "";
  return v || undefined;
}
