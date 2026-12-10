/** A document for tests of what a page draws, under Node: linkedom's, set as the global one the DOM helpers use. */
import { parseHTML } from "linkedom";

export function useDom() {
  const { window, document } = parseHTML("<!doctype html><html><body></body></html>");
  Object.assign(globalThis, { window, document, HTMLElement: window.HTMLElement, Node: window.Node });
  return document as unknown as Document;
}
