export type LanguageRegion = 'indian' | 'international';

export interface LanguageInfo {
  /** BCP-47 code (e.g., "en-IN", "mr-IN", "ta-IN", "fr-FR") */
  code: string;
  /** Short ISO 639-1 code (e.g., "en", "mr", "ta", "fr") */
  iso639: string;
  /** English name */
  name: string;
  /** Native script name */
  nativeName: string;
  region: LanguageRegion;
}

export interface TranslationRequest {
  /** Raw source text to translate */
  text: string;
  /** Target language code (BCP-47 or ISO 639-1, e.g., "en-IN", "en", "mr-IN", "fr") */
  targetLanguage: string;
  /** Optional source language code; omit or pass "auto" for automatic detection */
  sourceLanguage?: string;
  /** Preserve line breaks, markdown, and speaker labels (defaults to true) */
  preserveFormatting?: boolean;
  /** Optional context hint (e.g., "conversational transcript", "executive brief") */
  domainHint?: string;
}

export interface TranslationResponse {
  translatedText: string;
  sourceLanguage: string;
  targetLanguage: string;
  provider: string;
  modelId: string;
}
