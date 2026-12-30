import { maskIdCard } from '@/lib/access'
import { z } from 'zod'
import { logOp } from '@/lib/audit'
import type { SessionUser } from '@/lib/auth'
import { EXAM_STATUS } from '@/lib/exam-stats'
import { prisma } from '@/lib/prisma'
import { httpErrors } from '../http'
import { examSnapshot, type ExamSnapshot } from './schemas'

export function checkExamSnapshot(current: ExamSnapshot, expected?: ExamSnapshot, masked = false) {
  if (!expected) return
  const keys = Object.keys(examSnapshot.shape) as (keyof ExamSnapshot)[]
  const visible = masked && current.idCard ? { ...current, idCard: maskIdCard(current.idCard) } : current
  if (keys.some(key => visible[key] !== expected[key])) {
    throw httpErrors.conflict('报名记录已变更，请刷新后重新核对')
  }
}

export const resultBatchSchema = z.object({
  rows: z.array(z.object({
    id: z.number().int().positive(), expected: examSnapshot,
    result: z.enum([EXAM_STATUS.PASSED, EXAM_STATUS.FAILED]),
  })).min(1).max(500),
}).refine(({ rows }) => new Set(rows.map(r => r.id)).size === rows.length, '同一报名记录不能重复提交')

// 批量录入只登记待考人员的考试结果。取证和准入仍由各自的事务办理。
export async function recordResults({ rows }: z.infer<typeof resultBatchSchema>, accountId: string, actor: SessionUser) {
  const ids = rows.map(row => row.id)
  return prisma.$transaction(async tx => {
    const exams = await tx.exam.findMany({ where: { accountId, id: { in: ids } } })
    if (exams.length !== ids.length) throw httpErrors.notFound('部分报名记录不存在，请刷新名单')
    const byId = new Map(exams.map(e => [e.id, e]))
    for (const row of rows) {
      const exam = byId.get(row.id)!
      checkExamSnapshot(exam, row.expected, actor.policy?.maskId)
      if (exam.isPassed !== EXAM_STATUS.PENDING || exam.certLinked) {
        throw httpErrors.conflict('只能批量录入待考且未制证的报名记录，请重新核对')
      }
    }
    for (const result of [EXAM_STATUS.PASSED, EXAM_STATUS.FAILED]) {
      const selected = rows.filter(row => row.result === result).map(row => row.id)
      if (!selected.length) continue
      const updated = await tx.exam.updateMany({
        where: { accountId, id: { in: selected }, isPassed: EXAM_STATUS.PENDING, certLinked: false },
        data: { isPassed: result },
      })
      if (updated.count !== selected.length) throw httpErrors.conflict('报名记录已变更，请刷新后重试')
    }
    await logOp(actor, '批量录入成绩', accountId, rows.map(({ id, result }) => ({ id, result })), tx)
    return { updated: rows.length }
  })
}
