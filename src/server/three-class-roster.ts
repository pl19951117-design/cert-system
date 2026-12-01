import JSZip from 'jszip'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { getAge } from '@/lib/cert-status'
import { isSocialPaid } from '@/lib/cert-social-stats'
import { certCategory } from '@/lib/data-report'

export const companies = ['江安', '龙川', '金顺'] as const
type Person = {
  name: string; orgName: string | null; manager: string | null; idCard: string | null
  birthYear: number | null; socialSecurity: string | null
  certificates: { certType: string | null; certNo: string | null; expiryDate: string | null }[]
}
type Cell = string | number | null
function escape(value: string) {
  return value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function buildRows(people: Person[]) {
  const detail: Cell[][] = []
  const totals = new Map(['A','B','C','C1','C2','C3','C未分型','合计'].map(key => [key, { count: 0, paid: 0 }]))
  for (const p of people) {
    for (const cert of p.certificates) {
      const category = certCategory(cert.certType)
      if (category === 'other') continue
      const type = cert.certType!.trim().toUpperCase()
      const groups = [category as string, '合计']
      if (category === 'C') groups.push(type === 'C' ? 'C未分型' : type)
      for (const group of groups) {
        const stat = totals.get(group)!
        stat.count++
        if (isSocialPaid(p.socialSecurity)) stat.paid++
      }
      detail.push([detail.length + 1,p.orgName,p.manager,p.name,p.idCard,getAge(p.idCard,p.birthYear),
        p.socialSecurity,cert.certType,cert.certNo,cert.expiryDate,''])
    }
  }
  return { detail, summary: Array.from(totals.values(), ({ count, paid }) => [count, paid, count ? paid / count : 0]) }
}

// The blank workbook contains only the supplied layout and chart definitions.
// Keep its styles and replace only cell values, row addresses and chart references.
export async function rosterWorkbook(accounts: Person[][]) {
  const template = await readFile(path.join(process.cwd(), 'public/templates/three-class-roster.xlsx'))
  const zip = await JSZip.loadAsync(template)
  for (const [index, people] of accounts.entries()) {
    const { detail, summary } = buildRows(people)
    const delta = detail.length - 1
    const sheet = `xl/worksheets/sheet${index + 1}.xml`
    const drawing = `xl/drawings/drawing${index + 1}.xml`
    const chart = `xl/charts/chart${index + 1}.xml`
    const xml = await zip.file(sheet)!.async('string')
    const rows = xml.replace(/<row r="(\d+)"[^>]*>[\s\S]*?<\/row>/g, (row, n) => {
      const r = Number(n)
      if (r < 3) return row
      if (r === 3) return detail.map((values, i) => {
        const number = i + 3
        return row.replace('r="3"', `r="${number}"`).replace(/<c r="([A-K])3" s="(\d+)" t="n"><v>0<\/v><\/c>/g,
          (_: string, col: string, style: string) => {
            const value = values[col.charCodeAt(0) - 65]
            const cell = `<c r="${col}${number}" s="${style}"`
            return typeof value === 'number' ? `${cell}><v>${value}</v></c>` :
              `${cell} t="inlineStr"><is><t xml:space="preserve">${escape(value ?? '')}</t></is></c>`
          })
      }).join('')
      const shifted = row.replace(`r="${r}"`, `r="${r + delta}"`).replace(/r="([A-D])\d+"/g, (_, col: string) => `r="${col}${r + delta}"`)
      if (r === 4) return shifted
      let i = 0
      return shifted.replace(/<v>0<\/v>/g, () => `<v>${summary[r - 5][i++]}</v>`)
    })
    zip.file(sheet, rows.replace(/<dimension ref="[^"]+"\/>/, `<dimension ref="A1:K${12 + delta}"/>`))
    const anchors = await zip.file(drawing)!.async('string')
    zip.file(drawing, anchors.replace(/<row>(\d+)<\/row>/g, (_, r) => `<row>${Number(r) + delta}</row>`))
    const chartXml = await zip.file(chart)!.async('string')
    zip.file(chart, chartXml.replace(/<f>([^<]+)<\/f>/g, (_, ref: string) =>
      '<f>' + ref.replace(/(\$?[A-D]\$?)(\d+)/g, (_, col, r) => col + (Number(r) + delta)) + '</f>')
      .replace(/<cat><numRef>(.*?)<\/numRef><\/cat>/g, '<cat><strRef>$1</strRef></cat>'))
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}
