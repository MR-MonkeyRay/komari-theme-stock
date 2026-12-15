import i18n from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import resourcesToBackend from 'i18next-resources-to-backend'
import { useSyncExternalStore } from 'react'
import { initReactI18next } from 'react-i18next'

// UI language resolution: explicit visitor override (`komari-theme-stock.lang`) -> first matching
// browser locale -> English (`zh-TW` falls back to `zh-CN`). Each locale loads as an isolated chunk.
// Komari's admin `language` key is intentionally ignored because it overwrites unsupported browser
// locales (such as Korean) with its own fallback (`en`).

export const LANGUAGES = [
  { code: 'zh-CN', name: '简体中文' },
  { code: 'zh-TW', name: '繁體中文' },
  { code: 'en', name: 'English' },
  { code: 'ja', name: '日本語' },
  { code: 'ko', name: '한국어' },
  { code: 'ru', name: 'Русский' },
  { code: 'de', name: 'Deutsch' },
  { code: 'fr', name: 'Français' },
  { code: 'es', name: 'Español' },
  { code: 'pt-BR', name: 'Português (Brasil)' },
  { code: 'id', name: 'Bahasa Indonesia' },
] as const

export type Lang = (typeof LANGUAGES)[number]['code']
const CODES: readonly string[] = LANGUAGES.map((l) => l.code)
const isLang = (v: unknown): v is Lang => typeof v === 'string' && CODES.includes(v)

/** Browser `localStorage` key for explicit language selection; absent means automatic detection. */
const KEY = 'komari-theme-stock.lang'

/**
 * Normalizes a BCP 47 browser tag to a supported locale: Chinese tags map by script (`Hant` including
 * `zh-HK`/`zh-MO` -> `zh-TW`, else `zh-CN`), Portuguese tags map to `pt-BR`, and others by base language.
 */
export function toSupported(tag: string): string {
  try {
    const loc = new Intl.Locale(tag).maximize()
    if (loc.language === 'zh') return loc.script === 'Hant' ? 'zh-TW' : 'zh-CN'
    if (loc.language === 'pt') return 'pt-BR'
    return CODES.includes(loc.language) ? loc.language : tag
  } catch {
    return tag
  }
}

i18n.on('languageChanged', (lng) => {
  document.documentElement.lang = lng
})

export const i18nReady = i18n
  .use(LanguageDetector)
  .use(resourcesToBackend((lng: string) => import(`./locales/${lng}.json`)))
  .use(initReactI18next)
  .init({
    supportedLngs: CODES,
    load: 'currentOnly',
    fallbackLng: (code) => (code === 'zh-TW' ? ['zh-CN'] : code === 'zh-CN' || code === 'en' ? [] : ['en']),
    detection: { order: ['localStorage', 'navigator'], lookupLocalStorage: KEY, caches: [], convertDetectedLanguage: toSupported },
    interpolation: { escapeValue: false },
    // Allow intentional empty strings (such as `index.hotUnit` in languages without a counter word).
    returnEmptyString: true,
    react: { useSuspense: false },
  })
  .then(
    () => undefined,
    () => undefined,
  )

const listeners = new Set<() => void>()

function readChoice(): Lang | 'auto' {
  try {
    const v = localStorage.getItem(KEY)
    return isLang(v) ? v : 'auto'
  } catch {
    return 'auto'
  }
}

export function setLanguageChoice(choice: Lang | 'auto') {
  try {
    if (choice === 'auto') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, choice)
  } catch {
    // Storage blocked: apply in memory for the current session.
  }
  listeners.forEach((f) => f())
  // Passing `undefined` re-triggers browser locale detection.
  void i18n.changeLanguage(choice === 'auto' ? undefined : choice)
}

/** Returns `'auto'` or the explicit locale selected in display settings. */
export function useLanguageChoice() {
  return useSyncExternalStore((cb) => {
    listeners.add(cb)
    return () => listeners.delete(cb)
  }, readChoice)
}

/** Active resolved language code for `Intl` formatters outside React components. */
export const currentLanguage = () => i18n.resolvedLanguage ?? i18n.language ?? 'en'

export default i18n
