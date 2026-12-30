import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { canAccess } from '@/lib/access'
import { diffFields, logOp, recordCertHistory, recordChanges, type RecordChangeInput } from '@/lib/audit'
import { CHANGE_TYPES } from '@/lib/change-log-stats'
import { isValidIdCard } from '@/lib/idcard'
import { importColumn as col, indexExistingPeople, matchImportPerson } from '@/lib/personnel/import'
import { normalizeDate } from '@/lib/normalize-date'
import { route, WRITER_ROLES } from '@/server/handler'
import { httpErrors, ok } from '@/server/http'
import { parseJsonBody } from '@/server/validation'
import { personSnapshot } from '@/server/personnel/schemas'
import { checkPerson } from '@/server/personnel/snapshots'

const lineSchema = z.record(z.string(), z.union([z.string(), z.number(), z.null()]))
const lines = z.array(lineSchema).min(1)
const batch = z.union([
  lines.transform(rows => ({ rows, mode: 'append' as const, expected: undefined })),
  z.object({
    rows: lines, mode: z.enum(['append', 'skip', 'update']).default('append'),
    expected: z.array(personSnapshot.omit({ certificates: true })).optional(),
  }),
])

function date(value: string, line: number) {
  const normalized = normalizeDate(value)
  if (value && !normalized) throw httpErrors.badRequest(`第 ${line} 行日期无效，请核对后再导入`)
  return normalized
}

export const POST = route({ roles: WRITER_ROLES }, async ({ req, session, accountId }) => {
  if (session.policy?.maskId) throw httpErrors.forbidden('身份证脱敏账号无法按身份证号导入')
  const canEdit = canAccess(session, 'personnel', 'edit')
  const canCreate = canAccess(session, 'personnel', 'create')
  const { rows, mode, expected } = await parseJsonBody(req, batch)
  const preview = expected && indexExistingPeople(expected)
  const byId = new Map(expected?.map(p => [p.id, p]))
  const result = await prisma.$transaction(async tx => {
    const summary = { created: 0, updated: 0, appended: 0, skipped: 0, invalidId: 0, certsAdded: 0, duplicateCerts: 0 }
    const changes: RecordChangeInput[] = []
    const updatedFields: { id: number; changes: ReturnType<typeof diffFields> }[] = []
    const people = await tx.person.findMany({
      where: { accountId, deletedAt: null, idCard: { not: null } },
      select: { id: true, idCard: true },
    })
    const existing = indexExistingPeople(people)
    const createdByCard = new Map<string, number>()
    for (const [i, row] of rows.entries()) {
      const { name, idCard, existingId } = matchImportPerson(row, existing)
      if (!name) { summary.skipped++; continue }
      if (idCard?.includes('*')) throw httpErrors.badRequest(`第 ${i + 2} 行不能导入脱敏身份证号`)
      if (idCard && !isValidIdCard(idCard)) summary.invalidId++
      if (existingId === null) throw httpErrors.conflict(`第 ${i + 2} 行身份证号对应多个人员，请先核对`)
      if (preview && existingId !== matchImportPerson(row, preview).existingId) {
        throw httpErrors.conflict(`第 ${i + 2} 行人员匹配已变更，请刷新名单后重新预览`)
      }
      if (existingId !== undefined && mode === 'skip') { summary.skipped++; continue }
      let personId = existingId ?? (idCard ? createdByCard.get(idCard) : undefined)

      const person = {
        name, idCard,
        orgName: col(row, '归属建制', '建制', '部门', '组织') || null,
        manager: col(row, '负责人', '管理人', '主管') || null,
        birthYear: parseInt(col(row, '出生年份', '出生年')) || null,
        education: col(row, '学历', '文化程度') || null,
        engineer: col(row, '工程师', '职称') || null,
        socialSecurity: col(row, '社保情况', '社保号', '社保') || null,
      }
      if (!personId) {
        if (!canCreate) throw httpErrors.forbidden(`第 ${i + 2} 行需新增人员，当前账号只有修改权限，本次未导入`)
        const created = await tx.person.create({ data: { accountId, sortOrder: i + 1, ...person }, select: { id: true } })
        personId = created.id
        if (idCard) createdByCard.set(idCard, personId)
        summary.created++
        changes.push({ accountId, changeType: CHANGE_TYPES.PERSON_ADD, person })
      } else if (mode === 'update') {
        if (!canEdit) throw httpErrors.forbidden('当前账号不能更新已有人员，请选择追加证件或跳过')
        // 身份证只用来匹配，不写进审计或回填覆盖原始值。
        const fields = Object.fromEntries(Object.entries(person).filter(([key, value]) => value != null && key !== 'idCard'))
        const where = { id: personId, accountId, deletedAt: null }
        const before = await tx.person.findUniqueOrThrow({ where })
        const snapshot = byId.get(personId)
        if (snapshot) {
          checkPerson({ ...before, certificates: [] }, snapshot)
          byId.delete(personId) // 同一人后续行会读取本次事务已更新的字段。
        }
        const after = await tx.person.update({ where, data: fields })
        const diff = diffFields(before, after, Object.keys(fields))
        if (Object.keys(diff).length) updatedFields.push({ id: personId, changes: diff })
        summary.updated++
      } else {
        summary.appended++
      }

      const certType = col(row, '证件类别', '证件类型', '证书类别', '证书名称')
      if (!certType) continue
      const certNo = col(row, '证件编号', '证书编号', '编号') || null
      const expiryDate = date(col(row, '到期日期', '有效期至', '过期日期', '有效期'), i + 2)
      const issueDate = date(col(row, '发证日期', '颁发日期'), i + 2)
      if (certNo && await tx.certificate.findFirst({
        where: { personId, certType, certNo, expiryDate, deletedAt: null }, select: { id: true },
      })) {
        summary.duplicateCerts++
        continue
      }
      if (!canCreate) throw httpErrors.forbidden(`第 ${i + 2} 行需新增证件，当前账号只有修改权限，本次未导入`)
      const certificate = await tx.certificate.create({ data: {
        personId, certType, certNo, expiryDate, issueDate,
        issuer: col(row, '发证机构', '颁发机构', '发证单位') || null,
      } })
      await recordCertHistory(certificate, '创建', { changedBy: session.displayName || session.username, note: '人员导入' }, tx)
      summary.certsAdded++
      changes.push({ accountId, changeType: CHANGE_TYPES.CERT_ADD, person, cert: { certType, certNo, expiryDate } })
    }
    await recordChanges(changes, tx)
    await logOp(session, '导入人员', accountId, { mode, ...summary, updatedFields }, tx)
    return summary
  }, { timeout: 60000 })
  return ok({ ...result, errors: [] })
})
