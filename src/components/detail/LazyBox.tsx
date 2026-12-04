import { Suspense, type ReactNode } from 'react'
import { ErrorBoundary } from 'react-error-boundary'
import { useTranslation } from 'react-i18next'

/**
 * Wraps a lazy chart or map so a failed chunk load (for instance after a theme update replaces the
 * hashed asset names) stays inside its box instead of unmounting the page.
 */
export function LazyBox({ kind, children }: { kind: 'chart' | 'map'; children: ReactNode }) {
  const { t } = useTranslation()
  const box = kind === 'chart' ? 'kline' : 'world-map'
  const loading =
    kind === 'chart' ? (
      <div className="kline" aria-busy="true">
        <div className="kline-skeleton skeleton" aria-hidden="true" />
      </div>
    ) : (
      <div className="world-map skeleton" aria-busy="true" />
    )
  return (
    <ErrorBoundary
      fallback={
        <div className={`${box} chunk-error`} role="alert">
          <span className="dim">{t('detail.loadFailed')}</span>
          <button type="button" className="tool-btn" onClick={() => window.location.reload()}>
            {t('common.reload')}
          </button>
        </div>
      }
    >
      <Suspense fallback={loading}>{children}</Suspense>
    </ErrorBoundary>
  )
}
