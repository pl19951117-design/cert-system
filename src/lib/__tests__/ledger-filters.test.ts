import { expect, it, vi } from 'vitest'
import { businessTask, matchesBusinessTask, replaceLedgerQuery, taskDay } from '../ledger-filters'
import { todayYMD } from '../change-log-stats'
import { matchesBusinessYear } from '../business-year-stats'
import { ledgerWorkbook, parseLedgerSheet } from '../ledger-excel'

it('待办链接继承主机日期，空值和无效日期使用当前自然日', () => {
  expect(taskDay('2028-02-29')).toBe('2028-02-29')
  for (const invalid of ['2027-02-29', null, '2027', '01/01/2027']) {
    expect(taskDay(invalid)).toBe(todayYMD())
  }
})

it('只接受当前业务板块的待办条件，普通入口不排除任何记录', () => {
  expect(businessTask('safety-inspections', 'reply')).toBe('reply')
  expect(businessTask('legal-cases', 'reply')).toBe('')
  for (const value of ['open', 'hearing']) {
    expect(businessTask('legal-cases', value)).toBe(value)
    expect(businessTask('safety-inspections', value)).toBe('')
  }
  const empty = { id: 1, orgName: null, manager: null, amount: null }
  expect(matchesBusinessTask(empty, '', '2026-12-29')).toBe(true)
  expect(matchesBusinessTask(empty, 'reply', '2026-12-29')).toBe(false)
})

it('开庭筛选可以叠加年度和业务类别，导出只包含筛选后的案件', () => {
  const base = { orgName: null, manager: null, amount: null, businessCategory: '应诉', result: '未结案' }
  const cases = [
    { ...base, id: 1, caseNo: '甲', hearingDate: '2026-12-30' },
    { ...base, id: 2, caseNo: '乙', hearingDate: '2027-01-04' },
    { ...base, id: 3, caseNo: '丙', hearingDate: '2027-01-03', businessCategory: '起诉' },
    { ...base, id: 4, caseNo: '丁', hearingDate: '2027-01-02', result: '已结案' },
    { ...base, id: 5, caseNo: '戊', hearingDate: null },
  ]
  const upcoming = cases.filter(row => matchesBusinessTask(row, 'hearing', '2026-12-29'))
  const filtered = upcoming.filter(row => matchesBusinessYear(row.hearingDate, '2027') && row.businessCategory === '应诉')
  const book = ledgerWorkbook('legal-cases', filtered)
  expect(parseLedgerSheet('legal-cases', book).map(row => row.caseNo)).toEqual(['乙'])
  expect(cases.filter(row => matchesBusinessTask(row, 'open', '2026-12-29'))).toHaveLength(4)
})

it('更改年度保留任务，清除任务保留其余筛选和锚点', () => {
  const location = new URL('https://example.org/legal-cases?task=hearing&today=2026-12-29#table')
  const history = { replaceState: (_state: null, _title: string, url: URL) => { location.href = url.href } }
  vi.stubGlobal('window', { location, history })
  try {
    replaceLedgerQuery({ year: '2027', category: '应诉' })
    expect(location.searchParams.get('task')).toBe('hearing')
    replaceLedgerQuery({ task: '', today: '' })
    expect(Object.fromEntries(location.searchParams)).toEqual({ year: '2027', category: '应诉' })
    expect(location.hash).toBe('#table')
  } finally {
    vi.unstubAllGlobals()
  }
})
