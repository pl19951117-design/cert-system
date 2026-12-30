import { expect, it } from 'vitest'
import { buildImportPreview } from '../import'
import { duplicateIds, findDuplicates } from '../duplicates'
import { parseSavedFilters, filtersKey } from '../saved-filters'
import { EMPTY_FILTERS, derivePersonnelView, hasAnyFilter } from '../filter'
import { buildPrecomputedMaps } from '../precompute'
import type { Person } from '../types'

const people = [
  { id: 1, name: '甲', idCard: '１２3x', certificates: [{ id: 10, certNo: 'C 一' }] },
  { id: 2, name: '乙', idCard: '123X', certificates: [{ id: 20, certNo: ' ' }] },
  { id: 3, name: '丙', idCard: '', certificates: [{ id: 30, certNo: 'c一' }] },
  { id: 4, name: '丁', idCard: null, certificates: [{ id: 40, certNo: null }] },
]

it('按身份证号和证号分别提示，忽略空值、空格、全半角和大小写', () => {
  expect(duplicateIds(people)).toEqual(new Set([1, 2, 3]))
  expect(findDuplicates(people, { personId: 1, idCard: '123X', certificates: [{ id: 10, certNo: 'c一' }] }))
    .toEqual(['身份证号与 乙（#2）重复', '证件编号与 丙（#3）重复'])
  expect(findDuplicates(people.slice(0, 1), { personId: 1, certificates: [{ certNo: 'C一' }] }))
    .toEqual(['证件编号与 甲（#1）重复'])
  expect(findDuplicates([], { certificates: [{ certNo: 'AB' }, { certNo: 'a b' }] }))
    .toEqual(['本次填写的证件编号有重复'])
})

it('常用筛选按用户和账套隔离，忽略损坏数据', () => {
  expect(filtersKey(1, '甲')).not.toBe(filtersKey(2, '甲'))
  expect(filtersKey(1, '甲')).not.toBe(filtersKey(1, '乙'))
  const item = { name: '退休人员', filters: { ...EMPTY_FILTERS, employment: '退休', certTypes: ['B'] } }
  expect(parseSavedFilters(JSON.stringify([item, { name: '损坏', filters: { certTypes: 1 } }]))).toEqual([item])
  expect(parseSavedFilters('[bad')).toEqual([])
})

it('人员状态只在明确筛选时改变人数和证数，旧记录默认为在职', () => {
  const rows: Person[] = [undefined, '离职', '退休'].map((employmentStatus, id) => ({
    id, name: '员工', idCard: null, birthYear: null, manager: null, orgName: null, education: null,
    engineer: null, sortOrder: null, socialSecurity: null, employmentStatus,
    certificates: [{ id, certType: 'B', certNo: null, expiryDate: null, issueDate: null, issuer: null }],
  }))
  const maps = buildPrecomputedMaps(rows)
  const view = (employment = '') => derivePersonnelView(rows, { ...EMPTY_FILTERS, employment }, maps)
  expect(hasAnyFilter({ ...EMPTY_FILTERS, employment: '离职' })).toBe(true)
  expect(view().totalCerts).toBe(3)
  expect(view('在职').filtered).toEqual([rows[0]])
  expect(view('离职').filtered).toEqual([rows[1]])
  expect(view('退休').totalCerts).toBe(1)
})

it('导入前同时提示账套内和表内的重复证号，保留原始行号', () => {
  const rows = ['Ｃ一', 'B2', 'b 2'].map(证书编号 => ({ 姓名: '导入员工', 证书编号, 证件类型: 'C' }))
  const preview = buildImportPreview(rows, people)
  expect(preview.duplicateRows).toEqual([2, 4])
  expect(preview.sample.map(row => row.issue)).toEqual(['证件编号重复', '', '证件编号重复'])
})
