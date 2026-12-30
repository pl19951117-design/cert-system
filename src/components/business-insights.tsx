'use client'

import { useAccess } from '@/components/access-provider'

import { useMemo, useState } from 'react'
import { addDays, addMonths, format, parseISO, startOfWeek } from 'date-fns'
import { CalendarDays, ChevronLeft, ChevronRight, FolderDown, Plus, Trash2 } from 'lucide-react'
import { Modal } from './Modal'
import { toast } from './toast'
import { apiFetch } from '@/lib/api'
import { type BusinessRecord, type LegalEvent, yuanToWan } from '@/lib/business-records'
import { amountLabel, caseMoney, hearingsByDay, inspectionState, projectHistory } from '@/lib/business-tools'
import { todayYMD } from '@/lib/change-log-stats'

type RowsProps = { rows: BusinessRecord[]; onClose: () => void }

export function ArchiveButton({ rows }: { rows: BusinessRecord[] }) {
  const [busy, setBusy] = useState(false)
  const { can } = useAccess()
  if (!can('safety', 'export')) return null
  const ids = rows.filter(row => row.reports?.length).map(row => row.id)
  const count = rows.reduce((n, row) => n + (row.reports?.length ?? 0), 0)
  async function download() {
    if (ids.length > 1000) { toast('请先筛选至 1000 条有附件的检查记录以内', 'error'); return }
    setBusy(true)
    try {
      const response = await apiFetch('/api/safety-inspections/archive', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }),
      })
      const url = URL.createObjectURL(await response.blob())
      const link = document.createElement('a')
      link.href = url
      link.download = '安全检查附件-' + todayYMD() + '.zip'
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 30000)
    } catch { /* apiFetch 已显示失败原因 */ }
    finally { setBusy(false) }
  }
  return <button type="button" className="btn-secondary" data-inspection-archive disabled={busy || !count} onClick={download}
    title={`打包筛选结果中 ${ids.length} 条检查记录的 ${count} 份附件`}>
    <FolderDown size={16} aria-hidden />{busy ? '正在打包…' : '打包附件'}
  </button>
}

export function ProjectHistory({ rows, project, onClose, onPick, today }: RowsProps & {
  project: string; onPick: (row: BusinessRecord) => void; today: string
}) {
  const records = projectHistory(rows, project)
  return <Modal title="历次安全检查" onClose={onClose} closeOnBackdrop>
    <div className="case-panel">
      <header><h3>{project}</h3><ArchiveButton rows={records} /></header>
      <p>本账套同名项目共 {records.length} 次检查，包含其他年度。点击记录查看明细。</p>
      <div className="inspection-history">{records.map(row => (
        <button type="button" key={row.id} onClick={() => onPick(row)}>
          <time>{row.inspectionDate || '未填日期'}</time>
          <span>{[row.orgName, row.manager].filter(Boolean).join(' · ') || '未填建制及负责人'}</span>
          <span>{row.amount ? yuanToWan(row.amount) + ' 万元' : '—'}</span>
          <span data-inspection={inspectionState(row, today)}>{inspectionState(row, today)}</span>
          <ChevronRight size={16} aria-hidden />
        </button>
      ))}</div>
    </div>
  </Modal>
}

export function CaseSummary({ rows, onClose }: RowsProps) {
  const stats = caseMoney(rows)
  const precision = Math.max(2, ...[stats.total, ...stats.categories, ...stats.results].map(item => item.wan.split('.')[1]?.length || 0))
  const line = ({ label, count, wan, unknown }: typeof stats.total) => <tr key={label}>
    <th scope="row">{label}</th><td>{count}</td><td>{unknown}</td><td>{wan === '—' ? wan : amountLabel(wan, precision)}</td>
  </tr>
  return <Modal title="涉案金额统计" size="md" onClose={onClose} closeOnBackdrop>
    <div className="case-panel">
      <p>统计全部筛选结果。金额未填写的案件只计件数。</p>
      <table className="case-money">
        <thead><tr><th>统计口径</th><th>案件数</th><th>未填金额</th><th>金额（万元）</th></tr></thead>
        <tbody>{line(stats.total)}</tbody>
        <tbody>{stats.categories.map(line)}</tbody>
        <tbody>{stats.results.map(line)}</tbody>
      </table>
      <p>前一组按业务类别汇总，后一组按案件结果汇总。两组为同一批案件。</p>
    </div>
  </Modal>
}

export function HearingCalendar({ rows, today, day, onClose, onPick }: RowsProps & {
  today: string; day: string; onPick: (day: string) => void
}) {
  const schedule = useMemo(() => hearingsByDay(rows), [rows])
  const keys = [...schedule.keys()].sort()
  const [month, setMonth] = useState(() => {
    const current = today.slice(0, 7)
    if (day) return day.slice(0, 7)
    if (!keys.length || keys.some(d => d.startsWith(current))) return current
    return (keys.find(d => d >= today) || keys[keys.length - 1]).slice(0, 7)
  })
  const start = parseISO(month + '-01')
  const first = startOfWeek(start, { weekStartsOn: 1 })
  const count = keys.filter(d => d.startsWith(month)).reduce((total, d) => total + schedule.get(d)!.length, 0)
  function move(amount: number) {
    const date = addMonths(start, amount)
    if (date.getFullYear() >= 1 && date.getFullYear() <= 9999) setMonth(format(date, 'yyyy-MM'))
  }
  return <Modal title="开庭日历" onClose={onClose} closeOnBackdrop>
    <div className="case-panel">
      <div className="case-month">
        <button type="button" className="btn-secondary" aria-label="上个月" onClick={() => move(-1)}><ChevronLeft size={16} /></button>
        <label>开庭月份<input className="input-refined" type="month" value={month}
          onChange={e => { if (/^\d{4}-\d{2}$/.test(e.target.value)) setMonth(e.target.value) }} /></label>
        <button type="button" className="btn-secondary" aria-label="下个月" onClick={() => move(1)}><ChevronRight size={16} /></button>
        <button type="button" className="btn-ghost" onClick={() => setMonth(today.slice(0, 7))}>本月</button>
        <strong>当月 {count} 件次</strong>
      </div>
      <p>按当前筛选范围显示主开庭和追加开庭，同一案件同日只计一次。年度按主开庭统计。点有安排的日期可筛选台账。</p>
      <div className="case-calendar">
        {['一','二','三','四','五','六','日'].map(w => <b key={w}>周{w}</b>)}
        {Array.from({ length: 42 }, (_, i) => {
          const date = todayYMD(addDays(first, i))
          const cases = schedule.get(date) ?? []
          if (!date.startsWith(month)) return <span key={date} />
          return <button key={date} type="button" disabled={!cases.length}
            aria-pressed={day === date} aria-current={today === date ? 'date' : undefined}
            aria-label={date + ' 开庭 ' + cases.length + ' 件'} title={cases.map(row => row.caseNo).join('、')}
            onClick={() => onPick(date)}>{Number(date.slice(-2))}
            {!!cases.length && <b>{cases.length} 件</b>}
          </button>
        })}
      </div>
      {!count && <p>当月暂无符合筛选条件的开庭安排。</p>}
      {keys.length > 0 && <div className="case-jumps">
        {keys.some(date => date < month) && <button type="button" className="record-name"
          onClick={() => setMonth(keys.filter(date => date < month).at(-1)!.slice(0, 7))}>上一个有安排的月份</button>}
        {keys.some(date => date.slice(0, 7) > month) && <button type="button" className="record-name"
          onClick={() => setMonth(keys.find(date => date.slice(0, 7) > month)!.slice(0, 7))}>下一个有安排的月份</button>}
      </div>}
    </div>
  </Modal>
}

export function CaseTimeline({ record, onChange, disabled, canWrite, setBusy, onEditing }: {
  onEditing: (editing: boolean) => void
  record: BusinessRecord; onChange: (events: LegalEvent[]) => void; disabled: boolean; canWrite: boolean; setBusy: (busy: boolean) => void
}) {
  const { can } = useAccess()
  const canDelete = can('legal', 'delete')
  const [adding, setAdding] = useState<LegalEvent['kind'] | null>(null)
  const [date, setDate] = useState('')
  const [note, setNote] = useState('')
  const [remove, setRemove] = useState<number | null>(null)
  const events = record.events ?? []
  const history = [...events]
  if (record.hearingDate) history.push({ id: 0, date: record.hearingDate, kind: 'hearing', note: null })
  history.sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
  const path = `/api/legal-cases/${record.id}/events`
  async function update(deleteId?: number) {
    if (disabled || (deleteId ? !canDelete : !canWrite)) return
    setBusy(true)
    try {
      if (deleteId) {
        await apiFetch(path + '?event=' + deleteId, { method: 'DELETE' })
        onChange(events.filter(event => event.id !== deleteId))
        setRemove(null)
      } else {
        const response = await apiFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind: adding, date, note }) })
        onChange([...events, await response.json()])
        setAdding(null); onEditing(false); setDate(''); setNote('')
      }
      toast(deleteId ? '记录已删除' : '记录已登记', 'success')
    } catch { /* apiFetch 已显示失败原因 */ }
    finally { setBusy(false) }
  }
  return <section className="case-timeline">
    <header><h3><CalendarDays size={16} aria-hidden />开庭与进展</h3>
      {canWrite && !adding && (['hearing','progress'] as const).map(kind =>
        <button key={kind} type="button" className="record-name" disabled={disabled}
          onClick={() => { setAdding(kind); onEditing(true); setRemove(null); setDate(kind === 'progress' ? todayYMD() : '') }}>
          <Plus size={14} aria-hidden />{kind === 'hearing' ? '追加开庭' : '记录进展'}
        </button>
      )}
    </header>
    {adding && <div className="case-event-form">
      <label>{adding === 'hearing' ? '追加开庭日期' : '进展日期'}
        <input type="date" value={date} disabled={disabled} className="input-refined" onChange={e => setDate(e.target.value)} />
      </label>
      <label>{adding === 'hearing' ? '开庭备注（选填）' : '进展内容'}
        <textarea className="input-refined" rows={2} maxLength={2000} disabled={disabled} value={note} onChange={e => setNote(e.target.value)} />
      </label>
      <div className="record-inline-confirm">
        <span>单独登记，立即生效</span>
        <button type="button" className="btn-secondary" disabled={disabled || !date || (adding === 'progress' && !note.trim())}
          onClick={() => void update()}>确认登记</button>
        <button type="button" className="btn-ghost" disabled={disabled} onClick={() => { setAdding(null); onEditing(false); setNote('') }}>取消</button>
      </div>
    </div>}
    {!history.length && <p>暂无开庭或进展记录</p>}
    <ol>{history.map(entry => <li key={entry.id}>
      <time>{entry.date}</time><span>{!entry.id ? '主开庭' : entry.kind === 'hearing' ? '追加开庭' : '进展'}{entry.note && <small>{entry.note}</small>}</span>
      {canDelete && !!entry.id && !adding && <button type="button" aria-label="删除此记录" disabled={disabled}
        onClick={() => setRemove(entry.id)}><Trash2 size={14} /></button>}
      {remove === entry.id && <div className="record-inline-confirm"><span>删除此记录？</span>
        <button type="button" disabled={disabled} onClick={() => void update(entry.id)}>确认删除</button>
        <button type="button" disabled={disabled} onClick={() => setRemove(null)}>取消</button>
      </div>}
    </li>)}</ol>
  </section>
}
