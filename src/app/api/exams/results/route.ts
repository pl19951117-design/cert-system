import { route, WRITER_ROLES } from '@/server/handler'
import { ok } from '@/server/http'
import { parseJsonBody } from '@/server/validation'
import { recordResults, resultBatchSchema } from '@/server/exams/results'

export const POST = route({ roles: WRITER_ROLES }, async ({ req, accountId, session }) => {
  const input = await parseJsonBody(req, resultBatchSchema)
  return ok(await recordResults(input, accountId, session))
})
