import { expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import JSZip from 'jszip'
import { rosterWorkbook } from '../three-class-roster'

it('keeps three sheets, text identifiers and per-account chart ranges for different row counts', async () => {
  const person = { name: '测试 & <甲>', orgName: null, manager: null, birthYear: 1990, idCard: '012345678901234567',
    socialSecurity: '退休', certificates: ['C2','B','其他'].map(certType => ({ certType, certNo: '0001', expiryDate: '2027-01-01' })) }
  const bytes = await rosterWorkbook([[person], [], [person,person,person,person,person]])
  const book = XLSX.read(bytes)
  expect(book.SheetNames).toEqual(['江安','龙川','金顺'])
  const sheet = book.Sheets['江安']
  expect(sheet.D3.v).toBe(person.name)
  expect(sheet.E3.v).toBe(person.idCard)
  expect(sheet.I3.v).toBe('0001')
  expect(sheet.B13.v).toBe(2)
  expect(sheet.C13.v).toBe(2)
  expect(sheet.D13.v).toBe(1)
  expect(book.Sheets['龙川'].B11.v).toBe(0)
  expect(book.Sheets['金顺'].B21.v).toBe(10)
  const zip = await JSZip.loadAsync(bytes)
  for (const [i,delta] of [1,-1,9].entries()) {
    expect(await zip.file(`xl/charts/chart${i+1}.xml`)!.async('string')).toContain(`$B$${5+delta}:$B$${7+delta}`)
    expect(await zip.file(`xl/drawings/drawing${i+1}.xml`)!.async('string')).toContain(`<row>${3+delta}</row>`)
  }
})
