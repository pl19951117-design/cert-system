import { describe, expect, it } from 'vitest'
import { buildImportPreview, indexExistingPeople, matchImportPerson } from '../import'

const card = '11010519491231002X'
const first = { 姓名: '示例', 身份证号: card, 证件编号: 'A01' }
const second = { 名字: '示例', 身份证号码: ` ${card.toLowerCase()} `, 证件编号: 'B02' }

describe('人员导入匹配', () => {
  it('同批新人只建档一次，第二张证件归入同批追加', () => {
    const preview = buildImportPreview([first, second], [])
    expect(preview).toMatchObject({ newCount: 1, existCount: 0, additionalCount: 1, invalidId: 0 })
    expect(preview.sample.map(row => row.status)).toEqual(['新增', '同批追加'])
    expect(preview.sample[1].idCard).toBe(card)
  })

  it('库中已有尾号小写 x 时，各证件行均命中同一个人', () => {
    const people = [{ id: 5, idCard: ` ${card.toLowerCase()} ` }]
    const index = indexExistingPeople(people)
    expect(matchImportPerson(first, index).existingId).toBe(5)
    expect(matchImportPerson(second, index).existingId).toBe(5)
    expect(buildImportPreview([first, second], people)).toMatchObject({ newCount: 0, existCount: 2, additionalCount: 0 })
  })

  it('无姓名的行不参与匹配，无身份证号的同名人员不自动合并', () => {
    const preview = buildImportPreview([{ ...first, 姓名: '' }, second, { 姓名: '乙' }, { 姓名: '乙' }], [])
    expect(preview).toMatchObject({ noName: 1, newCount: 3, additionalCount: 0 })
  })

  it('库中有多个相同身份证号时阻止导入并提示具体行号', () => {
    const people = [{ id: 1, idCard: card }, { id: 2, idCard: card.toLowerCase() }]
    expect(() => buildImportPreview([{ 姓名: '甲' }, second], people)).toThrow('第 3 行身份证号对应多个人员')
  })
})
