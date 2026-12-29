import type { CertStatusKey } from './cert-status'

export type QueueStatus = Exclude<CertStatusKey, 'none'>
export type QueueFilter = QueueStatus | 'alert' | 'all'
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
}

export function queueFilter(value: string | null): QueueFilter {
  if (value === 'expired' || value === 'urgent' || value === 'warning' || value === 'all' || value === 'ok') return value
  return 'alert'
}

export function filterQueue(rows: readonly QueueEntry[], filter: QueueFilter, query: string, org: string) {
  const text = query.trim().toLowerCase()
  const counts = { expired: 0, urgent: 0, warning: 0, ok: 0, alert: 0, all: 0 }
  const filtered = []
  for (const row of rows) {
    if (org && row.orgName !== org) continue
    if (text && ![row.name, row.certNo, row.certType, row.orgName, row.manager].some(
      field => field?.toLowerCase().includes(text)
    )) continue
    counts[row.status]++
    counts.all++
    if (row.status !== 'ok') counts.alert++
    if (filter === 'all' || (filter === 'alert' ? row.status !== 'ok' : row.status === filter)) filtered.push(row)
  }
  return { filtered, counts }
}
