import { describe, expect, it } from 'vitest'
import { candidateCard, examProgress, examRates, matchExamPeople } from '../exam-workflow'
import { annualEducationStats, buildEducationRows, EMPTY_EDU_FILTER, filterEducationRows } from '../education'

describe('报名人员匹配', () => {
  const people = [
    { name: '李明', idCard: '0019X' },
    { name: '李明', idCard: '0021X' },
    { name: '李明', idCard: null },
  ]
  it('身份证号优先，忽略首尾空白和末位大小写，展示尾号', () => {
    expect(matchExamPeople({ name: '张明', idCard: ' 0019x ' }, people)).toEqual({ strong: true, matches: [people[0]] })
    expect(candidateCard('320000197010010019')).toBe('身份证尾号 0019')
  })
  it('同名候选保留多个备选，不提供身份证冲突的人员，也不自动选中', () => {
    expect(matchExamPeople({ name: ' 李明 ' }, people)).toEqual({ strong: false, matches: people })
    expect(matchExamPeople({ name: '李明', idCard: '0018X' }, people)).toEqual({ strong: false, matches: [people[2]] })
    expect(matchExamPeople({}, people).matches).toEqual([])
  })
})

describe('考试办理进度和统计', () => {
  const row = { orgName: '一队 ', manager: '王工', regDate: '2027-06-01', certType: 'A', personId: null, isPassed: '已通过' }
  const rows = [row, { ...row, orgName: '一队', isPassed: '已取证' }, { ...row, isPassed: '未通过' },
    { ...row, manager: null, isPassed: '待考' }, { ...row, regDate: null, isPassed: '未通过' }]
  it('按报名年、建制统计，已取证计入通过，待考不占分母', () => {
    expect(examRates(rows, 'orgName', '2027')).toEqual([
      { label: '一队', total: 4, pending: 1, passed: 2, failed: 1, passRate: 66.7 },
    ])
  })
  it('无成绩时不显示为零分，未填负责人和报名日期可以单列', () => {
    expect(examRates(rows, 'manager')).toMatchObject([{ label: '王工', passRate: 50 }, { label: '未填写', passRate: null }])
    expect(examRates(rows, 'manager', 'undated')).toMatchObject([{ label: '王工', passRate: 0 }])
  })
  it('人员准入、取证与制证分别显示，关联人员被删除后仍保留制证历史', () => {
    expect(Object.fromEntries(examProgress(row))).toMatchObject({ 考试: '已通过', 取证: '待取证', 人员库: '待准入' })
    expect(Object.fromEntries(examProgress({ ...row, isPassed: '已取证', certLinked: true })))
      .toMatchObject({ 人员库: '关联人员已删除', 取证: '已取证', 证件入库: '已生成' })
    expect(Object.fromEntries(examProgress({ ...row, isPassed: null }))).toMatchObject({ 考试: '待考' })
  })
})

it('继续教育只按所选年度到期的证件计算完成率，历史记录仍保留在登记清单', () => {
  const certificates = ['2027-02-01', '2027-03-01', '2028-05-06', '2026-12-30']
    .map((expiryDate, id) => ({ id, expiryDate, certType: 'C1', certNo: String(id) }))
  const person = { id: 1, name: '张工', orgName: null, manager: null, idCard: null, certificates }
  const records = [0, 2, 3].map(certId => ({
    certId, attended: true, attendedDate: null, note: null, updatedBy: null, updatedAt: new Date('2026-11-01T12:00Z'),
  }))
  const rows = buildEducationRows([person], records, 2027)
  expect(rows).toHaveLength(4)
  expect(rows[0].updatedAt).toBe('2026-11-01T12:00:00.000Z')
  expect(annualEducationStats(rows)).toMatchObject({ certs: 2, people: 1, attended: 1, pending: 1, attendedPct: 50 })
  expect(filterEducationRows(rows, { ...EMPTY_EDU_FILTER, status: 'due' }).map(r => r.certId)).toEqual([1])
})
