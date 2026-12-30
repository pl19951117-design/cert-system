import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { GET as alerts } from '@/app/api/alerts/route'
import { GET as education } from '@/app/api/education/route'
import { GET as exams, POST as addExam } from '@/app/api/exams/route'
import { POST as admit } from '@/app/api/exams/[id]/admit/route'
import { GET as people, POST as addPerson } from '@/app/api/personnel/route'
import { GET as detail, PUT as editPerson } from '@/app/api/personnel/[id]/route'
import { POST as zip } from '@/app/api/personnel/attachments-zip/route'
import { GET as roster, POST as exportRoster } from '@/app/api/personnel/roster/route'
import { GET as reportFile } from '@/app/api/safety-inspections/[id]/reports/route'
import { GET as legalFile } from '@/app/api/legal-cases/[id]/files/route'
import { POST as safetyArchive } from '@/app/api/safety-inspections/archive/route'
import { POST as filesArchive } from '@/app/api/shared-files/archive/route'
import { GET as workItems } from '@/app/api/work-items/route'
import { defaultPolicy, type AccessPolicy } from '@/lib/access'
import { signToken } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
const { folder, file } = await vi.hoisted(async () => {
  const fs = await import('node:fs')
  const path = await import('node:path')
  const os = await import('node:os')
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'access-matrix-'))
  return { folder, file: path.join(folder, 'fixture.db') }
})
vi.mock('@/lib/prisma', async () => {
  const { PrismaClient } = await import('@prisma/client')
  return { prisma: new PrismaClient({ datasourceUrl: 'file:' + file.replaceAll('\\', '/') }) }
})

const ctx = { params: Promise.resolve({}) }
const byId = (id: number) => ({ params: Promise.resolve({ id: String(id) }) })
const accountId = 'A'
const idCard = '32010019990101001X'
const masked = '320***********001X'
let personId: number
let editor: string
let viewer: string

async function login(username: string, policy?: AccessPolicy, role = 'editor') {
  const user = await prisma.user.create({ data: {
    username, displayName: username, passwordHash: 'fixture', role, accessPolicy: policy ? JSON.stringify(policy) : null,
  } })
  return signToken({ userId: user.id, username, displayName: username, role })
}

function request(token: string, path: string, method = 'GET', body?: unknown, account = accountId) {
  return new NextRequest('http://localhost/api/' + path, {
    method, body: JSON.stringify(body),
    headers: {
      cookie: 'cert-session=' + token + '; cert-account=' + account,
      'X-Ledger-Account': account, 'Content-Type': 'application/json',
    },
  })
}

beforeAll(async () => {
  const db = new DatabaseSync(file)
  try {
    for (const dir of readdirSync('prisma/migrations').sort()) {
      if (!dir.endsWith('.toml')) db.exec(readFileSync(join('prisma/migrations', dir, 'migration.sql'), 'utf8'))
    }
  } finally { db.close() }
  editor = await login('legacy-editor')
  viewer = await login('legacy-viewer', undefined, 'viewer')
  await prisma.account.createMany({ data: [{ id: accountId }, { id: 'B' }] })
  const person = await prisma.person.create({ data: {
    accountId, name: '甲', idCard, certificates: { create: { certType: 'A', expiryDate: '2020-01-01' } },
  } })
  personId = person.id
  await prisma.exam.create({ data: { accountId, name: '甲', idCard, isPassed: '已通过' } })
  await prisma.legalCase.create({ data: { accountId, caseNo: '案一', result: '未结案' } })
})

afterAll(async () => {
  await prisma.$disconnect()
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
})

it('未配置权限的老账号保留角色默认值，查看员可查看、导出但不能新增', async () => {
  const insert = (token: string) => addPerson(request(token, 'personnel', 'POST', { name: '乙' }, 'B'), ctx)
  expect((await insert(viewer)).status).toBe(403)
  expect((await insert(editor)).status).toBe(201)
  expect(await (await people(request(viewer, 'personnel', 'GET', undefined, 'B'), ctx)).json()).toMatchObject([{ name: '乙' }])
  expect((await roster(request(viewer, 'personnel/roster'), ctx)).status).toBe(200)
})

it('按最新权限限制模块和账套，已有登录凭证也不能继续访问', async () => {
  const policy = defaultPolicy('editor')
  policy.accounts = [accountId]
  const token = await login('scoped', policy)
  expect((await people(request(token, 'personnel'), ctx)).status).toBe(200)
  expect((await people(request(token, 'personnel', 'GET', undefined, 'B'), ctx)).status).toBe(403)
  expect((await addPerson(request(token, 'personnel', 'POST', { name: '越界' }, 'B'), ctx)).status).toBe(403)
  expect(await prisma.person.count({ where: { name: '越界' } })).toBe(0)
  expect(await (await roster(request(token, 'personnel/roster'), ctx)).json()).toMatchObject([{ id: accountId }])
  expect((await exportRoster(request(token, 'personnel/roster', 'POST', ['A', 'B', 'C']), ctx)).status).toBe(403)
  policy.grants.personnel = []
  await prisma.user.update({ where: { username: 'scoped' }, data: { accessPolicy: JSON.stringify(policy) } })
  expect((await people(request(token, 'personnel'), ctx)).status).toBe(403)
  expect((await alerts(request(token, 'alerts?followUp=1'))).status).toBe(403)
  expect((await exams(request(token, 'exams'), ctx)).status).toBe(200)
})

it('人员、考试、继续教育及保存回执隐藏身份证，编辑其他字段时保留原值', async () => {
  const token = await login('masked', { ...defaultPolicy('editor'), maskId: true })
  const path = 'personnel/' + personId
  const person = await (await detail(request(token, path), byId(personId))).json()
  expect(person.idCard).toBe(masked)
  expect(await (await people(request(token, 'personnel'), ctx)).json()).toMatchObject([{ idCard: masked }])
  expect(await (await exams(request(token, 'exams'), ctx)).json()).toMatchObject([{ idCard: masked }])
  expect(await (await education(request(token, 'education?year=2020'), ctx)).json()).toMatchObject({ rows: [{ idCard: masked }] })
  const save = (card: string) => editPerson(request(token, path, 'PUT', {
    ...person, idCard: card, manager: '王工', expected: person,
  }), byId(personId))
  expect((await save('000000000000000000')).status).toBe(403)
  const updated = await save(masked)
  expect(updated.status).toBe(200)
  expect(await updated.json()).toMatchObject({ manager: '王工', idCard: masked })
  expect(await prisma.person.findUniqueOrThrow({ where: { id: personId } })).toMatchObject({ manager: '王工', idCard })
  expect((await roster(request(token, 'personnel/roster'), ctx)).status).toBe(403)
})

it('有查看和新增权限也不能在未授权导出时打包文件或导出名单', async () => {
  const policy = defaultPolicy('editor')
  for (const key of ['personnel', 'safety', 'files'] as const) policy.grants[key] = ['view', 'create']
  const token = await login('no-export', policy)
  expect((await people(request(token, 'personnel'), ctx)).status).toBe(200)
  expect((await roster(request(token, 'personnel/roster'), ctx)).status).toBe(403)
  expect((await zip(request(token, 'personnel/attachments-zip', 'POST', {}), ctx)).status).toBe(403)
  expect((await filesArchive(request(token, 'shared-files/archive', 'POST', {}), ctx)).status).toBe(403)
  expect((await safetyArchive(request(token, 'safety-inspections/archive', 'POST', {}), ctx)).status).toBe(403)
})

it('工作中心只返回有权查看的模块计数', async () => {
  const policy = defaultPolicy('editor')
  policy.grants.personnel = []
  policy.grants.legal = []
  const token = await login('limited-work', policy)
  const summary = async (session: string) => (await workItems(request(session, 'work-items'), ctx)).json()
  expect(await summary(editor)).toMatchObject({ expired: 1, openCases: 1, passedExams: 1 })
  expect(await summary(token)).toMatchObject({ expired: 0, openCases: 0, passedExams: 1 })
})

it('考试编辑员无新增人员证件权限时，准入和直接填报已取证均不能写入证件', async () => {
  const policy = defaultPolicy('editor')
  policy.grants.personnel = ['view']
  const token = await login('exam-editor', policy)
  const exam = await prisma.exam.findFirstOrThrow({ where: { accountId } })
  const cert = { certType: 'C3', certNo: 'C3-1', expiryDate: '2030-01-01' }
  const body = { expected: exam, linkPersonId: personId, cert }
  expect((await admit(request(token, 'exams/' + exam.id + '/admit', 'POST', body), byId(exam.id))).status).toBe(403)
  expect((await addExam(request(token, 'exams', 'POST', {
    personId, name: exam.name, idCard, isPassed: '已取证', ...cert,
  }), ctx)).status).toBe(403)
  expect(await prisma.certificate.count({ where: { personId } })).toBe(1)
  expect(await prisma.exam.count({ where: { accountId } })).toBe(1)
  expect(await prisma.exam.findUniqueOrThrow({ where: { id: exam.id } })).toMatchObject({ personId: null, certId: null })
})

it('仅有查看权限时可以预览安全和法务附件，不能借预览请求下载不支持的格式', async () => {
  const policy = defaultPolicy('editor')
  policy.grants.safety = ['view']
  policy.grants.legal = ['view']
  const token = await login('preview-only', policy)
  const inspection = await prisma.safetyInspection.create({ data: { accountId, projectName: '预览验证' } })
  const record = await prisma.legalCase.findFirstOrThrow({ where: { accountId } })
  for (const [fileName, mimeType, status] of [['a.pdf', 'application/pdf', 200], ['b.doc', 'application/msword', 403]] as const) {
    const data = { fileName, mimeType, fileData: Buffer.from('a'), fileSize: 1 }
    const report = await prisma.safetyReport.create({ data: { ...data, inspectionId: inspection.id } })
    const file = await prisma.legalFile.create({ data: { ...data, caseId: record.id, category: 'other' } })
    const reportUrl = 'safety-inspections/' + inspection.id + '/reports?report=' + report.id
    const caseUrl = 'legal-cases/' + record.id + '/files?file=' + file.id
    expect((await reportFile(request(token, reportUrl + '&inline=1'), byId(inspection.id))).status).toBe(status)
    expect((await legalFile(request(token, caseUrl + '&inline=1'), byId(record.id))).status).toBe(status)
    expect((await reportFile(request(token, reportUrl), byId(inspection.id))).status).toBe(403)
    expect((await legalFile(request(token, caseUrl), byId(record.id))).status).toBe(403)
    expect((await legalFile(request(editor, caseUrl), byId(record.id))).status).toBe(200)
  }
})
