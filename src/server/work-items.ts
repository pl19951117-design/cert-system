import { addDays } from 'date-fns'
import { certStatus } from '@/lib/cert-status'
import { todayYMD } from '@/lib/change-log-stats'
import { defaultEduYear } from '@/lib/education'
import { EXAM_STATUS } from '@/lib/exam-stats'
import { prisma } from '@/lib/prisma'
import { HEARING_DAYS, isOpenCase, isUpcomingHearing, type WorkSummary } from '@/lib/work-items'

export async function getWorkSummary(accountId: string, now = new Date()): Promise<WorkSummary> {
  const today = todayYMD(now)
  const educationYear = defaultEduYear(now)
  const active = { deletedAt: null, person: { accountId, deletedAt: null } }
  const pending = { accountId, status: 'pending' }

  // 同一天到期的证件只解析一次，沿用预警清单的自然日算法，忽略历史无效日期。
  const expiryGroups = prisma.certificate.groupBy({
    by: ['expiryDate'], where: { ...active, expiryDate: { not: null } }, _count: true,
  })
  // 一次只读事务保证同事正在修改记录时，汇总和子项仍对应同一份数据。
  const [groups, education, rectifications, openCases, hearingsInRange, passedExams, transfers, overdueTransfers] =
    await prisma.$transaction([
      expiryGroups,
      prisma.certificate.count({ where: {
        ...active, expiryDate: { startsWith: educationYear + '-' },
        educations: { none: { accountId, year: educationYear, attended: true } },
      } }),
      prisma.safetyInspection.count({ where: {
        accountId, reports: { some: { category: 'notice' }, none: { category: 'reply' } },
      } }),
      prisma.legalCase.count({ where: { accountId, result: '未结案' } }),
      prisma.legalCase.findMany({
        where: { accountId, hearingDate: { gte: today, lt: todayYMD(addDays(now, HEARING_DAYS)) } },
        select: { hearingDate: true, result: true },
      }),
      prisma.exam.count({ where: { accountId, isPassed: EXAM_STATUS.PASSED } }),
      prisma.transferPlan.count({ where: pending }),
      prisma.transferPlan.count({ where: { ...pending, plannedDate: { not: '', lt: today } } }),
    ])

  const counts = { expired: 0, urgent: 0, warning: 0 }
  for (const group of groups) {
    const status = certStatus(group.expiryDate, now)
    if (status !== 'ok' && status !== 'none') counts[status] += group._count
  }
  const upcoming = hearingsInRange.filter(row => isUpcomingHearing(row, today))
  return {
    today, educationYear, ...counts, rectifications, hearings: upcoming.length, openCases,
    unclassifiedHearings: upcoming.filter(row => !isOpenCase(row)).length,
    passedExams, education, transfers, overdueTransfers,
  }
}
