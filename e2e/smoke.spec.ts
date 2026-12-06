import { expect, test, type Page } from '@playwright/test'

function trackErrors(page: Page) {
  const consoleErrors: string[] = []
  const pageErrors: string[] = []
  const failedRequests: string[] = []
  const httpErrors: string[] = []

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text())
  })
  page.on('pageerror', (err) => {
    pageErrors.push(err.message)
  })
  page.on('requestfailed', (req) => {
    failedRequests.push(`${req.method()} ${req.url()} (${req.failure()?.errorText ?? 'failed'})`)
  })
  page.on('response', (res) => {
    if (res.status() >= 400) httpErrors.push(`${res.status()} ${res.url()}`)
  })

  return {
    assertNone() {
      expect(consoleErrors, 'console errors').toEqual([])
      expect(pageErrors, 'page errors').toEqual([])
      expect(failedRequests, 'failed requests').toEqual([])
      expect(httpErrors, 'HTTP >= 400 responses').toEqual([])
    },
  }
}

test('board renders the mock fixture rows without console errors or failed requests', async ({ page }) => {
  const errors = trackErrors(page)
  await page.goto('/')

  await expect(page.getByRole('heading', { name: 'All nodes' })).toBeVisible()
  await expect(page.getByText('23 nodes')).toBeVisible()
  await expect(page.getByRole('button', { name: /view details/i })).toHaveCount(23)
  await expect(page.getByRole('button', { name: /HKG-01.*Online.*view details/i })).toBeVisible()
  await expect(page.getByRole('button', { name: /HKG-04.*Offline.*view details/i })).toBeVisible()

  // Wait until overview metrics and monthly traffic have resolved so initial API calls have completed.
  await expect(page.getByRole('region', { name: 'Overview' })).not.toContainText('—')
  errors.assertNone()
})

test('clicking a node opens its drawer, Esc closes it, and deep linking opens it directly', async ({ page }) => {
  await page.goto('/')

  const row = page.getByRole('button', { name: /HKG-01.*view details/i })
  await expect(row).toBeVisible()
  await row.click()

  await expect(page).toHaveURL(/\/instance\/[0-9a-f-]+$/)
  const instancePath = new URL(page.url()).pathname

  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('heading', { name: 'HKG-01' })).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(page).toHaveURL(/\/$/)

  await page.goto(instancePath)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('heading', { name: 'HKG-01' })).toBeVisible()
})

test('switching language in settings changes visible text and theme toggle changes data-theme', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'All nodes' })).toBeVisible()

  await page.getByRole('button', { name: /Display settings/i }).click()
  await page.getByRole('combobox', { name: 'Language' }).selectOption('zh-CN')

  await expect(page.getByRole('heading', { name: '全部节点' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await page.getByRole('button', { name: '关闭' }).click()

  const themeOf = () => page.evaluate(() => document.documentElement.dataset.theme)
  await expect.poll(themeOf).toBe('dark')

  const themeToggle = page.getByRole('button', { name: /配色：/ })
  await themeToggle.click()
  await expect.poll(themeOf).toBe('light')

  // Cycle past auto (same as light colorScheme) back to dark.
  await themeToggle.click()
  await themeToggle.click()
  await expect.poll(themeOf).toBe('dark')
})

test('short-retention scenario shows partial-traffic markers', async ({ page }) => {
  await page.goto('/__mock/scenario/short-retention')
  await expect(page.getByRole('button', { name: /HKG-01.*view details/i })).toBeVisible()

  // Every fixture node was created weeks ago, so the Total column is always partial under 1-day retention.
  const totalSort = page.getByRole('button', { name: /^Total/ })
  await expect(totalSort).toHaveAccessibleDescription(/Partial: Komari keeps data only from/i)

  await page.getByRole('button', { name: /HKG-01.*view details/i }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText(/since \d+/i).first()).toBeVisible()
})

test('rpc-error scenario shows the load-error panel with a retry button', async ({ page }) => {
  await page.goto('/__mock/scenario/rpc-error')

  // React Query retries transient RPC errors twice before surfacing the error panel.
  await expect(page.getByRole('heading', { name: "Couldn't load nodes" })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('button', { name: /^Retry$/i })).toBeVisible()
})

test('empty scenario renders cleanly without errors', async ({ page }) => {
  const errors = trackErrors(page)
  await page.goto('/__mock/scenario/empty')

  await expect(page.getByText('No public nodes yet')).toBeVisible()
  await expect(page.getByText('0 nodes')).toBeVisible()
  errors.assertNone()
})

test('old-komari scenario shows the version notice on board and drawer, and charts show a failed state with retry', async ({ page }) => {
  await page.goto('/__mock/scenario/old-komari')

  // Board still loads normally while showing the non-blocking version notice.
  await expect(page.getByRole('button', { name: /HKG-01.*view details/i })).toBeVisible()
  const boardNotice = page.locator('main .compat-notice')
  await expect(boardNotice).toBeVisible()
  await expect(boardNotice).toContainText('This theme requires Komari 1.4.3 or newer.')
  await expect(boardNotice).toContainText('public:queryMetrics')

  // Opening a node shows the notice inside the drawer and failed states (never "no samples") on every chart.
  await page.getByRole('button', { name: /HKG-01.*view details/i }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()

  const drawerNotice = dialog.locator('.compat-notice')
  await expect(drawerNotice).toBeVisible()
  await expect(drawerNotice).toContainText('This theme requires Komari 1.4.3 or newer.')
  await expect(drawerNotice).toContainText('public:getPingMetricStats')

  // CPU, ping, memory, disk and load charts each show the failed state with a Retry action.
  const chartErrors = dialog.locator('.chart-error')
  await expect(chartErrors).toHaveCount(5)
  for (let i = 0; i < 5; i++) {
    await expect(chartErrors.nth(i)).toContainText("Couldn't load chart data")
    await expect(chartErrors.nth(i).getByRole('button', { name: /^Retry$/i })).toBeVisible()
  }
  await expect(dialog.locator('.uptime-error')).toContainText("Couldn't load chart data")
  await expect(dialog).not.toContainText('No samples in the selected range')
  await expect(dialog).not.toContainText('No latency samples in the selected range')
})

test('transient chart failure shows retry and recovers when the request succeeds again', async ({ page }) => {
  let failMetrics = true
  await page.route('**/api/rpc2', async (route) => {
    const raw = route.request().postData() ?? ''
    if (failMetrics && raw.includes('public:queryMetrics')) {
      const parsed = JSON.parse(raw) as { id?: number; method?: string } | { id?: number; method?: string }[]
      const errorFor = (id: number | undefined) => ({
        jsonrpc: '2.0',
        id: id ?? null,
        error: { code: -32602, message: 'simulated chart error' },
      })
      const body = Array.isArray(parsed) ? parsed.map((item) => errorFor(item.id)) : errorFor(parsed.id)
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    }
    return route.continue()
  })

  await page.goto('/')
  await page.getByRole('button', { name: /HKG-01.*view details/i }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('.chart-error')).toHaveCount(5)
  // Non-32601 errors must not trigger the older-Komari notice.
  await expect(dialog.locator('.compat-notice')).toHaveCount(0)

  failMetrics = false
  await dialog.locator('.chart-main .chart-error').getByRole('button', { name: /^Retry$/i }).click()
  await expect(dialog.locator('.chart-main .chart-error')).toHaveCount(0)
  await expect(dialog.locator('.chart-mini .chart-error')).toHaveCount(0)
  await expect(dialog.locator('.chart-load .chart-error')).toHaveCount(0)

  await dialog.locator('.chart-ping .chart-error').getByRole('button', { name: /^Retry$/i }).click()
  await expect(dialog.locator('.chart-ping .chart-error')).toHaveCount(0)
})

test.describe('phone viewport', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('renders the board without horizontal overflow', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('button', { name: /HKG-01.*view details/i })).toBeVisible()

    const overflow = await page.evaluate(() => ({
      docScroll: document.documentElement.scrollWidth,
      docClient: document.documentElement.clientWidth,
      bodyScroll: document.body.scrollWidth,
      innerWidth: window.innerWidth,
    }))
    expect(overflow.docScroll).toBeLessThanOrEqual(overflow.docClient)
    expect(overflow.bodyScroll).toBeLessThanOrEqual(overflow.innerWidth)
  })
})
