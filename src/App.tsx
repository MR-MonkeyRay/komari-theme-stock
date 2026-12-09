import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useMatch, useNavigate } from 'react-router'
import { sessionState, useExpiryLeadDays, useLatestStatus, useMe, useMetricDefinitions, useNodes, usePublicSettings, useSessionSync, useSparklines, useTraffic, type TrafficSum } from './lib/api'
import { useAppearance } from './lib/appearance'
import { isPlainShortcut } from './lib/keys'
import { buildRows, connState, useHeld, useNow } from './lib/model'
import { describeLoadError, isAuthDenied, isMethodNotFound } from './lib/rpc'
import { readSiteSettings, resolvePrefs, usePrefs, type ThemeSettings } from './lib/settings'
import { IndexStrip, StatusBar, TopBar } from './components/Chrome'
import { bulletins, summarize } from './lib/market'
import { boardView, useBoardQuery, useHeldOrder, type Quick } from './lib/board'
import { CrashBoundary } from './components/CrashBoundary'
import { KomariVersionNotice } from './components/KomariVersionNotice'
import { QuoteBoard, type BoardExtras } from './components/QuoteBoard'
import type { DetailLoadError } from './components/detail/NodeDetail'

const loadNodeDetail = () => import('./components/detail/NodeDetail')
const NodeDetail = lazy(() => loadNodeDetail().then((m) => ({ default: m.NodeDetail })))

export default function App() {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const [appearance, setAppearance] = useAppearance()
  const pub = usePublicSettings()
  // Wait for `/api/public` (or its first failure so a broken endpoint never blocks rendering)
  // before rendering rows or the drawer, avoiding a flash of built-in defaults over site settings.
  const pubReady = !pub.isPending || pub.failureCount > 0
  const site = useMemo(() => readSiteSettings(pub.data), [pub.data])
  const overrides = usePrefs((s) => s.overrides)
  const settings: ThemeSettings = useMemo(() => ({ ...site, ...resolvePrefs(overrides, site) }), [site, overrides])
  const nodes = useNodes()
  const status = useLatestStatus(settings.refreshSeconds)
  const defs = useMetricDefinitions()
  const now = useNow(1000)
  const me = useMe()
  const session = sessionState(me)
  const admin = session === 'admin'
  const leadDays = useExpiryLeadDays(admin)
  const searchRef = useRef<HTMLInputElement>(null)
  // Freeze the background board, index strip, and alert ticker while a node drawer is open so only
  // the active drawer's queries continue updating the DOM.
  const detailMatch = useMatch('/instance/:uuid')
  const detailUuid = detailMatch?.params.uuid
  const detailOpen = !!detailUuid
  const navigate = useNavigate()
  const location = useLocation()
  const closeDetail = useCallback(() => {
    if ((location.state as { fromBoard?: boolean } | null)?.fromBoard) navigate(-1)
    else navigate({ pathname: '/', search: location.search }, { replace: true })
  }, [location.state, location.search, navigate])
  // Mount the lazy drawer on first `/instance/:uuid` match and keep it mounted for exit animations;
  // prefetch its chunk during idle time so opening a row feels instant.
  const [detailMounted, setDetailMounted] = useState(detailOpen)
  if (detailOpen && !detailMounted) setDetailMounted(true)
  useEffect(() => {
    if (detailMounted) return
    const prefetch = () => {
      void loadNodeDetail().catch(() => {})
    }
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(prefetch, { timeout: 1500 })
      return () => window.cancelIdleCallback(id)
    }
    const id = window.setTimeout(prefetch, 1000)
    return () => window.clearTimeout(id)
  }, [detailMounted])

  useLayoutEffect(() => {
    document.documentElement.dataset.convention = settings.redUp ? 'red-up' : 'green-up'
  }, [settings.redUp])

  // Signed-in admins can temporarily hide hidden nodes on the board (for example, before taking a
  // screenshot) without altering Komari settings; reloading restores them.
  const [showHidden, setShowHidden] = useState(true)
  const toggleHidden = useCallback(() => setShowHidden((v) => !v), [])
  // Suppress cached pre-logout nodes immediately on an auth denial frame, and retain the denied flag
  // until a subsequent fetch succeeds so later transient 502s do not revert the drawer to "loading".
  const [nodesDenied, setNodesDenied] = useState(false)
  if (isAuthDenied(nodes.error) && !nodesDenied) setNodesDenied(true)
  if (nodes.isSuccess && nodesDenied) setNodesDenied(false)
  const nodeList = isAuthDenied(nodes.error) ? undefined : nodes.data
  // Gate hidden nodes on `admin` as well so a cross-tab logout hides them before `nodes` refetches.
  const hiddenCount = useMemo(() => (admin ? (nodeList ?? []).filter((n) => n.hidden).length : 0), [nodeList, admin])
  const shownNodes = useMemo(() => (admin && showHidden ? nodeList : nodeList?.filter((n) => !n.hidden)), [nodeList, admin, showHidden])
  // Wait for the initial status snapshot before building rows so online nodes never flash as offline.
  const statusKnown = status.data !== undefined
  const rows = useMemo(() => (statusKnown && pubReady ? buildRows(shownNodes, status.data, lang) : []), [statusKnown, pubReady, shownNodes, status.data, lang])
  // If `nodes` resolves with hidden nodes before `getMe` finishes on initial admin load, wait for
  // `getMe` so sparkline and traffic queries fire once with the full UUID list instead of twice.
  const waitMe = me.isPending && !!nodeList?.some((n) => n.hidden)
  const uuids = useMemo(() => (shownNodes ?? []).map((n) => n.uuid), [shownNodes])
  // Pause 1h sparkline polling while the detail drawer covers the board.
  const sparks = useSparklines(uuids, settings.showSparkline && !detailOpen && !waitMe)

  const hasTraffic = !!defs.data?.some((d) => d.name === 'traffic.up')
  const trafficQuery = useTraffic(shownNodes, hasTraffic && !waitMe, now)
  const traffic = trafficQuery.data

  // Run after query hooks above so their keys and `enabled` flags update before logout cache cleanup.
  useSessionSync(session)

  // Compute grouped/filtered/sorted rows once so both the board and drawer `[` / `]` paging share it.
  const [query, setBoard] = useBoardQuery()
  const liveView = useMemo(() => boardView(rows, settings.groupBy, query, traffic, t), [rows, settings.groupBy, query, traffic, t])
  const onQuick = useCallback((quick: Quick) => setBoard({ quick }), [setBoard])
  const [holdOrder, setHoldOrder] = useState(false)
  const view = useHeldOrder(liveView, query, holdOrder)
  // On direct `/instance/:uuid` links, freeze background views only after initial board data settles.
  // Keying `useHeld` on `admin` refreshes frozen snapshots on logout so hidden nodes never linger.
  const holdBoard = detailOpen && !waitMe && rows.length > 0 && status.isSuccess && defs.isSuccess && trafficQuery.settled
  const shownView = useHeld(view, holdBoard, admin)
  const boardRows = useHeld(rows, holdBoard, admin)

  const minute = useNow(60_000)
  const sparksState = sparks.data !== undefined ? 'ready' : sparks.isError ? 'error' : 'loading'
  const liveExtras: BoardExtras = useMemo(() => ({ sparks: sparks.data, sparksState, traffic, minute }), [sparks.data, sparksState, traffic, minute])
  const extras = useHeld(liveExtras, holdBoard, admin)

  const liveMarket = useMemo(() => {
    const months = rows.map((r) => traffic?.month.get(r.node.uuid)).filter((v): v is TrafficSum => !!v)
    const sum = months.length ? { up: months.reduce((a, v) => a + v.up, 0), down: months.reduce((a, v) => a + v.down, 0), since: months.find((v) => v.since !== null)?.since ?? null } : null
    return summarize(rows, sum)
  }, [rows, traffic])
  const market = useHeld(liveMarket, holdBoard, admin)
  const news = useHeld(bulletins(rows, leadDays !== null ? { now, leadDays } : null), holdBoard, admin)

  // Focus the board search input on plain `/` outside editable controls and open overlays.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || !isPlainShortcut(e)) return
      if (document.querySelector('.drawer, .settings-panel, .sort-menu')) return
      e.preventDefault()
      searchRef.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const conn = connState(status, settings.refreshSeconds, now)
  const retrying = conn === 'down' && status.isFetching
  const refetchStatus = status.refetch
  const retry = useCallback(() => void refetchStatus(), [refetchStatus])
  const siteName = pub.data?.sitename || 'Komari'
  const base = import.meta.env.BASE_URL
  const loginHref = `${base}admin/login?redirect=${encodeURIComponent(base)}`
  // Key off `errorUpdateCount` so automatic background retries on an empty cache do not flap back to skeletons.
  const statusFailed = !statusKnown && status.errorUpdateCount > 0
  const loading = !pubReady || nodes.isLoading || (!statusKnown && !statusFailed)
  const loadError = nodes.isError ? nodes : statusFailed ? status : null
  const loadErrorObj = nodes.isError ? nodes.error : (status.error ?? status.failureReason)
  const versionNotice = useCallback((version: string) => t('app.komariTooOld', { version }), [t])
  const loadCopy = describeLoadError(loadErrorObj, versionNotice)

  const denied = nodesDenied || isAuthDenied(nodes.error)
  const detailReady = (pubReady && nodeList !== undefined && statusKnown) || denied
  const nodesFailed = nodeList === undefined && !denied && nodes.errorUpdateCount > 0
  const statusDetailFailed = statusFailed && !isAuthDenied(status.error)
  const refetchNodes = nodes.refetch
  const retryDetail = useCallback(() => {
    if (nodesFailed) void refetchNodes()
    if (statusDetailFailed) void refetchStatus()
  }, [nodesFailed, statusDetailFailed, refetchNodes, refetchStatus])
  const detailErrorObj = nodesFailed ? (nodes.error ?? nodes.failureReason) : (status.error ?? status.failureReason)
  const detailError: DetailLoadError | null = useMemo(() => {
    if (detailReady || (!nodesFailed && !statusDetailFailed)) return null
    const copy = describeLoadError(detailErrorObj, versionNotice)
    return {
      message: copy.detail ? `${copy.message} (${copy.detail})` : copy.message,
      retrying: (nodesFailed && nodes.isFetching) || (statusDetailFailed && status.isFetching),
      onRetry: retryDetail,
    }
  }, [detailReady, nodesFailed, statusDetailFailed, detailErrorObj, versionNotice, nodes.isFetching, status.isFetching, retryDetail])

  return (
    <>
      <TopBar siteName={siteName} conn={conn} retrying={retrying} updatedAt={status.dataUpdatedAt} onRetry={retry} refreshSeconds={settings.refreshSeconds} me={admin ? me.data : undefined} mePending={me.isPending} appearance={appearance} onAppearance={setAppearance} />
      <IndexStrip m={market} loading={loading} quick={query.quick} onQuick={onQuick} />
      <main className="page">
        {/* Omit the top banner only when the full-page error panel is already rendering the -32601 version notice. */}
        {!(loadError && isMethodNotFound(loadErrorObj)) && <KomariVersionNotice />}
        {loadError ? (
          <section className="panel error-panel">
            <h1>{t('app.loadFailed')}</h1>
            <p className="dim">{loadCopy.message || t('app.loadFailedHint')}</p>
            {loadCopy.detail && (
              <p className="dim">
                <small>{loadCopy.detail}</small>
              </p>
            )}
            <div className="error-actions">
              <button type="button" className="tool-btn" onClick={() => void loadError.refetch()} disabled={loadError.isFetching}>
                {loadError.isFetching ? t('common.retrying') : t('common.retry')}
              </button>
              {pub.data?.private_site && !admin && (
                <a className="tool-btn is-primary" href={loginHref}>
                  {t('app.loginToView')}
                </a>
              )}
            </div>
          </section>
        ) : (
          <CrashBoundary area="board">
            <QuoteBoard rows={boardRows} view={shownView} paused={holdBoard} onHold={setHoldOrder} hiddenCount={hiddenCount} showHidden={showHidden} onToggleHidden={toggleHidden} settings={settings} x={extras} loading={loading} searchRef={searchRef} />
          </CrashBoundary>
        )}
        {/* Rendered on phone viewports where the compact status bar omits the required Komari attribution link. */}
        <p className="page-credit">
          <a href="https://github.com/komari-monitor/komari" target="_blank" rel="noreferrer">
            Powered by Komari Monitor.
          </a>
        </p>
      </main>
      <StatusBar conn={conn} retrying={retrying} onRetry={retry} items={news} now={now} covered={detailOpen} statusKnown={statusKnown} />
      {detailMounted && (
        <CrashBoundary area="drawer" open={detailOpen} resetKeys={[detailUuid]} onClose={closeDetail}>
          <Suspense fallback={null}>
            <NodeDetail rows={rows} order={view.order} settings={settings} traffic={traffic} now={minute} ready={detailReady} loadError={detailError} />
          </Suspense>
        </CrashBoundary>
      )}
    </>
  )
}
