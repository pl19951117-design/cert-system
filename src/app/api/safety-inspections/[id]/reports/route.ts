import { canAccess } from '@/lib/access'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { route, WRITER_ROLES } from '@/server/handler'
import { parseId } from '@/server/validation'
import { created, httpErrors } from '@/server/http'
import { reportSelect } from '@/server/business-records'
import { businessFileResponse, parseBusinessFile } from '@/server/business-files'
import { REPORT_GROUPS } from '@/lib/business-records'

export const POST = route<{ id: string }>({ roles: WRITER_ROLES }, async ({ req, params, accountId }) => {
  const inspectionId = parseId(params.id)
  const record = await prisma.safetyInspection.findFirst({ where: { id: inspectionId, accountId }, select: { id: true } })
  if (!record) throw httpErrors.notFound('检查记录不存在')
  const data = await parseBusinessFile(req, REPORT_GROUPS, 'report')
  const report = await prisma.safetyReport.create({ data: { inspectionId, ...data }, select: reportSelect })
  return created(report)
})

export const GET = route<{ id: string }>({}, async ({ req, params, accountId, session }) => {
  const inspectionId = parseId(params.id)
  const reportId = parseId(req.nextUrl.searchParams.get('report') || '', '报告编号')
  const report = await prisma.safetyReport.findFirst({ where: {
    id: reportId, inspectionId, inspection: { accountId },
  } })
  if (!report) throw httpErrors.notFound('报告不存在')
  return businessFileResponse(req, report, canAccess(session, 'safety', 'export'))
})

export const DELETE = route<{ id: string }>({ roles: WRITER_ROLES }, async ({ req, params, accountId }) => {
  const result = await prisma.safetyReport.deleteMany({ where: {
    id: parseId(req.nextUrl.searchParams.get('report') || '', '报告编号'),
    inspectionId: parseId(params.id), inspection: { accountId },
  } })
  if (!result.count) throw httpErrors.notFound('报告不存在')
  return NextResponse.json({ deleted: true })
})
