import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { defaultPolicy, maskIdCard } from '@/lib/access'
import { signToken } from '@/lib/auth'
import { POST as bulkDelete } from '../bulk-delete/route'
import { GET as listLogs, POST as addLog } from '../route'
import { DELETE as removeLog, PUT as editLog } from '../[id]/route'
import { GET as listPlans, POST as addPlan } from '../../transfer-plans/route'
import { DELETE as removePlan, PUT as editPlan } from '../../transfer-plans/[id]/route'
import { POST as recycle } from '../../recycle/route'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
const { file, folder } = await vi.hoisted(async () => {
  const fs = await import('node:fs')
  const path = await import('node:path')
  const os = await import('node:os')
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'change-records-'))
  return { folder, file: path.join(folder, 'test.db') }
})
vi.mock('@/lib/prisma', async () => {
  const { PrismaClient } = await import('@prisma/client')
  return { prisma: new PrismaClient({ datasourceUrl: 'file:' + file.replaceAll('\\', '/') }) }
})

const tokens = { manager: '', limited: '' }
const ctx = { params: Promise.resolve({}) }
const record = (id: number) => ({ params: Promise.resolve({ id: String(id) }) })
const idCard = '123456789012345678'
function request(path: string, method: string, body?: unknown, user: keyof typeof tokens = 'manager') {
  return new NextRequest('http://localhost/api/' + path, {
    method, body: JSON.stringify(body),
    headers: { cookie: 'cert-session=' + tokens[user] + '; cert-account=first', 'Content-Type': 'application/json' },
  })
}

beforeAll(async () => {
  const db = new DatabaseSync(file)
  try {
    for (const dir of readdirSync('prisma/migrations').sort()) {
      if (!dir.endsWith('.toml')) db.exec(readFileSync(join('prisma/migrations', dir, 'migration.sql'), 'utf8'))
    }
  } finally { db.close() }
  await prisma.account.createMany({ data: [{ id: 'first' }, { id: 'other' }] })
  const policy = defaultPolicy('editor')
  policy.grants.personnel = ['view', 'edit']
  policy.maskId = true
  for (const username of ['manager', 'limited'] as const) {
    const data = { username, displayName: username, role: 'editor', passwordHash: 'test',
      accessPolicy: username === 'limited' ? JSON.stringify(policy) : null }
    const { id } = await prisma.user.create({ data })
    tokens[username] = await signToken({ ...data, userId: id })
  }
})
afterAll(async () => {
  await prisma.$disconnect()
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
})

it('limits editing to permitted actions, restores without purge privileges', async () => {
  const person = await prisma.person.create({ data: { accountId: 'first', name: '甲', deletedAt: new Date() } })
  const body = { id: person.id, type: 'person' }
  expect((await recycle(request('recycle', 'POST', { ...body, action: 'purge' }, 'limited'))).status).toBe(403)
  expect((await recycle(request('recycle', 'POST', { ...body, action: 'restore' }, 'limited'))).status).toBe(200)
  expect((await addLog(request('logs', 'POST', { name: '甲' }, 'limited'), ctx)).status).toBe(403)
  expect((await bulkDelete(request('logs/bulk-delete', 'POST', { ids: [1] }, 'limited'), ctx)).status).toBe(403)
  expect((await removePlan(request('transfer-plans/1', 'DELETE', undefined, 'limited'), record(1))).status).toBe(403)
})

it('keeps existing identity values on masked edits and rejects stale single and batch writes', async () => {
  const row = await (await addLog(request('logs', 'POST', { name: '甲', idCard }), ctx)).json()
  const [expected] = await (await listLogs(request('logs', 'GET', undefined, 'limited'), ctx)).json()
  expect(expected.idCard).toBe(maskIdCard(idCard))
  const path = 'logs/' + row.id
  const params = record(row.id)
  expect((await editLog(request(path, 'PUT', { idCard: 'other' }, 'limited'), params)).status).toBe(403)
  const body = { expected, name: '乙', idCard: expected.idCard }
  expect((await editLog(request(path, 'PUT', body, 'limited'), params)).status).toBe(200)
  expect((await editLog(request(path, 'PUT', { expected: row, name: '丙' }), params)).status).toBe(409)
  expect((await removeLog(request(path, 'DELETE', { expected: row }), params)).status).toBe(409)
  const other = await prisma.changeLog.create({ data: { accountId: 'first', name: '丁' } })
  const batch = { ids: [row.id, other.id], expected: [row, other] }
  expect((await bulkDelete(request('logs/bulk-delete', 'POST', batch), ctx)).status).toBe(409)
  expect(await prisma.changeLog.count()).toBe(2)
  const updated = await prisma.changeLog.findUniqueOrThrow({ where: { id: row.id } })
  expect(updated).toMatchObject({ idCard, name: '乙' })
  const audit = await prisma.opLog.findFirstOrThrow({ where: { action: '修改变动流水' } })
  expect(JSON.parse(audit.detail!)).toEqual({ changes: { 姓名: { from: '甲', to: '乙' } } })
  expect((await editLog(request(path, 'PUT', { manager: '周' }), params)).status).toBe(200)
  expect((await removeLog(request(path, 'DELETE'), params)).status).toBe(200)
  expect((await bulkDelete(request('logs/bulk-delete', 'POST', { ids: [other.id], expected: [other] }), ctx)).status).toBe(200)
})

it('checks transfer scope, completion snapshots, audit and old clients', async () => {
  const data = { direction: 'out', name: '甲', idCard, manager: '周' }
  const other = await prisma.person.create({ data: { accountId: 'other', name: '甲' } })
  expect((await addPlan(request('transfer-plans', 'POST', { ...data, personId: other.id }), ctx)).status).toBe(404)
  const plan = await (await addPlan(request('transfer-plans', 'POST', data), ctx)).json()
  const [expected] = await (await listPlans(request('transfer-plans', 'GET', undefined, 'limited'), ctx)).json()
  expect(expected.idCard).toBe(maskIdCard(idCard))
  const path = 'transfer-plans/' + plan.id
  const params = record(plan.id)
  const update = { status: 'done', expected }
  const done = await editPlan(request(path, 'PUT', update, 'limited'), params)
  expect(done.status).toBe(200)
  const current = await done.json()
  expect(current.completedAt).toBeTruthy()
  expect((await editPlan(request(path, 'PUT', update, 'limited'), params)).status).toBe(409)
  expect((await removePlan(request(path, 'DELETE', { expected: plan }), params)).status).toBe(409)
  const audit = await prisma.opLog.findFirstOrThrow({ where: { action: '修改转入转出登记' } })
  expect(JSON.parse(audit.detail!).changes.状态).toEqual({ from: '待办', to: '已完成' })
  expect((await editPlan(request(path, 'PUT', { expected: current, status: 'pending' }, 'limited'), params)).status).toBe(200)
  expect((await editPlan(request(path, 'PUT', { note: '已核对' }), params)).status).toBe(200)
  expect(await prisma.transferPlan.findUniqueOrThrow({ where: { id: plan.id } })).toMatchObject({
    ...data, note: '已核对', completedAt: null, status: 'pending',
  })
  expect((await removePlan(request(path, 'DELETE'), params)).status).toBe(204)
  expect(JSON.stringify(await prisma.opLog.findMany())).not.toContain(idCard)
})
