import JSZip from 'jszip'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { folderPath, staleFile } from '@/server/shared-files'
import { logOp } from '@/lib/audit'
import { prisma } from '@/lib/prisma'
import { route } from '@/server/handler'
import { httpErrors } from '@/server/http'
import { parseJsonBody } from '@/server/validation'

const ids = z.array(z.number().int().positive()).min(1).max(500)
const request = z.object({ ids, revisions: ids.optional() }).refine(data =>
  new Set(data.ids).size === data.ids.length && (!data.revisions || data.ids.length === data.revisions.length), '请重新选择文件')

// ID prefixes keep duplicate and legacy Windows filenames distinct even after sanitization.
function archiveName(id: number, name: string, folder: string) {
  const basename = name.replace(/[\x00-\x1f<>:"/\\|?*]/g, '_').replace(/[. ]+$/, '')
  const chars = Array.from(basename || '未命名')
  const safe = chars.length > 90 ? [...chars.slice(0, 72), '…', ...chars.slice(-16)] : chars
  return (folder ? folder + '/' : '') + id + '-' + safe.join('')
}

export const POST = route({}, async ({ req, session, accountId }) => {
  const { ids, revisions } = await parseJsonBody(req, request)
  const expected = new Map(ids.map((id, i) => [id, revisions?.[i]]))
  const rows = await prisma.$transaction(async tx => {
    const where = { accountId, deletedAt: null, id: { in: ids } }
    const totals = await tx.sharedFile.aggregate({ where, _count: true, _sum: { size: true } })
    if (totals._count !== ids.length) throw httpErrors.notFound('部分文件已不可用，请刷新后重新选择')
    if ((totals._sum.size || 0) > 100 * 1024 * 1024) throw httpErrors.badRequest('所选文件超过 100 MB，请分批下载')
    return tx.sharedFile.findMany({ where, select: { id: true, name: true, folder: true, revision: true, data: true } })
  }, { timeout: 15000 })
  const zip = new JSZip()
  for (const row of rows) {
    if (revisions && expected.get(row.id) !== row.revision) throw staleFile()
    zip.file(archiveName(row.id, row.name, folderPath(row.folder)), row.data)
  }
  const data = await zip.generateAsync({ type: 'arraybuffer', compression: 'STORE' })
  await logOp(session, '批量下载共享文件', accountId, { ids })
  return new NextResponse(data, { headers: {
    'Content-Type': 'application/zip', 'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent('共享文件.zip'),
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
  } })
})
