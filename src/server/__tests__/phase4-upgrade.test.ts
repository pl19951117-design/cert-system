import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { GET as listAlerts, PATCH } from '@/app/api/alerts/route'
import { GET as history, POST } from '@/app/api/alerts/[id]/follow-ups/route'
import { signToken } from '@/lib/auth'
import { ensureSoftDeleteSchema } from '@/lib/schema-guard'
import { prisma } from '@/lib/prisma'
import { reminderBody } from '@/lib/work-reminders'
import { getWorkSummary } from '../work-items'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
const { file, folder } = await vi.hoisted(async () => {
  const fs = await import('node:fs')
  const path = await import('node:path')
  const os = await import('node:os')
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'workflow-upgrade-'))
  return { folder, file: path.join(folder, 'fixture.db') }
})
vi.mock('@/lib/prisma', async () => {
  const { PrismaClient } = await import('@prisma/client')
  return { prisma: new PrismaClient({ datasourceUrl: 'file:' + file.replaceAll('\\', '/') }) }
})

let viewer = '', editor = ''
beforeAll(async () => {
  // A desktop database created before sessionVersion and this phase's columns.
  const db = new DatabaseSync(file)
  try {
    for (const dir of readdirSync('prisma/migrations').sort()) {
      if (dir >= '20261202090000') continue
      db.exec(readFileSync(join('prisma/migrations', dir, 'migration.sql'), 'utf8'))
    }
    db.exec(`
      INSERT INTO Account(id) VALUES ('first'),('second');
      INSERT INTO Person(id,accountId,name) VALUES (1,'first','原有人员'),(2,'second','另一人');
      INSERT INTO Certificate(id,personId,certNo,expiryDate)
        VALUES(1,1,'001','2027-02-28'),(2,2,'002','2027-01-30'),(3,1,'003','2027-04-01');
      INSERT INTO SafetyInspection(id,accountId,projectName) VALUES(1,'first','桥梁工程');
      INSERT INTO SafetyReport(inspectionId,fileName,mimeType,fileSize,fileData,category)
        VALUES(1,'原始通知.txt','text/plain',3,X'616263','notice');
      INSERT INTO LegalCase(id,accountId,caseNo,amount,result,hearingDate)
        VALUES(1,'first','民初一号','10.25','未结案','2026-12-01');
    `)
  } finally { db.close() }
  await ensureSoftDeleteSchema()
  await ensureSoftDeleteSchema()
  const session = async (role: string) => {
    const user = await prisma.user.create({ data: { role, username: role, displayName: role, passwordHash: 'fixture' } })
    return signToken({ userId: user.id, username: role, displayName: role, role })
  }
  viewer = await session('viewer')
  editor = await session('editor')
})

afterAll(async () => {
  await prisma.$disconnect()
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
})

function request(token: string, method = 'GET', body?: object, account = 'first') {
  return new NextRequest('http://localhost/api/alerts?followUp=1', { method, headers: {
    cookie: 'cert-session=' + token + '; cert-account=first',
    'X-Ledger-Account': account, 'Content-Type': 'application/json',
  }, body: JSON.stringify(body) })
}
const target = (id = '1') => ({ params: Promise.resolve({ id }) })
const adjustment = { days: 120, expected: 30 }
const record = { expiryDate: '2027-02-28', status: '已通知', previousId: null,
  notifiedAt: '2025-02-28T09:08', handler: '经办人甲', note: '已确认' }

it('旧版桌面账套连续启动两次，人员、证件、案件及原通知附件原样保留', async () => {
  expect(await prisma.person.findUnique({ where: { id: 1 } })).toMatchObject({ name: '原有人员', employmentStatus: '在职' })
  expect(await prisma.certificate.count()).toBe(3)
  expect(await prisma.legalCase.findFirst()).toMatchObject({ caseNo: '民初一号', amount: '10.25' })
  const report = await prisma.safetyReport.findFirstOrThrow()
  expect(Buffer.from(report.fileData).toString()).toBe('abc')
  expect(await prisma.$queryRawUnsafe('PRAGMA foreign_key_check')).toEqual([])
  expect(await prisma.$queryRawUnsafe('PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }])
})

it('允许查看历史，拒绝越账套读取、查看员写入和账套切换后的旧请求', async () => {
  expect((await history(request(viewer), target())).status).toBe(200)
  expect((await history(request(viewer), target('2'))).status).toBe(404)
  expect((await POST(request(editor, 'POST', record), target('2'))).status).toBe(404)
  expect((await POST(request(viewer, 'POST', record), target())).status).toBe(403)
  expect((await PATCH(request(viewer, 'PATCH', adjustment), { params: Promise.resolve({}) })).status).toBe(403)
  expect((await listAlerts(request(editor, 'GET', undefined, 'second'))).status).toBe(409)
})

it('调整提醒范围不改固定预警口径，超期只算待回复，追加开庭按案件去重', async () => {
  const patch = (days: number) => PATCH(request(editor, 'PATCH', { ...adjustment, days }), { params: Promise.resolve({}) })
  expect((await patch(366)).status).toBe(422)
  expect((await patch(120)).status).toBe(200)
  expect((await patch(60)).status).toBe(409)
  const now = new Date(2026, 11, 31, 12)
  await prisma.safetyInspection.update({ where: { id: 1 }, data: { replyDeadline: '2026-12-30' } })
  await prisma.legalEvent.createMany({ data: ['2026-12-31', '2027-01-06'].map(date => ({ caseId: 1, kind: 'hearing', date })) })
  const stats = await getWorkSummary('first', now)
  expect(stats).toMatchObject({ reminderDays: 120, reminderCount: 2, urgent: 0, warning: 1,
    rectifications: 1, overdueReplies: 1, hearings: 1 })
  expect(reminderBody(stats)).toBe('120 天内到期 2 本 · 整改回复超期 1 条 · 7 天内开庭 1 件')
  expect(await getWorkSummary('second', now)).toMatchObject({ reminderDays: 30, overdueReplies: 0, hearings: 0 })
  await prisma.safetyReport.create({ data: { inspectionId: 1, fileName: '回复.txt', category: 'reply',
    fileData: Buffer.from('x'), fileSize: 1, mimeType: 'text/plain' } })
  expect((await getWorkSummary('first', now)).overdueReplies).toBe(0)
})

it('跟进防止覆盖，续证后回到未跟进，旧历史仍可查阅', async () => {
  const post = (body: object) => POST(request(editor, 'POST', body), target())
  const active = async () => (await (await listAlerts(request(viewer))).json()).certs.find((c: { id:number }) => c.id === 1)
  expect((await post({ ...record, notifiedAt: null })).status).toBe(400)
  expect((await post({ ...record, notifiedAt: '2025-02-29T00:00' })).status).toBe(422)
  const response = await post(record)
  expect(response.status).toBe(201)
  const saved = await response.json()
  expect((await post(record)).status).toBe(409)
  expect((await active()).followUp).toMatchObject({ id: saved.id, status: '已通知', recordedBy: 'editor' })
  const complete = { ...record, previousId: saved.id, status: '已完成' }
  expect((await post(complete)).status).toBe(201)
  expect((await active()).followUp.status).toBe('已完成')
  await prisma.certificate.update({ where: { id: 1 }, data: { expiryDate: '2030-02-28' } })
  expect((await post(complete)).status).toBe(409)
  expect((await active()).followUp).toBeNull()
  const data = await (await history(request(viewer), target())).json()
  expect(data.followUps.map((row: { status: string }) => row.status)).toEqual(['已完成', '已通知'])
  expect(await prisma.opLog.count({ where: { action: '登记证件跟进' } })).toBe(2)
})
