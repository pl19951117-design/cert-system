import { prisma } from '@/lib/prisma'
import { logOp } from '@/lib/audit'
import { route } from '@/server/handler'
import { ok, created } from '@/server/http'
import { readUpload, sharedFields } from '@/server/shared-files'

export const GET = route({}, async ({ req, accountId, session }) => {
  const trash = req.nextUrl.searchParams.get('trash') === '1'
  const rows = await prisma.sharedFile.findMany({
    where: trash ? { accountId, ownerId: session.userId, deletedAt: { not: null } } : { accountId, deletedAt: null },
    orderBy: trash ? [{ deletedAt: 'desc' }, { id: 'desc' }] : [{ id: 'desc' }],
    select: sharedFields,
  })
  const response = ok(rows.map(({ ownerId, ...row }) => ({ ...row, mine: ownerId === session.userId })))
  response.headers.set('Cache-Control', 'private, no-store')
  return response
})

export const POST = route({}, async ({ req, accountId, session }) => {
  const { folder, file } = await readUpload(req)
  return created(await prisma.$transaction(async tx => {
    const result = await tx.sharedFile.create({
      data: { ...file, folder, accountId, ownerId: session.userId, uploader: session.displayName || session.username },
      select: { id: true, revision: true },
    })
    await logOp(session, '上传共享文件', '共享文件#' + result.id, { accountId, name: file.name, folder, size: file.size }, tx)
    return result
  }))
})
