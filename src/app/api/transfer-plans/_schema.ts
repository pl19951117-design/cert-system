import { z } from 'zod'
import { trimmedNullable, isoDateNullable } from '@/server/validation'

export const transferPlanSchema = z.object({
  direction: z.enum(['in', 'out'], { message: '方向必须是 in 或 out' }),
  name: z.string().trim().min(1, '姓名不能为空').max(100, '姓名过长'),
  idCard: trimmedNullable,
  orgName: trimmedNullable,
  manager: trimmedNullable,
  certTypes: trimmedNullable,
  plannedDate: isoDateNullable,
  note: trimmedNullable,
  personId: z.coerce.number().int().positive().nullish().catch(null),
})

const text = z.string().nullable()
export const transferSnapshot = z.object({
  id: z.number().int().positive(), direction: z.string(), name: z.string(), orgName: text, manager: text,
  idCard: text, plannedDate: text, note: text, certTypes: text, status: z.string(),
  personId: z.number().nullable(), completedAt: text,
})
