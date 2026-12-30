import { NextResponse } from 'next/server'
import { z } from 'zod'
import { canAccess } from '@/lib/access'
import type { SessionUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { route } from '@/server/handler'
import { ok, httpErrors } from '@/server/http'
import { parseJsonBody } from '@/server/validation'
import { rosterWorkbook } from '@/server/three-class-roster'

function permittedAccounts(session: SessionUser) {
  if (!canAccess(session, 'personnel', 'export') || session.policy?.maskId) {
    throw httpErrors.forbidden('当前账号不可导出三类人员名单')
  }
  return session.policy?.accounts
}

export const GET = route({}, async ({ session }) => {
  const permitted = permittedAccounts(session)
  return ok(await prisma.account.findMany({
    where: permitted ? { id: { in: permitted } } : {},
    select: { id: true, displayName: true }, orderBy: { createdAt: 'asc' },
  }))
})

export const POST = route({}, async ({ req, session }) => {
  const permitted = permittedAccounts(session)
  const ids = await parseJsonBody(req, z.array(z.string().min(1)).length(3))
  if (permitted && ids.some(id => !permitted.includes(id))) throw httpErrors.forbidden('请仅选择已授权账套')
  if (new Set(ids).size !== 3 || await prisma.account.count({ where: { id: { in: ids } } }) !== 3)
    throw httpErrors.badRequest('请分别选择三个不同的公司账套')
  const accounts = await prisma.$transaction(ids.map(accountId => prisma.person.findMany({
    where: { accountId, deletedAt: null }, orderBy: [{ sortOrder: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
    select: { name:true, manager:true, orgName:true, idCard:true, birthYear:true, socialSecurity:true,
      certificates: { where:{ deletedAt:null }, orderBy:{ id:'asc' }, select:{ certType:true, certNo:true, expiryDate:true } } },
  })))
  return new NextResponse(new Uint8Array(await rosterWorkbook(accounts)), { headers: {
    'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent('三类人员证件名单.xlsx'),
    'Cache-Control':'no-store',
  } })
})
