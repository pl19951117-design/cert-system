import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { hashPassword } from '@/lib/auth'
import { policySchema, resolvePolicy } from '@/lib/access'
import { ok, noContent, httpErrors } from '@/server/http'
import { route, SUPERADMIN_ONLY, ROLES } from '@/server/handler'
import { parseId, parseJsonBody } from '@/server/validation'
import { diffFields, logOp } from '@/lib/audit'
import { ROLE_VALUES, auditFields, checkActor, loadTarget, publicUser, storedPolicy, userSelect } from '../_policy'

type Params = { id: string }
const adminOnly = { roles: SUPERADMIN_ONLY, requireAccount: false }
const userUpdateSchema = z.object({
  displayName: z.string().trim().min(1).max(50).optional(),
  role: z.enum(ROLE_VALUES).optional(),
  isActive: z.boolean().optional(),
  password: z.string().min(8, '密码至少 8 个字符').max(100, '密码过长').optional(),
  accessPolicy: policySchema.nullish(),
  revision: z.number().int().positive().optional(),
}).strict().refine(d => Object.keys(d).some(key => key !== 'revision'), { message: '没有要更新的字段' })

// 在同一事务中确认操作人仍是启用的管理员，并禁止其停用、降级或删除自己。
// 因此两个管理员即使同时操作，也不会把最后一个有效管理员移除。
export const PUT = route<Params>(adminOnly, async ({ req, params, session }) => {
  const id = parseId(params.id)
  const input = await parseJsonBody(req, userUpdateSchema)
  const passwordHash = input.password === undefined ? undefined : hashPassword(input.password)
  const result = await prisma.$transaction(async tx => {
    await checkActor(tx, session.userId)
    const target = await loadTarget(tx, id, input.revision)
    const role = input.role ?? target.role
    if (id === session.userId && (input.isActive === false || role !== ROLES.SUPER_ADMIN)) {
      throw httpErrors.unprocessable('不能停用或降级自己的账号')
    }
    let accessPolicy = target.accessPolicy
    if (input.accessPolicy !== undefined) {
      accessPolicy = await storedPolicy(tx, role, input.accessPolicy)
    } else if (role !== target.role) {
      // Older clients send role alone. A role change must not remove the selected companies.
      accessPolicy = !target.accessPolicy || role === ROLES.SUPER_ADMIN
        ? null : await storedPolicy(tx, role, resolvePolicy(role, target.accessPolicy))
    }

    const invalidate = passwordHash !== undefined || input.isActive === false ||
      role !== target.role || accessPolicy !== target.accessPolicy
    const unlock = passwordHash !== undefined || input.isActive === true
    const updated = await tx.user.update({
      where: { id, revision: target.revision },
      data: {
        displayName: input.displayName, role, accessPolicy, isActive: input.isActive, passwordHash,
        revision: { increment: 1 },
        ...(unlock && { failedAttempts: 0, lockoutUntil: null }),
        ...(invalidate && { sessionVersion: { increment: 1 }, lastSeenAt: null }),
      },
      select: userSelect,
    })
    const before = auditFields(target)
    const changes = diffFields(before, auditFields(updated), Object.keys(before))
    if (Object.keys(changes).length) await logOp(session, '修改用户', target.username, { changes }, tx)
    if (passwordHash !== undefined) await logOp(session, '重置密码', target.username, undefined, tx)
    if (unlock && target.lockoutUntil) await logOp(session, '解除锁定', target.username, undefined, tx)
    return updated
  })
  return ok(publicUser(result))
})

export const DELETE = route<Params>(adminOnly, async ({ req, params, session }) => {
  const id = parseId(params.id)
  if (id === session.userId) throw httpErrors.unprocessable('不能删除自己的账号')
  const revision = req.nextUrl.searchParams.get('revision')
  await prisma.$transaction(async tx => {
    await checkActor(tx, session.userId)
    const target = await loadTarget(tx, id, revision === null ? undefined : parseId(revision, '版本号'))
    await tx.user.delete({ where: { id, revision: target.revision } })
    await logOp(session, '删除用户', target.username, { before: auditFields(target) }, tx)
  })
  return noContent()
})
