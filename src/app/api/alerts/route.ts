import { NextRequest, NextResponse } from 'next/server'
import { getSessionFromRequest, getAccountId } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const accountId = await getAccountId(req)
  if (!accountId && req.headers.has('x-ledger-account'))
    return NextResponse.json({ error: '当前账套已变更，请刷新后重试' }, { status: 409 })
  if (!accountId) return NextResponse.json([])

  const certs = await prisma.certificate.findMany({
    where: { deletedAt: null, person: { accountId, deletedAt: null } },
    select: { id: true, personId: true, certNo: true, certType: true, expiryDate: true, person: { select: { name: true, orgName: true, manager: true } } },
    orderBy: { expiryDate: 'asc' },
  })
  return NextResponse.json(certs)
}
