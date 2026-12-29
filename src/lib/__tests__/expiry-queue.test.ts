import { describe, it, expect } from 'vitest'
import { filterQueue, queueFilter, type QueueEntry } from '../expiry-queue'

const entry: QueueEntry = {
  id: 1, personId: 17, name: '王工', orgName: '工程一部', manager: '赵工',
  certType: 'C2', certNo: '苏建安 C2-1801', expiryDate: '2026-01-01', status: 'expired', days: -1,
}
const rows: QueueEntry[] = [
  entry,
  { ...entry, id: 2, certNo: 'AB-1022', expiryDate: '2026-01-02', status: 'urgent', days: 0 },
  { ...entry, id: 3, name: '吴工', orgName: '工程二部', status: 'warning', days: 31 },
  { ...entry, id: 4, personId: 18, name: '李工', status: 'ok', days: 91 },
]

describe('总览和预警页共用的证件筛选', () => {
  it('默认排除 90 天以后的证件，保留同一人的不同证件及日期顺序', () => {
    const result = filterQueue(rows, queueFilter(null), '', '')
    expect(result.filtered.map(r => r.id)).toEqual([1, 2, 3])
    expect(result.counts).toEqual({ all: 4, alert: 3, expired: 1, urgent: 1, warning: 1, ok: 1 })
  })
  it('按建制和关键词统计后再选择到期区间', () => {
    const result = filterQueue(rows, 'urgent', '  王工  ', '工程一部')
    expect(result.filtered.map(r => r.id)).toEqual([2])
    expect(result.counts).toMatchObject({ expired: 1, urgent: 1, all: 2 })
    expect(filterQueue(rows, 'all', '赵工', '工程二部').filtered).toEqual([rows[2]])
  })
  it('英文编号不分大小写，区间参数只接受已知值', () => {
    expect(filterQueue(rows, 'all', 'ab-102', '').filtered).toEqual([rows[1]])
    expect(queueFilter('urgent')).toBe('urgent')
    expect(queueFilter('unknown')).toBe('alert')
  })
  it('没有匹配记录时显示零，导出可取得所有页', () => {
    expect(filterQueue(rows, 'alert', '未找到', '').counts.all).toBe(0)
    const more = Array.from({ length: 83 }, (_, id) => ({ ...entry, id }))
    expect(filterQueue(more, 'expired', '', '').filtered).toHaveLength(83)
  })
})
