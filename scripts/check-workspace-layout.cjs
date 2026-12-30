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
  { path: '/shared-files', action: '上传文件', sample: '验收资料.docx', table: '[data-share-list]' },
  { path: '/exams', action: '+ 添加报名', sample: '赵亦宁' },
  { path: '/education', action: '查看全年待办 →', sample: '顾昭然' },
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
    const dialog = () => document.querySelector('[role="dialog"]')
    const click = async selector => {
      await until(() => document.querySelector(selector) && !document.querySelector(selector).disabled, 'missing ' + selector)
      document.querySelector(selector).click()
    }
    const closeDialog = async selector => {
      await until(() => dialog()?.querySelector(selector), 'dialog missing ' + selector)
      if (dialog().scrollWidth > dialog().clientWidth + 2) issues.push('overflow in ' + selector)
      await click('[role="dialog"] [aria-label="关闭"]')
      await until(() => !dialog(), 'could not close ' + selector)
    }
    const select = async (selector, value) => {
      await until(() => dialog()?.querySelector(selector), 'missing ' + selector)
      const input = dialog().querySelector(selector)
      input.value = value
      input.dispatchEvent(new Event('change', { bubbles: true }))
    }
    if (page.path === '/shared-files') {
      const input = main().querySelector('[data-share-search]')
      const search = text => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      }
      search('验收资料')
      await until(() => table()?.querySelectorAll('tbody tr').length === 1, 'file search failed')
      await click('[data-share-list] tbody input[type="checkbox"]')
      await until(() => main().querySelector('[data-share-selected]'), 'batch ZIP action missing')
      await click('[data-share-owner]')
      await click('[data-share-history]')
      await until(() => dialog()?.textContent.includes('更新版.docx'), 'file history missing')
      await closeDialog('.share-history .share-version')
      search('')
      await until(() => table()?.querySelectorAll('tbody tr').length === 2, 'file list did not refresh')
      for (const [name, selector, content] of [
        ['验收资料.docx', 'article p', '会议正文样本'],
        ['统计清单.xlsx', '.share-sheet td', '项目进度样本'],
      ]) {
        const link = [...main().querySelectorAll('.share-title button')].find(b => b.textContent === name)
        link.click()
        await until(() => dialog()?.querySelector(selector)?.textContent === content, 'incorrect office preview ' + name)
        await closeDialog(selector)
      }
      result.officePreview = true
      result.fileHistory = true
      return result
    }
    if (page.path === '/personnel') {
      await click('tbody input[data-person-select]')
      await click('.people-selection .btn-primary')
      await select('select', '退休')
      await click('[role="dialog"] .btn-primary')
      await until(() => dialog()?.textContent.includes('确认修改') && dialog()?.querySelector('li strong')?.textContent === '退休',
        'person batch preview missing')
      await closeDialog('li strong')
      result.batchPreview = true
    }
    if (page.path === '/exams') {
      await click('[data-exam-progress]')
      await closeDialog('.exam-stages')
      await click('[data-exam-stats]')
      await click('[aria-label="统计维度"] button:last-child')
      await until(() => dialog()?.querySelector('th')?.textContent === '负责人', 'exam dimension not changed')
      await closeDialog('[aria-label="考试通过率明细"]')
      await click('[data-exam-results]')
      await select('[aria-label="待考报名名单"] tbody select', '已通过')
      await click('.exam-action-row .btn-primary')
      await closeDialog('[aria-label="成绩确认清单"]')
      result.gradePreview = true
    }
    if (page.path === '/education') {
      if (main().querySelector('[data-education-rate]')?.textContent !== '0.0%') issues.push('wrong completion rate')
      button.click()
      await until(() => new URLSearchParams(location.search).get('task') === 'pending' &&
        table()?.textContent.includes('顾昭然'), 'annual education list missing')
      result.annual = true
      return result
    }
    if (page.path === '/safety-inspections') {
      await click('[data-project-history]')
      await closeDialog('.inspection-history [data-inspection]')
      result.history = true
    }
    if (page.path === '/legal-cases') {
      await click('[data-case-calendar]')
      await closeDialog('.case-calendar')
      await click('[data-case-money]')
      await until(() => dialog()?.querySelector('.case-money tbody td')?.textContent === '1', 'expected one case after filter')
      await closeDialog('.case-money')
      result.hearingCalendar = true
    }
    if (page.params) {
      if (document.querySelector('.business-filters select')?.value !== '2026') issues.push('year not selected')
      if (page.path === '/legal-cases' && !document.querySelector('.business-categories [aria-pressed=true]')?.textContent.includes('应诉'))
        issues.push('category not selected')
      if (table().querySelectorAll('tbody tr').length !== 1) issues.push('undated rows leaked into selected year')
    }
    button.click()
    await until(() => document.querySelector('[role="dialog"]'), 'primary action did not open a dialog')
    if (dialog().scrollWidth > dialog().clientWidth + 2) issues.push('dialog horizontal overflow')
    result.dialogOpened = true
  }
  return result
}

// Check the task entry points on the smallest viewport after the sizing checks.
async function inspectTasks() {
  async function until(test, detail) {
    const deadline = performance.now() + 10000
    while (!test()) {
      if (performance.now() >= deadline) throw new Error('Task centre: ' + detail)
      await new Promise(resolve => setTimeout(resolve, 60))
    }
  }
  const summary = await (await fetch('/api/work-items')).json()
  const { today, educationYear } = summary
  const expected = {
    alerts: ['/alerts', {}],
    reply: ['/safety-inspections', { task: 'reply' }],
    hearing: ['/legal-cases', { task: 'hearing', today }],
    open: ['/legal-cases', { task: 'open' }],
    exam: ['/exams', { filter: '已通过' }],
    education: ['/education', { year: String(educationYear), task: 'pending' }],
    transfer: ['/transfers', { task: 'pending' }],
  }
  const checkLinks = list => {
    for (const [key, [path, params]] of Object.entries(expected)) {
      const link = list.querySelector(`a[data-task="${key}"]`)
      if (!link || !link.getClientRects().length || link.pathname !== path) throw new Error('Missing task link: ' + key)
      const query = new URL(link.href).searchParams
      for (const [name, value] of Object.entries(params)) {
        if (query.get(name) !== value) throw new Error('Incorrect task filter: ' + key + '/' + name)
      }
    }
  }
  const bell = () => document.querySelector('button[data-work-bell]')
  const dialog = () => document.querySelector('[role="dialog"]')
  const home = () => document.querySelector('#main-content [data-work-list]')
  await until(() => home()?.querySelector('a[data-task="reply"]') && bell() && !bell().disabled, 'missing task summary')
  checkLinks(home())
  const r = bell().getBoundingClientRect()
  if (r.left < 0 || r.right > innerWidth + 1 || !bell().contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)))
    throw new Error('Toolbar notification button is obscured')
  const open = async () => {
    bell().click()
    await until(() => dialog()?.querySelector('[data-work-list] a[data-task="reply"]'), 'notification dialog did not open')
    if (dialog().scrollWidth > dialog().clientWidth + 2) throw new Error('Notification dialog overflows')
    checkLinks(dialog().querySelector('[data-work-list]'))
  }
  await open()
  await until(() => dialog()?.contains(document.activeElement), 'dialog did not receive keyboard focus')
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await until(() => !dialog(), 'Escape did not close notification dialog')
  await open()
  dialog().querySelector('a[data-task="reply"]').click()
  await until(() => {
    const rows = document.querySelectorAll('#main-content .record-table tbody tr')
    return !dialog() && location.pathname === '/safety-inspections' && new URLSearchParams(location.search).get('task') === 'reply' &&
      rows.length === 1 && rows[0].textContent.includes('Imported safety')
  }, 'expected only the inspection awaiting a reply')
  await until(() => document.querySelector('[data-inspection="回复超期"]') &&
    document.querySelector('[data-inspection-archive]:enabled'), 'deadline classification or archive missing')
  // Exercise actual navigation, including two task filters on the same legal ledger.
  for (const [key, sample, count] of [
    ['hearing', '临期开庭测试', summary.hearings],
    ['open', 'Imported legal', summary.openCases],
    ['exam', '赵亦宁', summary.passedExams],
    ['education', '顾昭然', summary.education],
    ['transfer', '刘启航', summary.transfers],
    ['alerts', '陈思远', summary.expired + summary.urgent + summary.warning],
  ]) {
    await open()
    const link = dialog().querySelector('[data-task="' + key + '"]')
    if (Number(link.querySelector('b').textContent) !== count) throw new Error('Incorrect count for ' + key)
    link.click()
    await until(() => {
      if (dialog() || location.pathname !== expected[key][0]) return false
      const rows = [...document.querySelectorAll('#main-content table tbody tr:not(.group-row)')]
      return rows.length === count && rows.some(row => row.textContent.includes(sample))
    }, 'unexpected records after following ' + key)
    if (key === 'exam') {
      const button = (selector, text) => [...document.querySelectorAll('#main-content ' + selector)]
        .find(node => node.textContent.trim() === text)
      await until(() => button('tbody button', '删除'), 'missing exam actions')
      button('tbody button', '删除').click()
      await until(() => button('tbody button', '取消'), 'missing inline confirmation')
      button('.filter-bar button', '全部').click()
      await until(() => document.querySelectorAll('#main-content tbody tr').length === 2 &&
        !button('tbody button', '确认'), 'changing filters retained a pending delete')
    }
  }
  const person = () => [...document.querySelectorAll('.duty-table tbody tr')].find(row => row.textContent.includes('陈思远'))
  await until(() => person()?.querySelector('.queue-follow') &&
    document.querySelector('.alert-heading > button'), 'alert actions missing')
  person().querySelector('.queue-follow').click()
  await until(() => dialog()?.querySelector('.follow-options'), 'follow-up form missing')
  const progress = [...dialog().querySelectorAll('.follow-options button')].find(b => b.textContent === '正在办理')
  progress.click()
  await until(() => progress.getAttribute('aria-pressed') === 'true' &&
    !dialog().querySelector('input[type="datetime-local"]').value, 'unexpected default notification time')
  dialog().querySelector('button[type="submit"]').click()
  await until(() => !dialog() && person()?.querySelector('[data-progress="正在办理"]'), 'follow-up did not persist')
  return { followUp: true, visited: Object.keys(expected).length, links: Object.keys(expected).length, width: innerWidth, height: innerHeight, scale: devicePixelRatio, replyRows: 1 }
}

async function inspectPermissions() {
  const find = selector => document.querySelector(selector)
  const waitFor = async selector => {
    const deadline = Date.now() + 12000
    while (!find(selector)) {
      if (Date.now() > deadline) throw new Error('User management missing ' + selector)
      await new Promise(resolve => setTimeout(resolve, 75))
    }
    return find(selector)
  }
  // The account list appears only after the client has mounted and loaded the fixture accounts.
  await waitFor('#main-content button[aria-label="上移"]')
  const users = await waitFor('[data-admin-tab="users"]')
  users.click()
  const add = await waitFor('[data-add-user]')
  await waitFor('[data-user-id] [data-edit-access]')
  add.click()
  const role = await waitFor('[role="dialog"] select[name="role"]')
  role.value = 'editor'
  role.dispatchEvent(new Event('change', { bubbles: true }))
  const scope = await waitFor('[data-account-scope="selected"]')
  if (!scope.checked) scope.click()
  await waitFor('input[name="accounts"][value="smoke"]')
  const grants = await waitFor('[data-access-matrix]')
  const fields = grants.querySelectorAll('input[type="checkbox"]')
  if (fields.length !== 25) throw new Error('Expected five permissions per module')
  const view = find('[data-module="safety"] input[value="view"]')
  if (view.checked) view.click()
  await waitFor('[data-module="safety"] input[value="edit"]:disabled')
  const dialog = find('[role="dialog"]')
  if (!find('[data-mask-id]') || dialog.scrollWidth > dialog.clientWidth + 2) throw new Error('Permissions layout overflow')
  return { width: innerWidth, scale: devicePixelRatio, fields: fields.length }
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
  contents.session.setPermissionCheckHandler(() => false)
  contents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
  contents.on('console-message', (_event, details) => {
    if (details?.level === 'error') console.error('RENDERER_ERROR ' + details.message?.slice(0, 160))
  })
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
  await win.loadURL(origin + '/')
  const tasks = await contents.executeJavaScript(`(${inspectTasks})()`)
  console.log('WINDOWS_TASKS ' + JSON.stringify(tasks))
  await win.loadURL(origin + '/admin')
  const access = await contents.executeJavaScript(`(${inspectPermissions})()`)
  console.log('WINDOWS_ACCESS ' + JSON.stringify(access))
  contents.debugger.detach()
  win.destroy()
}

app.whenReady().then(checkWorkspace).then(() => app.exit(0)).catch(error => {
  console.error(error)
  app.exit(1)
})
