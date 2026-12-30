import { NextResponse } from 'next/server'
import { canAccess } from '@/lib/access'
import { prisma } from '@/lib/prisma'
import { route } from '@/server/handler'
import { httpErrors, noContent } from '@/server/http'
import { parseId, parseJsonBody } from '@/server/validation'
import { changeSchema, changeSharedFile, expectedRevision, ownedFile, readUpload, staleFile } from '@/server/shared-files'

type Params = { id: string }

export const GET = route<Params>({}, async ({ params, accountId, session, req }) => {
  const inline = req.nextUrl.searchParams.get('inline') === '1'
  if (!inline && !canAccess(session, 'files', 'export')) throw httpErrors.forbidden('无下载权限')
  const id = parseId(params.id)
  const version = req.nextUrl.searchParams.get('version')
  const revision = expectedRevision(req)
  const where = { id, accountId, deletedAt: null, ...(version !== null && { ownerId: session.userId }) }
  const select = { name: true, mime: true, data: true } as const
  const file = await prisma.$transaction(async tx => {
    const current = await tx.sharedFile.findFirst({ where, select: { revision: true } })
    if (!current) throw httpErrors.notFound('文件不存在或已移入回收站')
    if (revision !== undefined && revision !== current.revision) throw staleFile()
    return version === null
      ? tx.sharedFile.findFirst({ where, select })
      : tx.sharedFileVersion.findFirst({ where: { fileId: id, revision: parseId(version), file: where }, select })
  })
  if (!file) throw httpErrors.notFound('文件版本不存在')
  if (inline && file.mime === 'application/octet-stream' && !/\.(docx|xlsx)$/i.test(file.name))
    throw httpErrors.badRequest('该格式不支持应用内预览')
  return new NextResponse(new Uint8Array(file.data), { headers: {
    'Content-Type': file.mime,
    'Content-Disposition': (inline ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encodeURIComponent(file.name),
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "sandbox; default-src 'none'",
  } })
})

export const PUT = route<Params>({}, async ({ params, accountId, session, req }) => {
  const actor = { id: parseId(params.id), accountId, session }
  const current = await ownedFile(actor, expectedRevision(req))
  const change = req.headers.get('content-type')?.startsWith('application/json')
    ? await parseJsonBody(req, changeSchema) : { file: (await readUpload(req)).file }
  await changeSharedFile(actor, current, change)
  return noContent()
})

export const DELETE = route<Params>({}, async ({ params, accountId, session, req }) => {
  const actor = { id: parseId(params.id), accountId, session }
  await changeSharedFile(actor, await ownedFile(actor, expectedRevision(req)), { remove: true })
  return noContent()
})
