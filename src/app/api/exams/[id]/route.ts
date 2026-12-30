import { logOp } from '@/lib/audit'
import { prisma } from '@/lib/prisma'
import { ok, noContent, httpErrors } from '@/server/http'
import { route, WRITER_ROLES } from '@/server/handler'
import { parseId, parseJsonBody } from '@/server/validation'
import { saveExam } from '@/lib/exam-cert'
import { z } from 'zod'
import { checkExamSnapshot } from '@/server/exams/results'
import { editExamSchema, examSnapshot } from '@/server/exams/schemas'

type Params = { id: string }

export const PUT = route<Params>({ roles: WRITER_ROLES }, async ({ req, params, accountId, session }) => {
  const { expected, expectedTarget, ...input } = await parseJsonBody(req, editExamSchema)
  return ok(await saveExam(input, accountId, session, parseId(params.id), { expected, expectedTarget }))
})

export const DELETE = route<Params>({ roles: WRITER_ROLES }, async ({ req, params, accountId, session }) => {
  const id = parseId(params.id)
  const expected = req.body ? (await parseJsonBody(req, z.object({ expected: examSnapshot }))).expected : undefined
  await prisma.$transaction(async tx => {
    const exam = await tx.exam.findFirst({ where: { id, accountId } })
    if (!exam) throw httpErrors.notFound('报名记录不存在')
    checkExamSnapshot(exam, expected, session.policy?.maskId)
    await tx.exam.delete({ where: { id, accountId } })
    await logOp(session, '删除考试报名', '报名#' + id, { accountId, name: exam.name, result: exam.isPassed }, tx)
  })
  return noContent()
})
