// Exercise the packaged runtime, not the development node_modules or database.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { randomBytes } from 'node:crypto'

assert.equal(process.platform, 'win32', 'This check needs a Windows build')
const bundle = path.resolve('release/win-unpacked')
const resources = path.join(bundle, 'resources')
const executable = fs.readdirSync(bundle).find(name => name.endsWith('.exe'))
assert.ok(executable, 'Packaged Electron executable missing')
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'cert-system-smoke-'))
const database = path.join(temporary, 'smoke.db')
// Start outside the checkout so a missing runtime dependency cannot resolve
// through the development node_modules higher up the directory tree.
const standalone = path.join(temporary, 'standalone')
try {
  fs.cpSync(path.join(resources, 'standalone'), standalone, { recursive: true })
  fs.copyFileSync(path.join(resources, 'template.db'), database)
  const locked = JSON.parse(fs.readFileSync('package-lock.json', 'utf8')).packages['node_modules/next'].version
  const bundled = JSON.parse(fs.readFileSync(path.join(standalone, 'node_modules/next/package.json'), 'utf8')).version
  assert.equal(bundled, locked, 'Bundled Next.js differs from lockfile')
  console.log('Checking standalone Next.js ' + bundled)
} catch (error) {
  fs.rmSync(temporary, { recursive: true, force: true })
  throw error
}
const server = spawn(path.join(bundle, executable), [path.join(standalone, 'server.js')], {
  cwd: standalone,
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ELECTRON: '1', NODE_ENV: 'production',
    HOSTNAME: '127.0.0.1', PORT: '34118', DATABASE_URL: `file:${database.replaceAll('\\', '/')}?connection_limit=1`,
    JWT_SECRET: randomBytes(48).toString('hex') },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let logs = ''
server.stdout.on('data', data => { logs += data })
server.stderr.on('data', data => { logs += data })
const exited = once(server, 'exit')
const base = 'http://127.0.0.1:34118'
let cookie = ''
async function request(url, options = {}) {
  const response = await fetch(base + url, { ...options, redirect: 'manual', signal: AbortSignal.timeout(15000),
    headers: { Cookie: cookie, ...options.headers } })
  assert.ok(response.ok, `${url}: HTTP ${response.status}: ${await response.clone().text()}`)
  return response
}
const json = body => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

try {
  let ready = false
  for (let i = 0; i < 120; i++) {
    if (server.exitCode !== null) throw new Error(`Packaged server exited: ${logs}`)
    try { ready = (await fetch(base + '/login', { signal: AbortSignal.timeout(1000) })).ok } catch { /* starting */ }
    if (ready) break
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  assert.ok(ready, `Packaged server failed to start: ${logs}`)
  const loginPage = await (await request('/login')).text()
  const assets = [...loginPage.matchAll(/(?:href|src)="(\/_next\/static\/[^"]+)"/g)].map(match => match[1])
  for (const [suffix, mime] of [['.css', /text\/css/], ['.js', /javascript/]]) {
    const asset = assets.find(url => url.split('?')[0].endsWith(suffix))
    assert.ok(asset, 'Login page did not reference ' + suffix)
    const response = await fetch(base + asset, { signal: AbortSignal.timeout(15000), redirect: 'manual' })
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type') || '', mime)
    assert.ok((await response.arrayBuffer()).byteLength > 0)
  }
  const login = await request('/api/auth/login', json({ username: 'admin', password: 'admin123' }))
  const loginCookie = login.headers.get('set-cookie') || ''
  assert.match(loginCookie, /;\s*HttpOnly\b/i)
  assert.doesNotMatch(loginCookie, /;\s*Secure\b/i, 'Desktop loopback uses HTTP')
  cookie = login.headers.get('set-cookie')?.split(';')[0] || ''
  assert.ok(cookie.startsWith('cert-session='), 'Login session missing')
  await request('/api/admin/accounts', json({ id: 'smoke', displayName: 'Temporary test account' }))
  const adminCookie = cookie
  const viewerAccount = await (await request('/api/admin/users', json({ username: 'shared_viewer', displayName: '共享测试用户', password: 'fixture1234', role: 'viewer' }))).json()
  const viewer = await request('/api/auth/login', json({ username: 'shared_viewer', password: 'fixture1234' }))
  cookie = viewer.headers.get('set-cookie').split(';')[0] + '; cert-account=smoke'
  const sharedForm = new FormData()
  sharedForm.set('file', new Blob(['shared contents']), 'original.txt')
  const shared = await (await request('/api/shared-files', { method: 'POST', body: sharedForm })).json()
  const sharedUrl = '/api/shared-files/' + shared.id
  const ownerCookie = cookie
  await request(sharedUrl, { ...json({ name: 'renamed.txt' }), method: 'PUT' })
  sharedForm.set('file', new Blob(['new contents']), 'new.txt')
  await request(sharedUrl, { method: 'PUT', body: sharedForm })
  cookie = adminCookie + '; cert-account=smoke'
  const metadata = (await (await request('/api/shared-files')).json()).find(f => f.id === shared.id)
  assert.equal(metadata.uploader, '共享测试用户')
  assert.equal(metadata.mine, false)
  assert.equal(await (await request(sharedUrl + '?inline=1')).text(), 'new contents')
  for (const method of ['PUT', 'DELETE']) {
    const response = await fetch(base + sharedUrl, { method, headers: { Cookie: cookie } })
    assert.equal(response.status, 404)
  }
  await request('/api/admin/accounts', json({ id: 'second' }))
  cookie = adminCookie + '; cert-account=second'
  assert.equal((await (await request('/api/shared-files')).json()).length, 0)
  assert.equal((await fetch(base + sharedUrl, { headers: { Cookie: cookie } })).status, 404)
  await request('/api/admin/accounts', json({ id: 'third' }))
  const roster = await request('/api/personnel/roster', json(['smoke','second','third']))
  assert.equal(Buffer.from(await roster.arrayBuffer()).subarray(0,2).toString(), 'PK')
  cookie = ownerCookie
  const forbidden = await fetch(base + '/api/personnel/import', {
    ...json([{ 姓名: 'Denied' }]), headers: { Cookie: cookie, 'Content-Type': 'application/json' },
  })
  assert.equal(forbidden.status, 403)
  await request(sharedUrl, { method: 'DELETE' })
  cookie = adminCookie + '; cert-account=smoke'
  const updateUser = (isActive) => request('/api/admin/users/' + viewerAccount.id, { ...json({ isActive }), method: 'PUT' })
  await updateUser(false)
  await updateUser(true)
  const stale = await fetch(base + '/api/auth/me', { headers: { Cookie: ownerCookie } })
  assert.equal(stale.status, 401, 'Disabled session should not revive on reactivation')
  const inspection = await (await request('/api/safety-inspections', json({ projectName: 'Attachment smoke test' }))).json()
  await request('/api/safety-inspections/import', json({ rows: [{ projectName: 'Imported safety', amount: '10000.00' }] }))
  await request('/api/legal-cases/import', json({ rows: [{ caseNo: 'Imported legal', party: '当事人甲', result: '未结案', businessCategory: '应诉', caseType: '合同纠纷', amount: '25.00' }] }))
  await request('/api/exams/import', json({ rows: [{ name: 'Imported exam', isPassed: '待考', regDate: '2026-11-19' }] }))
  const exams = await (await request('/api/exams')).json()
  assert.ok(exams.some(row => row.name === 'Imported exam' && row.regDate === '2026-11-19'))
  const legal = await (await request('/api/legal-cases')).json()
  assert.ok(legal.some(row => row.businessCategory === '应诉' && row.caseType === '合同纠纷' && row.result === '未结案' && row.party === '当事人甲'))
  const before = await (await request('/api/safety-inspections')).json()
  const invalid = await fetch(base + '/api/safety-inspections/import', { ...json({ rows: [{ projectName: 'Must roll back' }, { projectName: '' }] }), headers: { Cookie: cookie, 'Content-Type': 'application/json' } })
  assert.equal(invalid.status, 400)
  const after = await (await request('/api/safety-inspections')).json()
  assert.equal(after.length, before.length, 'Invalid import must not insert any rows')
  const overview = await (await request('/')).text()
  assert.ok(overview.includes('安全与法务年度统计'), 'Annual summary missing from packaged dashboard')
  assert.ok(overview.includes('年度检查项目'), 'Project summary missing')
  const bytes = Buffer.from('Temporary attachment preview test\n', 'utf8')
  for (const category of ['report', 'notice', 'reply']) {
    const form = new FormData()
    form.set('file', new Blob([bytes], { type: 'text/plain' }), 'smoke.txt')
    const source = `/api/safety-inspections/${inspection.id}/reports`
    if (category !== 'report') form.set('category', category)
    const report = await (await request(source, { method: 'POST', body: form })).json()
    assert.equal(report.category, category)
    const preview = await request(`${source}?report=${report.id}&inline=1`)
    assert.match(preview.headers.get('content-type'), /^text\/plain/)
    assert.match(preview.headers.get('content-disposition'), /^inline;/)
    assert.deepEqual(Buffer.from(await preview.arrayBuffer()), bytes)
    const download = await request(`${source}?report=${report.id}`)
    assert.match(download.headers.get('content-disposition'), /^attachment;/)
    const unauthenticated = await fetch(base + `${source}?report=${report.id}&inline=1`, { redirect: 'manual' })
    assert.ok([302, 303, 307, 308, 401].includes(unauthenticated.status), 'Attachment must require login')
  }
  if (process.env.CHECK_WORKSPACE_LAYOUT === '1') {
    const work = async () => (await request('/api/work-items')).json()
    const initial = await work()
    assert.equal(initial.rectifications, 0, 'A replied inspection should not be pending')
    assert.equal(initial.educationYear, Number(initial.today.slice(0, 4)) + 1)
    const orgName = '市政基础设施建设工程事业部（江南片区）'
    const people = ['林嘉宁', '陈思远', '周子恒'].map((姓名, i) => {
      const expiry = new Date()
      expiry.setDate(expiry.getDate() + [-7, 12, 59][i])
      return {
        姓名, 归属建制: orgName, 负责人: '吴安澜', 证件类别: ['A', 'B', 'C2'][i],
        证件编号: '苏建安〔2026〕ABC-0000000000000' + i, 有效期: expiry.toISOString().slice(0, 10),
      }
    })
    people.push({ 姓名: '顾昭然', 归属建制: orgName, 证件类别: 'B', 证件编号: 'EDU-1', 有效期: initial.educationYear + '-12-01' })
    await request('/api/personnel/import', json(people))
    await request('/api/safety-inspections', json({
      orgName, projectName: '桥梁工程（跨江快速路）项目第三标段 S-2026-019', inspectionDate: '2026-01-12', amount: '12567890.05',
    }))
    await request('/api/legal-cases', json({
      orgName, caseNo: '苏建〔2026〕民初 202600000120 号', businessCategory: '应诉', hearingDate: '2026-05-11',
      caseType: '分包合同纠纷', party: '临时样本建设工程管理有限公司', result: '未结案', amount: '456789.12',
    }))
    // Keep these records outside the 2026 defence / dated inspection filters checked below.
    const pending = after.find(row => row.projectName === 'Imported safety')
    assert.ok(pending, 'Missing undated inspection fixture')
    await request('/api/safety-inspections/' + pending.id, {
      ...json({ ...pending, replyDeadline: '2020-01-01' }), method: 'PUT',
    })
    const upload = category => {
      const form = new FormData()
      form.set('file', new Blob([bytes]), category + '.txt')
      form.set('category', category)
      return request(`/api/safety-inspections/${pending.id}/reports`, { method: 'POST', body: form })
    }
    await upload('notice')
    await request('/api/exams', json({ name: '赵亦宁', isPassed: '已通过' }))
    const plan = await (await request('/api/transfer-plans', json({
      direction: 'in', name: '刘启航', plannedDate: '2020-01-01',
    }))).json()
    const beforeHearing = await work()
    await request('/api/legal-cases', json({
      caseNo: '临期开庭测试', hearingDate: initial.today, result: '未结案', businessCategory: '起诉',
    }))
    const counts = await work()
    const education = await (await request('/api/education?year=' + initial.educationYear)).json()
    const due = education.rows.filter(row => !row.outOfYear && !row.attended)
    assert.ok(due.some(row => row.name === '顾昭然'))
    assert.deepEqual([counts.expired, counts.urgent, counts.warning], [1, 1, 1])
    assert.equal(counts.rectifications, 1)
    assert.equal(counts.overdueReplies, 1)
    assert.equal(counts.hearings, beforeHearing.hearings + 1)
    assert.equal(counts.openCases, 3)
    assert.equal(counts.passedExams, 1)
    assert.equal(counts.education, due.length)
    assert.deepEqual([counts.transfers, counts.overdueTransfers], [1, 1])
    const unauth = await fetch(base + '/api/work-items', { redirect: 'manual' })
    assert.equal(unauth.status, 401)
    const mismatch = await fetch(base + '/api/work-items', { headers: { Cookie: cookie, 'X-Ledger-Account': 'second' } })
    assert.equal(mismatch.status, 409)
    const empty = await (await request('/api/work-items', { headers: { Cookie: adminCookie + '; cert-account=second' } })).json()
    for (const key of ['expired', 'urgent', 'warning', 'rectifications', 'hearings', 'openCases', 'unclassifiedHearings',
      'passedExams', 'education', 'transfers', 'overdueTransfers']) assert.equal(empty[key], 0, 'Cross-account task: ' + key)
    const JSZip = createRequire(path.resolve('package.json'))('jszip')
    const officeFile = async (name, part, xml) => {
      const archive = new JSZip()
      archive.file(part, xml)
      const form = new FormData()
      form.set('file', new Blob([await archive.generateAsync({ type: 'nodebuffer' })]), name)
      form.set('folder', '项目部/月报')
      return (await request('/api/shared-files', { method: 'POST', body: form })).json()
    }
    const docx = await officeFile('验收资料.docx', 'word/document.xml',
      '<document><body><p><r><t>会议正文样本</t></r></p></body></document>')
    const xlsx = await officeFile('统计清单.xlsx', 'xl/worksheets/sheet1.xml',
      '<worksheet><sheetData><row><c r="A1" t="inlineStr"><is><t>项目进度样本</t></is></c></row></sheetData></worksheet>')
    const fileUrl = '/api/shared-files/' + docx.id
    const rename = { ...json({ name: '更新版.docx' }), method: 'PUT' }
    await request(fileUrl + '?revision=1', rename)
    assert.equal((await fetch(base + fileUrl + '?revision=1', { ...rename, headers: { ...rename.headers, Cookie: cookie } })).status, 409)
    const versions = await (await request(fileUrl + '/versions')).json()
    assert.equal(versions[0].name, '验收资料.docx')
    await request(fileUrl + '?revision=2', { ...json({ version: 1 }), method: 'PUT' })
    await request(fileUrl + '?revision=3', { method: 'DELETE' })
    assert.ok((await (await request('/api/shared-files?trash=1')).json()).some(row => row.id === docx.id))
    await request(fileUrl + '?revision=4', { ...json({ restore: true }), method: 'PUT' })
    const batchFiles = await request('/api/shared-files/archive', json({ ids: [docx.id, xlsx.id] }))
    const bundleZip = await JSZip.loadAsync(await batchFiles.arrayBuffer(), { checkCRC32: true })
    assert.equal(Object.values(bundleZip.files).filter(file => !file.dir).length, 2)
    const policy = { accounts: ['smoke'], maskId: true, grants: {
      personnel: ['view'], exams: [], safety: ['view','create'], legal: [], files: ['view'],
    } }
    const limited = await (await request('/api/admin/users', json({
      username: 'project_limited', password: 'fixture3210', displayName: '项目专员', role: 'editor', accessPolicy: policy,
    }))).json()
    const signIn = await request('/api/auth/login', json({ username: 'project_limited', password: 'fixture3210' }))
    const limitedToken = signIn.headers.get('set-cookie').split(';')[0]
    const asLimited = (url, options = {}, company = 'smoke') => fetch(base + url, {
      ...options, redirect: 'manual', headers: { ...options.headers, Cookie: limitedToken + '; cert-account=' + company },
    })
    assert.equal((await asLimited('/api/auth/presence', { method: 'POST' })).status, 204)
    const online = await (await request('/api/admin/users')).json()
    assert.equal(online.find(user => user.id === limited.id).online, true)
    for (const url of ['/api/exams', '/api/legal-cases', '/api/personnel/roster', fileUrl]) {
      assert.equal((await asLimited(url)).status, 403, 'Unexpected access to ' + url)
    }
    assert.equal((await asLimited('/api/personnel', {}, 'second')).status, 403)
    assert.equal((await asLimited('/api/safety-inspections')).status, 200)
    const tasks = await (await asLimited('/api/work-items')).json()
    assert.deepEqual([tasks.openCases, tasks.hearings, tasks.education, tasks.passedExams], [0,0,0,0])
    const dashboard = await (await asLimited('/')).text()
    assert.ok(!dashboard.includes('年度法务案件') && dashboard.includes('年度检查项目'))
    assert.equal((await asLimited('/api/personnel', json({ name: '无权限人员' }))).status, 403)
    assert.equal((await asLimited('/api/shared-files/archive', json({ ids: [xlsx.id] }))).status, 403)
    assert.equal((await asLimited(fileUrl + '?inline=1')).status, 200)
    await request('/api/admin/users/' + limited.id, { ...json({ accessPolicy: { ...policy, accounts: [] },
      revision: limited.revision }), method: 'PUT' })
    assert.equal((await asLimited('/api/auth/me')).status, 401)
    console.log('PASS: restricted companies, module grants, presence, session revocation, version history, recycle and archive')
    const electron = createRequire(import.meta.url)('electron')
    const layout = spawn(electron, ['--user-data-dir=' + path.join(temporary, 'layout-profile'), 'scripts/check-workspace-layout.cjs'], {
      env: { ...process.env, CERT_LAYOUT_SESSION: adminCookie.slice('cert-session='.length) },
      timeout: 210000, stdio: 'inherit',
    })
    const [code, signal] = await once(layout, 'exit')
    assert.equal(code, 0, 'Windows layout checks failed' + (signal ? ' (' + signal + ')' : ''))
    await upload('reply')
    await request('/api/transfer-plans/' + plan.id, { ...json({ status: 'done' }), method: 'PUT' })
    const completed = await work()
    assert.equal(completed.overdueReplies, 0)
    assert.deepEqual([completed.rectifications, completed.transfers, completed.overdueTransfers], [0, 0, 0])
    console.log('PASS: seven task categories, authentication, account isolation and completed tasks removed')

    const conflict = async (url, options) => {
      const response = await fetch(base + url, { ...options, headers: { Cookie: cookie, ...options.headers } })
      assert.equal(response.status, 409, url + ' must reject the stale snapshot')
    }
    const alerts = async () => (await request('/api/alerts?followUp=1')).json()
    const queue = await alerts()
    const cert = queue.certs.find(c => c.person.name === '陈思远')
    assert.equal(queue.reminderDays, 30)
    const settings = { ...json({ expected: 30, days: 180 }), method: 'PATCH' }
    await request('/api/alerts', settings)
    await conflict('/api/alerts', settings)
    assert.equal((await work()).reminderDays, 180)
    const followUrl = '/api/alerts/' + cert.id + '/follow-ups'
    const follow = json({ expiryDate: cert.expiryDate, previousId: cert.followUp?.id ?? null,
      status: '已完成', notifiedAt: null, handler: '经办人甲', note: '测试办理' })
    await request(followUrl, follow)
    await conflict(followUrl, follow)
    assert.equal((await alerts()).certs.find(c => c.id === cert.id).followUp.status, '已完成')
    const otherCompany = { Cookie: adminCookie + '; cert-account=second' }
    assert.equal((await fetch(base + followUrl, { headers: otherCompany })).status, 404)

    const batch = { ids: [cert.personId], patch: { employmentStatus: '退休', manager: '批量修改' } }
    const preview = await (await request('/api/personnel/batch', json(batch))).json()
    assert.equal(preview.updated, 0)
    assert.equal(preview.changes[0].before.employmentStatus, '在职')
    const apply = json({ ...batch, revision: preview.revision })
    assert.equal((await (await request('/api/personnel/batch', apply)).json()).updated, 1)
    await conflict('/api/personnel/batch', apply)
    const personUrl = '/api/personnel/' + cert.personId
    assert.equal((await (await request(personUrl)).json()).employmentStatus, '退休')
    const attachment = new FormData()
    attachment.set('file', new Blob([bytes], { type: 'text/plain' }), '附件.txt')
    attachment.set('certId', String(cert.id))
    await request(personUrl + '/attachments', { method: 'POST', body: attachment })
    for (const [url, ids] of [
      ['/api/personnel/attachments-zip', batch.ids],
      ['/api/safety-inspections/archive', [inspection.id, pending.id]],
    ]) {
      const archive = await request(url, json({ ids }))
      assert.match(archive.headers.get('content-type'), /^application\/zip/)
      assert.equal(Buffer.from(await archive.arrayBuffer()).subarray(0, 2).toString(), 'PK')
    }

    const exam = exams.find(e => e.name === 'Imported exam')
    const grade = json({ rows: [{ id: exam.id, expected: exam, result: '已通过' }] })
    assert.equal((await (await request('/api/exams/results', grade)).json()).updated, 1)
    await conflict('/api/exams/results', grade)
    assert.equal((await work()).passedExams, completed.passedExams + 1)

    const caseUrl = '/api/legal-cases/' + legal.find(row => row.caseNo === 'Imported legal').id
    for (const note of ['上午', '下午']) {
      await request(caseUrl + '/events', json({ kind: 'hearing', date: initial.today, note }))
    }
    assert.equal((await work()).hearings, completed.hearings + 1, 'Multiple hearings must count once per case')
    const file = new FormData()
    file.set('file', new Blob([bytes], { type: 'text/plain' }), '庭审材料.txt')
    file.set('category', 'summons')
    const doc = await (await request(caseUrl + '/files', { method: 'POST', body: file })).json()
    const docUrl = caseUrl + '/files?file=' + doc.id
    const inline = await request(docUrl + '&inline=1')
    assert.match(inline.headers.get('content-disposition'), /^inline;/)
    assert.deepEqual(Buffer.from(await inline.arrayBuffer()), bytes)
    assert.match((await request(docUrl)).headers.get('content-disposition'), /^attachment;/)
    assert.equal((await fetch(base + docUrl, { headers: otherCompany })).status, 404)
    console.log('PASS: alert settings and history, personnel and exam batches, conflicts, ZIP archives, hearing reminders and case files')
  }
  const exported = await request('/api/backup/export-full')
  assert.equal(Buffer.from(await exported.arrayBuffer()).subarray(0,2).toString(), 'PK')
  const backup = await (await request('/api/backup', { method:'POST' })).json()
  assert.ok(backup.created)
  await request('/api/restore', json({fileName:backup.created}))
  assert.ok(fs.existsSync(path.join(temporary,'pending-restore.json')))
  console.log('PASS: Windows server, sessions, account isolation, imports, roster, attachments, backup and restore staging')
} catch (error) {
  console.error(logs)
  throw error
} finally {
  server.kill()
  await exited
  fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
}
