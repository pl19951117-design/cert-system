import * as XLSX from 'xlsx'
import { expect, it } from 'vitest'
import type { BusinessRecord, ReportCategory } from '../business-records'
import { caseMoney, hearingDays, hearingsByDay, inspectionState, projectHistory } from '../business-tools'
import { businessTask, matchesBusinessTask } from '../ledger-filters'
import { matchesBusinessYear } from '../business-year-stats'
import { ledgerWorkbook, parseLedgerSheet } from '../ledger-excel'

const base: BusinessRecord = { id: 1, manager: null, orgName: null, amount: null }
const today = '2026-11-15'

it('回复状态由附件决定，只有通知单待回复且已过截止日才算超期', () => {
  function check(categories: ReportCategory[], deadline: string | null, expected: string) {
    const reports = categories.map((category, id) => ({ id, category, fileName: '文件', fileSize: 1 }))
    const row = { ...base, reports, replyDeadline: deadline }
    expect(inspectionState(row, today)).toBe(expected)
    expect(matchesBusinessTask(row, 'overdue-reply', today)).toBe(expected === '回复超期')
    expect(matchesBusinessTask(row, 'reply', today)).toBe(['回复超期', '待回复'].includes(expected))
  }
  expect(businessTask('safety-inspections', 'overdue-reply')).toBe('overdue-reply')
  expect(businessTask('legal-cases', 'overdue-reply')).toBe('')
  check([], null, '资料待补充')
  check(['report'], null, '仅有检查报告')
  check(['reply'], '2026-11-01', '资料待补充')
  check(['notice'], today, '待回复')
  check(['notice', 'report'], null, '待回复')
  check(['notice', 'notice'], '2026-11-14', '回复超期')
  check(['notice', 'reply'], '2026-11-14', '已回复')
})

it('同名项目跨年按检查时间倒序列出，未填日期排后，不改动台账', () => {
  const rows = ['2025-01-01', null, '2026-12-02', '2025-01-01'].map((inspectionDate, id) =>
    ({ ...base, id, projectName: id === 2 ? ' 项目 ' : '项目', inspectionDate }))
  expect(projectHistory([...rows, { ...base, projectName: '项目二' }], '项目').map(row => row.id)).toEqual([2, 3, 0, 1])
  expect(rows.map(row => row.id)).toEqual([0, 1, 2, 3])
})

it('庭期按案件和日期去重，追加开庭参与待办，进展与已结案不产生待办，年度仍按主开庭', () => {
  const row: BusinessRecord = {
    ...base, caseNo: '甲', hearingDate: '2025-12-30', events: [
      { id: 1, date: today, kind: 'hearing', note: '上午' },
      { id: 2, date: today, kind: 'hearing', note: '下午' },
      { id: 3, date: '2026-11-16', kind: 'progress', note: '调解' },
    ],
  }
  expect(hearingDays(row)).toEqual(['2025-12-30', today])
  const otherCase = { ...base, id: 2, caseNo: '乙', hearingDate: today }
  expect(hearingsByDay([row, otherCase]).get(today)).toEqual([row, otherCase])
  expect(matchesBusinessYear(row.hearingDate, '2026')).toBe(false)
  expect(matchesBusinessTask(row, 'hearing', today)).toBe(true)
  expect(matchesBusinessTask(row, 'hearing', '2026-11-16')).toBe(false)
  expect(matchesBusinessTask({ ...row, result: '已结案' }, 'hearing', today)).toBe(false)
})

it('按分累加超出 Number 精确范围的金额，空金额独立计数，保留历史分类', () => {
  const rows = Array.from({ length: 100 }, (_, id) =>
    ({ ...base, id, amount: '999999999999.99', result: '已结案', businessCategory: '起诉' }))
  const stats = caseMoney([...rows, { ...base, result: '未结案', businessCategory: '应诉', amount: '0.01' },
    { ...base, result: '历史' }, { ...base, amount: '0.00' }])
  expect(stats.total).toMatchObject({ count: 103, unknown: 1, wan: '9999999999.999901' })
  expect(stats.categories).toMatchObject([
    { label: '起诉', count: 100, wan: '9999999999.9999' },
    { label: '应诉', count: 1, wan: '0.000001' },
    { label: '未分类', count: 2, unknown: 1, wan: '0' },
  ])
  expect(stats.results[0]).toMatchObject({ label: '已结案', count: 100 })
  expect(stats.results[1]).toMatchObject({ label: '未结案', count: 1 })
  expect(caseMoney([base]).total).toMatchObject({ unknown: 1, wan: '—' })
})

it('整改期限接受电子表格日期并兼容旧表，法务导出附核对明细且不会重复导入', () => {
  const safety = ledgerWorkbook('safety-inspections', [{ projectName: '甲', replyDeadline: 45292 }])
  expect(parseLedgerSheet('safety-inspections', safety)[0].replyDeadline).toBe('2024-01-01')
  const legacy = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(legacy, XLSX.utils.aoa_to_sheet([
    ['归属建制', '负责人', '项目名称', '合同金额（万元）', '检查时间'],
    ['', '', '乙', '0', today],
  ]), '台账')
  expect(parseLedgerSheet('safety-inspections', legacy)[0]).not.toHaveProperty('replyDeadline')
  const cases = ledgerWorkbook('legal-cases', [{ caseNo: '乙',
    events: [{ date: today, kind: 'hearing', note: '二审' }],
    files: [{ category: 'summons', fileName: '传票.pdf' }],
  }])
  const book = XLSX.read(XLSX.write(cases, { type: 'buffer', bookType: 'xlsx' }))
  expect(book.SheetNames).toHaveLength(2)
  const extras = book.Sheets[book.SheetNames[1]]
  expect(extras.C2.v).toBe(today)
  expect(extras.D3.v).toBe('传票.pdf')
  expect(parseLedgerSheet('legal-cases', book)).toHaveLength(1)
  expect(parseLedgerSheet('legal-cases', book)[0]).not.toHaveProperty('events')
})
