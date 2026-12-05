import type { LanguageInfo } from './types';

export const YANTRA_LANGUAGES: readonly LanguageInfo[] = [
  // Indian Languages (including Southern Indian languages, Marathi, Gujarati, Bengali, Hindi)
  { code: 'en-IN', iso639: 'en', name: 'English', nativeName: 'English', region: 'international' },
  { code: 'hi-IN', iso639: 'hi', name: 'Hindi', nativeName: 'हिन्दी', region: 'indian' },
  { code: 'ta-IN', iso639: 'ta', name: 'Tamil', nativeName: 'தமிழ்', region: 'indian' },
  { code: 'te-IN', iso639: 'te', name: 'Telugu', nativeName: 'తెలుగు', region: 'indian' },
  { code: 'kn-IN', iso639: 'kn', name: 'Kannada', nativeName: 'ಕನ್ನಡ', region: 'indian' },
  { code: 'ml-IN', iso639: 'ml', name: 'Malayalam', nativeName: 'മലയാളം', region: 'indian' },
  { code: 'mr-IN', iso639: 'mr', name: 'Marathi', nativeName: 'मराठी', region: 'indian' },
  { code: 'gu-IN', iso639: 'gu', name: 'Gujarati', nativeName: 'ગુજરાતી', region: 'indian' },
  { code: 'bn-IN', iso639: 'bn', name: 'Bengali', nativeName: 'বাংলা', region: 'indian' },

  // International Languages
  { code: 'fr-FR', iso639: 'fr', name: 'French', nativeName: 'Français', region: 'international' },
  { code: 'es-ES', iso639: 'es', name: 'Spanish', nativeName: 'Español', region: 'international' },
  { code: 'de-DE', iso639: 'de', name: 'German', nativeName: 'Deutsch', region: 'international' },
  { code: 'zh-CN', iso639: 'zh', name: 'Mandarin Chinese', nativeName: '中文', region: 'international' },
  { code: 'ru-RU', iso639: 'ru', name: 'Russian', nativeName: 'Русский', region: 'international' },
  { code: 'ja-JP', iso639: 'ja', name: 'Japanese', nativeName: '日本語', region: 'international' },
  { code: 'ar-SA', iso639: 'ar', name: 'Arabic', nativeName: 'العربية', region: 'international' },
  { code: 'pt-PT', iso639: 'pt', name: 'Portuguese', nativeName: 'Português', region: 'international' },
] as const;

export function findLanguage(codeOrIso: string): LanguageInfo | undefined {
  const normalized = codeOrIso.trim().toLowerCase();
  return YANTRA_LANGUAGES.find(
    (l) => l.code.toLowerCase() === normalized || l.iso639.toLowerCase() === normalized
  );
}

export function isIndianLanguage(codeOrIso: string): boolean {
  return findLanguage(codeOrIso)?.region === 'indian';
}
