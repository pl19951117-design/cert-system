import { getJsonList } from './_shared'
import { ok, created } from '@/server/http'
import { route, WRITER_ROLES } from '@/server/handler'
import { parseJsonBody } from '@/server/validation'
import { prisma } from '@/lib/prisma'
import { personCreateSchema, certCreateSchema } from '@/server/personnel/schemas'
import { personnelService, certificateService } from '@/server/personnel/service'

export const GET = route({}, async ({ accountId }) => {
  return ok(await getJsonList(accountId))
})

export const POST = route({ roles: WRITER_ROLES }, async ({ req, accountId, session }) => {
  const { firstCert, ...input } = await parseJsonBody(req, personCreateSchema.extend({ firstCert: certCreateSchema.optional() }))
  if (!firstCert) return created(await personnelService.create(input, accountId, session))
  return created(await prisma.$transaction(async tx => {
    const person = await personnelService.create(input, accountId, session, tx)
    await certificateService.create(person.id, firstCert, accountId, session, tx)
    return person
  }, { timeout: 30_000 }))
})
