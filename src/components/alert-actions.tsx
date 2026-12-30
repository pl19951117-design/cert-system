'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { Modal } from './Modal'
import { toast } from './toast'
import { accountFetch } from '@/lib/api'
import { FOLLOW_STATUSES, localMinute, reminderRanges, type FollowUp, type FollowStatus } from '@/lib/follow-ups'
import type { QueueEntry } from '@/lib/expiry-queue'

type Close = { onClose: () => void }

export function ReminderDaysDialog({ days, onSave, onClose }: Close & { days:number; onSave:(next:number)=>void }) {
  const [value, setValue] = useState(String(days))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function save(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    try {
      const response = await accountFetch('/api/alerts', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ days: Number(value), expected: days }),
      })
      const data = await response.json()
      if (!response.ok) { setError(data.error || '保存失败'); return }
      onSave(data.reminderDays)
      toast('已更新当前账套的提醒范围', 'success')
      onClose()
    } catch { setError('保存失败，请检查网络') }
    finally { setBusy(false) }
  }
  return <Modal size="sm" title="提前提醒" onClose={busy ? () => {} : onClose}>
    <form onSubmit={save} className="follow-form">
      <p>设置本账套证件的桌面提醒范围，所有用户共用。已过期证件始终提醒，原有 30 天、90 天统计保持不变。</p>
      <div className="follow-options">{reminderRanges.map(n => (
        <button type="button" key={n} aria-pressed={Number(value) === n} onClick={() => setValue(String(n))}>{n} 天</button>
      ))}</div>
      <label>提前天数（1 至 365）
        <input className="input-refined" type="number" required min={1} max={365} step={1} value={value} onChange={e => setValue(e.target.value)} />
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <footer>
        <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>取消</button>
        <button type="submit" className="btn-primary" disabled={busy || Number(value) === days}>保存设置</button>
      </footer>
    </form>
  </Modal>
}

type HistoryData = { expiryDate: string | null; followUps: FollowUp[] }
type FollowProps = Close & { row: QueueEntry; operator: string; onSave: (record: FollowUp) => void }

export function FollowUpDialog(props: FollowProps) {
  const { row, onClose } = props
  const [data, setData] = useState<HistoryData | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    accountFetch('/api/alerts/' + row.id + '/follow-ups', { signal: controller.signal, cache: 'no-store' })
      .then(async res => {
        const result = await res.json()
        if (controller.signal.aborted) return
        if (!res.ok) setError(result.error || '读取记录失败')
        else if (result.expiryDate !== row.expiryDate) setError('证件已变更，请刷新后重新选择')
        else setData(result)
      }).catch(() => { if (!controller.signal.aborted) setError('读取跟进记录失败，请刷新后重试') })
    return () => controller.abort()
  }, [row.id, row.expiryDate])
  if (data) return <HistoryForm {...props} entries={data.followUps} />
  return <Modal title="证件跟进" size="md" onClose={onClose}>
    <p className="p-5" role="status">{error || '正在读取跟进记录…'}</p>
  </Modal>
}

function HistoryForm({row, operator, onSave, onClose, entries}: FollowProps & {entries: FollowUp[]}) {
  const latest = entries.find(item => item.expiryDate === row.expiryDate)
  const [status, setStatus] = useState<FollowStatus>(latest?.status ?? '已通知')
  const [handler, setHandler] = useState(latest?.handler || operator)
  const [suggestedTime] = useState(() => localMinute())
  const [explicitTime, setExplicitTime] = useState<string | undefined>(latest?.notifiedAt ?? undefined)
  const notifiedAt = explicitTime ?? (status === '已通知' ? suggestedTime : '')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    try {
      const res = await accountFetch('/api/alerts/' + row.id + '/follow-ups', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expiryDate: row.expiryDate, previousId: latest?.id ?? null, status, handler, notifiedAt: notifiedAt || null, note }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error || '保存失败'); return }
      onSave(data)
      toast('已保存跟进记录', 'success')
      onClose()
    } catch { setError('无法确认保存结果，请重新打开跟进记录核对') }
    finally { setBusy(false) }
  }
  return <Modal title="证件跟进" size="md" onClose={busy ? () => {} : onClose}>
    <div className="follow-form">
      <div className="follow-subject">
        <strong>{row.name} · {row.certType || '未分类'} · {row.certNo || '未编号'}</strong>
        <p>{row.expiryDate} 到期　负责人 {row.manager || '未填写'}</p>
      </div>
      {operator && <form onSubmit={submit}>
        <div className="follow-options" role="group" aria-label="跟进状态">{FOLLOW_STATUSES.map(value =>
          <button key={value} type="button" aria-pressed={status === value} onClick={() => setStatus(value)}>{value}</button>
        )}</div>
        <div className="follow-pair">
          <label>通知时间<input className="input-refined" type="datetime-local" required={status === '已通知'} value={notifiedAt}
            onChange={e => setExplicitTime(e.target.value)} /></label>
          <label>经办人<input className="input-refined" required value={handler} maxLength={60} onChange={e => setHandler(e.target.value)} /></label>
        </div>
        <label>跟进备注<textarea className="input-refined" rows={2} maxLength={500} value={note} placeholder="本次办理情况，可选填" onChange={e => setNote(e.target.value)} /></label>
        <p>仅登记跟进，不发送通知给持证人。完成后仍按实际有效期预警，续证请更新证件日期。</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <footer>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>取消</button>
          <button type="submit" className="btn-primary" disabled={busy || !handler.trim()}>保存跟进</button>
        </footer>
      </form>}
      <section className="follow-history">
        <h3>跟进历史 · {entries.length} 条</h3>
        {!entries.length && <p>暂无跟进记录</p>}
        {entries.map(item => <article key={item.id}>
          <b>{item.status}</b> · 经办人 {item.handler} · {item.expiryDate} 到期
          <p>{item.recordedBy} 于 {new Date(item.createdAt).toLocaleString('zh-CN')} 登记</p>
          {item.notifiedAt && <p>通知时间 {item.notifiedAt.replace('T', ' ')}</p>}
          {item.note && <div>{item.note}</div>}
        </article>)}
      </section>
    </div>
  </Modal>
}
