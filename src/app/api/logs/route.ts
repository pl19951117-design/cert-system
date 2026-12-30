import { prisma } from '@/lib/prisma'
import { logOp } from '@/lib/audit'
import { ok, created, httpErrors } from '@/server/http'
import { route, WRITER_ROLES } from '@/server/handler'
import { parseJsonBody } from '@/server/validation'
import { auditLog, logInput } from './_records'

export const GET = route({}, async ({ accountId }) => {
  const logs = await prisma.changeLog.findMany({ where: { accountId }, orderBy: { id: 'desc' } })
  return ok(logs)
})

export const POST = route({ roles: WRITER_ROLES }, async ({ req, accountId, session }) => {
  const data = await parseJsonBody(req, logInput)
  if (!data.name) throw httpErrors.badRequest('请填写姓名')
  if (data.idCard?.includes('*')) throw httpErrors.badRequest('请填写完整身份证号或留空')
  const log = await prisma.$transaction(async tx => {
    const result = await tx.changeLog.create({ data: { accountId, ...data } })
    await logOp(session, '新增变动流水', accountId + ' #' + result.id, { after: auditLog(result) }, tx)
    return result
  })
  return created(log)
})
