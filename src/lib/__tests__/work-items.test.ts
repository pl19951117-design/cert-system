import { expect, it } from 'vitest'
import { alertsTotal, isOpenCase, isOverdueTransfer, isUpcomingHearing, needsReply, workTotal } from '../work-items'

it('有整改通知单但无回复单的检查才待回复，附件顺序和数量不影响判断', () => {
  const notice = { category: 'notice' }
  const reply = { category: 'reply' }
  expect(needsReply([])).toBe(false)
  expect(needsReply([{ category: 'report' }])).toBe(false)
  expect(needsReply([notice, notice])).toBe(true)
  expect(needsReply([reply])).toBe(false)
  expect(needsReply([reply, notice, notice])).toBe(false)
})

it('开庭窗口从今天起共七个自然日，跨年和闰日不偏移', () => {
  const upcoming = (hearingDate: string) => isUpcomingHearing({ hearingDate }, '2026-12-29')
  expect(upcoming('2026-12-28')).toBe(false)
  expect(upcoming('2026-12-29')).toBe(true)
  expect(upcoming('2027-01-04')).toBe(true)
  expect(upcoming('2027-01-05')).toBe(false)
  expect(isUpcomingHearing({ hearingDate: '2028-02-29' }, '2028-02-23')).toBe(true)
  expect(isUpcomingHearing({ hearingDate: '2027-02-29' }, '2027-02-23')).toBe(false)
  expect(isUpcomingHearing({ hearingDate: null }, '2027-02-23')).toBe(false)
  expect(isUpcomingHearing({ hearingDate: '2027-02' }, '2027-02-01')).toBe(false)
})

it('排除已结案的开庭提醒，未填写结果的案件不计入未结案', () => {
  const hearingDate = '2026-08-31'
  expect(isUpcomingHearing({ hearingDate, result: '已结案' }, hearingDate)).toBe(false)
  expect(isUpcomingHearing({ hearingDate, result: null }, hearingDate)).toBe(true)
  expect(isOpenCase({ result: null })).toBe(false)
  expect(isOpenCase({ result: '未结案' })).toBe(true)
})

it('只有计划日期早于今天且仍待办理的登记才超期', () => {
  const today = '2026-12-31'
  const before = '2026-12-30'
  expect(isOverdueTransfer({ status: 'pending', plannedDate: before }, today)).toBe(true)
  expect(isOverdueTransfer({ status: 'done', plannedDate: before }, today)).toBe(false)
  for (const plannedDate of [null, '', today, '2027-01-01']) {
    expect(isOverdueTransfer({ status: 'pending', plannedDate }, today)).toBe(false)
  }
})

it('总数不重复叠加开庭中的未结案案件和已超期的转入转出登记', () => {
  const summary = {
    today: '2026-12-31', educationYear: 2027, reminderDays: 30, reminderCount: 2, overdueReplies: 0, expired: 1, urgent: 2, warning: 3,
    rectifications: 1, hearings: 5, openCases: 6, unclassifiedHearings: 2,
    passedExams: 3, education: 5, transfers: 2, overdueTransfers: 1,
  }
  expect(alertsTotal(summary)).toBe(6)
  expect(workTotal(summary)).toBe(6 + 1 + 6 + 2 + 3 + 5 + 2)
})
