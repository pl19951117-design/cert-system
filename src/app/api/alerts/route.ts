import { mayRequest, forbidden } from '@/server/access'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getSessionFromRequest, getAccountId } from '@/lib/auth'
import { logOp } from '@/lib/audit'
import { todayYMD } from '@/lib/change-log-stats'
import { prisma } from '@/lib/prisma'
import { route, WRITER_ROLES } from '@/server/handler'
import { ok, httpErrors } from '@/server/http'
import { parseJsonBody } from '@/server/validation'
import type { CertFollowUp } from '@prisma/client'

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!mayRequest(req, session)) return forbidden()
  const accountId = await getAccountId(req, session)
  if (!accountId && req.headers.has('x-ledger-account'))
    return NextResponse.json({ error: '当前账套已变更，请刷新后重试' }, { status: 409 })
  const detailed = req.nextUrl.searchParams.get('followUp') === '1'
  if (!accountId) return NextResponse.json(detailed ? { today: todayYMD(), reminderDays: 30, certs: [] } : [])

  const query = prisma.certificate.findMany({
    where: { deletedAt: null, person: { accountId, deletedAt: null } },
    select: { id: true, personId: true, certNo: true, certType: true, expiryDate: true, person: { select: { name: true, orgName: true, manager: true } } },
    orderBy: [{ expiryDate: 'asc' }, { id: 'asc' }],
  })
  if (!detailed) return NextResponse.json(await query)

  // 只返回本次有效期最新的跟进。续证后仍可在详情里查到之前的办理历史。
  const [certs, latest, account] = await prisma.$transaction([
    query,
    prisma.$queryRaw<CertFollowUp[]>`
      SELECT f.* FROM "Certificate" c
      JOIN "Person" p ON p.id=c.personId
      JOIN "CertFollowUp" f ON f.id=(
        SELECT f2.id FROM "CertFollowUp" f2
        WHERE f2.certId=c.id AND f2.expiryDate=c.expiryDate ORDER BY f2.id DESC LIMIT 1
      )
      WHERE p.accountId=${accountId} AND p.deletedAt IS NULL AND c.deletedAt IS NULL
    `,
    prisma.account.findUniqueOrThrow({ where: { id: accountId }, select: { reminderDays: true } }),
  ])
  const byId = new Map(latest.map(f => [f.certId, f]))
  return NextResponse.json({
    today: todayYMD(), reminderDays: account.reminderDays,
    certs: certs.map(c => ({ ...c, followUp: byId.get(c.id) ?? null })),
  }, { headers: { 'Cache-Control': 'private, no-store' } })
}

const policy = z.object({
  days: z.number().int().min(1).max(365),
  expected: z.number().int().min(1).max(365),
}).strict()
export const PATCH = route({ roles: WRITER_ROLES }, async ({ session, req, accountId }) => {
  const { days, expected } = await parseJsonBody(req, policy)
  await prisma.$transaction(async tx => {
    const { count } = await tx.account.updateMany({
      where: { id: accountId, reminderDays: expected }, data: { reminderDays: days },
    })
    if (!count) throw httpErrors.conflict('同事已调整提醒天数，请刷新后再操作')
    await logOp(session, '设置证件提前提醒', accountId, { from: expected, to: days }, tx)
  })
  return ok({ reminderDays: days })
})
