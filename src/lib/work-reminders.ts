import type { WorkSummary } from './work-items'

// 只存本机的提醒偏好和日期，不存姓名、案号或待办列表。
export function reminderKeys(userId: number, account: string) {
  const prefix = 'cert-work:' + userId + ':' + encodeURIComponent(account)
  return { muted: prefix + ':muted', shown: prefix + ':shown' }
}

export function reminderBody(s: WorkSummary) {
  const parts = []
  if (s.expired) parts.push(`证件过期 ${s.expired} 本`)
  if (s.reminderCount) parts.push(`${s.reminderDays} 天内到期 ${s.reminderCount} 本`)
  if (s.overdueReplies) parts.push(`整改回复超期 ${s.overdueReplies} 条`)
  if (s.hearings) parts.push(`7 天内开庭 ${s.hearings} 件`)
  if (s.overdueTransfers) parts.push(`转入转出超期 ${s.overdueTransfers} 条`)
  return parts.join(' · ')
}

export function shouldRemind(s: WorkSummary, muted: boolean, lastShown: string | null) {
  return !muted && lastShown !== s.today && reminderBody(s) !== ''
}
