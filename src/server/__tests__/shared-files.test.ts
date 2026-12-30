import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import JSZip from 'jszip'
import { GET as list, POST as upload } from '@/app/api/shared-files/route'
import { GET as read, PUT as update, DELETE as remove } from '@/app/api/shared-files/[id]/route'
import { GET as history } from '@/app/api/shared-files/[id]/versions/route'
import { POST as archive } from '@/app/api/shared-files/archive/route'
import { defaultPolicy } from '@/lib/access'
import { signToken } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { folderPath, fileName } from '../shared-files'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
const { file, folder } = await vi.hoisted(async () => {
  const fs = await import('node:fs')
  const path = await import('node:path')
  const os = await import('node:os')
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sharing-'))
  return { folder, file: path.join(folder, 'fixture.db') }
})
vi.mock('@/lib/prisma', async () => {
  const { PrismaClient } = await import('@prisma/client')
  return { prisma: new PrismaClient({ datasourceUrl: 'file:' + file.replaceAll('\\', '/') }) }
})

let owner = '', other = ''
beforeAll(async () => {
  const db = new DatabaseSync(file)
  try {
    for (const dir of readdirSync('prisma/migrations').sort()) {
      if (dir.endsWith('.toml')) continue
      db.exec(readFileSync(join('prisma/migrations', dir, 'migration.sql'), 'utf8'))
    }
  } finally { db.close() }
  await prisma.account.createMany({ data: [{id:'alpha'}, {id:'beta'}] })
  const session = async (role: string) => {
    const user = await prisma.user.create({ data: { username: role, displayName: role, role, passwordHash: 'fake' } })
    return signToken({ userId: user.id, username: role, displayName: role, role })
  }
  owner = await session('viewer')
  other = await session('super_admin')
})

afterAll(async () => {
  await prisma.$disconnect()
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
})

function request(url: string, method = 'GET', body?: object, token = owner, account = 'alpha') {
  const multipart = body instanceof FormData
  return new NextRequest('http://localhost/api/shared-files' + url, { method, body: multipart ? body : JSON.stringify(body),
    headers: {
      cookie: 'cert-session=' + token + '; cert-account=' + account, 'X-Ledger-Account': account,
      ...(multipart ? {} : { 'Content-Type': 'application/json' }),
    },
  })
}

const noId = { params: Promise.resolve({}) }
const target = (id: number) => ({ params: Promise.resolve({ id: String(id) }) })
function form(value: string) {
  const data = new FormData()
  data.set('file', new File([value], '合同.txt'))
  data.set('folder', '法务/合同')
  return data
}
async function add(value: string, account = 'alpha') {
  const response = await upload(request('', 'POST', form(value), owner, account), noId)
  expect(response.status).toBe(201)
  return (await response.json()).id as number
}

it('虚拟文件夹与 Windows 文件名不允许相对路径和设备名', () => {
  expect(folderPath(' 工程 / 一期 ')).toBe('工程/一期')
  for (const path of ['../工程', 'a//b', 'C:/文档', '图纸/aux.txt', 'a/b/c/d/e']) {
    expect(() => folderPath(path)).toThrow()
  }
  expect(() => fileName('..')).toThrow()
  expect(() => fileName('con.txt')).toThrow()
})

it('查看员可上传，同账套可读，其他用户包括管理员不能代为修改或读取历史，跨账套不可读', async () => {
  const id = await add('原文件')
  const url = '/' + id
  const ctx = target(id)
  const rows = await (await list(request('', 'GET', undefined, other), noId)).json()
  expect(rows).toContainEqual(expect.objectContaining({ id, mine:false, uploader:'viewer', folder:'法务/合同', revision:1 }))
  expect(rows[0]).not.toHaveProperty('data')
  expect(await (await read(request(url + '?inline=1', 'GET', undefined, other), ctx)).text()).toBe('原文件')
  expect((await read(request(url, 'GET', undefined, owner, 'beta'), ctx)).status).toBe(404)
  expect((await update(request(url, 'PUT', { name:'新名.txt' }, other), ctx)).status).toBe(404)
  expect((await remove(request(url, 'DELETE', undefined, other), ctx)).status).toBe(404)
  expect((await history(request(url + '/versions', 'GET', undefined, other), ctx)).status).toBe(404)
  expect((await read(request(url + '?version=1', 'GET', undefined, other), ctx)).status).toBe(404)
})

it('旧修改请求兼容，新客户端检测过期版本，恢复版本同时保留当前文件', async () => {
  const id = await add('旧内容')
  const ctx = target(id)
  const url = '/' + id
  expect((await update(request(url, 'PUT', { name: '改名.txt', folder: '图纸' }), ctx)).status).toBe(204)
  expect((await update(request(url + '?revision=2', 'PUT', form('新内容')), ctx)).status).toBe(204)
  expect((await update(request(url + '?revision=2', 'PUT', { name:'旧改名' }), ctx)).status).toBe(409)
  expect((await remove(request(url + '?revision=2', 'DELETE'), ctx)).status).toBe(409)
  expect((await read(request(url + '?revision=2'), ctx)).status).toBe(409)
  expect((await update(request(url + '?revision=3', 'PUT', { version:99 }), ctx)).status).toBe(400)
  expect(await (await read(request(url + '?version=1&inline=1'), ctx)).text()).toBe('旧内容')
  expect((await update(request(url + '?revision=3', 'PUT', { version:1 }), ctx)).status).toBe(204)
  expect(await (await read(request(url), ctx)).text()).toBe('旧内容')
  expect(await (await read(request(url + '?version=3'), ctx)).text()).toBe('新内容')
  const versions = await (await history(request(url + '/versions'), ctx)).json()
  expect(versions.map((item: { revision: number }) => item.revision)).toEqual([3,2,1])
  expect(versions[1]).toMatchObject({ folder:'图纸', name:'改名.txt' })
  expect(versions[0]).not.toHaveProperty('data')
  expect(await prisma.opLog.count({where:{target:'共享文件#' + id}})).toBe(4)
})

it('已删除文件只在本人回收站可见，禁止直接读和跨用户恢复', async () => {
  const id = await add('回收站')
  const url = '/' + id
  const ctx = target(id)
  expect((await remove(request(url, 'DELETE'), ctx)).status).toBe(204)
  expect((await read(request(url), ctx)).status).toBe(404)
  expect(await (await list(request('?trash=1'), noId)).json()).toContainEqual(expect.objectContaining({ id }))
  expect(await (await list(request('?trash=1','GET',undefined,other), noId)).json()).toEqual([])
  expect((await archive(request('/archive','POST',{ids:[id]}), noId)).status).toBe(404)
  expect((await update(request(url,'PUT',{restore:true},other),ctx)).status).toBe(404)
  expect((await update(request(url + '?revision=2','PUT',{restore:true}),ctx)).status).toBe(204)
  expect(await (await read(request(url),ctx)).text()).toBe('回收站')
})

it('ZIP 保留同名文件、逐个校验版本和账套，不允许部分下载', async () => {
  const ids = [await add('甲'), await add('乙')]
  const beta = await add('他账套','beta')
  const pack = (data: object) => archive(request('/archive','POST',data,other), noId)
  expect((await pack({ids:[...ids,beta]})).status).toBe(404)
  expect((await pack({ids,revisions:[1,2]})).status).toBe(409)
  const response = await pack({ids,revisions:[1,1]})
  expect(response.status).toBe(200)
  const zip = await JSZip.loadAsync(await response.arrayBuffer(), {checkCRC32:true})
  expect(await zip.file('法务/合同/'+ids[0]+'-合同.txt')?.async('string')).toBe('甲')
  expect(await zip.file('法务/合同/'+ids[1]+'-合同.txt')?.async('string')).toBe('乙')
})

it('仅授权共享查看时可直接预览，不能下载、批量下载、上传或跨账套访问', async () => {
  const policy = defaultPolicy('viewer')
  policy.accounts = ['alpha']
  policy.grants.files = ['view']
  const accessPolicy = JSON.stringify(policy)
  const user = await prisma.user.create({data:{username:'limited',displayName:'limited',passwordHash:'fake',accessPolicy}})
  const token = await signToken({userId:user.id,username:user.username,displayName:user.displayName,role:user.role})
  const id = await add('预览测试')
  const url = '/' + id
  expect(await (await read(request(url+'?inline=1','GET',undefined,token),target(id))).text()).toBe('预览测试')
  expect((await read(request(url,'GET',undefined,token),target(id))).status).toBe(403)
  expect((await archive(request('/archive','POST',{ids:[id]},token), noId)).status).toBe(403)
  expect((await upload(request('','POST',form('拒绝'),token), noId)).status).toBe(403)
  expect((await list(request('','GET',undefined,token,'beta'),noId)).status).toBe(403)
})
