'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import * as XLSX from 'xlsx'
import { accountFetch } from '@/lib/api'
import { ActionMenu } from '@/components/action-menu'
import { ExpiryQueue } from '@/components/expiry-queue'
import { downloadImportTemplate } from '@/lib/personnel/exporter'
import { expiryList, remainingText, statusLabel } from '@/lib/cert-status'
import { todayYMD } from '@/lib/change-log-stats'
import { queueFilter, type QueueEntry } from '@/lib/expiry-queue'

type Cert = {
  id: number; certType: string | null; certNo: string | null; expiryDate: string | null
  person: { name: string; orgName: string | null; manager: string | null }
  personId: number
}

function exportExcel(entries: QueueEntry[]) {
  const rows = entries.map((entry, i) => ({
    '序号': i + 1,
    '归属建制': entry.orgName || '',
    '负责人': entry.manager || '',
    '姓名': entry.name,
    '证件类别': entry.certType || '',
    '证件编号': entry.certNo || '',
    '到期日期': entry.expiryDate || '',
    '状态': statusLabel[entry.status],
    '剩余天数': remainingText(entry.days),
  }))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), '到期预警')
  XLSX.writeFile(wb, `到期预警_${todayYMD()}.xlsx`)
}

export default function AlertsPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [certs, setCerts] = useState<Cert[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [canWrite, setCanWrite] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    accountFetch('/api/alerts', { signal }).then(async response => {
      const data = await response.json()
      if (!response.ok || !Array.isArray(data)) throw new Error('预警加载失败')
      if (!signal.aborted) setCerts(data)
    }).catch(() => { if (!signal.aborted) setFailed(true) })
    accountFetch('/api/auth/me', { signal }).then(async response => {
      if (response.ok) setCanWrite(['editor', 'super_admin'].includes((await response.json()).role))
    }).catch(() => { /* 未确认权限时仅显示查阅操作 */ })
    return () => controller.abort()
  }, [])

  const rows = useMemo(() => expiryList(certs ?? []).rows.map(({ cert, status, days }) => ({
    id: cert.id, certType: cert.certType, certNo: cert.certNo, expiryDate: cert.expiryDate,
    personId: cert.personId, ...cert.person, status, days,
  })), [certs])

  return (
    <div>
      <div className="page-header alert-heading">
        <div className="flex-1">
          <h1>到期预警</h1>
          <p>按到期日期排序，预警范围为已过期和未来 90 天内到期的证件。</p>
        </div>
        <ActionMenu label="数据工具">
          <button onClick={downloadImportTemplate}>下载模板</button>
          {canWrite && <button onClick={() => router.push('/personnel#personnel-import')}>导入数据（人员证件）</button>}
        </ActionMenu>
      </div>
      {failed ? <p role="alert" className="form-error">预警加载失败，请刷新页面重试。</p> :
        certs === null ? <p role="status">正在读取证件…</p> :
        <ExpiryQueue key={searchParams.toString()} rows={rows}
          initialFilter={queueFilter(searchParams.get('status'))}
          initialQuery={searchParams.get('q') || ''} exportRows={exportExcel} />}
    </div>
  )
}
