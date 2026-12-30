import { differenceInCalendarDays, parseISO } from 'date-fns'

/** 同一账套、同一本地自然日的待办汇总。 */
export type WorkSummary = {
  today: string
  educationYear: number
  expired: number
  urgent: number
  warning: number
  rectifications: number
  hearings: number
  openCases: number
  /** 近期要开庭、但案件结果尚未明确为「未结案」的件数。 */
  unclassifiedHearings: number
  passedExams: number
  education: number
  transfers: number
  overdueTransfers: number
}

export const HEARING_DAYS = 7

export function needsReply(reports: readonly { category?: string | null }[]): boolean {
  return reports.some(r => r.category === 'notice') && !reports.some(r => r.category === 'reply')
}

export function isOpenCase(row: { result?: string | null }): boolean {
  return row.result === '未结案'
}

export function isUpcomingHearing(row: { hearingDate?: string | null; result?: string | null }, today: string): boolean {
  const date = row.hearingDate
  if (row.result === '已结案' || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const days = differenceInCalendarDays(parseISO(date), parseISO(today))
  return days >= 0 && days < HEARING_DAYS
}

export function isOverdueTransfer(row: { status: string; plannedDate?: string | null }, today: string): boolean {
  return row.status === 'pending' && !!row.plannedDate && row.plannedDate < today
}

export function alertsTotal(s: WorkSummary): number {
  return s.expired + s.urgent + s.warning
}

export function workTotal(s: WorkSummary): number {
  // 近期开庭和未结案可能是同一件案子。超期登记已经计入待办登记。
  return alertsTotal(s) + s.rectifications + s.openCases + s.unclassifiedHearings
    + s.passedExams + s.education + s.transfers
}
