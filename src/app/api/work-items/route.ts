import { route } from '@/server/handler'
import { ok } from '@/server/http'
import { getWorkSummary } from '@/server/work-items'

export const GET = route({}, async ({ accountId }) => {
  const response = ok(await getWorkSummary(accountId))
  response.headers.set('Cache-Control', 'private, no-store')
  return response
})
