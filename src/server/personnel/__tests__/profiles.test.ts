import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import JSZip from 'jszip'
import { prisma } from '@/lib/prisma'
import { getAttachmentsDir } from '@/lib/attachments'
import { signToken } from '@/lib/auth'
import { POST as edit } from '@/app/api/personnel/batch/route'
import { POST as zip } from '@/app/api/personnel/attachments-zip/route'
import { POST as duplicates } from '@/app/api/personnel/duplicates/route'
import { GET as profile } from '@/app/api/personnel/[id]/route'
import { POST as importRows } from '@/app/api/personnel/import/route'
import { POST as create } from '@/app/api/personnel/route'
import { batchSchema, updateBatch } from '../batch'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
const { folder, file } = await vi.hoisted(async () => {
  const fs = await import('node:fs')
  const path = await import('node:path')
  const os = await import('node:os')
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'personnel-tests-'))
  return { folder, file: path.join(folder, 'test.db') }
})
vi.mock('@/lib/prisma', async () => {
  const { PrismaClient } = await import('@prisma/client')
  return { prisma: new PrismaClient({ datasourceUrl: 'file:' + file.replaceAll('\\', '/') }) }
})

const actor = { username: 'editor', role: 'editor', userId: 1, displayName: '甲' }
let editor = ''
let viewer = ''
const ctx = { params: Promise.resolve({}) }
const req = (body: unknown, token = editor) => new NextRequest('http://localhost/api/personnel', {
  headers: { cookie: 'cert-session=' + token + '; cert-account=A', 'X-Ledger-Account': 'A' },
  method: 'POST', body: JSON.stringify(body),
})
const person = (name: string, accountId = 'A') => prisma.person.create({ data: { name, accountId } })

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', 'file:' + file.replaceAll('\\', '/'))
  const db = new DatabaseSync(file)
  try {
    for (const d of readdirSync('prisma/migrations').sort()) {
      if (!d.endsWith('.toml')) db.exec(readFileSync(join('prisma/migrations', d, 'migration.sql'), 'utf8'))
    }
    db.exec("INSERT INTO User (username, displayName, passwordHash, role) VALUES ('editor','甲','test','editor'),('viewer','乙','test','viewer')")
  } finally { db.close() }
  await prisma.account.createMany({ data: [{ id: 'A' }, { id: 'B' }] })
  editor = await signToken(actor)
  viewer = await signToken({ userId: 2, username: 'viewer', role: 'viewer', displayName: '乙' })
})

afterAll(async () => {
  await prisma.$disconnect()
  vi.unstubAllEnvs()
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
})

it('批量预览不改数据，跳过相同值，提交时拒绝过期预览', async () => {
  const a = await person('甲')
  const b = await person('乙')
  const input = { ids: [a.id, b.id], patch: { manager: '主管', employmentStatus: '退休' } }
  expect((await edit(req(input, viewer), ctx)).status).toBe(403)
  const preview = await (await edit(req(input), ctx)).json()
  expect(preview.updated).toBe(0)
  expect(preview.changes).toHaveLength(2)
  expect(await prisma.person.count({ where: { employmentStatus: '退休' } })).toBe(0)
  await prisma.person.update({ where: { id: a.id }, data: input.patch })
  expect((await edit(req({ ...input, revision: preview.revision }), ctx)).status).toBe(409)
  const next = await (await edit(req(input), ctx)).json()
  expect(next.changes).toHaveLength(1)
  expect(next.changes[0]).toMatchObject({ id: b.id, before: { manager: null, employmentStatus: '在职' } })
  const saved = await edit(req({ ...input, revision: next.revision }), ctx)
  expect(await saved.json()).toMatchObject({ updated: 1 })
  expect(await prisma.person.count({ where: input.patch })).toBe(2)
  expect(await prisma.opLog.count({ where: { action: '批量修改人员' } })).toBe(1)
})

it('拒绝跨账套选人和无效状态，不允许写入其他字段', async () => {
  const a = await person('甲')
  const b = await person('乙', 'B')
  const ids = [a.id, b.id]
  expect((await edit(req({ ids, patch: { manager: '主管' } }), ctx)).status).toBe(404)
  expect((await zip(req({ ids }), ctx)).status).toBe(404)
  expect((await zip(req({ ids: [a.id] }), ctx)).status).toBe(404)
  for (const patch of [{ name: '改名' }, { employmentStatus: '其他' }, {}]) {
    expect(batchSchema.safeParse({ ids, patch }).success).toBe(false)
  }
  expect(batchSchema.safeParse({ ids: [1, 1], patch: { manager: '主管' } }).success).toBe(false)
})

it('审计失败时批量变更全部回滚', async () => {
  const a = await person('事务甲')
  const b = await person('事务乙')
  const ids = [a.id, b.id]
  const input = { ids, patch: { socialSecurity: '已参保' } }
  const { revision } = await updateBatch(input, 'A', actor)
  await prisma.$executeRawUnsafe("CREATE TRIGGER fail_batch BEFORE INSERT ON OpLog BEGIN SELECT RAISE(ABORT,'fixture'); END")
  try {
    await expect(updateBatch({ ...input, revision }, 'A', actor)).rejects.toThrow()
  } finally { await prisma.$executeRawUnsafe('DROP TRIGGER fail_batch') }
  expect(await prisma.person.count({ where: { id: { in: ids }, socialSecurity: null } })).toBe(2)
})

it('首证和人员同时建立，档案仅展示已关联且同账套的考试和继续教育', async () => {
  const created = await create(req({ name: '学员', idCard: '111X', firstCert: { certType: 'B', certNo: 'C1' } }), ctx)
  const { id } = await created.json()
  const cert = await prisma.certificate.findFirstOrThrow({ where: { personId: id } })
  await prisma.exam.createMany({ data: ['A', 'B'].map(accountId => ({ accountId, personId: id, name: '学员' })) })
  await prisma.certEducation.create({ data: { accountId: 'A', certId: cert.id, year: 2026, attended: true } })
  const result = await profile(req({}, viewer), { params: Promise.resolve({ id: String(id) }) })
  expect(await result.json()).toMatchObject({
    employmentStatus: '在职', certificates: [{ certNo: 'C1' }], exams: [{ isPassed: '待考' }],
    educations: [{ year: 2026, attended: true, certificate: { certNo: 'C1' } }],
  })
  await prisma.person.create({ data: { accountId: 'B', name: '外部人员', idCard: '111X' } })
  const found = await duplicates(req({ idCard: '111x', certificates: [{ certNo: 'c 1' }] }), ctx)
  const { warnings } = await found.json()
  expect(warnings).toHaveLength(2)
  expect(warnings.join()).not.toContain('外部人员')
})

it('ZIP 兼容磁盘和旧库附件，个人和证件分目录，不包含已删除证件附件', async () => {
  const p = await person('甲/员工')
  const cert = await prisma.certificate.create({ data: { personId: p.id, certType: 'B' } })
  const old = await prisma.certificate.create({ data: { personId: p.id, certType: 'C', deletedAt: new Date() } })
  writeFileSync(join(getAttachmentsDir(), 'one.txt'), '磁盘')
  await prisma.attachment.createMany({ data: [
    { personId: p.id, filePath: 'one.txt', fileName: 'A.txt' },
    { personId: p.id, certId: cert.id, fileData: Buffer.from('旧库'), fileName: 'A.txt' },
    { personId: p.id, certId: old.id, fileData: Buffer.from('不展示'), fileName: '旧证.txt' },
  ] })
  const response = await zip(req({ ids: [p.id] }, viewer), ctx)
  const archive = await JSZip.loadAsync(await response.arrayBuffer())
  const files = Object.values(archive.files).filter(item => !item.dir)
  expect(files).toHaveLength(2)
  expect(await files.find(f => f.name.includes('甲_员工/个人附件/'))?.async('string')).toBe('磁盘')
  expect(await files.find(f => f.name.includes('-B/'))?.async('string')).toBe('旧库')
})

it('人员导入只为实际新增的证件记录时间线', async () => {
  const rows = [{ 姓名: '导入', 身份证号: '11010519491231002X', 证件类别: 'A', 证件编号: 'A2026' }]
  expect((await importRows(req(rows), ctx)).ok).toBe(true)
  expect((await importRows(req(rows), ctx)).ok).toBe(true)
  const history = await prisma.certHistory.findMany({ where: { certNo: 'A2026' } })
  expect(history).toMatchObject([{ action: '创建', changedBy: '甲', note: '人员导入' }])
})
