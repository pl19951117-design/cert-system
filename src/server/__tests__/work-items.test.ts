import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { GET } from '@/app/api/work-items/route'
import { signToken } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { workTotal } from '@/lib/work-items'
import { getWorkSummary } from '../work-items'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
const { file, folder } = await vi.hoisted(async () => {
  const fs = await import('node:fs')
  const path = await import('node:path')
  const os = await import('node:os')
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'work-items-'))
  return { folder, file: path.join(folder, 'fixture.db') }
})
vi.mock('@/lib/prisma', async () => {
  const { PrismaClient } = await import('@prisma/client')
  return { prisma: new PrismaClient({ datasourceUrl: 'file:' + file.replaceAll('\\', '/') }) }
})

const now = new Date(2026, 8, 1, 23, 59)
const accountId = '甲'
let viewer = ''

beforeAll(async () => {
  const db = new DatabaseSync(file)
  try {
    for (const dir of readdirSync('prisma/migrations').sort()) {
      if (dir.endsWith('.toml')) continue
      db.exec(readFileSync(join('prisma/migrations', dir, 'migration.sql'), 'utf8'))
    }
  } finally { db.close() }

  const user = await prisma.user.create({ data: { username: 'reader', displayName: '查看员', passwordHash: 'fixture' } })
  viewer = await signToken({ userId: user.id, username: user.username, displayName: user.displayName, role: user.role })
  await prisma.account.createMany({ data: [{ id: accountId }, { id: '乙' }, { id: '空' }] })
  const person = await prisma.person.create({ data: { accountId, name: '甲方测试' } })
  const deleted = await prisma.person.create({ data: { accountId, name: '回收站', deletedAt: now } })
  const dates = [
    '2026-08-31', '2026-09-01', '2026-09-01', '2026-10-01', '2026-10-02',
    '2026-11-30', '2026-12-01', '2026-02-30', null, '2027-04-01',
  ]
  await prisma.certificate.createMany({ data: [
    ...dates.map(expiryDate => ({ personId: person.id, expiryDate })),
    { personId: person.id, expiryDate: '2026-09-01', deletedAt: now },
    { personId: deleted.id, expiryDate: '2026-09-01' },
    { personId: deleted.id, expiryDate: '2027-06-01' },
    { personId: person.id, expiryDate: '2027-06-01', deletedAt: now },
  ] })
  for (const [expiryDate, attended] of [['2027-03-01', true], ['2027-05-01', false], ['2030-03-01', false]] as const) {
    await prisma.certificate.create({ data: {
      personId: person.id, expiryDate, educations: { create: { accountId, year: 2027, attended } },
    } })
  }
  for (const categories of [['notice', 'notice'], ['report'], ['reply', 'notice']]) {
    const reports = categories.map(category => ({
      category, fileName: '凭证.txt', fileSize: 1, mimeType: 'text/plain', fileData: Buffer.from('x'),
    }))
    await prisma.safetyInspection.create({ data: { accountId, projectName: '同一项目', reports: { create: reports } } })
  }
  await prisma.legalCase.createMany({ data: [
    { accountId, caseNo: '一', result: '未结案', hearingDate: '2026-09-01' },
    { accountId, caseNo: '二', result: '已结案', hearingDate: '2026-09-04' },
    { accountId, caseNo: '三', result: null, hearingDate: '2026-09-07' },
    { accountId, caseNo: '四', result: '', hearingDate: '2026-09-08' },
    { accountId, caseNo: '五', result: '未结案' },
  ] })
  await prisma.exam.createMany({ data: [
    { accountId, isPassed: '已通过', personId: person.id },
    { accountId, isPassed: '已通过' }, { accountId, isPassed: '待考' }, { accountId, isPassed: '已取证' },
  ] })
  const transfer = { accountId, direction: 'in', name: '转入测试' }
  await prisma.transferPlan.createMany({ data: [
    ...[null, '', '2026-08-31', '2026-09-01', '2026-09-02'].map(plannedDate => ({ ...transfer, plannedDate })),
    { ...transfer, status: 'done', plannedDate: '2026-08-31' },
  ] })
  await prisma.account.update({ where: { id: '乙' }, data: {
    people: { create: { name: '乙方测试', certificates: { create: { expiryDate: '2026-08-31' } } } },
    exams: { create: { isPassed: '已通过' } },
    legalCases: { create: { caseNo: '乙', result: '未结案', hearingDate: '2026-09-01' } },
    transferPlans: { create: { direction: 'out', name: '转出测试', plannedDate: '2026-08-01' } },
  } })
})

afterAll(async () => {
  await prisma.$disconnect()
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
})

it('同一账套按到期自然日、通知单、开庭和登记状态汇总，不计已删除或已延期的教育记录', async () => {
  const summary = await getWorkSummary(accountId, now)
  expect(summary).toEqual({
    today: '2026-09-01', educationYear: 2027, reminderDays: 30, reminderCount: 3, overdueReplies: 0, expired: 1, urgent: 3, warning: 2,
    rectifications: 1, hearings: 2, openCases: 2, unclassifiedHearings: 1,
    passedExams: 2, education: 2, transfers: 5, overdueTransfers: 1,
  })
  expect(workTotal(summary)).toBe(19)
  expect(workTotal(await getWorkSummary('乙', now))).toBe(4)
  expect(workTotal(await getWorkSummary('空', now))).toBe(0)
})

function request(token: string, expected = accountId) {
  return GET(new NextRequest('http://localhost/api/work-items', { headers: {
    cookie: 'cert-session=' + token + '; cert-account=' + encodeURIComponent(accountId),
    'X-Ledger-Account': encodeURIComponent(expected),
  } }), { params: Promise.resolve({}) })
}

it('待办汇总限已登录用户，查看员可读，拒绝切换账套前发出的请求', async () => {
  expect((await request('')).status).toBe(401)
  expect((await request(viewer, '乙')).status).toBe(409)
  const response = await request(viewer)
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toMatch(/no-store/)
  expect(await response.json()).toEqual(await getWorkSummary(accountId))
})
