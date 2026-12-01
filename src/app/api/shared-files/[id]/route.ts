import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { route } from '@/server/handler'
import { httpErrors, noContent } from '@/server/http'
import { parseId } from '@/server/validation'
import { fileName, readUpload } from '@/server/shared-files'

export const GET = route<{ id: string }>({}, async ({ params, accountId, req }) => {
  const file = await prisma.sharedFile.findFirst({ where: { id: parseId(params.id), accountId } })
  if (!file) throw httpErrors.notFound('文件不存在')
  const disposition = req.nextUrl.searchParams.has('inline') && file.mime !== 'application/octet-stream' ? 'inline' : 'attachment'
  return new NextResponse(new Uint8Array(file.data), { headers: { 'Content-Type': file.mime,
    'Content-Disposition': `${disposition}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "sandbox; default-src 'none'" } })
})

export const PUT = route<{ id: string }>({}, async ({ params, accountId, session, req }) => {
  const where = { id: parseId(params.id), accountId, ownerId: session.userId }
  if (!await prisma.sharedFile.count({ where })) throw httpErrors.notFound('文件不存在或无修改权限')
  const data = req.headers.get('content-type')?.startsWith('application/json')
    ? { name: fileName((await req.json()).name) } : await readUpload(req)
  if (!(await prisma.sharedFile.updateMany({ where, data })).count) throw httpErrors.notFound('文件已移除')
  return noContent()
})

export const DELETE = route<{ id: string }>({}, async ({ params, accountId, session }) => {
  const where = { id: parseId(params.id), accountId, ownerId: session.userId }
  if (!(await prisma.sharedFile.deleteMany({ where })).count) throw httpErrors.notFound('文件不存在或无删除权限')
  return noContent()
})
