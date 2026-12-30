// 一键归类：把当前账套所有人员按「归属建制 → 负责人」重排，使同组人员相邻
import { prisma } from '@/lib/prisma'
import { ok } from '@/server/http'
import { route, WRITER_ROLES } from '@/server/handler'
import { planRegroup } from '@/server/personnel/ordering'
import { logOp } from '@/lib/audit'

export const POST = route({ roles: WRITER_ROLES }, async ({ accountId, session }) => prisma.$transaction(async tx => {
  // 与列表 API 完全一致的展示顺序
  const ordered = await tx.person.findMany({
    where: { accountId, deletedAt: null },
    orderBy: [{ sortOrder: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
    select: { id: true, orgName: true, manager: true, sortOrder: true },
  })

  const newOrder = planRegroup(ordered)
  const current = new Map(ordered.map(p => [p.id, p.sortOrder]))

  // 只写有变化的行，最小化写入
  const updates: { id: number; sortOrder: number }[] = []
  newOrder.forEach((id, i) => {
    const next = i + 1
    if (current.get(id) !== next) updates.push({ id, sortOrder: next })
  })

  if (updates.length > 0) {
    for (const u of updates) {
      await tx.person.update({ where: { id: u.id, accountId, deletedAt: null }, data: { sortOrder: u.sortOrder } })
    }
    await logOp(session, '按建制归类', accountId, { total: ordered.length, moved: updates.length }, tx)
  }

  return ok({ total: ordered.length, moved: updates.length })
}, { timeout: 60000 }))
