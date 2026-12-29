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
const standalone = path.join(resources, 'standalone')
const executable = fs.readdirSync(bundle).find(name => name.endsWith('.exe'))
assert.ok(executable, 'Packaged Electron executable missing')
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'cert-system-smoke-'))
const database = path.join(temporary, 'smoke.db')
fs.copyFileSync(path.join(resources, 'template.db'), database)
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
  const login = await request('/api/auth/login', json({ username: 'admin', password: 'admin123' }))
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
    const orgName = '市政基础设施建设工程事业部（江南片区）'
    const people = ['林嘉宁', '陈思远', '周子恒'].map((姓名, i) => {
      const expiry = new Date()
      expiry.setDate(expiry.getDate() + [-7, 12, 59][i])
      return {
        姓名, 归属建制: orgName, 负责人: '吴安澜', 证件类别: ['A', 'B', 'C2'][i],
        证件编号: '苏建安〔2026〕ABC-0000000000000' + i, 有效期: expiry.toISOString().slice(0, 10),
      }
    })
    await request('/api/personnel/import', json(people))
    await request('/api/safety-inspections', json({
      orgName, projectName: '桥梁工程（跨江快速路）项目第三标段 S-2026-019', inspectionDate: '2026-01-12', amount: '12567890.05',
    }))
    await request('/api/legal-cases', json({
      orgName, caseNo: '苏建〔2026〕民初 202600000120 号', businessCategory: '应诉', hearingDate: '2026-05-11',
      caseType: '分包合同纠纷', party: '临时样本建设工程管理有限公司', result: '未结案', amount: '456789.12',
    }))
    const electron = createRequire(import.meta.url)('electron')
    const layout = spawn(electron, ['--user-data-dir=' + path.join(temporary, 'layout-profile'), 'scripts/check-workspace-layout.cjs'], {
      env: { ...process.env, CERT_LAYOUT_SESSION: adminCookie.slice('cert-session='.length) },
      timeout: 150000, stdio: 'inherit',
    })
    const [code, signal] = await once(layout, 'exit')
    assert.equal(code, 0, 'Windows layout checks failed' + (signal ? ' (' + signal + ')' : ''))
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
