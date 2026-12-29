import type { Exam, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { recordCertHistory, recordChange, logOp } from '@/lib/audit'
import { CHANGE_TYPES } from '@/lib/change-log-stats'
import { EXAM_STATUS } from '@/lib/exam-stats'
import type { SessionUser } from '@/lib/auth'
import type { ExamInput } from '@/server/exams/schemas'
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

export async function checkNewCertificate(tx: Prisma.TransactionClient, personId: number, certNo?: string | null) {
  if (!certNo) return
  const duplicate = await tx.certificate.findFirst({
    where: { personId, certNo, deletedAt: null }, select: { id: true },
  })
  if (duplicate) throw httpErrors.conflict('该人员已有同编号证件，请在报名记录中选择对应的续证目标')
}

// Keep the exam, certificate, history and ledger in a single SQLite transaction.
// The returned row includes the final link, so a retry cannot create a second certificate for this exam.
export async function saveExam(input: ExamInput, accountId: string, actor: SessionUser, id?: number) {
  return prisma.$transaction(async tx => {
    const previous = id ? await tx.exam.findFirst({ where: { id, accountId } }) : null
    if (id && !previous) throw httpErrors.notFound('报名记录不存在')
    if (previous?.certLinked) {
      checkIssuedEdit(previous, input)
      return tx.exam.update({
        where: { id: previous.id, accountId, certLinked: true },
        data: { regDate: input.regDate, orgName: input.orgName, manager: input.manager, isPassed: input.isPassed },
      })
    }
    const { personId, certId } = input
    if (certId && !personId) throw httpErrors.badRequest('请先选择证件所属人员')
    const person = personId ? await tx.person.findFirst({
      where: { id: personId, accountId, deletedAt: null },
      select: { id: true, name: true, idCard: true, orgName: true, manager: true },
    }) : null
    if (personId && !person) throw httpErrors.notFound('关联人员不存在或已删除')
    const target = certId && person ? await tx.certificate.findFirst({
      where: { id: certId, personId: person.id, deletedAt: null },
    }) : null
    if (certId && !target) throw httpErrors.badRequest('请选择该人员名下有效的续证目标')

    const exam = previous
      ? await tx.exam.update({ where: { id: previous.id, accountId, certLinked: false }, data: input })
      : await tx.exam.create({ data: { ...input, accountId } })
    if (!person || exam.isPassed !== EXAM_STATUS.CERTIFIED) return exam

    if (!target) await checkNewCertificate(tx, person.id, input.certNo)
    const data = {
      certType: input.certType ?? target?.certType ?? null,
      certNo: input.certNo ?? target?.certNo ?? null,
      issueDate: input.issueDate ?? target?.issueDate ?? null,
      expiryDate: input.expiryDate ?? target?.expiryDate ?? null,
      issuer: input.issuer ?? target?.issuer ?? null,
    }
    if (!target && !Object.values(data).some(Boolean)) throw httpErrors.badRequest('生成证件前请填写证件资料')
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
