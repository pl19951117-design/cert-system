import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { logOp } from '@/lib/audit'
import { route, WRITER_ROLES } from '@/server/handler'
import { httpErrors, ok } from '@/server/http'
import { parseJsonBody } from '@/server/validation'
import { checkLog, snapshot } from '../_records'

const schema = z.object({
  ids: z.array(z.coerce.number().int().positive()).min(1),
  expected: z.array(snapshot).optional(),
})

export const POST = route({ roles: WRITER_ROLES }, async ({ req, session, accountId }) => {
  const input = await parseJsonBody(req, schema)
  const ids = [...new Set(input.ids)]
  const expected = input.expected && new Map(input.expected.map(row => [row.id, row]))
  const result = await prisma.$transaction(async tx => {
    const where = { id: { in: ids }, accountId }
    const rows = await tx.changeLog.findMany({ where })
    if (rows.length !== ids.length) throw httpErrors.conflict('部分流水不存在，未执行删除，请刷新后核对')
    if (expected) {
      for (const row of rows) {
        const old = expected.get(row.id)
        if (!old) throw httpErrors.conflict('选择范围已改变，请重新核对')
        checkLog(row, old, !!session.policy?.maskId)
      }
    }
    const removed = await tx.changeLog.deleteMany({ where })
    if (removed.count !== ids.length) throw httpErrors.conflict('流水已变更，请刷新后重新核对')
    await logOp(session, '批量删除变动流水', accountId, { ids, deleted: removed.count }, tx)
    return removed
  })
  return ok({ deleted: result.count })
})
