import { prisma } from '@/lib/prisma'
import { logOp } from '@/lib/audit'
import { auditPlan, checkPerson } from './_records'
import { ok, created, httpErrors } from '@/server/http'
import { route, WRITER_ROLES } from '@/server/handler'
import { parseJsonBody } from '@/server/validation'
import { transferPlanSchema } from './_schema'

export const GET = route({}, async ({ accountId }) => {
  const plans = await prisma.transferPlan.findMany({
    where: { accountId },
    orderBy: [
      { status: 'asc' },                                    // pending 在 done 前
      { plannedDate: { sort: 'asc', nulls: 'last' } },      // 待办按计划日期升序
      { id: 'desc' },
    ],
  })
  return ok(plans)
})

export const POST = route({ roles: WRITER_ROLES }, async ({ req, session, accountId }) => {
  const input = await parseJsonBody(req, transferPlanSchema)
  if (input.idCard?.includes('*')) throw httpErrors.badRequest('请填写完整身份证号或留空')
  const plan = await prisma.$transaction(async tx => {
    await checkPerson(tx, input.personId, accountId)
    const row = await tx.transferPlan.create({ data: { ...input, accountId } })
    await logOp(session, '新增转入转出登记', accountId + ' #' + row.id, { after: auditPlan(row) }, tx)
    return row
  })
  return created(plan)
})
