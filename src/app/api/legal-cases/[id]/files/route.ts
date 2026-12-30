import { canAccess } from '@/lib/access'
import { prisma } from '@/lib/prisma'
import { CASE_FILE_GROUPS } from '@/lib/business-records'
import { logOp } from '@/lib/audit'
import { businessFileResponse, parseBusinessFile } from '@/server/business-files'
import { reportSelect } from '@/server/business-records'
import { route, WRITER_ROLES } from '@/server/handler'
import { parseId } from '@/server/validation'
import { created, httpErrors, noContent } from '@/server/http'

export const POST = route<{ id: string }>({ roles: WRITER_ROLES }, async ({ req, params, accountId, session }) => {
  const caseId = parseId(params.id)
  const data = await parseBusinessFile(req, CASE_FILE_GROUPS, 'other')
  return created(await prisma.$transaction(async tx => {
    const record = await tx.legalCase.findFirst({ where: { id: caseId, accountId }, select: { id: true } })
    if (!record) throw httpErrors.notFound('案件不存在')
    const result = await tx.legalFile.create({ data: { caseId, ...data }, select: reportSelect })
    await logOp(session, '上传案件附件', accountId, { caseId, fileId: result.id, category: data.category }, tx)
    return result
  }))
})

export const GET = route<{ id: string }>({}, async ({ req, params, accountId, session }) => {
  const file = await prisma.legalFile.findFirst({ where: {
    id: parseId(req.nextUrl.searchParams.get('file') || ''),
    caseId: parseId(params.id), legalCase: { accountId },
  } })
  if (!file) throw httpErrors.notFound('案件附件不存在')
  return businessFileResponse(req, file, canAccess(session, 'legal', 'export'))
})

export const DELETE = route<{ id: string }>({ roles: WRITER_ROLES }, async ({ req, params, accountId, session }) => {
  const caseId = parseId(params.id)
  const id = parseId(req.nextUrl.searchParams.get('file') || '')
  await prisma.$transaction(async tx => {
    const result = await tx.legalFile.deleteMany({ where: { id, caseId, legalCase: { accountId } } })
    if (!result.count) throw httpErrors.notFound('案件附件不存在')
    await logOp(session, '删除案件附件', accountId, { caseId, fileId: id }, tx)
  })
  return noContent()
})
