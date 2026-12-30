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
import { defaultPolicy, maskIdCard, type Action } from '@/lib/access'
import { GET as companies, POST as roster } from '@/app/api/personnel/roster/route'
import { POST as sync } from '@/app/api/personnel/sync-social/route'
import { PUT as updateCert, DELETE as removeCert } from '@/app/api/personnel/[id]/certs/[certId]/route'
import { POST as extendCert } from '@/app/api/personnel/[id]/certs/[certId]/extend/route'
import { GET as profile, PUT as updatePerson, DELETE as removePerson } from '@/app/api/personnel/[id]/route'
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
const req = (body: unknown, token = editor, path = '/batch', method = 'POST') => new NextRequest('http://localhost/api/personnel' + path, {
  headers: { cookie: 'cert-session=' + token + '; cert-account=A', 'X-Ledger-Account': 'A' },
  method, body: method === 'GET' ? undefined : JSON.stringify(body),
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
  expect((await zip(req({ ids }, editor, '/attachments-zip'), ctx)).status).toBe(404)
  expect((await zip(req({ ids: [a.id] }, editor, '/attachments-zip'), ctx)).status).toBe(404)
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
  const created = await create(req({ name: '学员', idCard: '111X', firstCert: { certType: 'B', certNo: 'C1' } }, editor, ''), ctx)
  const { id } = await created.json()
  const cert = await prisma.certificate.findFirstOrThrow({ where: { personId: id } })
  await prisma.exam.createMany({ data: ['A', 'B'].map(accountId => ({ accountId, personId: id, name: '学员' })) })
  await prisma.certEducation.create({ data: { accountId: 'A', certId: cert.id, year: 2026, attended: true } })
  const result = await profile(req({}, viewer, '/' + id, 'GET'), { params: Promise.resolve({ id: String(id) }) })
  expect(await result.json()).toMatchObject({
    employmentStatus: '在职', certificates: [{ certNo: 'C1' }], exams: [{ isPassed: '待考' }],
    educations: [{ year: 2026, attended: true, certificate: { certNo: 'C1' } }],
  })
  await prisma.person.create({ data: { accountId: 'B', name: '外部人员', idCard: '111X' } })
  const found = await duplicates(req({ idCard: '111x', certificates: [{ certNo: 'c 1' }] }, editor, '/duplicates'), ctx)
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
  const response = await zip(req({ ids: [p.id] }, viewer, '/attachments-zip'), ctx)
  const archive = await JSZip.loadAsync(await response.arrayBuffer())
  const files = Object.values(archive.files).filter(item => !item.dir)
  expect(files).toHaveLength(2)
  expect(await files.find(f => f.name.includes('甲_员工/个人附件/'))?.async('string')).toBe('磁盘')
  expect(await files.find(f => f.name.includes('-B/'))?.async('string')).toBe('旧库')
})

it('人员导入只为实际新增的证件记录时间线', async () => {
  const rows = [{ 姓名: '导入', 身份证号: '11010519491231002X', 证件类别: 'A', 证件编号: 'A2026' }]
  expect((await importRows(req(rows, editor, '/import'), ctx)).ok).toBe(true)
  expect((await importRows(req(rows, editor, '/import'), ctx)).ok).toBe(true)
  const history = await prisma.certHistory.findMany({ where: { certNo: 'A2026' } })
  expect(history).toMatchObject([{ action: '创建', changedBy: '甲', note: '人员导入' }])
})


async function restricted(name: string, grants: Action[], maskId = false) {
  const policy = defaultPolicy('editor')
  policy.accounts = ['A']
  policy.maskId = maskId
  policy.grants.exams = []
  policy.grants.personnel = grants
  const user = await prisma.user.create({ data: {
    username: name, displayName: name, role: 'editor', passwordHash: 'test', accessPolicy: JSON.stringify(policy),
  } })
  return signToken({ userId: user.id, username: name, displayName: name, role: 'editor' })
}

const target = (id: number) => ({ params: Promise.resolve({ id: String(id) }) })

it('人员和多本证件一次保存，任一证件发生变化则拒绝整批写入', async () => {
  const p = await person('联合编辑')
  const a = await prisma.certificate.create({ data: { personId: p.id, certType: 'A', issuer: '原发证机关' } })
  const b = await prisma.certificate.create({ data: { personId: p.id, certType: 'B' } })
  const changes = [{ expected: a, certType: 'A', issuer: '新发证机关' }, { expected: b, certType: 'B', issuer: '省厅' }]
  const update = () => updatePerson(req({
    ...p, manager: '负责人', expected: p, certChanges: changes,
  }, editor, '/' + p.id, 'PUT'), target(p.id))
  await prisma.certificate.update({ where: { id: b.id }, data: { issuer: '同事' } })
  expect((await update()).status).toBe(409)
  expect((await prisma.person.findUniqueOrThrow({ where: { id: p.id } })).manager).toBeNull()
  expect((await prisma.certificate.findUniqueOrThrow({ where: { id: a.id } })).issuer).toBe('原发证机关')
  expect(await prisma.certHistory.count({ where: { certId: a.id } })).toBe(0)
  changes[1].expected = { ...b, issuer: '同事' }
  expect((await update()).status).toBe(200)
  expect((await update()).status).toBe(409)
  expect(await prisma.certHistory.count({ where: { personId: p.id } })).toBe(2)
  const history = await prisma.opLog.findFirstOrThrow({ where: { action: '修改人员', target: '联合编辑(#' + p.id + ')' } })
  expect(JSON.parse(history.detail!)).toMatchObject({ changes: { manager: { from: null, to: '负责人' } } })
  const stale = req({ expected: p }, editor, '/' + p.id, 'DELETE')
  expect((await removePerson(stale, target(p.id))).status).toBe(409)
})

it('过期快照阻止重复延期、覆盖他人证件和删除已变更的证件', async () => {
  const p = await person('延期')
  const cert = await prisma.certificate.create({ data: { personId: p.id, certType: 'C1', expiryDate: '2028-02-29' } })
  const url = '/' + p.id + '/certs/' + cert.id
  const params = { params: Promise.resolve({ id: String(p.id), certId: String(cert.id) }) }
  const extend = () => extendCert(req({ expected: cert }, editor, url + '/extend'), params)
  expect((await extend()).status).toBe(200)
  expect((await extend()).status).toBe(409)
  expect((await updateCert(req({ ...cert, expected: cert }, editor, url, 'PUT'), params)).status).toBe(409)
  expect((await removeCert(req({ expected: cert }, editor, url, 'DELETE'), params)).status).toBe(409)
  const current = await prisma.certificate.findUniqueOrThrow({ where: { id: cert.id } })
  expect(current).toMatchObject({ expiryDate: '2031-02-28', deletedAt: null })
  expect((await removeCert(req({ expected: current }, editor, url, 'DELETE'), params)).status).toBe(204)
})

it('脱敏账号不见考试与教育，不能回写掩码或借模板和社保读取号码', async () => {
  const token = await restricted('masked', ['view', 'edit', 'create', 'export'], true)
  const idCard = '11010519491231002X'
  const p = await prisma.person.create({ data: { accountId: 'A', name: '脱敏', idCard,
    exams: { create: { accountId: 'A', name: '脱敏' } },
    certificates: { create: { certType: 'A', educations: { create: { year: 2028, accountId: 'A' } } } },
  } })
  const path = '/' + p.id
  const expected = await (await profile(req(null, token, path, 'GET'), target(p.id))).json()
  expect(expected).toMatchObject({ idCard: maskIdCard(idCard), exams: [], educations: [] })
  const save = (value: string) => updatePerson(req({
    ...expected, expected, idCard: value, manager: '经办人',
  }, token, path, 'PUT'), target(p.id))
  expect((await save('110105194912310010')).status).toBe(403)
  expect((await save(expected.idCard)).status).toBe(200)
  expect((await prisma.person.findUniqueOrThrow({ where: { id: p.id } })).idCard).toBe(idCard)
  expect((await sync(req({}, token, '/sync-social'), ctx)).status).toBe(403)
  expect((await roster(req(['A', 'B', 'C'], token, '/roster'), ctx)).status).toBe(403)
  expect((await importRows(req([{ 姓名: '新人员' }], token, '/import'), ctx)).status).toBe(403)
  expect((await create(req({ name: '新人员', idCard: expected.idCard }, token, ''), ctx)).status).toBe(400)
})

it('三公司名单限已授权账套。按身份证导入时逐项检查新增和修改权限并在失败时回滚', async () => {
  const token = await restricted('edit_only', ['view', 'edit', 'export'])
  const add = await restricted('create_only', ['view', 'create'])
  const idCard = '110105199003070080'
  const p = await prisma.person.create({ data: { accountId: 'A', name: '编辑前', idCard } })
  const update = { 姓名: '编辑后', 身份证号: idCard }
  const bySheet = (user: string, rows: object[]) => importRows(req({ rows, mode: 'update' }, user, '/import'), ctx)
  expect(await (await companies(req(null, token, '/roster', 'GET'), ctx)).json()).toEqual([{ id: 'A', displayName: null }])
  expect((await roster(req(['A', 'B', 'C'], token, '/roster'), ctx)).status).toBe(403)
  expect((await bySheet(add, [update])).status).toBe(403)
  expect((await bySheet(token, [update, { 姓名: '新增测试' }])).status).toBe(403)
  expect((await bySheet(token, [{ ...update, 证件类别: 'B' }])).status).toBe(403)
  expect((await prisma.person.findUniqueOrThrow({ where: { id: p.id } })).name).toBe('编辑前')
  expect((await bySheet(token, [update])).status).toBe(200)
  const stale = req({ rows: [update], mode: 'update', expected: [p] }, token, '/import')
  expect((await importRows(stale, ctx)).status).toBe(409)
  const mismatch = req({ rows: [update], mode: 'update', expected: [] }, token, '/import')
  expect((await importRows(mismatch, ctx)).status).toBe(409)
  const audit = await prisma.opLog.findFirstOrThrow({ where: { username: 'edit_only', action: '导入人员' } })
  expect(audit.detail).toContain('编辑前')
  expect(audit.detail).not.toContain(idCard)
})
