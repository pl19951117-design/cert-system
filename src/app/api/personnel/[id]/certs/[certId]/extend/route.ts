import { certSnapshot } from '@/server/personnel/schemas'
import { optionalExpected } from '@/server/personnel/snapshots'
import { ok } from '@/server/http'
import { route, WRITER_ROLES } from '@/server/handler'
import { parseId } from '@/server/validation'
import { certificateService } from '@/server/personnel/service'

type Params = { id: string; certId: string }

export const POST = route<Params>({ roles: WRITER_ROLES }, async ({ req, params, accountId, session }) => {
  const personId = parseId(params.id, 'personId')
  const certId = parseId(params.certId, 'certId')
  const result = await certificateService.extend(personId, certId, accountId, session, await optionalExpected(req, certSnapshot))
  return ok({ ok: true, ...result })
})
