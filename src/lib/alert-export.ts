import * as XLSX from 'xlsx'
import type { QueueEntry } from './expiry-queue'
import { remainingText, statusLabel } from './cert-status'

function sheetName(owner: string, used: Set<string>) {
  const cleaned = Array.from(owner, ch => ch.charCodeAt(0) < 32 ? '-' : ch).join('')
    .replace(/[\\/:?*\[\]]/g, '-').replace(/^[\s']+|[\s']+$/g, '') || '未填写'
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '' : '-' + n
    const name = cleaned.slice(0, 31 - suffix.length).replace(/[\ud800-\udbff]$|'+$/gu, '') + suffix
    if (name && !used.has(name.toLowerCase())) {
      used.add(name.toLowerCase())
      return name
    }
  }
}

export function alertWorkbook(entries: QueueEntry[], byManager: boolean) {
  const groups = new Map<string, QueueEntry[]>()
  for (const row of entries) {
    const name = byManager ? row.manager?.trim() || '未填写' : '到期预警'
    const rows = groups.get(name) ?? []
    rows.push(row)
    groups.set(name, rows)
  }
  const book = XLSX.utils.book_new()
  // SheetJS uses worksheet names as object keys. Excel reserves History.
  const used = new Set(['__proto__', 'constructor', 'history'])
  for (const [owner, items] of groups) {
    const sheet = XLSX.utils.json_to_sheet(items.map((entry, i) => ({
      '序号': i + 1,
      '归属建制': entry.orgName || '',
      '负责人': entry.manager || '',
      '姓名': entry.name,
      '证件类别': entry.certType || '',
      '证件编号': entry.certNo || '',
      '到期日期': entry.expiryDate || '',
      '状态': statusLabel[entry.status],
      '剩余天数': remainingText(entry.days),
      '跟进状态': entry.followUp?.status || '未跟进',
      '通知时间': entry.followUp?.notifiedAt?.replace('T', ' ') || '',
      '经办人': entry.followUp?.handler || '',
      '跟进备注': entry.followUp?.note || '',
    })))
    sheet['!cols'] = [7, 22, 14, 14, 14, 30, 15, 12, 16, 14, 21, 14, 36].map(wch => ({ wch }))
    sheet['!autofilter'] = { ref: sheet['!ref']! }
    XLSX.utils.book_append_sheet(book, sheet, sheetName(owner, used))
  }
  return book
}
