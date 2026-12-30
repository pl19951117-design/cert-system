// 人员证件领域的输入 schema — 由 zod 强制类型 + 业务规则

import { EMPLOYMENT_STATUSES } from '@/lib/personnel/types'
import { z } from 'zod'
import { sheetDate } from '../sheet-input'
import { intNullable, trimmedNullable } from '../validation'

const CURRENT_YEAR = new Date().getFullYear()

// ===== 人员 =====

/** 人员公共可写字段 */
const personBase = z.object({
  orgName:        trimmedNullable.optional(),
  manager:        trimmedNullable.optional(),
  idCard:         trimmedNullable.optional(),
  birthYear:      intNullable({ min: 1900, max: CURRENT_YEAR, field: '出生年份' }).optional(),
  education:      trimmedNullable.optional(),
  engineer:       trimmedNullable.optional(),
  employmentStatus: z.enum(EMPLOYMENT_STATUSES).optional(),
  socialSecurity: trimmedNullable.optional(),
  sortOrder:      intNullable({ min: 0, max: 2_000_000_000, field: '排序值' }).optional(),
})

export const personCreateSchema = personBase.extend({
  name: z.string().trim().min(1, '姓名不能为空').max(100, '姓名过长'),
})
export type PersonCreateInput = z.infer<typeof personCreateSchema>

/** 更新人员 — name 仍必填（避免误清空） */
export const personUpdateSchema = personBase.extend({
  name: z.string().trim().min(1, '姓名不能为空').max(100, '姓名过长'),
})
export type PersonUpdateInput = z.infer<typeof personUpdateSchema>

// ===== 证件 =====

const certBase = z.object({
  certType:   trimmedNullable.optional(),
  certNo:     trimmedNullable.optional(),
  issueDate:  sheetDate.optional(),
  expiryDate: sheetDate.optional(),
  issuer:     trimmedNullable.optional(),
})

export const certCreateSchema = certBase
export type CertCreateInput = z.infer<typeof certCreateSchema>

export const certUpdateSchema = certBase
export type CertUpdateInput = z.infer<typeof certUpdateSchema>
