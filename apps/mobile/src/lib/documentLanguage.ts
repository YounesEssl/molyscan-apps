export const DOCUMENT_LANGUAGES = ['fr', 'en', 'es', 'de', 'it'] as const;
export type DocumentLanguage = (typeof DOCUMENT_LANGUAGES)[number];

/** Use the phone's preferred supported language, never the app UI language or GPS. */
export function deviceDocumentLanguage(locales: Array<{ languageCode?: string | null }>): DocumentLanguage {
  for (const locale of locales) {
    const code = locale.languageCode?.toLowerCase().split(/[-_]/)[0];
    const supported = DOCUMENT_LANGUAGES.find((language) => language === code);
    if (supported) return supported;
  }
  return 'en';
}

type SheetCandidate = { kind: string; available: boolean; language: string };

function selectSheet<T extends SheetCandidate>(documents: T[], kind: string, preferredLanguage: string): T | undefined {
  const sheets = documents.filter((document) => document.kind === kind && document.available);
  const language = preferredLanguage.toLowerCase().split(/[-_]/)[0];
  return sheets.find((document) => document.language === language)
    ?? sheets.find((document) => document.language === 'en')
    ?? sheets.find((document) => document.language === 'fr')
    ?? sheets[0];
}

/** Select only an existing PIM document; never synthesize or translate a FT. */
export function selectTechnicalSheet<T extends SheetCandidate>(documents: T[], preferredLanguage: string): T | undefined {
  return selectSheet(documents, 'technical_sheet', preferredLanguage);
}

/** Same language rule for the safety data sheet (FDS), one per packaging in the PIM. */
export function selectSafetySheet<T extends SheetCandidate>(documents: T[], preferredLanguage: string): T | undefined {
  return selectSheet(documents, 'safety_sheet', preferredLanguage);
}
