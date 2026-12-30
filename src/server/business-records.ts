import { diffFields, logOp } from '@/lib/audit'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { CASE_RESULTS, BUSINESS_CATEGORIES, CASE_TYPES, normalizeMoney } from '@/lib/business-records'
import { isoDateNullable, parseId, parseJsonBody, trimmedNullable } from './validation'
import { route, WRITER_ROLES } from './handler'
import { created, httpErrors, noContent, ok } from './http'
import type { BusinessKind } from '@/lib/business-records'

const amount = z.unknown().default(null).transform((value, ctx) => {
  try { return normalizeMoney(value) } catch (e) {
    ctx.addIssue({ code: 'custom', message: (e as Error).message })
    return z.NEVER
  }
})
export const businessDate = isoDateNullable.refine(value => !value || (
  !Number.isNaN(Date.parse(value)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
), '请输入有效日期')
const base = { orgName: trimmedNullable, manager: trimmedNullable, amount }
export const safetySchema = z.object({ ...base,
  projectName: z.string().trim().min(1, '请填写项目名称').max(200),
  inspectionDate: businessDate, replyDeadline: businessDate.optional(),
})
export const legalSchema = z.object({ ...base,
  caseNo: z.string().trim().min(1, '请填写案件编号').max(200),
  party: trimmedNullable, businessCategory: trimmedNullable, caseType: trimmedNullable, hearingDate: businessDate, result: trimmedNullable,
})
export function validateChoices(kind: BusinessKind, data: Record<string, unknown>, previous: Record<string, unknown> = {}) {
  if (kind === 'safety-inspections') return
  const choices = { result: CASE_RESULTS, businessCategory: BUSINESS_CATEGORIES, caseType: CASE_TYPES }
  for (const [key, allowed] of Object.entries(choices)) {
    const value = data[key]
    if (value && value !== previous[key] && !(allowed as readonly string[]).includes(String(value))) throw httpErrors.badRequest(key + '请选择有效选项')
  }
}
export const reportSelect = { id: true, fileName: true, fileSize: true, category: true } as const

const legalDetails = {
  files: { select: reportSelect, orderBy: { id: 'asc' } },
  events: { select: { id: true, date: true, kind: true, note: true }, orderBy: { id: 'asc' } },
} as const
// Fixed route factories keep authentication and account isolation identical for both ledgers.
export function recordRoutes(kind: BusinessKind) {
  const safety = kind === 'safety-inspections'
  return {
    GET: route({}, async ({ accountId }) => ok(safety
      ? await prisma.safetyInspection.findMany({ where: { accountId }, include: { reports: { select: reportSelect } }, orderBy: { id: 'desc' } })
      : await prisma.legalCase.findMany({ where: { accountId }, include: legalDetails, orderBy: { id: 'desc' } }))),
    POST: route({ roles: WRITER_ROLES }, async ({ req, accountId }) => {
      const data = safety ? await parseJsonBody(req, safetySchema) : await parseJsonBody(req, legalSchema)
      validateChoices(kind, data)
      if (safety) return created(await prisma.safetyInspection.create({ data: { accountId, ...safetySchema.parse(data) }, include: { reports: { select: reportSelect } } }))
      return created(await prisma.legalCase.create({ data: { accountId, ...legalSchema.parse(data) }, include: legalDetails }))
    }),
  }
}

const previous = z.record(z.string(), z.string().nullable()).optional()
const ids = z.array(z.number().int().positive()).optional()
const deletion = z.object({ previous, files: ids, events: ids })
const conflict = () => httpErrors.conflict('这条记录已被其他人修改或删除，请刷新后核对再保存')

function assertUnchanged(current: Record<string, unknown>, expected?: Record<string, string | null>) {
  if (expected && Object.entries(expected).some(([key, value]) => current[key] !== value)) throw conflict()
}

function checkDetails(rows: { id: number }[], expected?: number[]) {
  if (!expected) return
  const ids = new Set(expected)
  if (rows.length !== ids.size || rows.some(row => !ids.has(row.id))) throw conflict()
}

export function recordItemRoutes(kind: BusinessKind) {
  const safety = kind === 'safety-inspections'
  const label = safety ? '安全检查' : '法务案件'
  return {
    PUT: route<{ id: string }>({ roles: WRITER_ROLES }, async ({ req, params, accountId, session }) => {
      const where = { id: parseId(params.id), accountId }
      const body = await parseJsonBody(req, z.object({ previous }).passthrough())
      return prisma.$transaction(async tx => {
        const current = safety ? await tx.safetyInspection.findFirst({ where }) : await tx.legalCase.findFirst({ where })
        if (!current) throw httpErrors.notFound('记录不存在')
        assertUnchanged(current, body.previous)
        const data = safety ? safetySchema.parse(body) : legalSchema.parse(body)
        validateChoices(kind, data, current)
        const updated = safety
          ? await tx.safetyInspection.update({ where, data: safetySchema.parse(data), include: { reports: { select: reportSelect } } })
          : await tx.legalCase.update({ where, data: legalSchema.parse(data), include: legalDetails })
        const changes = diffFields(current, updated, Object.keys(data))
        if (Object.keys(changes).length) await logOp(session, '修改' + label, label + '#' + where.id, { accountId, changes }, tx)
        return ok(updated)
      })
    }),
    DELETE: route<{ id: string }>({ roles: WRITER_ROLES }, async ({ req, params, accountId, session }) => {
      const where = { id: parseId(params.id), accountId }
      // A new attachment or event after the dialog opened must cancel the cascading deletion.
      const expected = req.body ? await parseJsonBody(req, deletion) : {}
      return prisma.$transaction(async tx => {
        const current = safety
          ? await tx.safetyInspection.findFirst({ where, include: { reports: { select: { id: true } } } })
          : await tx.legalCase.findFirst({ where, include: { files: { select: { id: true } }, events: { select: { id: true } } } })
        if (!current) throw httpErrors.notFound('记录不存在')
        assertUnchanged(current, expected.previous)
        checkDetails('reports' in current ? current.reports : current.files, expected.files)
        checkDetails('events' in current ? current.events : [], expected.events)
        if (safety) await tx.safetyInspection.delete({ where })
        else await tx.legalCase.delete({ where })
        await logOp(session, '删除' + label, label + '#' + where.id, { accountId, before: current }, tx)
        return noContent()
      })
    }),
  }
}
