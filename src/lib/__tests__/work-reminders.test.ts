import { expect, it } from 'vitest'
import type { WorkSummary } from '../work-items'
import { reminderBody, reminderKeys, shouldRemind } from '../work-reminders'

const base: WorkSummary = {
  today: '2026-12-31', educationYear: 2027, reminderDays: 30, reminderCount: 0, overdueReplies: 0, expired: 0, urgent: 0, warning: 3,
  rectifications: 2, hearings: 0, openCases: 6, unclassifiedHearings: 0,
  passedExams: 2, education: 8, transfers: 5, overdueTransfers: 0,
}

it('系统通知只汇总紧急事项，不含个人信息', () => {
  expect(reminderBody(base)).toBe('')
  expect(shouldRemind(base, false, null)).toBe(false)
  const urgent = { ...base, expired: 2, urgent: 1, reminderCount: 1, hearings: 3, overdueTransfers: 1 }
  expect(reminderBody(urgent)).toBe('证件过期 2 本 · 30 天内到期 1 本 · 7 天内开庭 3 件 · 转入转出超期 1 条')
})

it('同一天不重复提醒，跨年重新提醒，并尊重本机关闭偏好', () => {
  const urgent = { ...base, hearings: 1 }
  expect(shouldRemind(urgent, false, null)).toBe(true)
  expect(shouldRemind(urgent, false, base.today)).toBe(false)
  expect(shouldRemind({ ...urgent, today: '2027-01-01' }, false, base.today)).toBe(true)
  expect(shouldRemind(urgent, true, null)).toBe(false)
})

it('用户和账套切换后不共用提醒记录', () => {
  const one = reminderKeys(1, '江安')
  const two = reminderKeys(2, '江安')
  const three = reminderKeys(1, '龙川')
  expect(new Set([one, two, three].flatMap(Object.values)).size).toBe(6)
})
