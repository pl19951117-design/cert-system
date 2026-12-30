import { z } from 'zod'
import { route, WRITER_ROLES } from '@/server/handler'
import { httpErrors, ok, created } from '@/server/http'
import { parseId, parseJsonBody } from '@/server/validation'
import { logOp } from '@/lib/audit'
import { prisma } from '@/lib/prisma'
import { FOLLOW_STATUSES, localMinute } from '@/lib/follow-ups'
import { normalizeDate } from '@/lib/normalize-date'

const input = z.object({
  expiryDate: z.string().refine(value => normalizeDate(value) === value, '证件到期日期无效'),
  previousId: z.number().int().positive().nullable(),
  status: z.enum(FOLLOW_STATUSES),
  handler: z.string().trim().min(1, '请填写经办人').max(60),
  notifiedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/)
    .refine(value => normalizeDate(value) === value.slice(0, 10), '通知时间无效').nullable(),
  note: z.string().trim().max(500),
}).strict()

export const GET = route<{id:string}>({}, async ({ accountId, params }) => {
  const cert = await prisma.certificate.findFirst({
    where: { id: parseId(params.id), deletedAt: null, person: { accountId, deletedAt: null } },
    select: { expiryDate: true, followUps: { orderBy: { id: 'desc' } } },
  })
  if (!cert) throw httpErrors.notFound('证件不存在或已删除')
  const response = ok(cert)
  response.headers.set('Cache-Control', 'private, no-store')
  return response
})

export const POST = route<{id:string}>({ roles: WRITER_ROLES }, async ({ req, session, accountId, params }) => {
  const certId = parseId(params.id)
  const { previousId, expiryDate, status, handler, notifiedAt, note } = await parseJsonBody(req, input)
  if (status === '已通知' && !notifiedAt) throw httpErrors.badRequest('请填写实际通知时间')
  if (notifiedAt && notifiedAt > localMinute()) throw httpErrors.badRequest('实际通知时间不能晚于当前时间')
  const row = await prisma.$transaction(async tx => {
    const cert = await tx.certificate.findFirst({
      where: { id: certId, deletedAt: null, person: { accountId, deletedAt: null } },
      select: { expiryDate: true, followUps: {
        where: { expiryDate }, orderBy: { id: 'desc' }, take: 1, select: { id: true },
      } },
    })
    if (!cert) throw httpErrors.notFound('证件不存在或已删除')
    if (cert.expiryDate !== expiryDate || (cert.followUps[0]?.id ?? null) !== previousId) {
      throw httpErrors.conflict('到期日期或跟进记录已变更，请刷新后重新核对')
    }
    const saved = await tx.certFollowUp.create({ data: {
      certId, expiryDate, status, handler, notifiedAt, note: note || null,
      recordedBy: session.displayName || session.username,
    } })
    await logOp(session, '登记证件跟进', '证件#' + certId, { accountId, status, expiryDate, entry: saved.id }, tx)
    return saved
  })
  return created(row)
})
