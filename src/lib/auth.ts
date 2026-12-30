import { SignJWT, jwtVerify } from 'jose'
import { cache } from 'react'
import { cookies } from 'next/headers'
import { NextRequest } from 'next/server'
import crypto from 'crypto'
import { resolvePolicy, type AccessPolicy } from './access'

// JWT 签名密钥解析（**惰性**：只在真正签发/校验令牌时解析，绝不在模块加载时执行）：
//   1) 环境变量 JWT_SECRET 优先（桌面版由 Electron 主进程注入每台机器独立的随机密钥；
//      服务器版由部署脚本/compose 注入）——不同安装/部署互不通用，杜绝伪造登录。
//   2) 非生产环境允许一个开发兜底密钥，方便本地 `next dev`。
//   3) 生产环境却没有配置密钥 = 严重误配，抛错（fail-closed），而不是退回到人尽皆知的固定值。
//
// 为什么惰性：`next build` 会以 production 模式导入所有路由模块来收集页面数据，
// 若在模块顶层就解析并抛错，会导致整个构建失败。放到函数里则只在运行时求值。
let _secret: Uint8Array | null = null
function getSecret(): Uint8Array {
  if (_secret) return _secret
  const fromEnv = process.env.JWT_SECRET
  if (fromEnv && fromEnv.length >= 16) { _secret = new TextEncoder().encode(fromEnv); return _secret }
  if (process.env.NODE_ENV !== 'production') {
    _secret = new TextEncoder().encode('cert-system-dev-secret-DO-NOT-USE-IN-PROD')
    return _secret
  }
  throw new Error('JWT_SECRET 未设置：生产环境必须提供一段足够长的随机密钥')
}
const COOKIE = 'cert-session'

export type SessionUser = {
  userId: number
  username: string
  role: string
  displayName: string
  policy?: AccessPolicy
}

export async function signToken(payload: SessionUser, sessionVersion = 0) {
  const { userId, username, role, displayName } = payload
  return new SignJWT({ userId, username, role, displayName, sessionVersion })
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime('24h')
    .sign(getSecret())
}

async function verifyToken(token: string) {
  try {
    const { payload } = await jwtVerify(token, getSecret())
    return payload
  } catch {
    return null
  }
}

// The proxy only checks the signature. Data access always rechecks the live user.
export async function hasSignedCookie(req: NextRequest) {
  const token = req.cookies.get(COOKIE)?.value
  return !!token && !!(await verifyToken(token))
}

async function currentSession(token?: string): Promise<SessionUser | null> {
  if (!token) return null
  const payload = await verifyToken(token)
  if (!payload || typeof payload.userId !== 'number' || !Number.isSafeInteger(payload.userId)) return null
  const { prisma } = await import('@/lib/prisma')
  const user = await prisma.user.findUnique({
    where: { id: payload.userId },
    select: { id: true, username: true, displayName: true, role: true, isActive: true, sessionVersion: true, accessPolicy: true },
  })
  if (!user?.isActive || user.username !== payload.username || user.sessionVersion !== payload.sessionVersion) return null
  return { userId: user.id, username: user.username, displayName: user.displayName, role: user.role,
    policy: resolvePolicy(user.role, user.accessPolicy) }
}

export const getSession = cache(async () => currentSession((await cookies()).get(COOKIE)?.value))

export function getSessionFromRequest(req: NextRequest) {
  return currentSession(req.cookies.get(COOKIE)?.value)
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex')
  const hash = crypto.pbkdf2Sync(password, salt, 260000, 32, 'sha256').toString('hex')
  return `pbkdf2$${salt}$${hash}`
}

export function verifyPassword(password: string, stored: string): boolean {
  if (!stored.startsWith('pbkdf2$')) return false
  const parts = stored.split('$')
  if (parts.length !== 3) return false
  const [, salt, hash] = parts
  try {
    const computed = crypto.pbkdf2Sync(password, salt, 260000, 32, 'sha256').toString('hex')
    return crypto.timingSafeEqual(Buffer.from(computed, 'hex'), Buffer.from(hash, 'hex'))
  } catch {
    return false
  }
}

export function decodeAccountCookie(raw: string | undefined): string {
  if (!raw) return ''
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export async function accountContext(rawCookie?: string, allowed: string[] | null = null) {
  const { prisma } = await import('@/lib/prisma')
  const accounts = await prisma.account.findMany({
    where: allowed === null ? {} : { id: { in: allowed } },
    select: { id: true },
    orderBy: [{ sortOrder: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }, { id: 'asc' }],
  })
  const accountIds = accounts.map(row => row.id)
  const saved = decodeAccountCookie(rawCookie)
  const account = accountIds.includes(saved) ? saved : accountIds[0] ?? ''
  return { account, accountIds }
}

export const getDashboardAccounts = cache(async () =>
  accountContext((await cookies()).get('cert-account')?.value, (await getSession())?.policy?.accounts)
)

export async function getAccountId(req: NextRequest, session?: SessionUser): Promise<string> {
  const actor = session ?? await getSessionFromRequest(req)
  if (!actor) return ''
  const allowed = actor.policy?.accounts ?? null
  const raw = req.cookies.get('cert-account')?.value
  const saved = decodeAccountCookie(raw)
  if (allowed && saved && !allowed.includes(saved)) return ''
  const { prisma } = await import('@/lib/prisma')
  const selected = saved && await prisma.account.findUnique({ where: { id: saved }, select: { id: true } })
  const account = selected ? selected.id : (await accountContext(undefined, allowed)).account
  const expected = req.headers.get('x-ledger-account')
  if (expected && decodeAccountCookie(expected) !== account) return ''
  // A removed account must not redirect a pending write to another company.
  if (raw && saved !== account && !['GET', 'HEAD'].includes(req.method)) return ''
  return account
}

const IS_ELECTRON = process.env.ELECTRON === '1'

export const COOKIE_CONFIG = {
  name: COOKIE,
  httpOnly: true,
  // In the Electron build the app is served over http://127.0.0.1, so a
  // `secure` cookie would never be stored and login would silently fail.
  secure: process.env.NODE_ENV === 'production' && !IS_ELECTRON,
  sameSite: 'lax' as const,
  // Desktop (Electron) build: omit maxAge so this is a *session* cookie that
  // the app drops on quit — every launch then requires a fresh login.
  // Web build keeps a 24h persistent cookie.
  ...(IS_ELECTRON ? {} : { maxAge: 60 * 60 * 24 }),
  path: '/',
}
