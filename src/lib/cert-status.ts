import { differenceInCalendarDays, parseISO } from 'date-fns'

export type CertStatusKey = 'expired' | 'urgent' | 'warning' | 'ok' | 'none'

// 到期日是本地自然日，不能扣除今天已经过去的小时数。
export function certExpiry(expiryDate: string | null, now = new Date()): { days: number | null; status: CertStatusKey } {
  if (!expiryDate) return { days: null, status: 'none' }
  const days = differenceInCalendarDays(parseISO(expiryDate), now)
  if (!Number.isFinite(days)) return { days: null, status: 'none' }
  if (days < 0) return { days, status: 'expired' }
  if (days <= 30) return { days, status: 'urgent' }
  if (days <= 90) return { days, status: 'warning' }
  return { days, status: 'ok' }
}

export function certStatus(expiryDate: string | null, now = new Date()): CertStatusKey {
  return certExpiry(expiryDate, now).status
}

export function remainingText(days: number | null): string {
  if (days === null) return '—'
  if (days < 0) return `超期 ${-days} 天`
  if (days === 0) return '今天到期'
  return `还剩 ${days} 天`
}

// 同一批次只解析一次日期，清单、计数和 Excel 共用同一结果。
export function expiryList<T extends { expiryDate: string | null }>(certs: readonly T[], now = new Date()) {
  const counts = { expired: 0, urgent: 0, warning: 0 }
  const rows = []
  for (const cert of certs) {
    const { days, status } = certExpiry(cert.expiryDate, now)
    if (days === null || status === 'none') continue
    if (status !== 'ok') counts[status]++
    rows.push({ cert, days, status })
  }
  return { counts, rows: rows.sort((a, b) => a.days - b.days) }
}

export function worstStatus(certs: { expiryDate: string | null }[]): CertStatusKey {
  const priority: CertStatusKey[] = ['expired', 'urgent', 'warning', 'ok', 'none']
  const statuses = certs.length === 0 ? ['none'] : certs.map(c => certStatus(c.expiryDate))
  for (const p of priority) if (statuses.includes(p)) return p
  return 'none'
}

export function getAge(idCard: string | null, birthYear: number | null): number | null {
  const year = new Date().getFullYear()
  if (idCard && idCard.length === 18) {
    const y = parseInt(idCard.substring(6, 10))
    if (y > 1900 && y <= year) return year - y
  }
  if (birthYear && birthYear > 1900) return year - birthYear
  return null
}

export const statusLabel: Record<CertStatusKey, string> = {
  expired: '已过期', urgent: '紧急', warning: '预警', ok: '正常', none: '无证件',
}

// 中文按拼音首字母、英文按字母顺序，数字自然排序（C1 < C2 < C10）
// Collator 实例化代价较高（约 ms 级），cache 一次重复使用
const certTypeCollator = new Intl.Collator('zh-Hans-CN-u-co-pinyin', { numeric: true, sensitivity: 'base' })
export function compareCertType(a: string, b: string): number {
  return certTypeCollator.compare(a, b)
}
