import 'i18next'
import type zhCN from './locales/zh-CN.json'

// Type-checks translation keys against the canonical source locale (`zh-CN`).
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation'
    resources: { translation: typeof zhCN }
  }
}
