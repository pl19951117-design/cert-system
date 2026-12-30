import { NextRequest, NextResponse } from 'next/server'
import { getSessionFromRequest } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

export async function POST(req: NextRequest) {
  try {
    const session = await getSessionFromRequest(req)
    if (session) await prisma.user.updateMany({ where: { id: session.userId }, data: { lastSeenAt: null } })
  } catch {
    // 即使主机正在维护，也要让本机删除登录凭据。未更新的在线标记三分钟后自动过期。
  }
  const res = NextResponse.json({ ok: true })
  res.cookies.set({ name: 'cert-session', value: '', maxAge: 0, path: '/' })
  return res
}
