import { useEffect, useId, useRef, type ErrorInfo, type ReactNode } from 'react'
import { ErrorBoundary, type FallbackProps } from 'react-error-boundary'
import { useTranslation } from 'react-i18next'

export type CrashArea = 'app' | 'board' | 'drawer'

function CrashFallback({ area, open = true, resetErrorBoundary, onClose }: FallbackProps & { area: CrashArea; open?: boolean; onClose?: () => void }) {
  const { t } = useTranslation()
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (area !== 'drawer' || !open) return
    dialogRef.current?.focus({ preventScroll: true })
    if (!onClose) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [area, open, onClose])

  if (area === 'drawer' && !open) return null

  const Heading = area === 'app' ? 'h1' : 'h2'
  const panel = (
    <section className="panel error-panel" role={area === 'drawer' ? undefined : 'alert'}>
      <Heading id={titleId}>{t(`crash.${area}`)}</Heading>
      <p className="dim">{t(area === 'app' ? 'crash.hint' : 'crash.sectionHint')}</p>
      <div className="error-actions">
        <button type="button" className="tool-btn is-primary" onClick={() => resetErrorBoundary()}>
          {t('common.retry')}
        </button>
        <button type="button" className="tool-btn" onClick={() => window.location.reload()}>
          {t('common.reload')}
        </button>
        {area === 'drawer' && onClose && (
          <button type="button" className="tool-btn" onClick={onClose}>
            {t('detail.back')}
          </button>
        )}
      </div>
    </section>
  )

  if (area === 'app') return <main className="page crash-page">{panel}</main>
  if (area === 'drawer') {
    return (
      <>
        <div className="drawer-overlay" onClick={onClose} />
        <div ref={dialogRef} className="drawer" role="alertdialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
          <div className="crash-drawer-body">{panel}</div>
        </div>
      </>
    )
  }
  return panel
}

/**
 * Isolates render errors to one region so a failure in the board or the node drawer keeps the rest
 * of the page usable, and acts as the last-resort boundary around the whole app.
 */
export function CrashBoundary({ area, open, resetKeys, onClose, children }: { area: CrashArea; open?: boolean; resetKeys?: unknown[]; onClose?: () => void; children: ReactNode }) {
  const onError = (error: unknown, info: ErrorInfo) => {
    console.error(`[${area}] render error:`, error, info.componentStack)
  }
  return (
    <ErrorBoundary resetKeys={resetKeys} onError={onError} fallbackRender={(props) => <CrashFallback {...props} area={area} open={open} onClose={onClose} />}>
      {children}
    </ErrorBoundary>
  )
}
