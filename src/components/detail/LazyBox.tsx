import { Suspense, type ReactNode } from 'react'
import { ErrorBoundary } from 'react-error-boundary'
import { useTranslation } from 'react-i18next'

/**
 * Isolates lazy-loaded chart and world-map chunks so dynamic import failures (such as stale asset
 * hashes after an in-place theme upgrade) render a local reload prompt instead of crashing the drawer.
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
