/**
 * The pages, in the order the sidebar lists them. Each is one module (docs/pages.md); a new page is added here once,
 * by whoever adds it, and nothing else in this file changes.
 */
import type { PageModule } from "../shell/context.ts";
import * as projects from "./projects.ts";
import * as project from "./project.ts";
import * as library from "./library.ts";
import * as record from "./record.ts";
import * as assistant from "./assistant.ts";
import * as wholeText from "./whole-text.ts";
import * as versions from "./versions.ts";
import * as citations from "./citations.ts";
import * as data from "./data.ts";
import * as output from "./output.ts";
import * as template from "./template.ts";
import * as progress from "./progress.ts";
import * as comments from "./comments.ts";
import * as changeReview from "./change-review.ts";
import * as source from "./source.ts";
import * as edition from "./edition.ts";
import * as editor from "./editor.ts";

export const pages: PageModule[] = [projects, project, library, record, assistant, wholeText, versions, citations, data, output, template, progress, comments, changeReview, source, edition, editor];

export function pageById(id: string): PageModule | undefined {
  return pages.find((p) => p.meta.id === id);
}
