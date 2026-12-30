import { z } from 'zod'

export const MODULES = ['personnel', 'exams', 'safety', 'legal', 'files'] as const
export const ACTIONS = ['view', 'create', 'edit', 'delete', 'export'] as const
export type ModuleKey = typeof MODULES[number]
export type Action = typeof ACTIONS[number]
export const MODULE_LABELS: Record<ModuleKey, string> = {
  personnel: '人员与证件', exams: '考试与继续教育', safety: '安全检查', legal: '法务案件', files: '文件共享',
}
export const ACTION_LABELS: Record<Action, string> = {
  view: '查看', create: '新增', edit: '修改', delete: '删除', export: '导出',
}
export const policySchema = z.object({
  accounts: z.array(z.string().min(1)).nullable(),
  grants: z.record(z.enum(MODULES), z.array(z.enum(ACTIONS)).max(ACTIONS.length)),
  maskId: z.boolean(),
}).strict()
export type AccessPolicy = z.infer<typeof policySchema>
type Actor = { role: string; policy?: AccessPolicy }

export function defaultPolicy(role: string): AccessPolicy {
  const full = role === 'super_admin' || role === 'editor'
  const business: Action[] = full ? [...ACTIONS] : role === 'viewer' ? ['view', 'export'] : []
  return {
    accounts: full || role === 'viewer' ? null : [],
    grants: {
      personnel: [...business], exams: [...business], safety: [...business], legal: [...business],
      files: full || role === 'viewer' ? [...ACTIONS] : [],
    },
    maskId: !full && role !== 'viewer',
  }
}

// Only the absence of an explicit policy inherits the existing role. Damaged data grants nothing.
export function resolvePolicy(role: string, raw: string | null): AccessPolicy {
  const limit = defaultPolicy(role)
  if (role === 'super_admin' || raw == null) return limit
  try {
    const policy = policySchema.parse(JSON.parse(raw))
    for (const key of MODULES) {
      const grants = policy.grants[key]
      policy.grants[key] = grants.includes('view') ? limit.grants[key].filter(a => grants.includes(a)) : []
    }
    return policy
  } catch { return defaultPolicy('invalid') }
}

export function canAccess(actor: Actor, key: ModuleKey, action: Action = 'view'): boolean {
  const grants = (actor.policy ?? defaultPolicy(actor.role)).grants[key]
  return grants.includes('view') && grants.includes(action)
}

export function moduleFor(path: string): ModuleKey | undefined {
  const segment = path.split(/[/?]/).filter(Boolean)
  const page = segment[0] === 'api' ? segment[1] : segment[0]
  switch (page) {
    case 'personnel': case 'alerts': case 'transfers': case 'transfer-plans': case 'logs': case 'recycle': return 'personnel'
    case 'exams': case 'education': return 'exams'
    case 'safety-inspections': return 'safety'
    case 'legal-cases': return 'legal'
    case 'shared-files': return 'files'
  }
}

export function maskIdCard(value: string) {
  const card = value.trim()
  if (!card) return ''
  if (card.length <= 7) return '****'
  return card.slice(0, 3) + '*'.repeat(card.length - 7) + card.slice(-4)
}
