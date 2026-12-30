import { z } from 'zod'
import { findDuplicates } from '@/lib/personnel/duplicates'
import { prisma } from '@/lib/prisma'
import { route, WRITER_ROLES } from '@/server/handler'
import { ok } from '@/server/http'
import { parseJsonBody } from '@/server/validation'

const schema = z.object({
  personId: z.number().int().positive().optional(),
  idCard: z.string().optional(),
  certificates: z.array(z.object({
    id: z.number().int().positive().optional(),
    certNo: z.string().optional(),
  })).optional(),
})

export const POST = route({ roles: WRITER_ROLES }, async ({ req, accountId, session }) => {
  const input = await parseJsonBody(req, schema)
  if (session.policy?.maskId) input.idCard = undefined
  const people = await prisma.person.findMany({
    where: { accountId, deletedAt: null },
    select: {
      id: true, name: true, idCard: true,
      certificates: { where: { deletedAt: null }, select: { id: true, certNo: true } },
    },
  })
  return ok({ warnings: findDuplicates(people, input) })
})
