import { NextResponse } from 'next/server'
import { logOp } from '@/lib/audit'
import { route } from '@/server/handler'
import { personnelArchive } from '@/server/personnel/archive'
import { selectionSchema } from '@/server/personnel/batch'
import { parseJsonBody } from '@/server/validation'

export const POST = route({}, async ({ req, session, accountId }) => {
  const { ids } = await parseJsonBody(req, selectionSchema)
  const { count, body } = await personnelArchive(ids, accountId)
  await logOp(session, '批量下载人员附件', `${count} 份`, { accountId, ids })
  return new NextResponse(body, { headers: {
    'Content-Type': 'application/zip',
    'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent('人员附件.zip'),
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  } })
})
