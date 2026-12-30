import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { POST as setGrades } from '@/app/api/exams/results/route'
import { POST as admit } from '@/app/api/exams/[id]/admit/route'
import { PUT as edit, DELETE as remove } from '@/app/api/exams/[id]/route'
import { GET as education, PUT as register } from '@/app/api/education/route'
import { signToken } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
const { file, folder } = await vi.hoisted(async () => {
  const fs = await import('node:fs')
  const path = await import('node:path')
  const os = await import('node:os')
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'exam-flow-'))
  return { folder, file: path.join(folder, 'fixture.db') }
})
vi.mock('@/lib/prisma', async () => {
  const { PrismaClient } = await import('@prisma/client')
  return { prisma: new PrismaClient({ datasourceUrl: 'file:' + file.replaceAll('\\', '/') }) }
})

let editor = ''
let viewer = ''
const accountId = 'A'
const ctx = { params: Promise.resolve({}) }
const byId = (id: number) => ({ params: Promise.resolve({ id: String(id) }) })
const headers = (token = editor) => ({ cookie: 'cert-session=' + token + '; cert-account=A', 'X-Ledger-Account': 'A' })
const request = (body: unknown, token = editor) => new NextRequest('http://localhost/api/test', {
  method: 'POST', headers: headers(token), body: JSON.stringify(body),
})

beforeAll(async () => {
  const db = new DatabaseSync(file)
  try {
    for (const dir of readdirSync('prisma/migrations').sort()) {
      if (!dir.endsWith('.toml')) db.exec(readFileSync(join('prisma/migrations', dir, 'migration.sql'), 'utf8'))
    }
  } finally { db.close() }
  const login = async (role: string) => {
    const user = await prisma.user.create({ data: { username: role, displayName: role, passwordHash: 'fixture', role } })
    return signToken({ userId: user.id, username: role, displayName: role, role })
  }
  editor = await login('editor')
  viewer = await login('viewer')
  await prisma.account.createMany({ data: [{ id: 'A' }, { id: 'B' }] })
})

afterAll(async () => {
  await prisma.$disconnect()
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
})

it('批量成绩核对权限、账套、重复行和过期快照，部分冲突不改任何一行', async () => {
  const pending = async (name: string, accountId = 'A') => prisma.exam.create({ data: { accountId, name } })
  const a = await pending('甲')
  const b = await pending('乙')
  const other = await pending('丙', 'B')
  const pass = { id: a.id, expected: a, result: '已通过' }
  const fail = { id: b.id, expected: b, result: '未通过' }
  const submit = async (rows: unknown[], token?: string) => (await setGrades(request({ rows }, token), ctx)).status
  expect(await submit([pass], viewer)).toBe(403)
  expect(await submit([pass, pass])).toBe(422)
  expect(await submit([{ ...pass, result: '已取证' }])).toBe(422)
  expect(await submit([pass, { ...fail, id: other.id, expected: other }])).toBe(404)
  await prisma.exam.update({ where: { id: b.id }, data: { manager: '王工' } })
  expect(await submit([pass, fail])).toBe(409)
  expect((await prisma.exam.findUniqueOrThrow({ where: { id: a.id } })).isPassed).toBe('待考')
  const current = { ...fail, expected: { ...b, manager: '王工' } }
  expect(await submit([pass, current])).toBe(200)
  expect(await submit([pass, current])).toBe(409)
  const exams = await prisma.exam.findMany({ orderBy: { id: 'asc' }, where: { id: { in: [a.id, b.id, other.id] } } })
  expect(exams.map(e => e.isPassed)).toEqual(['已通过', '未通过', '待考'])
  expect(await submit([{ ...pass, expected: exams[0] }])).toBe(409)
  expect((await edit(request({ ...a, expected: a }), byId(a.id))).status).toBe(409)
  expect((await remove(request({ expected: a }), byId(a.id))).status).toBe(409)
  expect(await prisma.opLog.count({ where: { action: '批量录入成绩' } })).toBe(1)
})

it('准入前核对人员身份与证号，已准入后完善取证状态也只生成一本证件', async () => {
  const person = await prisma.person.create({ data: { accountId, name: '学员', idCard: '19X' } })
  const wrong = await prisma.person.create({ data: { accountId, name: '学员', idCard: '20X' } })
  const exam = await prisma.exam.create({ data: { accountId, name: '学员', idCard: '19x', isPassed: '已通过' } })
  const cert = { certNo: 'c3-1', certType: 'C3', expiryDate: '2028-01-01' }
  const attempt = async (linkPersonId: number) =>
    (await admit(request({ expected: exam, linkPersonId, cert }), byId(exam.id))).status
  expect(await attempt(wrong.id)).toBe(409)
  expect(await attempt(person.id)).toBe(201)
  expect(await attempt(person.id)).toBe(409)
  const current = await prisma.exam.findUniqueOrThrow({ where: { id: exam.id } })
  const update = { ...current, expected: current, isPassed: '已取证' }
  expect((await edit(request(update), byId(exam.id))).status).toBe(200)
  const duplicate = await prisma.exam.create({ data: { accountId, name: '学员', isPassed: '已通过' } })
  expect((await admit(request({ linkPersonId: person.id, cert: { ...cert, certNo: ' C3-1 ' } }), byId(duplicate.id))).status).toBe(409)
  expect(await prisma.certificate.count({ where: { personId: person.id } })).toBe(1)
})

it('续证目标有变动时不以旧信息覆盖人员库', async () => {
  const person = await prisma.person.create({ data: { accountId, name: '续证' } })
  const cert = await prisma.certificate.create({ data: { personId: person.id, certNo: 'A7', expiryDate: '2027-12-10' } })
  const exam = await prisma.exam.create({ data: { accountId, name: person.name, personId: person.id, certId: cert.id, isPassed: '已通过' } })
  const renewal = { ...exam, expected: exam, isPassed: '已取证', expectedTarget: cert, expiryDate: '2029-12-10' }
  const actual = await prisma.certificate.update({ where: { id: cert.id }, data: { issuer: '调整后' } })
  expect((await edit(request(renewal), byId(exam.id))).status).toBe(409)
  expect((await edit(request({ ...renewal, expectedTarget: actual }), byId(exam.id))).status).toBe(200)
  expect(await prisma.certificate.findUnique({ where: { id: cert.id } })).toMatchObject({ issuer: '调整后', expiryDate: '2029-12-10' })
  expect(await prisma.certHistory.count({ where: { certId: cert.id } })).toBe(1)
})

it('继续教育批量登记遇到他人修改或证件延期时整批中止', async () => {
  const person = await prisma.person.create({ data: { accountId, name: '教育' } })
  const create = () => prisma.certificate.create({ data: { personId: person.id, expiryDate: '2031-01-01' } })
  const a = await create(), b = await create()
  const list = async () => (await (await education(new NextRequest('http://localhost/api/education?year=2031', { headers: headers() }), ctx)).json()).rows
  const rows = await list()
  expect(rows).toHaveLength(2)
  const body = { year: 2031, attended: true, certIds: [a.id, b.id], expected: rows }
  expect((await register(request(body, viewer), ctx)).status).toBe(403)
  expect((await register(request({ ...body, certIds: [a.id] }), ctx)).status).toBe(200)
  expect((await register(request(body), ctx)).status).toBe(409)
  const expected = await list()
  await prisma.certificate.update({ where: { id: a.id }, data: { expiryDate: '2034-01-01' } })
  expect((await register(request({ ...body, expected }), ctx)).status).toBe(409)
  expect(await prisma.certEducation.count({ where: { year: 2031 } })).toBe(1)
})
