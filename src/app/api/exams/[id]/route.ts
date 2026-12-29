import { prisma } from '@/lib/prisma'
import { ok, noContent } from '@/server/http'
import { route, WRITER_ROLES } from '@/server/handler'
import { parseId, parseJsonBody } from '@/server/validation'
import { saveExam } from '@/lib/exam-cert'
import { examFormSchema } from '@/server/exams/schemas'

type Params = { id: string }

export const PUT = route<Params>({ roles: WRITER_ROLES }, async ({ req, params, accountId, session }) => {
  const input = await parseJsonBody(req, examFormSchema)
  return ok(await saveExam(input, accountId, session, parseId(params.id)))
})

export const DELETE = route<Params>({ roles: WRITER_ROLES }, async ({ params, accountId }) => {
  await prisma.exam.delete({ where: { id: parseId(params.id), accountId } })
  return noContent()
})
