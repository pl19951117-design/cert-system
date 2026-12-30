import { canAccess } from '@/lib/access'
import type { Exam, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { diffFields, recordCertHistory, recordChange, logOp } from '@/lib/audit'
import { CHANGE_TYPES } from '@/lib/change-log-stats'
import { EXAM_STATUS } from '@/lib/exam-stats'
import type { SessionUser } from '@/lib/auth'
import { renewalSnapshot, type ExamInput, type ExamSnapshot, type RenewalSnapshot } from '@/server/exams/schemas'
import { checkExamSnapshot } from '@/server/exams/results'
import { httpErrors } from '@/server/http'

const issuedFields = ['personId', 'certId', 'name', 'idCard', 'certType', 'certNo', 'issueDate', 'expiryDate', 'issuer'] as const

function checkIssuedEdit(previous: Exam, input: ExamInput) {
  const changed = issuedFields.some(key => previous[key] !== input[key])
  // An admission may already have created a certificate while the exam was still 已通过.
  const completing = previous.isPassed === EXAM_STATUS.PASSED && input.isPassed === EXAM_STATUS.CERTIFIED
  if (changed || (input.isPassed !== previous.isPassed && !completing)) {
    throw httpErrors.conflict('该报名已生成证件，请刷新后在人员库维护人员和证件资料')
  }
}

function normalized(s?: string | null) { return s?.trim().toUpperCase() || '' }

export function checkExamIdentity(examCard?: string | null, personCard?: string | null) {
  if (normalized(examCard) && normalized(personCard) && normalized(examCard) !== normalized(personCard)) {
    throw httpErrors.conflict('身份证号与所选人员不一致，请先核对报名资料')
  }
}

export async function checkNewCertificate(
  tx: Prisma.TransactionClient, personId: number, certNo?: string | null, certType?: string | null, targetId?: number,
) {
  const number = normalized(certNo)
  const type = normalized(certType)
  if (!number && !type) return
  const existing = await tx.certificate.findMany({
    where: { personId, deletedAt: null },
    select: { id: true, certNo: true, certType: true },
  })
  if (number && existing.some(c => c.id !== targetId && normalized(c.certNo) === number)) {
    throw httpErrors.conflict('该人员已有同编号证件，请在报名记录中选择对应的续证目标')
  }
  if (!number && !targetId && type && existing.some(c => normalized(c.certType) === type)) {
    throw httpErrors.conflict('已有同类证件，请选择续证目标或填写新证件编号')
  }
}

// Keep the exam, certificate, history and ledger in a single SQLite transaction.
// The returned row includes the final link, so a retry cannot create a second certificate for this exam.
export async function saveExam(
  input: ExamInput, accountId: string, actor: SessionUser,
  id?: number, { expected, expectedTarget }: { expected?: ExamSnapshot; expectedTarget?: RenewalSnapshot } = {},
) {
  return prisma.$transaction(async tx => {
    const previous = id ? await tx.exam.findFirst({ where: { id, accountId } }) : null
    if (id && !previous) throw httpErrors.notFound('报名记录不存在')
    if (previous) checkExamSnapshot(previous, expected, actor.policy?.maskId)
    if (actor.policy?.maskId && previous) input = { ...input, idCard: previous.idCard }
    if (input.idCard?.includes('*')) throw httpErrors.badRequest('请填写原始身份证号，不能使用脱敏值')
    const personChanged = (previous?.personId ?? null) !== input.personId || (previous?.certId ?? null) !== input.certId
    if (personChanged && (actor.policy?.maskId || !canAccess(actor, 'personnel'))) {
      throw httpErrors.forbidden('当前权限不允许变更人员关联')
    }
    if (previous) {
      const changes = diffFields(previous, input, ['name', 'orgName', 'manager', 'isPassed', 'regDate', 'personId', 'certId', 'certType', 'certNo', 'expiryDate'])
      if (Object.keys(changes).length) await logOp(actor, '修改考试报名', '报名#' + previous.id, { accountId, changes }, tx)
    }
    if (previous?.certLinked) {
      checkIssuedEdit(previous, input)
      return tx.exam.update({
        where: { id: previous.id, accountId, certLinked: true },
        data: { regDate: input.regDate, orgName: input.orgName, manager: input.manager, isPassed: input.isPassed },
      })
    }
    const { personId, certId } = input
    if (personId && input.isPassed === EXAM_STATUS.CERTIFIED && !canAccess(actor, 'personnel', certId ? 'edit' : 'create')) {
      throw httpErrors.forbidden('请联系有相应人员证件权限的同事办理入库')
    }
    if (certId && !personId) throw httpErrors.badRequest('请先选择证件所属人员')
    const person = personId ? await tx.person.findFirst({
      where: { id: personId, accountId, deletedAt: null },
      select: { id: true, name: true, idCard: true, orgName: true, manager: true },
    }) : null
    if (personId && !person) throw httpErrors.notFound('关联人员不存在或已删除')
    if (person) checkExamIdentity(input.idCard, person.idCard)
    const target = certId && person ? await tx.certificate.findFirst({
      where: { id: certId, personId: person.id, deletedAt: null },
    }) : null
    if (certId && !target) throw httpErrors.badRequest('请选择该人员名下有效的续证目标')
    if (expectedTarget) {
      const fields = Object.keys(renewalSnapshot.shape) as (keyof RenewalSnapshot)[]
      if (!target || fields.some(key => target[key] !== expectedTarget[key])) {
        throw httpErrors.conflict('续证目标已变更，请刷新后重新核对')
      }
    }

    const exam = previous
      ? await tx.exam.update({ where: { id: previous.id, accountId, certLinked: false }, data: input })
      : await tx.exam.create({ data: { ...input, accountId } })
    if (!person || exam.isPassed !== EXAM_STATUS.CERTIFIED) return exam

    const data = {
      certType: input.certType ?? target?.certType ?? null,
      certNo: input.certNo ?? target?.certNo ?? null,
      issueDate: input.issueDate ?? target?.issueDate ?? null,
      expiryDate: input.expiryDate ?? target?.expiryDate ?? null,
      issuer: input.issuer ?? target?.issuer ?? null,
    }
    if (!target && !Object.values(data).some(Boolean)) throw httpErrors.badRequest('生成证件前请填写证件资料')
    await checkNewCertificate(tx, person.id, data.certNo, data.certType, target?.id)
    const cert = target
      ? await tx.certificate.update({ where: { id: target.id, personId: person.id, deletedAt: null }, data })
      : await tx.certificate.create({ data: { ...data, personId: person.id } })
    await recordCertHistory(cert, target ? '换证' : '创建', {
      prevExpiry: target?.expiryDate, changedBy: actor.displayName || actor.username,
      note: target ? '考试取证更新' : '考试取证生成',
    }, tx)
    await logOp(actor, target ? '考试取证(续证)' : '考试取证(新证)', `证件#${cert.id} 人员#${person.id}`,
      { examId: exam.id, expiry: cert.expiryDate }, tx)
    await recordChange({
      accountId, changeType: target ? CHANGE_TYPES.CERT_UPDATE : CHANGE_TYPES.CERT_ADD, person, cert,
    }, tx)
    return tx.exam.update({
      where: { id: exam.id, accountId, certLinked: false },
      data: { ...data, certLinked: true, certId: cert.id },
    })
  })
}
