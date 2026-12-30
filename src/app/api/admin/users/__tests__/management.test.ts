import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { defaultPolicy } from '@/lib/access'
import { signToken } from '@/lib/auth'
import { POST as presence } from '@/app/api/auth/presence/route'
import { POST as logout } from '@/app/api/auth/logout/route'
import { GET, POST } from '../route'
import { PUT, DELETE } from '../[id]/route'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
const { file, folder } = await vi.hoisted(async () => {
  const fs = await import('node:fs')
  const path = await import('node:path')
  const os = await import('node:os')
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-users-'))
  return { folder, file: path.join(folder, 'fixture.db') }
})
vi.mock('@/lib/prisma', async () => {
  const { PrismaClient } = await import('@prisma/client')
  return { prisma: new PrismaClient({ datasourceUrl: 'file:' + file.replaceAll('\\', '/') }) }
})

async function makeUser(username: string, role = 'editor') {
  const user = await prisma.user.create({ data: { username, displayName: username, passwordHash: 'fixture', role } })
  const token = await signToken({ userId: user.id, username, role, displayName: username })
  return { token, id: user.id }
}

let admin: Awaited<ReturnType<typeof makeUser>>
let viewer: Awaited<ReturnType<typeof makeUser>>

beforeAll(async () => {
  const db = new DatabaseSync(file)
  try {
    for (const dir of readdirSync('prisma/migrations').sort()) {
      if (dir.endsWith('.toml')) continue
      db.exec(readFileSync(join('prisma/migrations', dir, 'migration.sql'), 'utf8'))
    }
  } finally { db.close() }
  admin = await makeUser('admin', 'super_admin')
  viewer = await makeUser('viewer', 'viewer')
  await prisma.account.createMany({ data: [{ id: '甲' }, { id: '乙' }] })
})
afterAll(async () => {
  await prisma.$disconnect()
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
})

const empty = () => ({ params: Promise.resolve({}) })
const context = (id: number) => ({ params: Promise.resolve({ id: String(id) }) })
const users = '/api/admin/users'
function request(token: string, url = users, method = 'GET', body?: object) {
  return new NextRequest('http://localhost' + url, {
    method, headers: { cookie: 'cert-session=' + token, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

const update = (id: number, body: object, token = admin.token) =>
  PUT(request(token, users + '/' + id, 'PUT', body), context(id))
const remove = (id: number, revision = 1) =>
  DELETE(request(admin.token, users + '/' + id + '?revision=' + revision, 'DELETE'), context(id))
const seen = (token: string) => presence(request(token, '/api/auth/presence', 'POST'), empty())
const list = async () => (await GET(request(admin.token), empty())).json()

it('仅管理员可管理账号，旧查看员保留默认权限，列表不包含凭据', async () => {
  expect((await GET(request(''), empty())).status).toBe(401)
  expect((await GET(request(viewer.token), empty())).status).toBe(403)
  expect((await update(viewer.id, { role: 'super_admin' }, viewer.token)).status).toBe(403)
  const rows = await list()
  expect(rows.find((row: { id: number }) => row.id === viewer.id).accessPolicy).toEqual(defaultPolicy('viewer'))
  expect(JSON.stringify(rows)).not.toMatch(/passwordHash|sessionVersion|fixture/)
})

it('禁止管理员自锁或降低自己的角色，拒绝配置超级管理员的固定权限', async () => {
  expect((await update(admin.id, { isActive: false })).status).toBe(422)
  expect((await update(admin.id, { role: 'editor' })).status).toBe(422)
  expect((await update(admin.id, { accessPolicy: defaultPolicy('viewer') })).status).toBe(422)
  expect((await remove(admin.id)).status).toBe(422)
})

it('新增用户校验账户范围、角色上限、查看依赖和重复授权，禁止无效写入', async () => {
  const body = { username: 'new-person', displayName: '新同事', password: 'fixture-secret', role: 'viewer' }
  const create = (accessPolicy: object) => POST(request(admin.token, users, 'POST', { ...body, accessPolicy }), empty())
  const policy = defaultPolicy('viewer')
  expect((await create(defaultPolicy('editor'))).status).toBe(422)
  expect((await create({ ...policy, grants: { ...policy.grants, files: ['delete'] } })).status).toBe(422)
  expect((await create({ ...policy, accounts: ['甲', '甲'] })).status).toBe(422)
  expect((await create({ ...policy, accounts: ['已删除'] })).status).toBe(409)
  expect((await create({ ...policy, grants: { ...policy.grants, legal: ['view', 'view'] } })).status).toBe(422)
  const valid = { ...policy, accounts: ['甲'], maskId: true }
  const response = await create(valid)
  expect(response.status).toBe(201)
  expect(await response.json()).toMatchObject({ accessPolicy: valid, revision: 1 })
  const audit = await prisma.opLog.findFirstOrThrow({ where: { target: body.username } })
  expect(audit.detail).toContain('甲')
  expect(audit.detail).not.toContain(body.password)
})

it('变更授权让旧会话失效，拒绝冲突编辑、密码重置和删除，并记录修改前后状态', async () => {
  const user = await makeUser('restricted')
  const accessPolicy = { ...defaultPolicy('editor'), accounts: ['甲'], maskId: true }
  accessPolicy.grants.legal = []
  expect((await update(user.id, { revision: 1, accessPolicy })).status).toBe(200)
  expect((await seen(user.token)).status).toBe(401)
  expect((await update(user.id, { revision: 1, displayName: '覆盖' })).status).toBe(409)
  expect((await update(user.id, { revision: 1, password: 'overwritten' })).status).toBe(409)
  expect((await remove(user.id)).status).toBe(409)
  const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } })
  expect(row).toMatchObject({ displayName: 'restricted', revision: 2, sessionVersion: 1, passwordHash: 'fixture' })
  const log = await prisma.opLog.findFirstOrThrow({ where: { target: row.username, action: '修改用户' } })
  expect(JSON.parse(log.detail!).changes).toMatchObject({
    账套: { from: '全部', to: '甲' }, 身份证号: { from: '完整', to: '脱敏' }, 法务案件: { to: '无权限' },
  })
  const downgraded = await update(user.id, { role: 'viewer', revision: 2 })
  expect(await downgraded.json()).toMatchObject({ accessPolicy: { accounts: ['甲'], grants: { legal: [], safety: ['view', 'export'] } } })
  expect((await remove(user.id, 3)).status).toBe(204)
})

it('心跳只作用于当前账号，三分钟后超时，退出立即清除，心跳不使编辑版本失效', async () => {
  const user = await makeUser('online')
  const online = async () => (await list()).find((row: { id: number }) => row.id === user.id)
  expect((await seen('')).status).toBe(401)
  expect((await seen(user.token)).status).toBe(204)
  expect(await online()).toMatchObject({ online: true, revision: 1 })
  await prisma.user.update({ where: { id: user.id }, data: { lastSeenAt: new Date(Date.now() - 181_000) } })
  expect((await online()).online).toBe(false)
  await seen(user.token)
  const res = await logout(request(user.token, '/api/auth/logout', 'POST'))
  expect(res.headers.get('set-cookie')).toMatch(/Max-Age=0/)
  expect(await online()).toMatchObject({ online: false, lastSeenAt: null, revision: 1 })
})
