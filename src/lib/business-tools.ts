import { BUSINESS_CATEGORIES, CASE_RESULTS, type BusinessRecord, yuanToWan } from './business-records'
import { needsReply } from './work-items'

// Rows from the same page use the same decimal places, retaining every original cent.
export function amountLabel(value: string, precision: number) {
  if (!value) return '—'
  const [integer, fraction = ''] = value.split('.')
  return integer + '.' + fraction.padEnd(precision, '0')
}

export const inspectionStates = ['回复超期', '待回复', '已回复', '仅有检查报告', '资料待补充'] as const

export function inspectionState(row: BusinessRecord, today: string): typeof inspectionStates[number] {
  const reports = row.reports ?? []
  if (needsReply(reports)) return row.replyDeadline && row.replyDeadline < today ? '回复超期' : '待回复'
  if (reports.some(file => file.category === 'reply')) {
    return reports.some(file => file.category === 'notice') ? '已回复' : '资料待补充'
  }
  return reports.some(file => file.category === 'report') ? '仅有检查报告' : '资料待补充'
}

export function projectHistory(rows: BusinessRecord[], name: string) {
  return rows.filter(row => row.projectName?.trim() === name.trim())
    .sort((a, b) => (b.inspectionDate ?? '').localeCompare(a.inspectionDate ?? '') || b.id - a.id)
}

export function hearingDays(row: BusinessRecord) {
  const days = new Set<string>()
  if (row.hearingDate) days.add(row.hearingDate)
  for (const event of row.events ?? []) if (event.kind === 'hearing') days.add(event.date)
  return [...days].sort()
}

export function hearingsByDay(rows: BusinessRecord[]) {
  const days = new Map<string, BusinessRecord[]>()
  for (const row of rows) {
    for (const day of hearingDays(row)) {
      const list = days.get(day) || []
      list.push(row)
      days.set(day, list)
    }
  }
  return days
}

export function caseMoney(rows: BusinessRecord[]) {
  // 金额按整数分累加，避免累计金额超出 JS 的安全整数范围。
  const total = (label: string, records: BusinessRecord[]) => {
    let cents = BigInt(0)
    let unknown = 0
    for (const { amount } of records) {
      if (!amount) { unknown++; continue }
      const [whole, fraction = ''] = amount.split('.')
      cents += BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, '0'))
    }
    const digits = cents.toString().padStart(3, '0')
    const known = records.length - unknown
    const wan = known ? yuanToWan(digits.slice(0, -2) + '.' + digits.slice(-2)) : '—'
    return { label, count: records.length, unknown, wan }
  }
  const groups = (key: 'result' | 'businessCategory', labels: readonly string[]) => {
    const items = labels.map(label => total(label, rows.filter(row => row[key] === label)))
    const other = rows.filter(row => !labels.includes(row[key] || ''))
    if (other.length) items.push(total('未分类', other))
    return items
  }
  return {
    total: total('全部案件', rows),
    categories: groups('businessCategory', BUSINESS_CATEGORIES),
    results: groups('result', CASE_RESULTS),
  }
}
