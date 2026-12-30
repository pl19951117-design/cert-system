import type { Prisma } from '@prisma/client'
import { ACTION_LABELS, MODULES, MODULE_LABELS, defaultPolicy, resolvePolicy, type AccessPolicy } from '@/lib/access'
import { httpErrors } from '@/server/http'
import { ROLES } from '@/server/handler'

export const ROLE_VALUES = [ROLES.VIEWER, ROLES.EDITOR, ROLES.SUPER_ADMIN] as const
export const userSelect = {
  id: true, username: true, displayName: true, role: true,
  isActive: true, createdAt: true, lockoutUntil: true,
  revision: true, accessPolicy: true, lastSeenAt: true,
} as const

type Row = Prisma.UserGetPayload<{ select: typeof userSelect }>

export function publicUser(row: Row) {
  return {
    ...row,
    accessPolicy: resolvePolicy(row.role, row.accessPolicy),
    online: row.isActive && !!row.lastSeenAt && Date.now() - row.lastSeenAt.getTime() < 180_000,
  }
}

// Store text values for the audit viewer. Do not include credentials, hashes, or tokens.
export function auditFields(row: Row) {
  const policy = resolvePolicy(row.role, row.accessPolicy)
  const keys: Record<string, string> = {
    显示名称: row.displayName,
    角色: row.role === 'super_admin' ? '超级管理员' : row.role === 'editor' ? '编辑员' : '查看员',
    状态: row.isActive ? '启用' : '停用',
    账套: policy.accounts === null ? '全部' : policy.accounts.join('、') || '无',
    身份证号: policy.maskId ? '脱敏' : '完整',
  }
  for (const key of MODULES) {
    keys[MODULE_LABELS[key]] = policy.grants[key].map(a => ACTION_LABELS[a]).join('、') || '无权限'
  }
  return keys
}

export async function storedPolicy(tx: Prisma.TransactionClient, role: string, policy?: AccessPolicy | null) {
  if (policy == null) return null
  if (role === ROLES.SUPER_ADMIN) throw httpErrors.unprocessable('超级管理员固定拥有全部权限')
  const limit = defaultPolicy(role)
  for (const key of MODULES) {
    const choices = policy.grants[key]
    if (choices.length && !choices.includes('view')) throw httpErrors.unprocessable('请先允许查看该模块')
    if (choices.some(a => !limit.grants[key].includes(a))) throw httpErrors.unprocessable('权限超出所选角色的范围')
    if (new Set(choices).size !== choices.length) throw httpErrors.unprocessable('请勿重复选择权限')
  }
  if (policy.accounts?.length) {
    const selected = policy.accounts
    if (new Set(selected).size !== selected.length) throw httpErrors.unprocessable('请勿重复选择账套')
    if (await tx.account.count({ where: { id: { in: selected } } }) !== selected.length)
      throw httpErrors.conflict('所选账套已变更，请刷新后重新核对')
  }
  return JSON.stringify(policy)
}

// The actor may have lost admin rights while another administrator was saving.
export async function checkActor(tx: Prisma.TransactionClient, id: number) {
  if (!await tx.user.findFirst({ where: { id, isActive: true, role: ROLES.SUPER_ADMIN }, select: { id: true } }))
    throw httpErrors.forbidden('当前账号权限已变更，请重新登录')
}

export async function loadTarget(tx: Prisma.TransactionClient, id: number, revision?: number) {
  const user = await tx.user.findUnique({ where: { id }, select: userSelect })
  if (!user) throw httpErrors.notFound('用户不存在')
  if (revision !== undefined && user.revision !== revision)
    throw httpErrors.conflict('该用户已被修改，请关闭窗口并刷新列表后重新核对')
  return user
}
