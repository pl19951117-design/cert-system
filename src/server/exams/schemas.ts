import { z } from 'zod'
import { EXAM_STATUS } from '@/lib/exam-stats'
import { intNullable, trimmedNullable } from '../validation'
import { sheetDate } from '../sheet-input'

export const examRecordSchema = z.object({
  name: z.string().trim().min(1, '姓名必填').max(200),
  orgName: trimmedNullable,
  manager: trimmedNullable,
  idCard: trimmedNullable,
  certType: trimmedNullable,
  regDate: sheetDate,
  isPassed: z.preprocess(value => value || EXAM_STATUS.PENDING, z.enum(EXAM_STATUS)),
  certNo: trimmedNullable,
  issueDate: sheetDate,
  expiryDate: sheetDate,
  issuer: trimmedNullable,
})

export const examFormSchema = examRecordSchema.extend({
  personId: intNullable({ min: 1, field: '人员编号' }),
  certId: intNullable({ min: 1, field: '证件编号' }),
})

export type ExamInput = z.infer<typeof examFormSchema>

// 保留原始值（包括历史空字符串），以便预览后逐字段检查并发修改。
const text = z.string().nullable()
export const examSnapshot = z.object({
  id: z.number().int().positive(), isPassed: z.string(),
  personId: z.number().int().positive().nullable(), certId: z.number().int().positive().nullable(),
  certLinked: z.boolean(), orgName: text, manager: text, name: text, idCard: text,
  regDate: text, certType: text, certNo: text, issueDate: text, expiryDate: text, issuer: text,
})
export type ExamSnapshot = z.infer<typeof examSnapshot>

export const renewalSnapshot = z.object({
  id: z.number().int().positive(), certType: text, certNo: text, issueDate: text, expiryDate: text, issuer: text,
})
export type RenewalSnapshot = z.infer<typeof renewalSnapshot>
export const createExamSchema = examFormSchema.extend({ expectedTarget: renewalSnapshot.optional() })
export const editExamSchema = createExamSchema.extend({ expected: examSnapshot.optional() })
