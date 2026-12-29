// Launched only by smoke-windows-bundle.mjs with an isolated profile and fixture session.
// Chromium emulates Windows scaling in CSS pixels; this does not change host display settings.
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')

const origin = 'http://127.0.0.1:34118'
const sessionToken = process.env.CERT_LAYOUT_SESSION
delete process.env.CERT_LAYOUT_SESSION

const pages = [
  { path: '/', action: '生成数据报告', sample: '陈思远', table: '.duty-table' },
  { path: '/alerts', action: '导出数据', sample: '陈思远', table: '.duty-table' },
  { path: '/personnel', action: '添加人员', sample: '陈思远' },
  { path: '/safety-inspections', params: '?year=2026', action: '新增检查记录', sample: '桥梁工程' },
  { path: '/legal-cases', params: '?year=2026&category=应诉', action: '新增案件', sample: '苏建' },
]
const windows = [
  { width: 1366, height: 860, scale: 1 },
  { width: 900, height: 680, scale: 1 },
  { width: 1093, height: 688, scale: 1.25 },
  { width: 911, height: 573, scale: 1.5 },
]

// Runs in the renderer. Wait for live rows and role-dependent buttons, not skeletons.
async function inspect(page, interact) {
  async function until(test, detail) {
    const deadline = performance.now() + 12000
    while (!test()) {
      if (performance.now() >= deadline) throw new Error(page.path + ': ' + detail)
      await new Promise(resolve => setTimeout(resolve, 60))
    }
  }
  function reachable(node) {
    if (!node || node.disabled) return false
    const r = node.getBoundingClientRect()
    return r.width > 0 && r.height > 0 && r.left >= -1 && r.right <= innerWidth + 1 &&
      r.top >= -1 && r.bottom <= innerHeight + 1 &&
      node.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
  }
  const main = () => document.querySelector('#main-content')
  const table = () => Array.from(main()?.querySelectorAll(page.table || 'table') || [])
    .find(node => node.textContent.includes(page.sample))
  const action = () => Array.from(main()?.querySelectorAll('button') || [])
    .find(node => node.textContent.trim() === page.action && node.getClientRects().length)
  await until(() => location.pathname === page.path && table() && action(), 'missing fixture rows or primary action')
  await document.fonts.ready
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  const nav = document.querySelector('#workspace-sidebar a[aria-current="page"]')
  nav?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  const button = action()
  const rows = [...table().querySelectorAll('tbody tr:not(.group-row)')].map(row => row.getBoundingClientRect())
  const issues = []
  const pageOverflow = Math.max(document.documentElement.scrollWidth - innerWidth, main().scrollWidth - main().clientWidth)
  if (pageOverflow > 2) issues.push('workspace horizontal overflow')
  if (!reachable(nav) || nav.pathname !== page.path) issues.push('active navigation missing or obscured')
  if (!reachable(button) || button.scrollWidth > button.clientWidth + 2) issues.push('primary action missing or clipped')
  const heading = main().querySelector('h1')
  if (!heading || heading.scrollWidth > heading.clientWidth + 2) issues.push('missing or clipped page title')
  if (!rows.length || !rows[0].height) issues.push('no rendered data rows')
  const result = {
    path: page.path, width: innerWidth, height: innerHeight, scale: devicePixelRatio,
    pageOverflow, action: page.action, actionHeight: button.offsetHeight,
    firstRowHeight: Math.round(rows[0]?.height || 0),
    visibleRows: rows.filter(r => r.top >= 0 && r.bottom <= innerHeight && r.height > 0).length,
    issues,
  }
  if (!result.visibleRows) issues.push('no complete data row above the fold')
  if (interact && !issues.length) {
    if (page.path === '/') {
      const annual = document.querySelector('.year-summary select')
      annual.value = '2026'
      annual.dispatchEvent(new Event('change', { bubbles: true }))
      await until(() => document.querySelector('.year-summary a[href="/safety-inspections?year=2026"]') &&
        [...document.querySelectorAll('.case-comparison a')].some(link =>
          new URL(link.href).searchParams.get('category') === '应诉' &&
          new URL(link.href).searchParams.get('year') === '2026'), 'incorrect annual ledger links')
      result.annual = true
      const soon = [...main().querySelectorAll('.duty-status [aria-pressed]')].find(b => /30\s*天内/.test(b.textContent))
      if (!soon) throw new Error('Missing 30-day queue filter')
      soon.click()
      await until(() => soon.getAttribute('aria-pressed') === 'true' &&
        table()?.textContent.includes('陈思远') && !table().textContent.includes('林嘉宁') &&
        !table().textContent.includes('周子恒'), 'queue filter returned incorrect records')
      result.filter = '30 days'
    }
    if (page.path === '/alerts') {
      const search = document.querySelector('.queue-search input')
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setValue.call(search, '陈思远')
      search.dispatchEvent(new Event('input', { bubbles: true }))
      await until(() => table()?.querySelectorAll('tbody tr').length === 1, 'alert search failed')
      result.search = true
      return result
    }
    if (page.params) {
      if (document.querySelector('.business-filters select')?.value !== '2026') issues.push('year not selected')
      if (page.path === '/legal-cases' && !document.querySelector('.business-categories [aria-pressed=true]')?.textContent.includes('应诉'))
        issues.push('category not selected')
      if (table().querySelectorAll('tbody tr').length !== 1) issues.push('undated rows leaked into selected year')
    }
    button.click()
    await until(() => document.querySelector('[role="dialog"]'), 'primary action did not open a dialog')
    const dialog = document.querySelector('[role="dialog"]')
    if (dialog.scrollWidth > dialog.clientWidth + 2) issues.push('dialog horizontal overflow')
    result.dialogOpened = true
  }
  return result
}

async function checkWorkspace() {
  assert.ok(sessionToken && process.env.CHECK_WORKSPACE_LAYOUT === '1', 'Use the isolated Windows smoke test')
  const win = new BrowserWindow({
    show: false, width: 1366, height: 860, useContentSize: true,
    webPreferences: { backgroundThrottling: false, contextIsolation: true, nodeIntegration: false, partition: 'layout-test' },
  })
  const contents = win.webContents
  await contents.session.cookies.set({ url: origin, name: 'cert-session', value: sessionToken, httpOnly: true })
  await contents.session.cookies.set({ url: origin, name: 'cert-account', value: 'smoke' })
  await win.loadURL(origin + '/login')
  await contents.executeJavaScript("sessionStorage.setItem('cert-reminder-shown', '1')")
  contents.debugger.attach('1.3')
  for (const page of pages) {
    for (const [i, viewport] of windows.entries()) {
      const { width, height, scale } = viewport
      await contents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
        width, height, deviceScaleFactor: scale, mobile: false,
      })
      if (i === 0) await win.loadURL(origin + page.path + (page.params || ''))
      const result = await contents.executeJavaScript(`(${inspect})(${JSON.stringify(page)}, ${i === windows.length - 1})`)
      console.log('WINDOWS_LAYOUT ' + JSON.stringify(result))
      assert.equal(result.width, width)
      assert.equal(result.height, height)
      assert.ok(Math.abs(result.scale - scale) < 0.01, 'Unexpected device pixel ratio')
      assert.deepEqual(result.issues, [])
    }
  }
  contents.debugger.detach()
  win.destroy()
}

app.whenReady().then(checkWorkspace).then(() => app.exit(0)).catch(error => {
  console.error(error)
  app.exit(1)
})
