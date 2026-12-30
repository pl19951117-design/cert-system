import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { logOp } from '@/lib/audit'
import type { SessionUser } from '@/lib/auth'
import { httpErrors } from './http'

const LIMIT = 20 * 1024 * 1024
const previewTypes: Record<string, string> = {
  pdf: 'application/pdf', txt: 'text/plain', png: 'image/png', jpg: 'image/jpeg',
  jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}

export const sharedFields = {
  id: true, name: true, folder: true, revision: true, createdAt: true, updatedAt: true,
  deletedAt: true, size: true, uploader: true, ownerId: true, mime: true,
} as const
const versionFields = {
  revision: true, name: true, folder: true, size: true, mime: true, createdAt: true,
} as const

const invalidSegment = (s: string) => /[\x00-\x1f<>:"/\\|?*]|[. ]$/.test(s) ||
  /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(s)
export function fileName(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 200 || invalidSegment(value.trim()))
    throw httpErrors.badRequest('请使用有效的 Windows 文件名，最多 200 字')
  return value.trim()
}

// Folders are virtual paths derived from each file. Moving one's own file never changes a colleague's files.
export function folderPath(value: unknown) {
  if (value == null || value === '') return ''
  if (typeof value !== 'string') throw httpErrors.badRequest('文件夹路径无效')
  const parts = value.trim().split('/').map(s => s.trim())
  if (parts.length > 4 || value.length > 96 || parts.some(s => !s || invalidSegment(s)))
    throw httpErrors.badRequest('文件夹最多 4 层、96 字，用 / 分隔，每层需填写有效名称')
  return parts.join('/')
}

export async function readUpload(req: Request) {
  if (Number(req.headers.get('content-length')) > LIMIT + 65536)
    throw httpErrors.badRequest('单个文件不能超过 20 MB')
  const form = await req.formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof File) || !file.size || file.size > LIMIT) throw httpErrors.badRequest('请选择不超过 20 MB 的非空文件')
  const name = fileName(file.name)
  const ext = name.split('.').pop()?.toLowerCase() || ''
  const folder = folderPath(form?.get('folder'))
  return { folder, file: { name, mime: Object.hasOwn(previewTypes, ext) ? previewTypes[ext] : 'application/octet-stream',
    size: file.size, data: Buffer.from(await file.arrayBuffer()) } }
}

export const changeSchema = z.union([
  z.object({ name: z.string().optional(), folder: z.string().optional() }).strict().refine(v => v.name != null || v.folder != null),
  z.object({ restore: z.literal(true) }).strict(),
  z.object({ version: z.number().int().positive() }).strict(),
])
type Change = z.infer<typeof changeSchema> | { remove: true } | { file: Awaited<ReturnType<typeof readUpload>>['file'] }
type Actor = { id: number; accountId: string; session: SessionUser }
export const staleFile = () => httpErrors.conflict('文件版本已变化，请刷新后重新核对')

export async function ownedFile({ id, accountId, session }: Actor, revision?: number) {
  const file = await prisma.sharedFile.findFirst({
    where: { id, accountId, ownerId: session.userId }, select: sharedFields,
  })
  if (!file) throw httpErrors.notFound('文件不存在或无操作权限')
  if (revision !== undefined && revision !== file.revision) throw staleFile()
  return file
}

export async function fileHistory(actor: Actor, revision?: number) {
  const current = await ownedFile(actor, revision)
  if (current.deletedAt) throw httpErrors.notFound('文件已移入回收站')
  return prisma.sharedFileVersion.findMany({
    where: { fileId: actor.id, file: { accountId: actor.accountId, ownerId: actor.session.userId, deletedAt: null } },
    select: versionFields, orderBy: { revision: 'desc' },
  })
}

export async function changeSharedFile({ id, accountId, session }: Actor, current: Awaited<ReturnType<typeof ownedFile>>, change: Change) {
  const restore = 'restore' in change
  if (!!current.deletedAt !== restore) throw staleFile()
  const remove = 'remove' in change
  const action = remove ? '移入共享回收站' : restore ? '还原共享文件'
    : 'file' in change ? '替换共享文件' : 'version' in change ? '恢复共享文件版本' : '整理共享文件'
  const now = new Date()
  await prisma.$transaction(async tx => {
    // The conditional write obtains the SQLite lock before any version data is read.
    const result = await tx.sharedFile.updateMany({
      where: { id, accountId, ownerId: session.userId, revision: current.revision, deletedAt: current.deletedAt },
      data: { revision: { increment: 1 }, updatedAt: now, deletedAt: remove ? now : null },
    })
    if (!result.count) throw staleFile()

    let next = { name: current.name, folder: current.folder }
    if (!remove && !restore) {
      // Copy in SQLite instead of transporting an extra 20 MB through Prisma for every edit.
      await tx.$executeRaw`INSERT INTO "SharedFileVersion" ("fileId","revision","name","folder","mime","size","data","createdAt")
        SELECT id, ${current.revision}, name, folder, mime, size, data, ${current.updatedAt ?? current.createdAt}
        FROM "SharedFile" WHERE id=${id} AND accountId=${accountId} AND ownerId=${session.userId}`
      let data
      if ('version' in change) {
        if (change.version >= current.revision) throw httpErrors.badRequest('请选择历史版本')
        data = await tx.sharedFileVersion.findFirst({
          where: { fileId: id, revision: change.version, file: { accountId, ownerId: session.userId } },
          select: { name: true, folder: true, mime: true, size: true, data: true },
        })
        if (!data) throw httpErrors.notFound('历史版本不存在')
      } else if ('file' in change) {
        data = change.file
      } else {
        data = {
          name: change.name === undefined ? current.name : fileName(change.name),
          folder: change.folder === undefined ? current.folder : folderPath(change.folder),
        }
        if (data.name === current.name && data.folder === current.folder) throw httpErrors.badRequest('文件名和文件夹未改变')
      }
      next = await tx.sharedFile.update({ where: { id, accountId, ownerId: session.userId }, data,
        select: { name: true, folder: true } })
    }
    await logOp(session, action, '共享文件#' + id, {
      accountId, before: { name: current.name, folder: current.folder, revision: current.revision },
      after: { ...next, revision: current.revision + 1 },
      sourceRevision: 'version' in change ? change.version : undefined,
    }, tx)
  }, { timeout: 15000 })
}

// Older clients omit the revision. Their writes still compare the version read before processing the request.
export function expectedRevision(req: Request) {
  const raw = new URL(req.url).searchParams.get('revision')
  if (raw === null) return
  const revision = Number(raw)
  if (!Number.isSafeInteger(revision) || revision <= 0) throw httpErrors.badRequest('文件版本号无效')
  return revision
}
