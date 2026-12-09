/**
 * Where the panel is, in the page's address after `#`: `#/<page>?project=<id>&<param>=<value>`. Nothing secret goes
 * here; the token never does. Pure, so it is tested without a browser.
 */
export type Route = { page: string; project: string | null; params: Record<string, string> };

export function parseRoute(hash: string, fallback = "projects"): Route {
  const raw = hash.replace(/^#\/?/, "");
  const at = raw.indexOf("?");
  const path = decodeURIComponent((at < 0 ? raw : raw.slice(0, at)).replace(/\/+$/, ""));
  const query = new URLSearchParams(at < 0 ? "" : raw.slice(at + 1));
  const params: Record<string, string> = {};
  let project: string | null = null;
  for (const [k, v] of query) {
    if (k === "project") project = v || null;
    else params[k] = v;
  }
  return { page: /^[a-z][a-z0-9-]*$/.test(path) ? path : fallback, project, params };
}

export function formatRoute(r: Route): string {
  const query = new URLSearchParams();
  if (r.project) query.set("project", r.project);
  for (const [k, v] of Object.entries(r.params)) if (k !== "project") query.set(k, v);
  const q = query.toString();
  return `#/${r.page}${q ? `?${q}` : ""}`;
}
