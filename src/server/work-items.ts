import { canAccess } from '@/lib/access'
import type { SessionUser } from '@/lib/auth'
import { addDays } from 'date-fns'
import { certExpiry } from '@/lib/cert-status'
import { todayYMD } from '@/lib/change-log-stats'
import { defaultEduYear } from '@/lib/education'
import { EXAM_STATUS } from '@/lib/exam-stats'
import { prisma } from '@/lib/prisma'
import { HEARING_DAYS, isOpenCase, isUpcomingHearing, type WorkSummary } from '@/lib/work-items'

export async function getWorkSummary(accountId: string, now = new Date(), actor?: SessionUser): Promise<WorkSummary> {
  const today = todayYMD(now)
  const educationYear = defaultEduYear(now)
  const range = { gte: today, lt: todayYMD(addDays(now, HEARING_DAYS)) }
  const hearing = { kind: 'hearing', date: range }
  const pendingReply = { accountId, reports: { some: { category: 'notice' }, none: { category: 'reply' } } }
  const active = { deletedAt: null, person: { accountId, deletedAt: null } }
  const pending = { accountId, status: 'pending' }

  // 同一天到期的证件只解析一次，沿用预警清单的自然日算法，忽略历史无效日期。
  const expiryGroups = prisma.certificate.groupBy({
    by: ['expiryDate'], where: { ...active, expiryDate: { not: null } }, _count: true,
  })
  // 一次只读事务保证同事正在修改记录时，汇总和子项仍对应同一份数据。
  const [groups, education, rectifications, openCases, hearingsInRange, passedExams, transfers, overdueTransfers, account, overdueReplies] =
    await prisma.$transaction([
      expiryGroups,
      prisma.certificate.count({ where: {
        ...active, expiryDate: { startsWith: educationYear + '-' },
        educations: { none: { accountId, year: educationYear, attended: true } },
      } }),
      prisma.safetyInspection.count({ where: pendingReply }),
      prisma.legalCase.count({ where: { accountId, result: '未结案' } }),
      prisma.legalCase.findMany({
        where: { accountId, OR: [{ hearingDate: range }, { events: { some: hearing } }] },
        select: { hearingDate: true, result: true, events: { where: hearing, select: { date: true, kind: true } } },
      }),
      prisma.exam.count({ where: { accountId, isPassed: EXAM_STATUS.PASSED } }),
      prisma.transferPlan.count({ where: pending }),
      prisma.transferPlan.count({ where: { ...pending, plannedDate: { not: '', lt: today } } }),
      prisma.account.findUniqueOrThrow({ where: { id: accountId }, select: { reminderDays: true } }),
      prisma.safetyInspection.count({ where: { ...pendingReply, replyDeadline: { not: '', lt: today } } }),
    ])

  const reminderDays = account.reminderDays
  let reminderCount = 0
  const counts = { expired: 0, urgent: 0, warning: 0 }
  for (const group of groups) {
    const { status, days } = certExpiry(group.expiryDate, now)
    if (days !== null && days >= 0 && days <= reminderDays) reminderCount += group._count
    if (status !== 'ok' && status !== 'none') counts[status] += group._count
  }
  const upcoming = hearingsInRange.filter(row => isUpcomingHearing(row, today))
  const summary = {
    today, educationYear, ...counts, reminderDays, reminderCount, overdueReplies, rectifications, hearings: upcoming.length, openCases,
    unclassifiedHearings: upcoming.filter(row => !isOpenCase(row)).length,
    passedExams, education, transfers, overdueTransfers,
  }
  if (actor) {
    if (!canAccess(actor, 'personnel')) Object.assign(summary, {
      expired: 0, urgent: 0, warning: 0, reminderDays: 30, reminderCount: 0, transfers: 0, overdueTransfers: 0,
    })
    if (!canAccess(actor, 'safety')) Object.assign(summary, { rectifications: 0, overdueReplies: 0 })
    if (!canAccess(actor, 'legal')) Object.assign(summary, { openCases: 0, hearings: 0, unclassifiedHearings: 0 })
    if (!canAccess(actor, 'exams')) Object.assign(summary, { passedExams: 0, education: 0 })
  }
  return summary
}
