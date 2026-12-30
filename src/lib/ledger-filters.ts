import type { BusinessKind, BusinessRecord } from './business-records'
import { todayYMD } from './change-log-stats'
import { normalizeDate } from './normalize-date'
import { isOpenCase, isUpcomingHearing, needsReply } from './work-items'

// Keep dashboard filters in the address bar so refresh and history reopen the same list.
export function replaceLedgerQuery(changes: Record<string, string>) {
  const url = new URL(window.location.href)
  for (const [name, value] of Object.entries(changes)) {
    if (value) url.searchParams.set(name, value)
    else url.searchParams.delete(name)
  }
  window.history.replaceState(null, '', url)
}

// Use the host's business date from the dashboard, even if the client is in another time zone.
export function taskDay(value: string | null): string {
  return value && normalizeDate(value) === value ? value : todayYMD()
}

export function businessTask(kind: BusinessKind, value: string | null) {
  if (kind === 'safety-inspections') return value === 'reply' || value === 'overdue-reply' ? value : ''
  return value === 'hearing' || value === 'open' ? value : ''
}

export function matchesBusinessTask(row: BusinessRecord, task: ReturnType<typeof businessTask>, today: string) {
  if (task === 'overdue-reply') return needsReply(row.reports ?? []) && !!row.replyDeadline && row.replyDeadline < today
  if (task === 'reply') return needsReply(row.reports ?? [])
  if (task === 'open') return isOpenCase(row)
  if (task === 'hearing') return isUpcomingHearing(row, today)
  return true
}
