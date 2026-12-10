/**
 * Interface language, as the main repository's `packages/core/i18n.ts` has it: English text in the source is the
 * message key; the catalogues map it to Chinese and Japanese, and a key missing from a catalogue falls back to
 * English. Placeholders are written {name}. Pure: nothing here reads the browser.
 */
export const languagePreferences = ["system", "en", "zh", "ja"] as const;
export type LanguagePreference = (typeof languagePreferences)[number];
export type Locale = Exclude<LanguagePreference, "system">;
export type MessageVars = Record<string, string | number>;
export type Catalogue = Record<string, string>;
export type Catalogues = Record<Exclude<Locale, "en">, Catalogue>;

/** The BCP 47 tag for dates, numbers and sorting in each locale. */
export const localeTags: Record<Locale, string> = { en: "en-US", zh: "zh-CN", ja: "ja-JP" };

/** "system" picks the first of the system's preferred languages we support. */
export function resolveLocale(preference: LanguagePreference, systemLanguages: readonly string[]): Locale {
  if (preference !== "system") return preference;
  for (const tag of systemLanguages) {
    const base = tag.toLowerCase().split(/[-_]/)[0];
    if (base === "en" || base === "zh" || base === "ja") return base;
  }
  return "en";
}

export function translate(catalogues: Catalogues, locale: Locale, text: string, vars?: MessageVars): string {
  const message = locale === "en" ? text : (catalogues[locale][text] ?? text);
  if (!vars) return message;
  return message.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = vars[name];
    if (value === undefined) return whole;
    return typeof value === "number" ? value.toLocaleString(localeTags[locale]) : value;
  });
}

/** A count with its noun. English picks `one` or `many`; the catalogues translate both keys. */
export function translateCount(catalogues: Catalogues, locale: Locale, count: number, one: string, many: string, vars?: MessageVars): string {
  return translate(catalogues, locale, count === 1 ? one : many, { ...vars, count });
}

/**
 * An error from the engine: its message is English, translated when a catalogue has it, with the values of its
 * `detail` filling the placeholders (as the plugin's `tError`).
 */
export function translateError(catalogues: Catalogues, locale: Locale, e: unknown): string {
  const detail = (e as { detail?: unknown })?.detail;
  const vars: MessageVars = {};
  if (detail && typeof detail === "object")
    for (const [k, v] of Object.entries(detail)) vars[k] = Array.isArray(v) ? v.join(", ") : typeof v === "number" ? v : String(v);
  return translate(catalogues, locale, e instanceof Error ? e.message : String(e), vars);
}
