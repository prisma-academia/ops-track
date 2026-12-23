import { BASE_LOCALE } from "@/lib/shared/message-template";

/**
 * CON-007: values a template shows (dates, "3 days") written for the
 * template's language. English keeps the exact built-in wording, so an
 * English template and the built-in fallback read the same. Other languages
 * use the platform's date data (Intl, Africa/Lagos) and fall back to Nigerian
 * English when the runtime has no data for the language.
 */
const INTL_LOCALE: Record<string, string> = { ha: "ha-NG", yo: "yo-NG", ig: "ig-NG" };
const FALLBACK_INTL = "en-NG";

/** Day words per language. The number goes after the word in ha/yo/ig ("kwana 3"). To be checked by native speakers. */
const DAY_WORDS: Record<string, { one: string; many: string; numberFirst: boolean }> = {
  en: { one: "day", many: "days", numberFirst: true },
  ha: { one: "kwana", many: "kwana", numberFirst: false },
  yo: { one: "ọjọ́", many: "ọjọ́", numberFirst: false },
  ig: { one: "ụbọchị", many: "ụbọchị", numberFirst: false },
};

function intlLocale(locale: string): string {
  const wanted = INTL_LOCALE[locale];
  if (!wanted) return FALLBACK_INTL;
  try {
    return Intl.DateTimeFormat.supportedLocalesOf([wanted]).length ? wanted : FALLBACK_INTL;
  } catch {
    return FALLBACK_INTL;
  }
}

/** A notice date for the language ("" when there is none). */
export function formatTemplateDate(date: Date | null | undefined, locale: string = BASE_LOCALE): string {
  if (!date) return "";
  // English: the wording the built-in text has always used.
  if (locale === BASE_LOCALE || !INTL_LOCALE[locale]) return date.toDateString();
  return new Intl.DateTimeFormat(intlLocale(locale), { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Lagos" }).format(date);
}

/** "3 days" / "1 day" and the same in Hausa, Yoruba and Igbo ("" when there is no count). */
export function formatDaysLeft(daysLeft: number | undefined, locale: string = BASE_LOCALE): string {
  if (daysLeft === undefined) return "";
  const w = DAY_WORDS[locale] ?? DAY_WORDS[BASE_LOCALE];
  const word = daysLeft === 1 ? w.one : w.many;
  return w.numberFirst ? `${daysLeft} ${word}` : `${word} ${daysLeft}`;
}
