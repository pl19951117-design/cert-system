import { prisma } from '@/lib/prisma'
import { route } from '@/server/handler'
import { ok, created } from '@/server/http'
import { readUpload } from '@/server/shared-files'

export const GET = route({}, async ({ accountId, session }) => {
  const rows = await prisma.sharedFile.findMany({ where: { accountId }, orderBy: { id: 'desc' },
    select: { id: true, name: true, createdAt: true, size: true, uploader: true, ownerId: true } })
  return ok(rows.map(({ ownerId, ...row }) => ({ ...row, mine: ownerId === session.userId })))
})

export const POST = route({}, async ({ req, accountId, session }) => {
  const file = await readUpload(req)
  return created(await prisma.sharedFile.create({ data: { ...file, accountId, ownerId: session.userId,
    uploader: session.displayName || session.username }, select: { id: true } }))
})
