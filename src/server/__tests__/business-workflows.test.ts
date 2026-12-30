import { beforeAll, afterAll, it, expect, vi } from 'vitest'
import { createRequire } from 'node:module'
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import JSZip from 'jszip'
import { prisma } from '@/lib/prisma'
import { signToken } from '@/lib/auth'
import { GET as listCases } from '@/app/api/legal-cases/route'
import * as events from '@/app/api/legal-cases/[id]/events/route'
import * as files from '@/app/api/legal-cases/[id]/files/route'
import { POST as archive } from '@/app/api/safety-inspections/archive/route'
import { POST as importRows } from '@/app/api/safety-inspections/import/route'
import { PUT as update } from '@/app/api/safety-inspections/[id]/route'
import { POST as upload } from '@/app/api/safety-inspections/[id]/reports/route'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
const { file, folder } = await vi.hoisted(async () => {
  const fs = await import('node:fs')
  const path = await import('node:path')
  const os = await import('node:os')
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'business-check-'))
  return { folder, file: path.join(folder, 'ledger.db') }
})
vi.mock('@/lib/prisma', async () => {
  const { PrismaClient } = await import('@prisma/client')
  return { prisma: new PrismaClient({ datasourceUrl: 'file:' + file.replaceAll('\\', '/') }) }
})

const tokens = { editor: '', viewer: '' }
const ctx = { params: Promise.resolve({}) }
const record = (id: number) => ({ params: Promise.resolve({ id: String(id) }) })
function request(method: string, data?: unknown, account = '甲', role: keyof typeof tokens = 'editor', query = '') {
  return new NextRequest('http://localhost/api/test' + query, {
    method,
    headers: {
      cookie: 'cert-session=' + tokens[role] + '; cert-account=' + encodeURIComponent(account),
      'X-Ledger-Account': encodeURIComponent(account),
    },
    body: data instanceof FormData ? data : JSON.stringify(data),
  })
}

function attachment(category: string, name = '文件.txt') {
  const data = new FormData()
  data.set('category', category)
  data.set('file', new File(['测试文本'], name))
  return data
}

beforeAll(async () => {
  const db = new DatabaseSync(file)
  try {
    for (const dir of readdirSync('prisma/migrations').sort()) {
      if (!dir.endsWith('.toml')) db.exec(readFileSync(join('prisma/migrations', dir, 'migration.sql'), 'utf8'))
    }
  } finally { db.close() }
  await prisma.account.createMany({ data: [{ id: '甲' }, { id: '乙' }] })
  for (const role of ['editor', 'viewer'] as const) {
    const user = await prisma.user.create({ data: { username: role, displayName: role, passwordHash: 'test', role } })
    tokens[role] = await signToken({ userId: user.id, username: role, displayName: role, role })
  }
})

afterAll(async () => {
  await prisma.$disconnect()
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
})

it('开庭、进展在当前账套独立登记，拒绝重复、缺失日期、跨账套和查看员写入', async () => {
  const { id } = await prisma.legalCase.create({ data: { accountId: '甲', caseNo: '甲-01', hearingDate: '2026-12-01' } })
  const data = { kind: 'hearing', date: '2026-12-15' }
  const add = (value: object, account = '甲', role: keyof typeof tokens = 'editor') =>
    events.POST(request('POST', value, account, role), record(id))
  expect((await add(data, '乙')).status).toBe(404)
  expect((await add(data, '甲', 'viewer')).status).toBe(403)
  expect((await add({ kind: 'hearing' })).status).toBe(422)
  expect((await add({ ...data, date: '2026-12-01' })).status).toBe(409)
  expect((await add({ ...data, kind: 'progress' })).status).toBe(400)
  const response = await add(data)
  expect(response.status).toBe(201)
  const { id: eventId } = await response.json()
  expect((await add(data)).status).toBe(409)
  expect((await add({ ...data, kind: 'progress', note: '调解' })).status).toBe(201)
  const list = await (await listCases(request('GET'), ctx)).json()
  expect(list.find((row: { id: number }) => row.id === id).events).toHaveLength(2)
  const remove = (account: string) => events.DELETE(request('DELETE', undefined, account, 'editor', '?event=' + eventId), record(id))
  expect((await remove('乙')).status).toBe(404)
  expect((await remove('甲')).status).toBe(204)
  expect(await prisma.legalEvent.count({ where: { caseId: id } })).toBe(1)
})

it('案件附件在账套内预览、下载和删除，列表只传元数据', async () => {
  const { id } = await prisma.legalCase.create({ data: { accountId: '甲', caseNo: '甲-02' } })
  const add = (category: string, name?: string) => files.POST(request('POST', attachment(category, name)), record(id))
  expect((await add('notice')).status).toBe(400)
  expect((await add('other', '表格.unsupported')).status).toBe(400)
  expect((await files.POST(request('POST', attachment('other'), '乙'), record(id))).status).toBe(404)
  const result = await add('summons')
  expect(result.status).toBe(201)
  const data = await result.json()
  expect(data).not.toHaveProperty('fileData')
  const cases = await (await listCases(request('GET'), ctx)).json()
  expect(cases.find((row: { id: number }) => row.id === id).files).toEqual([data])
  const file = '?file=' + data.id
  const get = (account: string, query: string) => files.GET(request('GET', undefined, account, 'viewer', query), record(id))
  expect((await get('乙', file)).status).toBe(404)
  expect((await get('甲', file)).headers.get('content-disposition')).toMatch(/^attachment/)
  const preview = await get('甲', file + '&inline=1')
  expect(preview.headers.get('content-disposition')).toMatch(/^inline/)
  expect(await preview.text()).toBe('测试文本')
  const remove = (account: string, role: keyof typeof tokens) => files.DELETE(request('DELETE', undefined, account, role, file), record(id))
  expect((await remove('甲', 'viewer')).status).toBe(403)
  expect((await remove('乙', 'editor')).status).toBe(404)
  expect((await remove('甲', 'editor')).status).toBe(204)
  expect((await get('甲', file)).status).toBe(404)
})

it('安全附件按记录与类别打包，保留重名文件，拒绝夹带其他账套记录', async () => {
  const { id } = await prisma.safetyInspection.create({ data: { accountId: '甲', projectName: '项目/临时:甲' } })
  const other = await prisma.safetyInspection.create({ data: { accountId: '乙', projectName: '乙项目' } })
  for (const kind of ['notice', 'notice', 'reply']) {
    expect((await upload(request('POST', attachment(kind)), record(id))).status).toBe(201)
  }
  const download = (ids: number[]) => archive(request('POST', { ids }, '甲', 'viewer'), ctx)
  expect((await download([id, other.id])).status).toBe(404)
  const result = await download([id, id])
  expect(result.status).toBe(200)
  const archiveData = await JSZip.loadAsync(await result.arrayBuffer())
  const paths = Object.keys(archiveData.files).filter(key => !archiveData.files[key].dir)
  expect(paths.filter(key => key.includes('/整改通知单/'))).toHaveLength(2)
  expect(paths.filter(key => key.includes('/整改回复单/'))).toHaveLength(1)
  for (const path of paths) {
    expect(path).toContain('项目_临时_甲')
    expect(await archiveData.file(path)!.async('string')).toBe('测试文本')
  }
})

it('整改期限参与并发校验，旧模板导入不会重复新增已设置期限的项目', async () => {
  const original = { projectName: '丙项目', inspectionDate: '2026-11-11' }
  const { id } = await prisma.safetyInspection.create({ data: { ...original, accountId: '甲' } })
  const edit = (replyDeadline: string) => update(request('PUT', {
    ...original, replyDeadline, previous: { ...original, replyDeadline: null },
  }), record(id))
  expect((await edit('2026-11-15')).status).toBe(200)
  expect((await edit('2026-11-16')).status).toBe(409)
  const imported = await importRows(request('POST', { rows: [original] }), ctx)
  expect(await imported.json()).toMatchObject({ imported: 0, skipped: 1 })
  expect((await prisma.safetyInspection.findUniqueOrThrow({ where: { id } })).replyDeadline).toBe('2026-11-15')
})
