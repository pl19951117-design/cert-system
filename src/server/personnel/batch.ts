import { createHash } from 'node:crypto'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import type { SessionUser } from '@/lib/auth'
import { logOp } from '@/lib/audit'
import { EMPLOYMENT_STATUSES, type BatchPatch, type BatchResult } from '@/lib/personnel/types'
import { httpErrors } from '../http'

export const selectionSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(5000, '一次最多选择 5000 人')
    .refine(ids => new Set(ids).size === ids.length, '请勿重复选择人员'),
}).strict()

const textField = z.string().trim().min(1).max(150).optional()
export const batchSchema = selectionSchema.extend({
  patch: z.object({
    orgName: textField,
    manager: textField,
    socialSecurity: textField,
    employmentStatus: z.enum(EMPLOYMENT_STATUSES).optional(),
  }).strict().refine(patch => Object.keys(patch).length > 0, '请至少修改一项'),
  revision: z.string().length(64).optional(),
})

export async function updateBatch(input: z.infer<typeof batchSchema>, accountId: string, session: SessionUser): Promise<BatchResult> {
  const { ids, patch } = input
  return prisma.$transaction(async tx => {
    const rows = await tx.person.findMany({
      where: { accountId, id: { in: ids }, deletedAt: null },
      select: { id: true, name: true, orgName: true, manager: true, socialSecurity: true, employmentStatus: true },
      orderBy: { id: 'asc' },
    })
    if (rows.length !== ids.length) throw httpErrors.notFound('部分人员不存在，请刷新后重新选择')
    const revision = createHash('sha256').update(JSON.stringify([accountId, session.userId, patch, rows])).digest('hex')
    if (input.revision && input.revision !== revision) throw httpErrors.conflict('人员信息已变化，请重新预览')
    const changes: BatchResult['changes'] = []
    for (const row of rows) {
      const before: BatchResult['changes'][number]['before'] = {}
      const after: BatchPatch = {}
      for (const field of Object.keys(patch) as (keyof BatchPatch)[]) {
        if (row[field] === patch[field]) continue
        before[field] = row[field]
        after[field] = patch[field]
      }
      if (Object.keys(after).length) changes.push({ id: row.id, name: row.name, before, after })
    }
    if (!input.revision || !changes.length) return { revision, changes, updated: 0 }
    const { count } = await tx.person.updateMany({
      where: { accountId, id: { in: changes.map(row => row.id) }, deletedAt: null },
      data: patch,
    })
    if (count !== changes.length) throw httpErrors.conflict('人员信息已变化，请重新预览')
    await logOp(session, '批量修改人员', `共 ${count} 人`, { accountId, changes }, tx)
    return { revision, changes, updated: count }
  }, { timeout: 30_000 })
}
