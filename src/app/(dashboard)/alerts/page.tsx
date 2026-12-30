'use client'

import { useAccess } from '@/components/access-provider'

import { useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { parseISO } from 'date-fns'
import * as XLSX from 'xlsx'
import { accountFetch } from '@/lib/api'
import { ActionMenu } from '@/components/action-menu'
import { ExpiryQueue } from '@/components/expiry-queue'
import { FollowUpDialog, ReminderDaysDialog } from '@/components/alert-actions'
import { downloadImportTemplate } from '@/lib/personnel/exporter'
import { expiryList } from '@/lib/cert-status'
import { queueFilter, type QueueEntry } from '@/lib/expiry-queue'
import { alertWorkbook } from '@/lib/alert-export'
import type { FollowUp } from '@/lib/follow-ups'

type Cert = {
  id: number; certType: string | null; certNo: string | null; expiryDate: string | null
  person: { name: string; orgName: string | null; manager: string | null }
  personId: number
  followUp: FollowUp | null
}
type Alerts = { certs: Cert[]; reminderDays: number; today: string }

export default function AlertsPage() {
  const { can } = useAccess()
  const edit = can('personnel', 'edit')
  const router = useRouter()
  const searchParams = useSearchParams()
  const [data, setData] = useState<Alerts | null>(null)
  const [failed, setFailed] = useState(false)
  const [operator, setOperator] = useState('')
  const [settings, setSettings] = useState(false)
  const [selected, setSelected] = useState<QueueEntry | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    accountFetch('/api/alerts?followUp=1', { signal, cache: 'no-store' }).then(async response => {
      const result = await response.json()
      if (!response.ok || !Array.isArray(result.certs)) throw new Error('预警加载失败')
      if (!signal.aborted) setData(result)
    }).catch(() => { if (!signal.aborted) setFailed(true) })
    accountFetch('/api/auth/me', { signal }).then(async response => {
      if (!response.ok) return
      const me = await response.json()
      if (!signal.aborted && ['editor', 'super_admin'].includes(me.role)) setOperator(me.displayName || me.username)
    }).catch(() => { /* 未确认权限时仅显示查阅操作 */ })
    return () => controller.abort()
  }, [])

  const rows = useMemo(() => data ? expiryList(data.certs, parseISO(data.today)).rows.map(({ cert, status, days }) => ({
    id: cert.id, certType: cert.certType, certNo: cert.certNo, expiryDate: cert.expiryDate,
    personId: cert.personId, ...cert.person, status, days, followUp: cert.followUp,
  })) : [], [data])

  return (
    <div>
      <div className="page-header alert-heading">
        <div className="flex-1">
          <h1>到期预警</h1>
          <p>预警包含已过期和未来 90 天内到期的证件。{data && <>本账套提前 {data.reminderDays} 天提醒。</>}</p>
        </div>
        {edit && operator && data && <button type="button" className="btn-secondary" onClick={() => setSettings(true)}>提醒设置</button>}
        <ActionMenu label="数据工具">
          <button onClick={downloadImportTemplate}>下载模板</button>
          {(edit || can('personnel', 'create')) && <button onClick={() => router.push('/personnel#personnel-import')}>导入数据（人员证件）</button>}
        </ActionMenu>
      </div>
      {failed ? <p role="alert" className="form-error">预警加载失败，请刷新页面重试。</p> :
        data === null ? <p role="status">正在读取证件…</p> :
        <ExpiryQueue key={searchParams.toString()} rows={rows}
          initialFilter={queueFilter(searchParams.get('status'))}
          initialQuery={searchParams.get('q') || ''} reminderDays={data.reminderDays}
          onFollow={setSelected} exportRows={!can('personnel', 'export') ? undefined : (entries, grouped) =>
            XLSX.writeFile(alertWorkbook(entries, grouped), `到期预警${grouped ? '_按负责人' : ''}_${data.today}.xlsx`)} />}
      {settings && data && operator && <ReminderDaysDialog days={data.reminderDays}
        onSave={days => setData(old => old && { ...old, reminderDays: days })} onClose={() => setSettings(false)} />}
      {selected && <FollowUpDialog row={selected} operator={edit ? operator : ''} onClose={() => setSelected(null)}
        onSave={record => setData(old => old && { ...old,
          certs: old.certs.map(cert => cert.id === selected.id ? { ...cert, followUp: record } : cert),
        })} />}
    </div>
  )
}
