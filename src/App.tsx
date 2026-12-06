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
  // Wait for the first /api/public response (or its first failure, so a broken endpoint never
  // blocks the page) before showing rows or opening the drawer, so the site's default color
  // convention and grouping never flash with built-in defaults first.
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
  // While a node's drawer is open the page behind it holds still: the board, the index strip and
  // the ticker keep what they showed, and only the drawer's own data keeps refreshing.
  const detailMatch = useMatch('/instance/:uuid')
  const detailUuid = detailMatch?.params.uuid
  const detailOpen = !!detailUuid
  const navigate = useNavigate()
  const location = useLocation()
  const closeDetail = useCallback(() => {
    if ((location.state as { fromBoard?: boolean } | null)?.fromBoard) navigate(-1)
    else navigate({ pathname: '/', search: location.search }, { replace: true })
  }, [location.state, location.search, navigate])
  // Mount the lazy drawer only after a node route has matched, then keep it mounted so its close
  // animation still runs. Prefetch its chunk when idle after the board renders so opening is instant.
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

  // Hidden nodes only reach a logged-in session. The admin can leave them out for a while (say, for
  // a screenshot to share) without changing anything in Komari; a reload brings them back.
  const [showHidden, setShowHidden] = useState(true)
  const toggleHidden = useCallback(() => setShowHidden((v) => !v), [])
  // Hide stale pre-logout nodes on the denial frame too, before useNodes drops them from cache;
  // remember the denial until a request succeeds so a later 502 keeps the drawer out of "loading".
  const [nodesDenied, setNodesDenied] = useState(false)
  if (isAuthDenied(nodes.error) && !nodesDenied) setNodesDenied(true)
  if (nodes.isSuccess && nodesDenied) setNodesDenied(false)
  const nodeList = isAuthDenied(nodes.error) ? undefined : nodes.data
  // Gated on the login too: after logging out in another tab, the node list may still hold hidden
  // nodes until its next refresh.
  const hiddenCount = useMemo(() => (admin ? (nodeList ?? []).filter((n) => n.hidden).length : 0), [nodeList, admin])
  const shownNodes = useMemo(() => (admin && showHidden ? nodeList : nodeList?.filter((n) => !n.hidden)), [nodeList, admin, showHidden])
  // Wait for the first live status before building rows so nodes never flash as all offline before
  // it arrives. A later refetch failure keeps the last data, so this stays true.
  const statusKnown = status.data !== undefined
  const rows = useMemo(() => (statusKnown && pubReady ? buildRows(shownNodes, status.data, lang) : []), [statusKnown, pubReady, shownNodes, status.data, lang])
  // If the node list beats getMe on an admin's first load and already carries hidden nodes, wait
  // for getMe so sparklines and traffic fire once with the full list instead of twice.
  const waitMe = me.isPending && !!nodeList?.some((n) => n.hidden)
  const uuids = useMemo(() => (shownNodes ?? []).map((n) => n.uuid), [shownNodes])
  // Only the board draws the 1h trails: no requests for them while it is covered.
  const sparks = useSparklines(uuids, settings.showSparkline && !detailOpen && !waitMe)

  // This month's and all-time traffic, from the per-report deltas Komari keeps.
  const hasTraffic = !!defs.data?.some((d) => d.name === 'traffic.up')
  const trafficQuery = useTraffic(shownNodes, hasTraffic && !waitMe, now)
  const traffic = trafficQuery.data

  // Declared after the query hooks above so their effects have already switched query keys and
  // `enabled` flags before logout cleanup cancels/invalidates them.
  useSessionSync(session)

  // Grouping, tab, search and sort are applied once here: the board renders this view and the
  // drawer's [ / ] steps through the same on-screen order.
  const [query, setBoard] = useBoardQuery()
  const liveView = useMemo(() => boardView(rows, settings.groupBy, query, traffic, t), [rows, settings.groupBy, query, traffic, t])
  const onQuick = useCallback((quick: Quick) => setBoard({ quick }), [setBoard])
  const [holdOrder, setHoldOrder] = useState(false)
  const view = useHeldOrder(liveView, query, holdOrder)
  // A drawer opened from a link holds the board once it has filled in: nodes, their first status,
  // and the traffic sums. Re-taking snapshots when `admin` changes ensures a frozen board, index
  // strip or ticker taken while logged in never keeps showing hidden nodes after a downgrade.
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

  // "/" focuses search from anywhere outside inputs.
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
  // On a query with no data, react-query v5 resets `status` to pending during each retry; keying
  // off `errorUpdateCount` keeps the error panel steady instead of flapping back to skeletons on
  // every automatic retry of `useLatestStatus`.
  const statusFailed = !statusKnown && status.errorUpdateCount > 0
  const loading = !pubReady || nodes.isLoading || (!statusKnown && !statusFailed)
  const loadError = nodes.isError ? nodes : statusFailed ? status : null
  const loadErrorObj = nodes.isError ? nodes.error : (status.error ?? status.failureReason)
  const versionNotice = useCallback((version: string) => t('app.komariTooOld', { version }), [t])
  const loadCopy = describeLoadError(loadErrorObj, versionNotice)

  const denied = nodesDenied || isAuthDenied(nodes.error)
  const detailReady = (pubReady && nodeList !== undefined && statusKnown) || denied
  // Same errorUpdateCount guard as statusFailed above so retries keep the drawer out of "loading".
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
        {/* Skip the banner only when the full-page error panel itself is already displaying the -32601 notice. */}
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
        {/* Phones have no room in the status bar for the credit Komari requires. */}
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
