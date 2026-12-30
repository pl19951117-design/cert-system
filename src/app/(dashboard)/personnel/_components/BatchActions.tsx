'use client'

import { useState } from 'react'
import { Download } from 'lucide-react'
import { Modal } from '@/components/Modal'
import { toast } from '@/components/toast'
import { apiFetch } from '@/lib/api'
import { BATCH_FIELDS, EMPLOYMENT_STATUSES, type BatchPatch, type BatchResult, type DropdownOptions } from '@/lib/personnel/types'

type Props = {
  ids: number[]
  canWrite: boolean
  canExport: boolean
  options: DropdownOptions
  clear: () => void
  reload: () => void
}

const fields = Object.keys(BATCH_FIELDS) as (keyof BatchPatch)[]
const post = (path: string, data: unknown) => apiFetch('/api/personnel/' + path, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
})

export function BatchActions({ ids, canWrite, canExport, options, clear, reload }: Props) {
  const [editing, setEditing] = useState(false)
  const [downloading, setDownloading] = useState(false)

  async function download() {
    setDownloading(true)
    try {
      const res = await post('attachments-zip', { ids })
      const href = URL.createObjectURL(await res.blob())
      const anchor = document.createElement('a')
      anchor.href = href
      anchor.download = `人员附件-${ids.length}人.zip`
      anchor.click()
      setTimeout(() => URL.revokeObjectURL(href), 60_000)
    } catch (error) {
      if (error instanceof TypeError) toast('附件传输中断，请重试', 'error')
    } finally { setDownloading(false) }
  }

  return (
    <div className="people-toolbar people-selection">
      <strong aria-live="polite">已选 {ids.length} 人</strong>
      {canWrite && <button className="btn-primary" onClick={() => setEditing(true)}>批量修改</button>}
      {canExport && <button disabled={downloading} className="btn-secondary" onClick={download}>
        <Download size={15} aria-hidden />{downloading ? '打包中…' : '下载附件 ZIP'}
      </button>}
      <button className="btn-secondary ml-auto" onClick={clear}>取消选择</button>
      {editing && canWrite && <BatchEditModal ids={ids} options={options} close={() => setEditing(false)} reload={reload} />}
    </div>
  )
}

function BatchEditModal({ ids, options, close, reload }: Pick<Props, 'ids' | 'options' | 'reload'> & { close: () => void }) {
  const [draft, setDraft] = useState<BatchPatch>({})
  const [preview, setPreview] = useState<BatchResult | null>(null)
  const [busy, setBusy] = useState(false)
  const patch = Object.fromEntries(Object.entries(draft).filter(([, value]) => value.trim()))
  const suggestions = { orgName: options.orgs, manager: options.managers, socialSecurity: options.socials }

  async function submit() {
    setBusy(true)
    try {
      const response = await post('batch', { ids, patch, revision: preview?.revision })
      const result: BatchResult = await response.json()
      if (!preview) setPreview(result)
      else {
        toast(`已修改 ${result.updated} 人`, 'success')
        close()
        reload()
      }
    } catch { setPreview(null) }
    finally { setBusy(false) }
  }

  return (
    <Modal size="lg" title={preview ? '确认人员变更' : `批量修改 · 已选 ${ids.length} 人`} onClose={() => { if (!busy) close() }}>
      <div className="p-5 text-sm space-y-4">
        {!preview ? <>
          <p>留空的字段保持原值。人员状态仅作标记，不影响现有统计。</p>
          <fieldset disabled={busy} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {fields.map(field => {
              const props = {
                value: draft[field] ?? '',
                onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
                  setDraft({ ...draft, [field]: event.target.value }),
                className: 'input-refined mt-1',
              }
              return <label key={field} className="text-xs text-slate-600 font-semibold">
                {BATCH_FIELDS[field]}
                {field === 'employmentStatus' ? (
                  <select {...props}>
                    <option value="">保持原值</option>
                    {EMPLOYMENT_STATUSES.map(status => <option key={status}>{status}</option>)}
                  </select>
                ) : <>
                  <input {...props} placeholder="保持原值" maxLength={150} list={`batch-${field}`} />
                  <datalist id={`batch-${field}`}>{suggestions[field].map(value => <option key={value} value={value} />)}</datalist>
                </>}
              </label>
            })}
          </fieldset>
        </> : <>
          <p>已选 {ids.length} 人，将修改 {preview.changes.length} 人。相同内容会自动跳过。</p>
          <ul className="max-h-[44vh] overflow-auto divide-y divide-slate-200">
            {preview.changes.map(row => <li key={row.id} className="py-2 break-all">
              <b>{row.name}</b> <span className="text-slate-500">#{row.id}</span>
              {fields.map(field => row.after[field] && <div key={field} className="grid grid-cols-[5em_1fr_auto_1fr] gap-2 mt-1">
                <span>{BATCH_FIELDS[field]}</span><span className="text-slate-500">{row.before[field] || '未填写'}</span>
                <span>→</span><strong>{row.after[field]}</strong>
              </div>)}
            </li>)}
          </ul>
        </>}
        <div className="flex justify-end gap-2">
          <button className="btn-secondary" disabled={busy} onClick={() => preview ? setPreview(null) : close()}>{preview ? '返回修改' : '取消'}</button>
          <button className="btn-primary" disabled={busy || !Object.keys(patch).length || preview?.changes.length === 0}
            onClick={submit}>{busy ? '处理中…' : preview ? '确认修改' : '预览变更'}</button>
        </div>
      </div>
    </Modal>
  )
}
