export type Locale = "pt-BR" | "en-US";

const LOCALE_STORAGE_KEY = "baak.locale";
let installationLocale: string | null = null;

export function setInstallationLocale(locale: string | null): void {
  installationLocale = locale;
}

/** Resolve the first configured preference. Unsupported languages use Portuguese. */
export function resolveLocale(
  explicit?: string | null,
  environment?: string | null,
  installation?: string | null,
): Locale {
  const preference = explicit ?? environment ?? installation ?? "pt-BR";
  const language = preference.trim().split(/[-_.]/, 1)[0];
  return language.toLowerCase() === "en" ? "en-US" : "pt-BR";
}

/** The first supported language the browser asks for; English when it asks only for others. */
export function navigatorLocale(languages?: readonly string[]): Locale | null {
  const asked = languages ?? (typeof navigator === "undefined" ? [] : navigator.languages ?? []);
  if (!asked.length) return null;
  const supported = asked.find((language) => /^(?:pt|en)(?:[-_.]|$)/i.test(language.trim()));
  return resolveLocale(supported ?? "en-US");
}

/** Read the browser preference without making storage availability a requirement. */
export function browserLocale(installation?: string | null): Locale {
  let preference: string | null = null;
  try {
    preference = window.localStorage.getItem(LOCALE_STORAGE_KEY);
  } catch {
    // Storage can be unavailable in private or restricted browsing contexts.
  }
  return resolveLocale(preference, undefined, installation ?? installationLocale ?? navigatorLocale());
}

/** Persist an explicit selection and report whether it can survive a reload. */
export function saveBrowserLocale(locale: Locale): boolean {
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    return true;
  } catch {
    return false;
  }
}
