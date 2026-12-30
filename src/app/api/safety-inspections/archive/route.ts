import JSZip from 'jszip'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { logOp } from '@/lib/audit'
import { prisma } from '@/lib/prisma'
import { REPORT_GROUPS } from '@/lib/business-records'
import { route } from '@/server/handler'
import { httpErrors } from '@/server/http'
import { parseJsonBody } from '@/server/validation'

const selection = z.object({ ids: z.array(z.number().int().positive()).min(1).max(1000) })

// Keep each path component short on Windows. An ID prefix disambiguates duplicate
// filenames and stops reserved device names, dots or drive letters becoming paths.
function safePart(value: string, limit: number) {
  return [...value.replace(/[\x00-\x1f<>:"/\\|?*]/g, '_')].slice(0, limit).join('').replace(/[. ]+$/, '') || '未命名'
}

export const POST = route({}, async ({ req, session, accountId }) => {
  const ids = [...new Set((await parseJsonBody(req, selection)).ids)]
  const reports = await prisma.$transaction(async tx => {
    if ((await tx.safetyInspection.count({ where: { id: { in: ids }, accountId } })) !== ids.length)
      throw httpErrors.notFound('部分记录不存在，请刷新后重试')
    const where = { inspectionId: { in: ids }, inspection: { accountId } }
    const totals = await tx.safetyReport.aggregate({ where, _sum: { fileSize: true }, _count: true })
    if (!totals._count) throw httpErrors.badRequest('所选记录暂无附件')
    if (totals._count > 2000 || (totals._sum.fileSize ?? 0) > 100 * 1024 * 1024)
      throw httpErrors.badRequest('附件超过 100 MB 或 2000 份，请缩小筛选范围后分批下载')
    return tx.safetyReport.findMany({ where, include: { inspection: { select: { projectName: true, inspectionDate: true } } } })
  })
  const zip = new JSZip()
  for (const item of reports) {
    const { projectName, inspectionDate } = item.inspection
    const folder = item.inspectionId + '-' + safePart(projectName, 45) + '-' + safePart(inspectionDate || '未填日期', 10)
    const category = REPORT_GROUPS.find(g => g.category === item.category)?.label || '其他材料'
    const chars = [...item.fileName]
    const name = chars.length > 78 ? chars.slice(0, 60).join('') + '…' + chars.slice(-16).join('') : item.fileName
    zip.file(folder + '/' + category + '/' + item.id + '-' + safePart(name, 78), item.fileData)
  }
  const bytes = await zip.generateAsync({ type: 'arraybuffer', compression: 'STORE' })
  await logOp(session, '打包检查附件', accountId, { inspections: ids.length, files: reports.length })
  return new NextResponse(bytes, { headers: {
    'Content-Type': 'application/zip',
    'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent('安全检查附件.zip'),
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  } })
})
