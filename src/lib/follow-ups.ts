export const FOLLOW_STATUSES = ['已通知', '正在办理', '已完成'] as const
export type FollowStatus = typeof FOLLOW_STATUSES[number]
export type FollowUp = {
  id: number
  expiryDate: string
  status: FollowStatus
  notifiedAt: string | null
  handler: string
  note: string | null
  recordedBy: string
  createdAt: string
}

export const reminderRanges = [7, 30, 60, 90, 180] as const
export function localMinute(now = new Date()) {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
