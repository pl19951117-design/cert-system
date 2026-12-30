import { route, WRITER_ROLES } from '@/server/handler'
import { ok } from '@/server/http'
import { parseJsonBody } from '@/server/validation'
import { batchSchema, updateBatch } from '@/server/personnel/batch'

export const POST = route({ roles: WRITER_ROLES }, async ({ req, accountId, session }) => {
  const input = await parseJsonBody(req, batchSchema)
  return ok(await updateBatch(input, accountId, session))
})
