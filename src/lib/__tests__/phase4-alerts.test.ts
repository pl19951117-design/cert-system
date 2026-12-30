import { expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { alertWorkbook } from '../alert-export'
import { filterQueue, type QueueEntry } from '../expiry-queue'
import { isUpcomingHearing } from '../work-items'

const cert = (days: number, manager: string | null = '张明'): QueueEntry => ({
  days, manager, id: days + 10, personId: 1, name: '李女士', certType: 'A', certNo: '0009',
  status: days < 0 ? 'expired' : days <= 30 ? 'urgent' : days <= 90 ? 'warning' : 'ok',
  orgName: '直营', expiryDate: '2027-03-01',
})
const inProgress: QueueEntry = { ...cert(40, ' 王工 '), followUp: {
  id: 1, expiryDate: '2027-03-01', status: '正在办理', handler: '赵工',
  notifiedAt: '2026-12-31T09:18', note: '已交材料', recordedBy: '王工', createdAt: '2026-12-31T09:20',
} }

it('自定义提醒包括今日和截止日，独立于固定 30 天和 90 天的统计', () => {
  const rows = [-1, 0, 7, 30, 31, 90, 91, 180, 181].map(d => cert(d))
  const queue = (days: number) => filterQueue(rows, 'reminder', '', '', '', '', days)
  expect(queue(7).filtered.map(r => r.days)).toEqual([0, 7])
  expect(queue(180).filtered.map(r => r.days)).toEqual([0, 7, 30, 31, 90, 91, 180])
  expect(queue(180).counts).toEqual({ all: 9, alert: 6, urgent: 3, expired: 1, warning: 2, ok: 3 })
})

it('筛选组合按负责人和经办人区分，区分未填写和未跟进', () => {
  const rows = [cert(8, null), cert(10), inProgress]
  expect(filterQueue(rows, 'all', '赵工', '直营', '王工', '正在办理').filtered).toEqual([inProgress])
  expect(filterQueue(rows, 'all', '', '', '未填写', '未跟进').filtered).toEqual([rows[0]])
  expect(filterQueue(rows, 'all', '赵工', '', '张明').filtered).toEqual([])
})

it('负责人分表在同名、超长、特殊符号和空白时可往返读取，每行记录仅出现一次', () => {
  const rows = [inProgress, cert(1, '王工'), cert(9, 'A/B'), cert(8, 'a:b'), cert(12, null),
    cert(20, '施工'.repeat(16)), cert(13, '__proto__'), cert(15, 'History')]
  const book = XLSX.read(XLSX.write(alertWorkbook(rows, true), { type: 'buffer', bookType: 'xlsx' }))
  expect(book.SheetNames).toEqual(['王工', 'A-B', 'a-b-2', '未填写', '施工'.repeat(15) + '施', '__proto__-2', 'History-2'])
  const all = book.SheetNames.flatMap(name => XLSX.utils.sheet_to_json(book.Sheets[name]))
  expect(all).toHaveLength(rows.length)
  expect(all[0]).toMatchObject({ 证件编号: '0009', 通知时间: '2026-12-31 09:18', 经办人: '赵工', 跟进备注: '已交材料' })
  expect(alertWorkbook(rows, false).SheetNames).toEqual(['到期预警'])
})

it('追加开庭进入七日提醒，普通进展、已结案和第八天均不进入', () => {
  const today = '2026-12-30'
  const later = (date: string, kind = 'hearing', result = '未结案') =>
    isUpcomingHearing({ hearingDate: '2025-10-01', events: [{ date, kind }], result }, today)
  expect(later('2027-01-05')).toBe(true)
  expect(later('2027-01-06')).toBe(false)
  expect(later(today, 'progress')).toBe(false)
  expect(later(today, 'hearing', '已结案')).toBe(false)
})
