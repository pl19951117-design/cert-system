import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { NextRequest } from 'next/server'
import * as backups from '@/lib/backup'
import { prisma } from '@/lib/prisma'
import { getAccountId, getSessionFromRequest, signToken } from '@/lib/auth'
import { DELETE as deleteAccount } from '@/app/api/admin/accounts/[id]/route'
import { POST as recycle } from '@/app/api/recycle/route'
import { POST as importPersonnel } from '@/app/api/personnel/import/route'
import { POST as syncSocial } from '@/app/api/personnel/sync-social/route'
import { PUT as editSafety } from '@/app/api/safety-inspections/[id]/route'
import { PUT as editLegal } from '@/app/api/legal-cases/[id]/route'
import { POST as importSafety } from '@/app/api/safety-inspections/import/route'
import { POST as importLegal } from '@/app/api/legal-cases/import/route'
import { POST as upload } from '@/app/api/personnel/[id]/attachments/route'
import { GET as readAttachment, DELETE as removeAttachment } from '@/app/api/personnel/[id]/attachments/[attId]/route'
import { saveExam } from '@/lib/exam-cert'
import { examFormSchema } from '@/server/exams/schemas'
import { admitExam, admitSchema } from '@/server/exams/admit'
import { ensureSoftDeleteSchema } from '@/lib/schema-guard'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
const { file, folder } = await vi.hoisted(async () => {
  const fs = await import('node:fs')
  const path = await import('node:path')
  const os = await import('node:os')
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-check-'))
  return { folder, file: path.join(folder, 'test.db') }
})
vi.mock('@/lib/prisma', async () => {
  const { PrismaClient } = await import('@prisma/client')
  return { prisma: new PrismaClient({ datasourceUrl: 'file:' + file.replaceAll('\\','/') }) }
})
const request = (token: string, body: unknown = {}, account = '') =>
  new NextRequest('http://localhost/api/test', { method: 'POST', body: JSON.stringify(body),
    headers: { cookie: `cert-session=${token}; cert-account=${encodeURIComponent(account)}` } })
const context = { params: Promise.resolve({}) }
let viewer = ''
let editor = ''

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', 'file:' + file.replaceAll('\\','/'))
  const db = new DatabaseSync(file)
  try {
    for (const dir of readdirSync('prisma/migrations').sort()) {
      if (dir.endsWith('.toml') || dir.endsWith('user_session_version')) continue
      db.exec(readFileSync(join('prisma/migrations', dir, 'migration.sql'), 'utf8'))
    }
    db.exec("INSERT INTO User (username, displayName, passwordHash, role) VALUES ('editor','甲','test','editor'),('viewer','乙','test','viewer')")
  } finally { db.close() }
  await ensureSoftDeleteSchema()
  await ensureSoftDeleteSchema()
  await prisma.account.create({data: {id: '最早', createdAt: new Date(2022,0,1)}})
  await prisma.account.create({data: {id: '优先', sortOrder: 1}})
  editor = await signToken({ userId: 1, username:'editor', role:'editor', displayName:'甲' })
  viewer = await signToken({ userId: 2, username:'viewer', role:'viewer', displayName:'乙' })
})

afterAll(async () => {
  await prisma.$disconnect()
  vi.unstubAllEnvs()
  rmSync(folder, { recursive:true, force:true, maxRetries:5 })
})

it('uses the sidebar order unless a different valid account is selected', async () => {
  expect(await getAccountId(request(editor))).toBe('优先')
  expect(await getAccountId(request(editor, {}, '最早'))).toBe('最早')
})

it('rejects read-only imports and social updates', async () => {
  expect((await importPersonnel(request(viewer, []), context)).status).toBe(403)
  expect((await syncSocial(request(viewer, []), context)).status).toBe(403)
})

it('rejects an existing session after user deactivation', async () => {
  try {
    await prisma.user.update({ where:{id:2}, data:{ isActive:false } })
    expect(await getSessionFromRequest(request(viewer))).toBeNull()
    await prisma.user.update({ where:{id:2}, data:{ isActive:true, sessionVersion:1 } })
    expect(await getSessionFromRequest(request(viewer))).toBeNull()
  } finally {
    await prisma.user.update({ where:{id:2}, data:{ isActive:true, sessionVersion:0 } })
  }
})

it('re-importing personnel preserves expiry and skips identical numbered certificates', async () => {
  const rows = [{ 姓名:'示例', 身份证号:'320000198001011234', 证件类别:'C1', 证件编号:'001', 有效期:'2028-02-29' }]
  for (let i=0; i<2; i++) expect((await importPersonnel(request(editor, rows), context)).ok).toBe(true)
  expect(await prisma.certificate.findMany({ where:{ certNo:'001' }, select:{ expiryDate:true } })).toEqual([{ expiryDate:'2028-02-29' }])
})

it('deduplicates exact records within the batch and database while preserving later inspections', async () => {
  const row = { projectName:'甲', inspectionDate:'2026-01-02' }
  const result = await importSafety(request(editor, { rows:[row,row,{...row,inspectionDate:'2026-01-03'}] }), context)
  expect(await result.json()).toMatchObject({ imported:2, skipped:1 })
  const rows = [{ caseNo:'001', party:'乙' }]
  await importLegal(request(editor,{rows}),context)
  expect(await (await importLegal(request(editor,{rows}),context)).json()).toMatchObject({ imported:0, skipped:1 })
  expect(await (await importLegal(request(editor,{rows},'最早'),context)).json()).toMatchObject({ imported:1 })
})

const actor = { userId:1, username:'editor', role:'editor', displayName:'甲' }
const addPerson = (name: string, accountId = '优先') => prisma.person.create({ data: { accountId, name } })

it('issues once and prevents an edit from overwriting the linked certificate', async () => {
  const person = await addPerson('学员')
  const input = examFormSchema.parse({ name:person.name, personId:person.id, isPassed:'已取证',
    certNo:'B-999', certType:'B', expiryDate:'2030-01-01' })
  await expect(saveExam(input, '最早', actor)).rejects.toThrow('关联人员不存在')
  const exam = await saveExam(input, '优先', actor)
  expect(exam.certLinked).toBe(true)
  const edit = { ...input, certId:exam.certId, manager:'负责人' }
  expect((await saveExam(edit, '优先', actor, exam.id)).manager).toBe('负责人')
  await expect(saveExam({ ...edit, expiryDate:'2032-01-01' }, '优先', actor, exam.id)).rejects.toThrow('已生成证件')
  await expect(saveExam(input, '优先', actor)).rejects.toThrow('已有同编号证件')
  expect(await prisma.exam.count({where:{personId:person.id}})).toBe(1)
  expect(await prisma.certificate.count({where:{personId:person.id}})).toBe(1)
})

it('rolls back the exam, person and certificate if certificate history fails', async () => {
  const person = await addPerson('事务')
  const cert = { certType:'C1', certNo:'FAIL-1', expiryDate:'2030-02-28' }
  const input = examFormSchema.parse({ ...cert, name:person.name, personId:person.id, isPassed:'已取证' })
  const exam = await prisma.exam.create({data:{ accountId:'优先', name:'待准入', isPassed:'已通过' }})
  const admission = admitSchema.parse({ person:{ name:exam.name }, cert })
  await prisma.$executeRawUnsafe("CREATE TRIGGER history_failure BEFORE INSERT ON CertHistory BEGIN SELECT RAISE(ABORT,'fixture'); END")
  try {
    await expect(saveExam(input,'优先',actor)).rejects.toThrow()
    await expect(admitExam(exam.id,admission,'优先',actor)).rejects.toThrow()
    expect(await prisma.certificate.count({where:{certNo:cert.certNo}})).toBe(0)
    expect(await prisma.exam.count({where:{personId:person.id}})).toBe(0)
    expect(await prisma.person.count({where:{name:'待准入'}})).toBe(0)
  } finally {
    await prisma.$executeRawUnsafe('DROP TRIGGER history_failure')
  }
  const result = await admitExam(exam.id,admission,'优先',actor)
  expect(result.certId).toBeTruthy()
  await expect(admitExam(exam.id,admission,'优先',actor)).rejects.toThrow('无需重复准入')
  expect(await prisma.certificate.count({where:{certNo:cert.certNo}})).toBe(1)
})

it('previews social changes and stops stale or unmatched lists before any writes', async () => {
  const idCard = '320000199010100019'
  const person = await prisma.person.create({data:{accountId:'最早',name:'参保',idCard}})
  const current = () => prisma.person.findUniqueOrThrow({ where:{id:person.id} })
  const rows = [{ 身份证号:idCard }]
  const sync = (body:unknown) => syncSocial(request(editor, body, '最早'),context)
  expect((await sync({rows:[{身份证号:'未匹配'}],preview:true})).status).toBe(400)
  expect((await sync({rows,preview:false})).status).toBe(422)
  const plan = await (await sync({rows,preview:true})).json()
  expect(plan).toMatchObject({changed:1, matched:1})
  expect((await current()).socialSecurity).toBeNull()
  await prisma.person.update({where:{id:person.id},data:{socialSecurity:'调整中'}})
  expect((await sync({rows,preview:false,revision:plan.revision})).status).toBe(409)
  expect((await current()).socialSecurity).toBe('调整中')
  const latest = await (await sync({rows,preview:true})).json()
  expect((await sync({rows,preview:false,revision:latest.revision})).ok).toBe(true)
  expect((await current()).socialSecurity).toBe('已参保')
})

it('scopes attachment uploads, downloads and deletion to the correct person and account', async () => {
  const person = await addPerson('持证人')
  const other = await addPerson('其他人员')
  const cert = await prisma.certificate.create({ data:{ personId:person.id, certNo:'DOC-1' } })
  const send = (id:number) => {
    const body = new FormData()
    body.set('certId',String(cert.id))
    body.set('file',new Blob(['content']),'资料.txt')
    const req = new NextRequest('http://localhost/api/test',{method:'POST',body,headers:{ cookie:'cert-session='+editor }})
    return upload(req,{params:Promise.resolve({id:String(id)})})
  }
  const files = () => readdirSync(join(folder,'attachments'))
  expect((await send(other.id)).status).toBe(404)
  expect(files()).toHaveLength(0)
  const file = await (await send(person.id)).json()
  const ctx = (id:number) => ({params:Promise.resolve({id:String(id),attId:String(file.id)})})
  expect((await removeAttachment(request(editor),ctx(other.id))).status).toBe(404)
  expect((await readAttachment(request(editor,{},'最早'),ctx(person.id))).status).toBe(404)
  expect(await (await readAttachment(request(editor),ctx(person.id))).text()).toBe('content')
  expect((await removeAttachment(request(editor),ctx(person.id))).ok).toBe(true)
  expect(files()).toHaveLength(0)
})

it('keeps multiple certificates for a new person in skip mode and recognizes lowercase x', async () => {
  const id = '32000019901010001X'
  const rows = ['A-1','C-3'].map((number, i) => ({
    姓名:'同人多证', 身份证号:i ? id : id.toLowerCase(), 证件编号:number, 证件类别:i ? 'C' : 'A',
  }))
  const run = () => importPersonnel(request(editor, {rows,mode:'skip'}),context)
  expect((await run()).ok).toBe(true)
  expect((await run()).ok).toBe(true)
  const people = await prisma.person.findMany({where:{name:'同人多证'},include:{certificates:true}})
  expect(people).toHaveLength(1)
  expect(people[0].certificates.map(c=>c.certNo).sort()).toEqual(['A-1','C-3'])
})

it('refuses writes for a removed account or an old page after another tab switches accounts', async () => {
  expect(await getAccountId(request(editor,{},'已删除'))).toBe('')
  const req = request(editor,[{姓名:'未保存'}],'最早')
  req.headers.set('x-ledger-account',encodeURIComponent('优先'))
  expect((await importPersonnel(req,context)).status).toBe(409)
  expect(await prisma.person.count({where:{name:'未保存'}})).toBe(0)
})

it('only purges a record that is still in the recycle bin of this account', async () => {
  const person = await addPerson('回收')
  const run = (account = '优先') => recycle(request(editor,{action:'purge',type:'person',id:person.id},account))
  expect((await run()).status).toBe(404)
  await prisma.person.update({where:{id:person.id},data:{deletedAt:new Date()}})
  expect((await run('最早')).status).toBe(404)
  expect((await run()).ok).toBe(true)
  expect(await prisma.person.findUnique({where:{id:person.id}})).toBeNull()
})

it('stops an outdated safety or legal form from overwriting a newer edit', async () => {
  const common = { manager:'原负责人', amount:'123.45', orgName:null }
  const safety = { ...common, projectName:'并行修改', inspectionDate:null }
  const legal = { ...common, caseNo:'并行修改', party:null, businessCategory:null, caseType:null, hearingDate:null, result:null }
  const inspection = await prisma.safetyInspection.create({ data:{accountId:'优先', ...safety} })
  const lawsuit = await prisma.legalCase.create({ data:{accountId:'优先', ...legal} })
  for (const [id, previous, edit] of [[inspection.id,safety,editSafety],[lawsuit.id,legal,editLegal]] as const) {
    const save = (manager:string) => edit(request(editor,{ ...previous, manager, previous }),{params:Promise.resolve({id:String(id)})})
    expect((await save('第一位')).ok).toBe(true)
    expect((await save('第二位')).status).toBe(409)
  }
  expect((await prisma.safetyInspection.findUniqueOrThrow({where:{id:inspection.id}})).manager).toBe('第一位')
  expect((await prisma.legalCase.findUniqueOrThrow({where:{id:lawsuit.id}})).manager).toBe('第一位')
})

it('keeps a snapshot with the original data before deleting a test account', async () => {
  const id = '临时删除演练'
  const params = Promise.resolve({id})
  await prisma.account.create({data:{id}})
  const person = await addPerson('演练', id)
  expect((await deleteAccount(request(editor),{params})).status).toBe(403)
  const user = await prisma.user.create({data:{username:'test_admin',role:'super_admin',passwordHash:'test',displayName:'管理'}})
  const token = await signToken({ userId:user.id, username:user.username, role:user.role, displayName:user.displayName })
  const failure = vi.spyOn(backups, 'createBackup').mockRejectedValueOnce(new Error('fixture'))
  try {
    expect((await deleteAccount(request(token),{params})).status).toBe(500)
    expect(await prisma.person.findUnique({where:{id:person.id}})).not.toBeNull()
  } finally { failure.mockRestore() }
  const response = await deleteAccount(request(token),{params})
  expect(response.ok).toBe(true)
  expect(await prisma.person.findUnique({where:{id:person.id}})).toBeNull()
  const { backup } = await response.json()
  const db = new DatabaseSync(join(folder,'backups',backup),{readOnly:true})
  try {
    expect(db.prepare('SELECT name FROM Person WHERE id=?').get(person.id)?.name).toBe('演练')
  } finally { db.close() }
})
