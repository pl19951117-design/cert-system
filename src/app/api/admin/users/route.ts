import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { hashPassword } from '@/lib/auth'
import { policySchema } from '@/lib/access'
import { ok, created, httpErrors } from '@/server/http'
import { route, SUPERADMIN_ONLY } from '@/server/handler'
import { parseJsonBody } from '@/server/validation'
import { logOp } from '@/lib/audit'
import { ROLE_VALUES, auditFields, checkActor, publicUser, storedPolicy, userSelect } from './_policy'

const userCreateSchema = z.object({
  username: z.string().trim().min(3, '用户名至少 3 个字符').max(50, '用户名过长')
    .regex(/^[a-zA-Z0-9_.-]+$/, '用户名只能包含字母、数字、下划线、点、连字符'),
  displayName: z.string().trim().min(1, '显示名称不能为空').max(50, '显示名称过长'),
  password: z.string().min(8, '密码至少 8 个字符').max(100, '密码过长'),
  role: z.enum(ROLE_VALUES, { message: '角色不合法' }),
  accessPolicy: policySchema.nullish(),
}).strict()

export const GET = route({ roles: SUPERADMIN_ONLY, requireAccount: false }, async () => {
  const users = await prisma.user.findMany({ select: userSelect, orderBy: { id: 'asc' } })
  const response = ok(users.map(publicUser))
  response.headers.set('Cache-Control', 'private, no-store')
  return response
})

export const POST = route({ roles: SUPERADMIN_ONLY, requireAccount: false }, async ({ req, session }) => {
  const input = await parseJsonBody(req, userCreateSchema)
  const passwordHash = hashPassword(input.password)
  const user = await prisma.$transaction(async tx => {
    await checkActor(tx, session.userId)
    if (await tx.user.findUnique({ where: { username: input.username }, select: { id: true } }))
      throw httpErrors.conflict('用户名已存在')
    const accessPolicy = await storedPolicy(tx, input.role, input.accessPolicy)
    const result = await tx.user.create({
      data: {
        username: input.username, displayName: input.displayName,
        passwordHash, role: input.role, accessPolicy,
      },
      select: userSelect,
    })
    await logOp(session, '新增用户', result.username, { after: auditFields(result) }, tx)
    return result
  })
  return created(publicUser(user))
})
