import { describe, it, expect } from 'vitest'
import { certExpiry, expiryList, remainingText, certStatus, worstStatus, getAge, compareCertType } from '@/lib/cert-status'

import { todayYMD } from '@/lib/change-log-stats'

function dayStr(offset: number): string {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return todayYMD(d)
}

describe('certStatus', () => {
  it('无到期日 → none', () => expect(certStatus(null)).toBe('none'))
  it('已过期 → expired', () => expect(certStatus(dayStr(-10))).toBe('expired'))
  it('30 天内 → urgent', () => expect(certStatus(dayStr(10))).toBe('urgent'))
  it('90 天内 → warning', () => expect(certStatus(dayStr(60))).toBe('warning'))
  it('充裕 → ok', () => expect(certStatus(dayStr(200))).toBe('ok'))
  it('非法日期 → none', () => expect(certStatus('not-a-date')).toBe('none'))
})

describe('到期自然日边界', () => {
  it.each([0, 1, 14, 23])('每天 %i 点查到的剩余天数和预警分组一致', hour => {
    const now = new Date(2026, 0, 1, hour, 59, 59)
    expect(certExpiry('2026-01-01', now)).toEqual({ days: 0, status: 'urgent' })
    expect(certExpiry('2026-01-02', now)).toEqual({ days: 1, status: 'urgent' })
    expect(certExpiry('2026-01-31', now)).toEqual({ days: 30, status: 'urgent' })
    expect(certExpiry('2026-02-01', now)).toEqual({ days: 31, status: 'warning' })
    expect(certExpiry('2026-04-01', now)).toEqual({ days: 90, status: 'warning' })
    expect(certExpiry('2026-04-02', now)).toEqual({ days: 91, status: 'ok' })
  })

  it('跨年、闰日与无效日期使用同一口径', () => {
    expect(certExpiry('2025-12-31', new Date(2026, 0, 1, 12))).toEqual({ days: -1, status: 'expired' })
    expect(certExpiry('2028-03-01', new Date(2028, 1, 28, 15)).days).toBe(2)
    expect(certExpiry('2026-02-29')).toEqual({ days: null, status: 'none' })
  })

  it('清单按到期日排序，过滤未填及无效日期，计数与导出用语一致', () => {
    const dates = ['2026-04-02', '2025-12-31', null, '2026-02-01', '2026-01-01', '无效']
    const { rows, counts } = expiryList(dates.map(expiryDate => ({ expiryDate })), new Date(2026, 0, 1, 16))
    expect(counts).toEqual({ expired: 1, urgent: 1, warning: 1 })
    expect(rows.map(row => remainingText(row.days))).toEqual(['超期 1 天', '今天到期', '还剩 31 天', '还剩 91 天'])
  })
})

describe('worstStatus', () => {
  it('空 → none', () => expect(worstStatus([])).toBe('none'))
  it('取最差：过期优先', () => {
    expect(worstStatus([{ expiryDate: dayStr(200) }, { expiryDate: dayStr(-1) }])).toBe('expired')
  })
  it('预警优先于正常', () => {
    expect(worstStatus([{ expiryDate: dayStr(200) }, { expiryDate: dayStr(60) }])).toBe('warning')
  })
  it('全部正常 → ok', () => {
    expect(worstStatus([{ expiryDate: dayStr(200) }])).toBe('ok')
  })
})

describe('getAge', () => {
  const year = new Date().getFullYear()
  it('从 18 位身份证取出生年算年龄', () => {
    expect(getAge('110101199003077358', null)).toBe(year - 1990)
  })
  it('身份证缺失时用 birthYear', () => {
    expect(getAge(null, 1985)).toBe(year - 1985)
  })
  it('都没有 → null', () => expect(getAge(null, null)).toBeNull())
  it('身份证年份非法时回退/为 null', () => expect(getAge('000000300003077358', null)).toBeNull())
})

describe('compareCertType', () => {
  it('英文+数字自然排序：A,B,C1,C2,C3', () => {
    expect(['C2', 'B', 'C1', 'C3', 'A'].sort(compareCertType)).toEqual(['A', 'B', 'C1', 'C2', 'C3'])
  })
  it('数字按数值而非字典序：C1 < C2 < C10', () => {
    expect(['C10', 'C2', 'C1'].sort(compareCertType)).toEqual(['C1', 'C2', 'C10'])
  })
  it('中文按拼音首字母：安(a) < 电(d)', () => {
    expect(['电工证', '安全员证'].sort(compareCertType)).toEqual(['安全员证', '电工证'])
  })
})
