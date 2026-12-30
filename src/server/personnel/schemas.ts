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

// 快照保留原始空值和历史日期格式。只有新写入的内容才做规范化。
const nullableText = z.string().nullable()
const positiveId = z.number().int().positive()
export const certSnapshot = z.object({
  id: positiveId, certType: nullableText, certNo: nullableText,
  issueDate: nullableText, expiryDate: nullableText, issuer: nullableText,
})
export const personSnapshot = z.object({
  id: positiveId, name: z.string(), orgName: nullableText, manager: nullableText, idCard: nullableText,
  birthYear: z.number().nullable(), education: nullableText, engineer: nullableText,
  employmentStatus: z.string(), socialSecurity: nullableText, sortOrder: z.number().nullable(),
  certificates: z.array(certSnapshot).optional(),
})

export const certUpdateSchema = certBase.extend({ expected: certSnapshot.optional() })
export type CertUpdateInput = z.infer<typeof certUpdateSchema>

// 编辑人员弹窗可同时修改多本现有证件，一次事务提交，避免中途冲突造成部分写入。
export const personUpdateSchema = personCreateSchema.extend({
  expected: personSnapshot.optional(),
  certChanges: z.array(certBase.extend({ expected: certSnapshot }))
    .refine(rows => new Set(rows.map(c => c.expected.id)).size === rows.length, '不能重复修改同一证件').optional(),
})
export type PersonUpdateInput = z.infer<typeof personUpdateSchema>
