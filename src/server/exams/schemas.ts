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
