import { AlertTriangle, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { dismissKomariNotice, MIN_KOMARI_VERSION, useKomariCompat } from '../lib/rpc'

/**
 * Non-blocking site-wide notice shown whenever any RPC call fails with JSON-RPC -32601
 * (Method not found), telling the admin the minimum Komari version and listing missing methods.
 */
export function KomariVersionNotice() {
  const { t } = useTranslation()
  const tooOld = useKomariCompat((s) => s.tooOld)
  const dismissed = useKomariCompat((s) => s.dismissed)
  const missingMethods = useKomariCompat((s) => s.missingMethods)

  if (!tooOld || dismissed) return null

  return (
    <div className="compat-notice" role="alert">
      <AlertTriangle className="compat-notice-icon" size={15} strokeWidth={2} aria-hidden="true" />
      <div className="compat-notice-body">
        <span className="compat-notice-msg">{t('app.komariTooOld', { version: MIN_KOMARI_VERSION })}</span>
        {missingMethods.length > 0 && (
          <span className="compat-notice-detail num">{t('app.missingMethods', { methods: missingMethods.join(', ') })}</span>
        )}
      </div>
      <button type="button" className="compat-notice-close" onClick={dismissKomariNotice} aria-label={t('common.close')}>
        <X size={14} strokeWidth={2} aria-hidden="true" />
      </button>
    </div>
  )
}
