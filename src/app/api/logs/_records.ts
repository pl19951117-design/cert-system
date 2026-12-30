import { z } from 'zod'
import type { ChangeLog } from '@prisma/client'
import { maskIdCard } from '@/lib/access'
import { httpErrors } from '@/server/http'

const text = z.string().nullable()
export const snapshot = z.object({
  id: z.number().int().positive(),
  changeType: text, changeDate: text, orgName: text, manager: text, name: text,
  idCard: text, education: text, socialSecurity: text, certType: text, certNo: text, expiryDate: text,
})

export const logInput = snapshot.omit({ id: true }).partial().transform(fields => {
  const values: Partial<typeof fields> = {}
  for (const key of Object.keys(fields) as (keyof typeof fields)[]) values[key] = fields[key]?.trim() || null
  return values
})

export const logUpdate = z.object({ expected: snapshot.optional() }).and(logInput)
export function checkLog(row: ChangeLog | null, expected: z.infer<typeof snapshot> | undefined, masked: boolean) {
  if (!row) throw httpErrors.notFound('流水不存在或已删除')
  if (!expected) return row
  const fields = Object.keys(snapshot.shape) as (keyof typeof expected)[]
  for (const key of fields) {
    const actual = masked && key === 'idCard' && row.idCard ? maskIdCard(row.idCard) : row[key]
    if (actual !== expected[key]) throw httpErrors.conflict('变动流水已被修改，请刷新后重新核对')
  }
  return row
}

export function auditLog(row: ChangeLog) {
  return {
    姓名: row.name, 变动类型: row.changeType, 变动日期: row.changeDate, 归属建制: row.orgName,
    负责人: row.manager, 学历: row.education, 身份证号: row.idCard && maskIdCard(row.idCard),
    社保号: row.socialSecurity && maskIdCard(row.socialSecurity), 证件类别: row.certType,
    证件编号: row.certNo, 到期日期: row.expiryDate,
  }
}
