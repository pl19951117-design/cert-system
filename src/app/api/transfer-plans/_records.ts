import type { Prisma, TransferPlan } from '@prisma/client'
import type { z } from 'zod'
import { maskIdCard } from '@/lib/access'
import { httpErrors } from '@/server/http'
import type { transferSnapshot } from './_schema'

export function auditPlan(row: TransferPlan) {
  return {
    方向: row.direction === 'in' ? '转入' : '转出', 姓名: row.name,
    身份证号: row.idCard && maskIdCard(row.idCard), 归属建制: row.orgName, 负责人: row.manager,
    证件类别: row.certTypes, 计划日期: row.plannedDate, 备注: row.note,
    人员编号: row.personId, 状态: row.status === 'done' ? '已完成' : '待办',
    完成时间: row.completedAt?.toISOString() ?? null,
  }
}

export async function checkPerson(tx: Prisma.TransactionClient, personId: number | null | undefined, accountId: string) {
  if (personId == null) return
  const person = await tx.person.findFirst({ where: { id: personId, accountId, deletedAt: null }, select: { id: true } })
  if (!person) throw httpErrors.notFound('关联人员不存在或已删除')
}

export function checkPlan(row: TransferPlan | null, expected: z.infer<typeof transferSnapshot> | undefined, masked: boolean) {
  if (!row) throw httpErrors.notFound('登记记录不存在或已删除')
  if (!expected) return row
  const actual = {
    ...row,
    idCard: masked && row.idCard ? maskIdCard(row.idCard) : row.idCard,
    completedAt: row.completedAt?.toISOString() ?? null,
  }
  const keys = Object.keys(expected) as (keyof typeof expected)[]
  if (keys.some(key => actual[key] !== expected[key]))
    throw httpErrors.conflict('登记记录已被修改，请刷新后重新核对')
  return row
}
