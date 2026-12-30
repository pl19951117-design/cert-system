import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { maskIdCard } from '@/lib/access'
import { diffFields, logOp } from '@/lib/audit'
import { httpErrors, noContent, ok } from '@/server/http'
import { route, WRITER_ROLES } from '@/server/handler'
import { parseId, parseJsonBody } from '@/server/validation'
import { transferPlanSchema, transferSnapshot } from '../_schema'
import { auditPlan, checkPerson, checkPlan } from '../_records'

type Params = { id: string }

// 支持编辑字段或只改状态，保留旧客户端省略快照的请求。
const updateSchema = transferPlanSchema.partial().extend({
  status: z.enum(['pending', 'done']).optional(),
  expected: transferSnapshot.optional(),
})

export const PUT = route<Params>({ roles: WRITER_ROLES }, async ({ req, params, accountId, session }) => {
  const id = parseId(params.id)
  const { expected, ...input } = await parseJsonBody(req, updateSchema)
  const masked = !!session.policy?.maskId
  const result = await prisma.$transaction(async tx => {
    const row = checkPlan(await tx.transferPlan.findFirst({ where: { id, accountId } }), expected, masked)
    if (masked && input.idCard !== undefined && input.idCard !== (row.idCard && maskIdCard(row.idCard))) {
      throw httpErrors.forbidden('当前账号不能修改已有身份证号')
    }
    if (masked) delete input.idCard
    if (input.idCard?.includes('*')) throw httpErrors.badRequest('请填写完整身份证号或留空')
    await checkPerson(tx, input.personId, accountId)
    const updated = await tx.transferPlan.update({
      where: { id, accountId },
      data: {
        ...input,
        ...(input.status && input.status !== row.status && { completedAt: input.status === 'done' ? new Date() : null }),
      },
    })
    const before = auditPlan(row)
    const changes = diffFields(before, auditPlan(updated), Object.keys(before))
    await logOp(session, '修改转入转出登记', accountId + ' #' + id, { changes }, tx)
    return updated
  })
  return ok(result)
})

export const DELETE = route<Params>({ roles: WRITER_ROLES }, async ({ req, params, session, accountId }) => {
  const id = parseId(params.id)
  const input = req.body ? await parseJsonBody(req, z.object({ expected: transferSnapshot.optional() })) : {}
  await prisma.$transaction(async tx => {
    const row = checkPlan(await tx.transferPlan.findFirst({ where: { id, accountId } }), input.expected, !!session.policy?.maskId)
    await tx.transferPlan.delete({ where: { id, accountId } })
    await logOp(session, '删除转入转出登记', accountId + ' #' + id, { before: auditPlan(row) }, tx)
  })
  return noContent()
})
