import {
  createCustomAgentPersona,
  INDIC_PERSONA_PRESETS,
  type AgentPersonaConfig,
} from './agentPersonas.js';

export type GeoCountryCode = 'IN' | 'FR' | 'DE' | 'ES' | 'AE_SG' | 'GLOBAL';

export type LanguageRegisterMode =
  | 'regional_english'
  | 'hinglish_codemix'
  | 'native_local';

export type VoiceEngineChoice = 'gemini_live' | 'sarvam_bulbul';

export interface DealAdvisorProfileConfig {
  presetId: string;
  customName: string;
  gender: 'male' | 'female';
  voiceId: string;
  countryCode: GeoCountryCode;
  countryAutoFromCity: boolean;
  languageMode: LanguageRegisterMode;
  voiceEngine: VoiceEngineChoice;
  sarvamSpeaker: string;
}

export interface RegionalPersonaSuggestion {
  id: string;
  name: string;
  gender: 'male' | 'female';
  voiceId: string;
  title: string;
}

export interface GeoLocaleProfile {
  code: GeoCountryCode;
  label: string;
  shortTag: string;
  defaultCurrency: 'INR' | 'USD' | 'EUR';
  englishBcp47: string;
  nativeBcp47: string;
  nativeLanguageLabel: string;
  supportsHinglish: boolean;
  supportsSarvamBulbul: boolean;
  defaultMaleVoice: string;
  defaultFemaleVoice: string;
  regionalPersonas: RegionalPersonaSuggestion[];
  pronunciationLexicon: string[];
  dictionGuidance: string;
  hinglishGuidance?: string;
  nativeLanguageGuidance: string;
}

export const SARVAM_BULBUL_SPEAKERS: Array<{
  id: string;
  label: string;
  gender: 'male' | 'female';
}> = [
  { id: 'manan', label: 'Manan (Clear Indian Executive Male)', gender: 'male' },
  { id: 'ratan', label: 'Ratan (Mature Counsel Male)', gender: 'male' },
  { id: 'abhilash', label: 'Abhilash (Warm Baritone Male)', gender: 'male' },
  { id: 'anushka', label: 'Anushka (Poised Executive Female)', gender: 'female' },
  { id: 'vidya', label: 'Vidya (Analytical Strategist Female)', gender: 'female' },
  { id: 'manisha', label: 'Manisha (Crisp Narrator Female)', gender: 'female' },
];

export const GEO_LOCALE_PROFILES: Record<GeoCountryCode, GeoLocaleProfile> = {
  IN: {
    code: 'IN',
    label: 'India (Indian English / Hinglish)',
    shortTag: 'IN · en-IN',
    defaultCurrency: 'INR',
    englishBcp47: 'en-IN',
    nativeBcp47: 'hi-IN',
    nativeLanguageLabel: 'Hindi (हिन्दी)',
    supportsHinglish: true,
    supportsSarvamBulbul: true,
    defaultMaleVoice: 'Orus',
    defaultFemaleVoice: 'Kore',
    regionalPersonas: [
      { id: 'vidur', name: 'Vidur', gender: 'male', voiceId: 'Orus', title: 'Candid Strategic Co-Architect' },
      { id: 'gargi', name: 'Gargi', gender: 'female', voiceId: 'Kore', title: 'Boardroom Challenger' },
      { id: 'vishwa', name: 'Vishwa', gender: 'male', voiceId: 'Charon', title: 'Systems & MDC Builder' },
      { id: 'maitreyi', name: 'Maitreyi', gender: 'female', voiceId: 'Aoede', title: 'Value & Policy Advisor' },
      { id: 'arjun', name: 'Arjun', gender: 'male', voiceId: 'Orus', title: 'Enterprise AI Architect' },
      { id: 'meera', name: 'Meera', gender: 'female', voiceId: 'Leda', title: 'Infrastructure Economist' },
    ],
    pronunciationLexicon: [
      'Guwahati (goo-wah-hah-tee)',
      'Navi Mumbai (nuh-vee moom-bye)',
      'Bengaluru (ben-guh-loo-roo)',
      'Chennai (chen-nye)',
      'DoNER (Ministry of Development of North Eastern Region)',
      'PSU (Public Sector Undertaking)',
      'Crore (10 million INR) and Lakh (100 thousand INR)',
      'Vidur (vi-door), Gargi (gaar-gee), Maitreyi (my-tray-ee)',
    ],
    dictionGuidance:
      'Use natural, measured Indian C-suite English diction and cadence—polished, direct, and grounded, avoiding American idioms or exaggerated caricature. When INR financials are unlocked, speak large figures in crores and lakhs (for example, "one hundred thirty-four point eight crores") rather than millions.',
    hinglishGuidance:
      'Speak in natural Indian boardroom Hinglish (primarily crisp English technical/architectural phrasing blended organically with conversational Hindi connectors such as "dekhiye", "agar hum thermal load dekhein", "bilkul", "is option mein", using Roman/natural spoken cadence) and seamlessly understand user Hinglish or Hindi.',
    nativeLanguageGuidance:
      'Respond in clear, professional conversational Hindi (using standard English technical terms for GPU, kW, PUE, RoCEv2, DLC, and RDHX as spoken in Indian engineering reviews).',
  },
  FR: {
    code: 'FR',
    label: 'France (Français / European English)',
    shortTag: 'FR · fr-FR',
    defaultCurrency: 'EUR',
    englishBcp47: 'en-GB',
    nativeBcp47: 'fr-FR',
    nativeLanguageLabel: 'Français (French)',
    supportsHinglish: false,
    supportsSarvamBulbul: false,
    defaultMaleVoice: 'Charon',
    defaultFemaleVoice: 'Aoede',
    regionalPersonas: [
      { id: 'camille', name: 'Camille', gender: 'female', voiceId: 'Aoede', title: 'Architecte IA Souveraine' },
      { id: 'marc', name: 'Marc', gender: 'male', voiceId: 'Charon', title: 'Directeur Infrastructure & HPC' },
      { id: 'claire', name: 'Claire', gender: 'female', voiceId: 'Leda', title: 'Conseillère Stratégique' },
      { id: 'vidur', name: 'Vidur', gender: 'male', voiceId: 'Orus', title: 'Global Co-Architect' },
    ],
    pronunciationLexicon: [
      'Souveraineté numérique',
      'Refroidissement liquide direct (DLC)',
      'Millions d’euros hors taxes (HT) / TVA',
      'Eurocode 8 seismic norms',
    ],
    dictionGuidance:
      'Adopt a composed European / French executive register. Reference Eurocode civil standards, metric kW/sqm units, and Euro millions (€M excl. TVA) when financials are unlocked.',
    nativeLanguageGuidance:
      'Répondez exclusivement en français professionnel clair et précis adapté à un comité de direction en France (en utilisant les termes techniques standards : GPU, PUE, refroidissement liquide direct, millions d’euros HT, TVA).',
  },
  DE: {
    code: 'DE',
    label: 'Germany & DACH (Deutsch / European English)',
    shortTag: 'DE · de-DE',
    defaultCurrency: 'EUR',
    englishBcp47: 'en-GB',
    nativeBcp47: 'de-DE',
    nativeLanguageLabel: 'Deutsch (German)',
    supportsHinglish: false,
    supportsSarvamBulbul: false,
    defaultMaleVoice: 'Orus',
    defaultFemaleVoice: 'Kore',
    regionalPersonas: [
      { id: 'lukas', name: 'Lukas', gender: 'male', voiceId: 'Orus', title: 'Principal HPC & Datacenter Architect' },
      { id: 'hannah', name: 'Hannah', gender: 'female', voiceId: 'Kore', title: 'Sovereign Cloud Strategist' },
      { id: 'vidur', name: 'Vidur', gender: 'male', voiceId: 'Orus', title: 'Global Co-Architect' },
    ],
    pronunciationLexicon: ['EN 50600 Datacenter Class', 'Direkte Flüssigkeitskühlung', 'Euro Millionen zzgl. MwSt.'],
    dictionGuidance:
      'Use precise DACH engineering and executive diction, citing metric thermal loads, EN 50600 / Eurocode norms, and Euro millions (€M) when commercials are unlocked.',
    nativeLanguageGuidance:
      'Antworten Sie auf präzises, geschäftsmäßiges Deutsch für technische Vorstands- und Architekturgespräche (GPU-Cluster, PUE, Flüssigkeitskühlung, Millionen Euro netto).',
  },
  ES: {
    code: 'ES',
    label: 'Spain & Iberia (Español / European English)',
    shortTag: 'ES · es-ES',
    defaultCurrency: 'EUR',
    englishBcp47: 'en-GB',
    nativeBcp47: 'es-ES',
    nativeLanguageLabel: 'Español (Spanish)',
    supportsHinglish: false,
    supportsSarvamBulbul: false,
    defaultMaleVoice: 'Charon',
    defaultFemaleVoice: 'Leda',
    regionalPersonas: [
      { id: 'mateo', name: 'Mateo', gender: 'male', voiceId: 'Charon', title: 'Arquitecto Principal de IA' },
      { id: 'elena', name: 'Elena', gender: 'female', voiceId: 'Leda', title: 'Directora de Infraestructura' },
      { id: 'vidur', name: 'Vidur', gender: 'male', voiceId: 'Orus', title: 'Global Co-Architect' },
    ],
    pronunciationLexicon: ['Refrigeración líquida directa', 'Millones de euros más IVA'],
    dictionGuidance:
      'Use crisp European executive diction tailored to Iberian enterprise & public deployments, quoting Euro millions (€M) when unlocked.',
    nativeLanguageGuidance:
      'Responda en español ejecutivo claro y directo, manteniendo precisión técnica en potencia IT (kW), PUE, refrigeración líquida y millones de euros.',
  },
  AE_SG: {
    code: 'AE_SG',
    label: 'MEA & Singapore Hub (International English)',
    shortTag: 'APAC/MEA · en-GB',
    defaultCurrency: 'USD',
    englishBcp47: 'en-GB',
    nativeBcp47: 'en-GB',
    nativeLanguageLabel: 'International English',
    supportsHinglish: false,
    supportsSarvamBulbul: false,
    defaultMaleVoice: 'Orus',
    defaultFemaleVoice: 'Kore',
    regionalPersonas: [
      { id: 'vidur', name: 'Vidur', gender: 'male', voiceId: 'Orus', title: 'Executive Co-Architect' },
      { id: 'tariq', name: 'Tariq', gender: 'male', voiceId: 'Charon', title: 'Sovereign AI Factory Lead' },
      { id: 'mei', name: 'Mei', gender: 'female', voiceId: 'Kore', title: 'Hyperscale Systems Advisor' },
    ],
    pronunciationLexicon: ['High-ambient ASHRAE wet-bulb', 'District cooling / adiabatic hybrid'],
    dictionGuidance:
      'Use international executive English suited to sovereign AI factory reviews across Singapore and the Gulf, quoting USD millions ($M) when financials are unlocked.',
    nativeLanguageGuidance:
      'Respond in crisp international boardroom English.',
  },
  GLOBAL: {
    code: 'GLOBAL',
    label: 'Global / North America (English)',
    shortTag: 'GLOBAL · en-US',
    defaultCurrency: 'USD',
    englishBcp47: 'en-US',
    nativeBcp47: 'en-US',
    nativeLanguageLabel: 'English (US)',
    supportsHinglish: false,
    supportsSarvamBulbul: false,
    defaultMaleVoice: 'Orus',
    defaultFemaleVoice: 'Kore',
    regionalPersonas: [
      { id: 'vidur', name: 'Vidur', gender: 'male', voiceId: 'Orus', title: 'Executive Co-Architect' },
      { id: 'alex', name: 'Alex', gender: 'male', voiceId: 'Puck', title: 'Principal Infrastructure Advisor' },
      { id: 'claire', name: 'Claire', gender: 'female', voiceId: 'Aoede', title: 'AI Systems Strategist' },
    ],
    pronunciationLexicon: ['Direct Liquid Cooling (DLC)', 'Rear-Door Heat Exchanger (RDHX)'],
    dictionGuidance:
      'Use concise global executive English, quoting USD millions ($M) when commercials are unlocked.',
    nativeLanguageGuidance: 'Respond in concise executive English.',
  },
};

export function inferCountryFromSiteCity(city: string): GeoCountryCode {
  const low = (city || '').trim().toLowerCase();
  if (
    low.indexOf('paris') >= 0 ||
    low.indexOf('lyon') >= 0 ||
    low.indexOf('marseille') >= 0 ||
    low.indexOf('france') >= 0
  ) {
    return 'FR';
  }
  if (
    low.indexOf('munich') >= 0 ||
    low.indexOf('frankfurt') >= 0 ||
    low.indexOf('zurich') >= 0 ||
    low.indexOf('basel') >= 0 ||
    low.indexOf('berlin') >= 0
  ) {
    return 'DE';
  }
  if (
    low.indexOf('madrid') >= 0 ||
    low.indexOf('fuengirola') >= 0 ||
    low.indexOf('tenerife') >= 0 ||
    low.indexOf('lisbon') >= 0 ||
    low.indexOf('porto') >= 0 ||
    low.indexOf('barcelona') >= 0
  ) {
    return 'ES';
  }
  if (
    low.indexOf('singapore') >= 0 ||
    low.indexOf('dubai') >= 0 ||
    low.indexOf('abu dhabi') >= 0 ||
    low.indexOf('bangkok') >= 0
  ) {
    return 'AE_SG';
  }
  if (
    low.indexOf('new york') >= 0 ||
    low.indexOf('virginia') >= 0 ||
    low.indexOf('dallas') >= 0 ||
    low.indexOf('san jose') >= 0
  ) {
    return 'GLOBAL';
  }
  return 'IN';
}

export function createDefaultDealAdvisorProfile(siteCity = 'Guwahati'): DealAdvisorProfileConfig {
  const country = inferCountryFromSiteCity(siteCity);
  const geo = GEO_LOCALE_PROFILES[country];
  const firstPersona = geo.regionalPersonas[0];
  return {
    presetId: firstPersona.id,
    customName: firstPersona.name,
    gender: firstPersona.gender,
    voiceId: firstPersona.voiceId,
    countryCode: country,
    countryAutoFromCity: true,
    languageMode: 'regional_english',
    voiceEngine: 'gemini_live',
    sarvamSpeaker: firstPersona.gender === 'female' ? 'anushka' : 'manan',
  };
}

export function resolveEffectivePersonaAndLocale(
  profileInput: Partial<DealAdvisorProfileConfig> | undefined,
  siteCity: string
): {
  profile: DealAdvisorProfileConfig;
  geo: GeoLocaleProfile;
  persona: AgentPersonaConfig;
  effectiveBcp47: string;
} {
  const fallback = createDefaultDealAdvisorProfile(siteCity);
  const merged: DealAdvisorProfileConfig = {
    ...fallback,
    ...(profileInput || {}),
  };

  if (merged.countryAutoFromCity) {
    merged.countryCode = inferCountryFromSiteCity(siteCity);
  }
  const geo = GEO_LOCALE_PROFILES[merged.countryCode] || GEO_LOCALE_PROFILES.IN;

  if (!geo.supportsHinglish && merged.languageMode === 'hinglish_codemix') {
    merged.languageMode = 'regional_english';
  }
  if (!geo.supportsSarvamBulbul && merged.voiceEngine === 'sarvam_bulbul') {
    merged.voiceEngine = 'gemini_live';
  }

  const basePreset =
    INDIC_PERSONA_PRESETS.find((p) => p.id === merged.presetId) ||
    createCustomAgentPersona({
      name: merged.customName || geo.regionalPersonas[0].name,
      gender: merged.gender,
      voiceId: merged.voiceId || (merged.gender === 'female' ? geo.defaultFemaleVoice : geo.defaultMaleVoice),
    });

  // Replace upbeat American 'Puck' default on Indian presets with grounded 'Orus' unless explicitly chosen
  const resolvedVoice =
    merged.voiceId && !(merged.countryCode === 'IN' && merged.voiceId === 'Puck')
      ? merged.voiceId
      : merged.gender === 'female'
        ? geo.defaultFemaleVoice
        : geo.defaultMaleVoice;

  const persona: AgentPersonaConfig = {
    ...basePreset,
    name: (merged.customName || basePreset.name).trim() || basePreset.name,
    gender: merged.gender || basePreset.gender,
    voiceId: resolvedVoice,
  };

  const effectiveBcp47 =
    merged.languageMode === 'native_local' ? geo.nativeBcp47 : geo.englishBcp47;

  return {
    profile: { ...merged, customName: persona.name, voiceId: resolvedVoice },
    geo,
    persona,
    effectiveBcp47,
  };
}

export function buildGeoDictionSystemInstruction(params: {
  profile: DealAdvisorProfileConfig;
  geo: GeoLocaleProfile;
  persona: AgentPersonaConfig;
  financialsUnlocked: boolean;
  financialAudienceMode: 'client_indicative' | 'internal_deal_desk';
  displayCurrency: 'INR' | 'USD' | 'EUR';
}): string {
  const { profile, geo, persona, financialsUnlocked, financialAudienceMode, displayCurrency } = params;
  const lines: string[] = [
    `You are ${persona.name}, executive AI infrastructure co-architect (${persona.toneSummary}).`,
    `Active Deal Region: ${geo.label}.`,
    geo.dictionGuidance,
  ];

  if (profile.languageMode === 'hinglish_codemix' && geo.hinglishGuidance) {
    lines.push(geo.hinglishGuidance);
  } else if (profile.languageMode === 'native_local') {
    lines.push(geo.nativeLanguageGuidance);
  }

  if (geo.pronunciationLexicon.length > 0) {
    lines.push(`Pronunciation & Lexicon Guide: ${geo.pronunciationLexicon.join('; ')}.`);
  }

  if (!financialsUnlocked) {
    lines.push(
      'CONFIDENTIALITY GATE ACTIVE: Financials are currently LOCKED on screen (client/partner safe view). Do NOT quote specific currency prices, SKU unit costs, margins, contingencies, or working-capital figures aloud or in text until the user unlocks Financials. Focus strictly on GPUs, kW, cooling, PUE, latency, throughput, and relative non-monetary ratios.'
    );
  } else if (financialAudienceMode === 'client_indicative') {
    lines.push(
      `CLIENT INDICATIVE FINANCIAL MODE (${displayCurrency}): You may mention the indicative customer turnkey investment in ${displayCurrency}, tax, and milestone percentages, while strictly withholding internal base costs, OEM margins, contingencies, and negative cash-flow troughs.`
    );
  } else {
    lines.push(
      `INTERNAL DEAL-DESK MODE (${displayCurrency}): Full commercial transparency is unlocked in ${displayCurrency}, including landed base costs, gross margin, contingency, and working-capital trough.`
    );
  }

  return lines.join(' ');
}
