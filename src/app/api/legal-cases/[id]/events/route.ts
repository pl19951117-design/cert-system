import { z } from 'zod'
import { logOp } from '@/lib/audit'
import { prisma } from '@/lib/prisma'
import { businessDate } from '@/server/business-records'
import { route, WRITER_ROLES } from '@/server/handler'
import { created, httpErrors, noContent } from '@/server/http'
import { parseId, parseJsonBody } from '@/server/validation'

const eventSchema = z.object({
  kind: z.enum(['hearing', 'progress']),
  date: businessDate.pipe(z.string({ error: '请填写日期' })),
  note: z.string().trim().max(2000).nullish().transform(note => note || null),
})

export const POST = route<{ id: string }>({ roles: WRITER_ROLES }, async ({ req, accountId, params, session }) => {
  const caseId = parseId(params.id)
  const data = await parseJsonBody(req, eventSchema)
  if (data.kind === 'progress' && !data.note) throw httpErrors.badRequest('请填写案件进展')
  const event = await prisma.$transaction(async tx => {
    const row = await tx.legalCase.findFirst({ where: { id: caseId, accountId }, select: { hearingDate: true } })
    if (!row) throw httpErrors.notFound('案件不存在')
    if (data.kind === 'hearing' && row.hearingDate === data.date && !data.note)
      throw httpErrors.conflict('同日已登记主开庭时间，请填写备注区分其他场次')
    if (await tx.legalEvent.findFirst({ where: { caseId, ...data }, select: { id: true } }))
      throw httpErrors.conflict('已登记相同记录，请刷新查看')
    const result = await tx.legalEvent.create({ data: { caseId, ...data } })
    await logOp(session, data.kind === 'hearing' ? '登记开庭' : '登记案件进展', accountId, { caseId, eventId: result.id, date: data.date }, tx)
    return result
  })
  return created(event)
})

export const DELETE = route<{ id: string }>({ roles: WRITER_ROLES }, async ({ req, accountId, params, session }) => {
  const caseId = parseId(params.id)
  const id = parseId(req.nextUrl.searchParams.get('event') || '')
  await prisma.$transaction(async tx => {
    const deleted = await tx.legalEvent.deleteMany({ where: { id, caseId, legalCase: { accountId } } })
    if (!deleted.count) throw httpErrors.notFound('记录不存在')
    await logOp(session, '删除案件进展记录', accountId, { caseId, eventId: id }, tx)
  })
  return noContent()
})
