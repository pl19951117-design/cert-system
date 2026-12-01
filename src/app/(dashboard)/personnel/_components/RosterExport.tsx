'use client'

import { useEffect, useState } from 'react'
import { Modal } from '@/components/Modal'
import { apiFetch, getJSON } from '@/lib/api'

const companies = ['江安', '龙川', '金顺']
type Account = { id: string; displayName: string | null }

export function RosterExport({ onClose }: { onClose: () => void }) {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [ids, setIds] = useState(['', '', ''])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    getJSON<Account[]>('/api/personnel/roster').then(rows => {
      if (!active) return
      setAccounts(rows)
      setIds(companies.map(company => {
        const matches = rows.filter(a => a.id.includes(company) || a.displayName?.includes(company))
        return matches.length === 1 ? matches[0].id : ''
      }))
    }).catch(() => { if (active) setError('账套加载失败，请重新打开导出窗口') })
    return () => { active = false }
  }, [])

  async function download() {
    setBusy(true)
    try {
      const response = await apiFetch('/api/personnel/roster', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(ids),
      })
      const url = URL.createObjectURL(await response.blob())
      const link = document.createElement('a')
      link.href = url
      link.download = '三类人员证件名单.xlsx'
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
      onClose()
    } catch { setError('导出未完成，请核对账套后重试') }
    finally { setBusy(false) }
  }

  return <Modal title="导出三类人员证件名单" onClose={() => { if (!busy) onClose() }}>
    <div className="p-6 space-y-4"><p>为每张工作表选择公司账套，导出该账套全部 A、B、C 类证件。</p>
      {companies.map((company,i) => <label key={company} className="record-field">{company}
        <select className="input-refined" disabled={busy} value={ids[i]} onChange={e => setIds(ids.map((v,j) => j === i ? e.target.value : v))}>
          <option value="">选择账套</option>{accounts.map(a => <option key={a.id} value={a.id} disabled={ids.some((v,j) => j !== i && v === a.id)}>{a.displayName ? a.displayName + '（' + a.id + '）' : a.id}</option>)}
        </select></label>)}
      {error && <p role="alert" className="text-red-600">{error}</p>}
      <button className="btn-primary" disabled={busy || ids.includes('') || new Set(ids).size !== 3} onClick={download}>{busy ? '正在导出…' : '导出名单'}</button>
    </div>
  </Modal>
}
