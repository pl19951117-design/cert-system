import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { route } from '@/server/handler'
import { ok, httpErrors } from '@/server/http'
import { parseJsonBody } from '@/server/validation'
import { rosterWorkbook } from '@/server/three-class-roster'

export const GET = route({}, async () => ok(await prisma.account.findMany({
  select: { id: true, displayName: true }, orderBy: { createdAt: 'asc' },
})))

export const POST = route({}, async ({ req }) => {
  const ids = await parseJsonBody(req, z.array(z.string().min(1)).length(3))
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
