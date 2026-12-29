'use client'

import { accountFetch } from '@/lib/api'
import { ActionMenu } from '@/components/action-menu'
import { downloadImportTemplate } from '@/lib/personnel/exporter'
import { useRouter } from 'next/navigation'
import { AlignedTable } from '@/components/aligned-table'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { expiryList, remainingText, statusLabel } from '@/lib/cert-status'
import { todayYMD } from '@/lib/change-log-stats'
import * as XLSX from 'xlsx'

type Cert = {
  id: number; certType: string | null; certNo: string | null; expiryDate: string | null
  person: { name: string; orgName: string | null; manager: string | null }
  personId: number
}

export default function AlertsPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [certs, setCerts] = useState<Cert[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [statusFilter, setStatusFilter] = useState<string>(() => {
    const status = searchParams.get('status')
    return status && ['expired', 'urgent', 'warning'].includes(status) ? status : 'alert'
  })
  const [orgFilter, setOrgFilter] = useState('')

  useEffect(() => {
    accountFetch('/api/alerts').then(async response => {
      const data = await response.json()
      if (!response.ok || !Array.isArray(data)) throw new Error('预警加载失败')
      setCerts(data)
    }).catch(() => setFailed(true)).finally(() => setLoading(false))
  }, [])

  const orgs = Array.from(new Set(certs.map(c => c.person.orgName).filter(Boolean))) as string[]

  const { rows, counts } = expiryList(certs)
  const filtered = rows.filter(({ cert, status }) => {
    if (orgFilter && cert.person.orgName !== orgFilter) return false
    if (statusFilter === 'alert') return status !== 'ok'
    return statusFilter === 'all' || status === statusFilter
  })

  function exportExcel() {
    const rows = filtered.map(({ cert: c, status, days }, i) => {
      return {
        '序号':     i + 1,
        '归属建制': c.person.orgName || '',
        '负责人':   c.person.manager || '',
        '姓名':     c.person.name,
        '证件类别': c.certType || '',
        '证件编号': c.certNo || '',
        '到期日期': c.expiryDate || '',
        '状态':     statusLabel[status],
        '剩余天数': remainingText(days),
      }
    })
    const ws = XLSX.utils.json_to_sheet(rows)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, '到期预警')
    XLSX.writeFile(wb, `到期预警_${todayYMD()}.xlsx`)
  }

  return (
    <div>
      <div className="page-header">
        <div className="page-header-bar" />
        <div className="flex-1">
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">到期预警</h1>
          <p className="text-xs text-slate-400 mt-0.5">已过期 {counts.expired} · 紧急（30天内）{counts.urgent} · 预警（31–90天）{counts.warning}</p>
        </div>
        <ActionMenu label="数据工具"><button onClick={downloadImportTemplate}>下载模板</button><button onClick={() => router.push('/personnel#personnel-import')}>导入数据（人员证件）</button><button
          onClick={exportExcel}
          disabled={filtered.length === 0}
          className="self-center btn-secondary !py-2 !px-3 !text-xs disabled:opacity-50"
        >
          导出数据
        </button></ActionMenu>
      </div>

      {/* 统计卡片 */}
      <div className="grid grid-cols-3 gap-4 mb-6">
        {[
          { key: 'expired', label: '已过期', count: counts.expired, color: '#dc2626', border: 'border-l-red-500' },
          { key: 'urgent',  label: '30天内到期', count: counts.urgent,  color: '#ea580c', border: 'border-l-orange-500' },
          { key: 'warning', label: '31–90天到期', count: counts.warning, color: '#d97706', border: 'border-l-amber-500' },
        ].map(k => (
          <button
            key={k.key}
            onClick={() => setStatusFilter(statusFilter === k.key ? 'alert' : k.key)}
            className={`card-elevated kpi-card border-l-[3px] ${k.border} p-4 text-left transition-all ${statusFilter === k.key ? 'ring-2 ring-navy-400' : 'hover:shadow-md'}`}
          >
            <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2">{k.label}</div>
            <div className="text-3xl font-extrabold tabular-nums" style={{ color: k.color }}>{k.count}</div>
          </button>
        ))}
      </div>

      {/* 筛选 */}
      <div className="filter-bar flex items-center gap-3">
        <div className="flex gap-1 bg-slate-100 p-1 rounded-lg">
          {[
            { key: 'alert', label: '需关注' },
            { key: 'all', label: '全部证件' },
          ].map(t => (
            <button key={t.key} onClick={() => setStatusFilter(t.key)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-all ${statusFilter === t.key ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
              {t.label}
            </button>
          ))}
        </div>
        <select value={orgFilter} onChange={e => setOrgFilter(e.target.value)}
          className="input-refined !w-auto !py-1.5 !px-3 !text-xs">
          <option value="">全部建制</option>
          {orgs.map(o => <option key={o} value={o}>{o}</option>)}
        </select>
      </div>

      {/* 表格 */}
      {loading ? (
        <div className="text-sm text-slate-400 py-12 text-center">加载中…</div>
      ) : failed ? (
        <p role="alert" className="text-sm text-red-600 py-12 text-center">预警加载失败，请刷新页面重试。</p>
      ) : filtered.length === 0 ? (
        <div className="card-elevated p-12 text-center">
          <div className="text-3xl mb-3">✓</div>
          <div className="text-sm font-semibold text-slate-600">没有符合筛选条件的证件</div>
        </div>
      ) : (
        <div className="card-elevated overflow-hidden">
          <AlignedTable columns={['归属建制','负责人','姓名','证件类别','证件编号','到期日期','状态','剩余天数']} className="w-full table-premium">
            <thead>
              <tr>
                {['归属建制','负责人','姓名','证件类别','证件编号','到期日期','状态','剩余天数'].map(h => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map(({ cert: c, status: st, days }) => {
                const rowBg = st === 'expired' ? 'bg-red-50/30' : st === 'urgent' ? 'bg-orange-50/30' : ''
                const badgeCls = st === 'expired' ? 'badge badge-red' : st === 'urgent' ? 'badge badge-orange' : st === 'warning' ? 'badge badge-amber' : 'badge badge-green'
                return (
                  <tr key={c.id} className={rowBg}>
                    <td>{c.person.orgName || '—'}</td>
                    <td>{c.person.manager || '—'}</td>
                    <td className="font-medium text-slate-800">
                      <Link href={`/personnel/${c.personId}`} className="hover:text-navy-700 hover:underline">{c.person.name}</Link>
                    </td>
                    <td>{c.certType || '—'}</td>
                    <td className="font-mono text-xs text-slate-500">{c.certNo || '—'}</td>
                    <td>{c.expiryDate || '—'}</td>
                    <td>
                      <span className={badgeCls}>{statusLabel[st]}</span>
                    </td>
                    <td className="text-xs text-slate-500">{remainingText(days)}</td>
                  </tr>
                )
              })}
            </tbody>
          </AlignedTable>
        </div>
      )}
    </div>
  )
}
