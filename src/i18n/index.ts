/**
 * The panel's t(): English in the source, translated through the main repository's catalogues (`locales/zh.json`,
 * `locales/ja.json`, copied by `scripts/sync-locales.mjs`) and, for the few strings only the panel has, through
 * `locales/panel/`. The engine's messages (errors, a confirmation's text) are translated from the same catalogues.
 *
 * The language is the person's choice kept in this browser, or else the browser's own languages.
 */
import zh from "../../locales/zh.json";
import ja from "../../locales/ja.json";
import panelZh from "../../locales/panel/zh.json";
import panelJa from "../../locales/panel/ja.json";
import {
  languagePreferences,
  localeTags,
  resolveLocale,
  translate,
  translateCount,
  translateError,
  type Catalogues,
  type LanguagePreference,
  type Locale,
  type MessageVars,
} from "./translate.ts";

export type { Locale, LanguagePreference, MessageVars };
export { languagePreferences };

export const catalogues: Catalogues = {
  zh: { ...(zh as Record<string, string>), ...(panelZh as Record<string, string>) },
  ja: { ...(ja as Record<string, string>), ...(panelJa as Record<string, string>) },
};

const preferenceKey = "scholay.language";

function stored(): LanguagePreference {
  try {
    const v = globalThis.localStorage?.getItem(preferenceKey);
    return (languagePreferences as readonly string[]).includes(v ?? "") ? (v as LanguagePreference) : "system";
  } catch {
    return "system";
  }
}

let preference: LanguagePreference = stored();
let current: Locale = resolveLocale(preference, globalThis.navigator?.languages ?? []);

export const locale = () => current;
export const languagePreference = () => preference;
/** The BCP 47 tag for dates and numbers in the current language. */
export const localeTag = () => localeTags[current];

/** Change the language; the frame mounts its pages again afterwards. */
export function setLanguage(p: LanguagePreference) {
  preference = p;
  current = resolveLocale(p, globalThis.navigator?.languages ?? []);
  try {
    if (p === "system") globalThis.localStorage?.removeItem(preferenceKey);
    else globalThis.localStorage?.setItem(preferenceKey, p);
  } catch {
    // A webview may refuse storage; the choice then lasts as long as the page.
  }
  if (globalThis.document) document.documentElement.lang = current;
}

/** An interface message, written in English and translated by the catalogues. */
export const t = (text: string, vars?: MessageVars) => translate(catalogues, current, text, vars);

/** A count with its noun: `tc(n, "{count} work", "{count} works")`. */
export const tc = (count: number, one: string, many: string, vars?: MessageVars) => translateCount(catalogues, current, count, one, many, vars);

/** An error from the engine: its message is English, and translated when the catalogue has it. */
export const tError = (e: unknown) => translateError(catalogues, current, e);
