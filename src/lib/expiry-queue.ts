import type { CertStatusKey } from './cert-status'
import type { FollowUp } from './follow-ups'

export type QueueStatus = Exclude<CertStatusKey, 'none'>
export type QueueFilter = QueueStatus | 'alert' | 'all' | 'reminder'
export type QueueEntry = {
  id: number
  personId: number
  name: string
  orgName: string | null
  manager: string | null
  certType: string | null
  certNo: string | null
  expiryDate: string | null
  status: QueueStatus
  days: number
  followUp?: FollowUp | null
}

export function queueFilter(value: string | null): QueueFilter {
  if (value === 'expired' || value === 'urgent' || value === 'warning' || value === 'all' || value === 'ok' || value === 'reminder') return value
  return 'alert'
}

export function filterQueue(rows: readonly QueueEntry[], filter: QueueFilter, query: string, org: string,
  manager = '', progress = '', days = 30) {
  const text = query.trim().toLowerCase()
  const counts = { expired: 0, urgent: 0, warning: 0, ok: 0, alert: 0, all: 0 }
  const filtered: QueueEntry[] = []
  let reminders = 0
  for (const row of rows) {
    if (org && row.orgName !== org) continue
    if (manager && (row.manager?.trim() || '未填写') !== manager) continue
    if (progress && (row.followUp?.status || '未跟进') !== progress) continue
    if (text && ![row.name, row.certNo, row.certType, row.orgName, row.manager, row.followUp?.handler].some(
      field => field?.toLowerCase().includes(text)
    )) continue
    counts[row.status]++
    counts.all++
    const inWindow = row.days >= 0 && row.days <= days
    if (inWindow) reminders++
    if (row.status !== 'ok') counts.alert++
    if (filter === 'all' || (filter === 'alert' && row.status !== 'ok') || filter === row.status ||
      (filter === 'reminder' && inWindow)) filtered.push(row)
  }
  return { filtered, counts, reminders }
}
