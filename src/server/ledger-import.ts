import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import type { BusinessKind } from '@/lib/business-records'
import { safetySchema, legalSchema, validateChoices } from './business-records'
import { route, WRITER_ROLES } from './handler'
import { httpErrors, ok } from './http'
export function importLedger(kind: BusinessKind) {
  return route({ roles: WRITER_ROLES }, async ({ req, accountId }) => {
    const text = await req.text()
    if (text.length > 5 * 1024 * 1024) throw httpErrors.badRequest('导入数据过大')
    let body: unknown
    try { body = JSON.parse(text) } catch { throw httpErrors.badRequest('导入数据格式错误') }
    const parsed = z.object({ rows: z.array(z.record(z.string(), z.unknown())).min(1).max(1000) }).safeParse(body)
    if (!parsed.success) throw httpErrors.badRequest('单次导入须为 1 至 1000 条记录')
    const rows = parsed.data.rows.map((row, index) => {
      const result = (kind === 'safety-inspections' ? safetySchema : legalSchema).safeParse(row)
      const line = Number.isInteger(row._row) ? row._row : index + 2
      if (!result.success) throw httpErrors.badRequest(`第 ${line} 行：${result.error.issues.map(i => i.path.join('.') + ' ' + i.message).join('；')}`)
      try { validateChoices(kind, result.data) } catch { throw httpErrors.badRequest(`第 ${line} 行选项无效，请参照模板填写`) }
      return result.data
    })
    const skippedRows = await prisma.$transaction(async tx => {
      // Project names and case numbers can recur. Only skip identical importable fields.
      const keys = Object.keys(kind === 'safety-inspections' ? safetySchema.shape : legalSchema.shape)
      const signature = (row: Record<string, unknown>) => JSON.stringify(keys.map(key => row[key] ?? null))
      const existing = kind === 'safety-inspections'
        ? await tx.safetyInspection.findMany({ where: { accountId, projectName: { in: rows.map(row => safetySchema.parse(row).projectName) } } })
        : await tx.legalCase.findMany({ where: { accountId, caseNo: { in: rows.map(row => legalSchema.parse(row).caseNo) } } })
      const seen = new Set(existing.map(signature))
      // 旧模板没有整改期限。重复导入时，不能把已补期限的记录当成新检查。
      const withoutDeadline = (row: Record<string, unknown>) => signature({ ...row, replyDeadline: null })
      const baseKeys = kind === 'safety-inspections' ? new Set(existing.map(withoutDeadline)) : null
      const duplicates: number[] = []
      const pending = rows.filter((row, i) => {
        const key = signature(row)
        if (seen.has(key) || (baseKeys && !('replyDeadline' in row && row.replyDeadline) && baseKeys.has(withoutDeadline(row)))) {
          duplicates.push(Number(parsed.data.rows[i]._row) || i + 2)
          return false
        }
        seen.add(key)
        baseKeys?.add(withoutDeadline(row))
        return true
      })
      if (!pending.length) return duplicates
      if (kind === 'safety-inspections') {
        await tx.safetyInspection.createMany({ data: pending.map(row => ({ accountId, ...safetySchema.parse(row) })) })
      } else {
        await tx.legalCase.createMany({ data: pending.map(row => ({ accountId, ...legalSchema.parse(row) })) })
      }
      return duplicates
    })
    return ok({ imported: rows.length - skippedRows.length, skipped: skippedRows.length, skippedRows })
  })
}
