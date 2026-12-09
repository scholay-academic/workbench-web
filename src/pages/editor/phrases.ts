/**
 * CodeMirror's own interface text (its find and replace panel, go to line, the completion list, what a screen reader
 * is told), in the person's language. Every phrase the packages the editor uses can show is listed here, each through
 * t(); `$` is CodeMirror's own placeholder and stays as it is. When a CodeMirror version adds a phrase, grep its
 * `dist/index.js` for `phrase(` and add it here.
 */
import { EditorState, type Extension } from "@codemirror/state";

export function editorPhrases(t: (key: string) => string): Extension {
  return EditorState.phrases.of({
    // @codemirror/search
    Find: t("Find"),
    Replace: t("Replace"),
    next: t("next"),
    previous: t("previous"),
    all: t("all"),
    "match case": t("match case"),
    regexp: t("regexp"),
    "by word": t("by word"),
    replace: t("replace"),
    "replace all": t("replace all"),
    close: t("close"),
    "current match": t("current match"),
    "on line": t("on line"),
    "replaced $ matches": t("replaced $ matches"),
    "replaced match on line $": t("replaced match on line $"),
    "Go to line": t("Go to line"),
    go: t("go"),
    // @codemirror/autocomplete
    Completions: t("Completions"),
    // @codemirror/view
    "Control character": t("Control character"),
    // @codemirror/commands
    "Selection deleted": t("Selection deleted"),
  });
}
