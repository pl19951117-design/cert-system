import { isValidIdCard } from '@/lib/idcard'
import { normalizedNumber } from './duplicates'
import type { ImportRow } from './api'
import type { Person } from './types'

type SheetRow = Record<string, string | number | null>
type PersonIdentity = { id: number; idCard: string | null }

export function importColumn(row: SheetRow, ...keys: string[]) {
  for (const key of keys) {
    const value = String(row[key] ?? '').trim()
    if (value) return value
  }
  return ''
}

// 只索引导入前已有的人员。同一批中新增的人员单独记录，后续行仍可追加其他证件。
export function indexExistingPeople(people: readonly PersonIdentity[]) {
  const byCard = new Map<string, number | null>()
  for (const person of people) {
    const card = person.idCard?.trim().toUpperCase()
    if (card) byCard.set(card, byCard.has(card) ? null : person.id)
  }
  return byCard
}

export function matchImportPerson(row: SheetRow, existing: ReadonlyMap<string, number | null>) {
  const name = importColumn(row, '姓名', '名字', 'name')
  const idCard = importColumn(row, '身份证号', '身份证', '身份证号码').toUpperCase() || null
  // undefined 表示库中未匹配，null 表示库内有多个匹配，无法安全选择。
  const existingId = idCard ? existing.get(idCard) : undefined
  return { name, idCard, existingId }
}

type PreviewPerson = PersonIdentity & { certificates?: { certNo: string | null }[] }

export function buildImportPreview<T extends PreviewPerson>(rows: ImportRow[], people: readonly T[]) {
  const numbers = new Set<string>()
  for (const person of people) {
    for (const cert of person.certificates ?? []) {
      const number = normalizedNumber(cert.certNo)
      if (number) numbers.add(number)
    }
  }
  const duplicateRows: number[] = []
  const existing = indexExistingPeople(people)
  const matched = new Set<number>()
  const newCards = new Set<string>()
  const sample: { row: number; name: string; idCard: string; status: string; issue: string }[] = []
  let newCount = 0, existCount = 0, additionalCount = 0, invalidId = 0, noName = 0
  for (const [i, row] of rows.entries()) {
    const { name, idCard, existingId } = matchImportPerson(row, existing)
    let status: string, issue = ''
    if (!name) {
      noName++
      status = '缺姓名'
      issue = '将跳过'
    } else if (existingId === null) {
      throw new Error(`第 ${i + 2} 行身份证号对应多个人员，请先核对`)
    } else if (existingId !== undefined) {
      matched.add(existingId)
      existCount++
      status = '已存在'
    } else if (idCard && newCards.has(idCard)) {
      additionalCount++
      status = '同批追加'
    } else {
      newCount++
      status = '新增'
      if (idCard) newCards.add(idCard)
    }
    if (name && idCard && !isValidIdCard(idCard)) {
      invalidId++
      issue = '身份证校验失败'
    }
    const certNo = normalizedNumber(importColumn(row, '证件编号', '证书编号', '编号'))
    if (name && certNo && importColumn(row, '证件类别', '证件类型', '证书类别', '证书名称')) {
      if (numbers.has(certNo)) {
        duplicateRows.push(i + 2)
        issue = [issue, '证件编号重复'].filter(Boolean).join('、')
      }
      numbers.add(certNo)
    }
    if (sample.length < 300) sample.push({ row: i + 2, name: name || '(空)', idCard: idCard || '', status, issue })
  }
  const expected = people.filter(p => matched.has(p.id))
  return { rows, expected, total: rows.length, newCount, existCount, additionalCount, invalidId, noName, duplicateRows, sample }
}

export type ImportPreviewData = ReturnType<typeof buildImportPreview<Person>>
