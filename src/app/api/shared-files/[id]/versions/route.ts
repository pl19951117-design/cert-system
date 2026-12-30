import { route } from '@/server/handler'
import { ok } from '@/server/http'
import { parseId } from '@/server/validation'
import { expectedRevision, fileHistory } from '@/server/shared-files'

export const GET = route<{ id: string }>({}, async ({ req, params, session, accountId }) => {
  const response = ok(await fileHistory({ id: parseId(params.id), accountId, session }, expectedRevision(req)))
  response.headers.set('Cache-Control', 'private, no-store')
  return response
})
