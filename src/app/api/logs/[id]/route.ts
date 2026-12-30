import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { diffFields, logOp } from '@/lib/audit'
import { maskIdCard } from '@/lib/access'
import { route, WRITER_ROLES } from '@/server/handler'
import { httpErrors, ok } from '@/server/http'
import { parseId, parseJsonBody } from '@/server/validation'
import { auditLog, checkLog, logUpdate, snapshot } from '../_records'

type Params = { id: string }

export const PUT = route<Params>({ roles: WRITER_ROLES }, async ({ req, params, session, accountId }) => {
  const id = parseId(params.id)
  const { expected, ...data } = await parseJsonBody(req, logUpdate)
  const masked = !!session.policy?.maskId
  const result = await prisma.$transaction(async tx => {
    const row = checkLog(await tx.changeLog.findFirst({ where: { id, accountId } }), expected, masked)
    if (masked && data.idCard !== undefined && data.idCard !== (row.idCard && maskIdCard(row.idCard)))
      throw httpErrors.forbidden('当前账号不能修改已有身份证号')
    if (masked) delete data.idCard
    if (data.idCard?.includes('*')) throw httpErrors.badRequest('请填写完整身份证号或留空')
    const updated = await tx.changeLog.update({ where: { id, accountId }, data })
    const before = auditLog(row)
    const changes = diffFields(before, auditLog(updated), Object.keys(before))
    await logOp(session, '修改变动流水', accountId + ' #' + id, { changes }, tx)
    return updated
  })
  return ok(result)
})

export const DELETE = route<Params>({ roles: WRITER_ROLES }, async ({ req, params, session, accountId }) => {
  const id = parseId(params.id)
  const input = req.body ? await parseJsonBody(req, z.object({ expected: snapshot.optional() })) : {}
  await prisma.$transaction(async tx => {
    const row = checkLog(await tx.changeLog.findFirst({ where: { id, accountId } }), input.expected, !!session.policy?.maskId)
    await tx.changeLog.delete({ where: { id, accountId } })
    await logOp(session, '删除变动流水', accountId + ' #' + id, { before: auditLog(row) }, tx)
  })
  return ok({ ok: true })
})
