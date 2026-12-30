import { prisma } from '@/lib/prisma'
import { ok, created } from '@/server/http'
import { route, WRITER_ROLES } from '@/server/handler'
import { saveExam } from '@/lib/exam-cert'
import { createExamSchema } from '@/server/exams/schemas'
import { parseJsonBody } from '@/server/validation'

export const GET = route({}, async ({ accountId }) => {
  const exams = await prisma.exam.findMany({ where: { accountId }, orderBy: { id: 'desc' } })
  return ok(exams)
})

export const POST = route({ roles: WRITER_ROLES }, async ({ req, accountId, session }) => {
  const { expectedTarget, ...input } = await parseJsonBody(req, createExamSchema)
  return created(await saveExam(input, accountId, session, undefined, { expectedTarget }))
})
