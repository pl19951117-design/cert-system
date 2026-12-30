import type { Exam } from '@prisma/client'
import { route, WRITER_ROLES } from '@/server/handler'
import { parseJsonBody } from '@/server/validation'
import { sheetBatch } from '@/server/sheet-input'
import { examRecordSchema } from '@/server/exams/schemas'
import { prisma } from '@/lib/prisma'
import { httpErrors, ok } from '@/server/http'

const fields = Object.keys(examRecordSchema.shape) as (keyof typeof examRecordSchema.shape)[]

// Compare all sheet fields, including registration date and result. A resit can have the same ID and type.
function signature(record: Pick<Exam, typeof fields[number]>) {
  return JSON.stringify(fields.map(key => record[key]?.trim() || null))
}

export const POST = route({ roles: WRITER_ROLES }, async ({ req, accountId }) => {
  const { rows } = await parseJsonBody(req, sheetBatch)
  const data = rows.map((row, index) => {
    const result = examRecordSchema.safeParse(row)
    const line = Number(row._row) || index + 2
    if (!result.success) throw httpErrors.badRequest(`第 ${line} 行：${result.error.issues[0].message}`)
    if (result.data.idCard?.includes('*')) throw httpErrors.badRequest('第 ' + line + ' 行身份证号已脱敏，请核对原始资料')
    return { line, record: { accountId, ...result.data } }
  })

  const skippedRows = await prisma.$transaction(async tx => {
    const names = [...new Set(data.map(row => row.record.name))]
    const existing = await tx.exam.findMany({ where: { accountId, name: { in: names } } })
    const seen = new Set(existing.map(signature))
    const duplicates: number[] = []
    const pending = []
    for (const { line, record } of data) {
      const key = signature(record)
      if (seen.has(key)) duplicates.push(line)
      else {
        seen.add(key)
        pending.push(record)
      }
    }
    if (pending.length) await tx.exam.createMany({ data: pending })
    return duplicates
  })
  return ok({ imported: data.length - skippedRows.length, skipped: skippedRows.length, skippedRows })
})
