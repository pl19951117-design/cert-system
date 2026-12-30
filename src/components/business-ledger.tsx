'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import './business-ledger.css'
import { Plus, RefreshCw, Search, X, FileText, Download, Trash2, CalendarRange, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { businessYear, matchesBusinessYear } from '@/lib/business-year-stats'
import { businessTask, matchesBusinessTask, replaceLedgerQuery, taskDay } from '@/lib/ledger-filters'
import { HEARING_DAYS } from '@/lib/work-items'
import { LedgerExcel } from '@/components/ledger-excel'
import { AttachmentPreview } from '@/components/attachment-preview'
import { Modal } from '@/components/Modal'
import { Spinner } from '@/components/Spinner'
import { TableRowSkeleton } from '@/components/Skeleton'
import { AlignedTable } from '@/components/aligned-table'
import { toast } from '@/components/toast'
import { apiFetch, getJSON } from '@/lib/api'
import { REPORT_GROUPS, CASE_RESULTS, type ReportCategory, BUSINESS_CATEGORIES, CASE_TYPES, yuanToWan, wanToYuan, type BusinessKind, type BusinessRecord } from '@/lib/business-records'

type Field = { key: string; label: string; type?: 'date' | 'money' | 'textarea'; required?: boolean; options?: readonly string[] }
const COMMON: Field[] = [{ key: 'orgName', label: '归属建制' }, { key: 'manager', label: '负责人' }]
const CONFIG = {
  'safety-inspections': {
    title: '安全检查', singular: '检查记录', name: 'projectName', date: 'inspectionDate',
    fields: [...COMMON, { key: 'projectName', label: '项目名称', required: true },
      { key: 'amount', label: '合同金额', type: 'money' }, { key: 'inspectionDate', label: '检查时间', type: 'date' }] as Field[],
    columns: ['序号', '项目名称', '归属建制', '负责人', '合同金额', '检查时间', ...REPORT_GROUPS.map(group => group.label)],
  },
  'legal-cases': {
    title: '法务案件', singular: '案件', name: 'caseNo', date: 'hearingDate',
    fields: [...COMMON, { key: 'party', label: '当事人' }, { key: 'caseNo', label: '案件编号', required: true }, { key: 'businessCategory', label: '业务类别', options: BUSINESS_CATEGORIES }, { key: 'caseType', label: '案件类型', options: CASE_TYPES },
      { key: 'amount', label: '涉案金额', type: 'money' }, { key: 'hearingDate', label: '开庭时间', type: 'date' },
      { key: 'result', label: '案件结果', options: CASE_RESULTS }] as Field[],
    columns: ['序号', '案件编号', '归属建制', '负责人', '当事人', '业务类别', '案件类型', '涉案金额', '开庭时间', '案件结果'],
  },
}
const PAGE_SIZE = 30

// Rows from the same page use the same decimal places, retaining every original cent.
function amountLabel(value: string, precision: number) {
  if (!value) return '—'
  const [integer, fraction = ''] = value.split('.')
  return integer + '.' + fraction.padEnd(precision, '0')
}

type LedgerProps = { kind: BusinessKind; canWrite: boolean }

export function BusinessLedger(props: LedgerProps) {
  const query = useSearchParams()
  const task = businessTask(props.kind, query.get('task'))
  const today = task === 'hearing' ? taskDay(query.get('today')) : ''
  // A new task must not inherit a keyword, page number or modal from the previous list.
  return <LedgerSheet key={task + today} {...props} task={task} today={today} />
}

function LedgerSheet({ kind, canWrite, task, today }: LedgerProps & { task: ReturnType<typeof businessTask>; today: string }) {
  const taskLabel = task === 'reply' ? '整改待回复' : task === 'open' ? '未结案' : `${today} 起 ${HEARING_DAYS} 天内开庭`
  const config = CONFIG[kind]
  const safety = kind === 'safety-inspections'
  const query = useSearchParams()
  const requestedYear = query.get('year') || ''
  const year = /^(?:[0-9]{4}|undated)$/.test(requestedYear) ? requestedYear : ''
  const category = !safety ? BUSINESS_CATEGORIES.find(item => item === query.get('category')) || '' : ''
  const [rows, setRows] = useState<BusinessRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [org, setOrg] = useState('')
  const [manager, setManager] = useState('')
  const [datesOpen, setDatesOpen] = useState(false)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [page, setPage] = useState(1)
  const [target, setTarget] = useState<BusinessRecord | 'new' | null>(null)
  const [attachment, setAttachment] = useState<{ source: string; fileName: string } | null>(null)
  const tableRef = useRef<HTMLDivElement>(null)
  const loadId = useRef(0)
  const load = useCallback(() => {
    const id = ++loadId.current
    return getJSON<BusinessRecord[]>(`/api/${kind}`)
      .then(data => { if (id === loadId.current) setRows(data) })
      .catch(() => { if (id === loadId.current) setError('加载失败，请重试。') })
      .finally(() => { if (id === loadId.current) setLoading(false) })
  }, [kind])
  useEffect(() => { void load() }, [load])
  function reload() {
    setLoading(true)
    setError('')
    void load()
  }

  function goTo(next: number) {
    setPage(next)
    if (tableRef.current) tableRef.current.scrollTop = 0
  }
  function selectPeriod(nextYear: string, nextCategory: string) {
    replaceLedgerQuery({ year: nextYear, category: nextCategory })
    goTo(1)
  }
  const years = useMemo(() => {
    const options = new Set(rows.map(row => businessYear(safety ? row.inspectionDate : row.hearingDate)).filter(Boolean))
    // A dashboard link may point to a year with no rows in this particular ledger.
    if (year && year !== 'undated') options.add(year)
    return [...options].sort().reverse()
  }, [rows, safety, year])
  const orgs = useMemo(() => [...new Set(rows.map(row => row.orgName).filter(Boolean))] as string[], [rows])
  const managers = useMemo(() => [...new Set(rows.map(row => row.manager).filter(Boolean))] as string[], [rows])
  const matches = useMemo(() => {
    const text = search.trim().toLowerCase()
    return rows.filter(row => {
      if (!matchesBusinessTask(row, task, today)) return false
      const date = safety ? row.inspectionDate : row.hearingDate
      if (!matchesBusinessYear(date, year) || (org && row.orgName !== org) || (manager && row.manager !== manager)) return false
      if ((from && (!date || date < from)) || (to && (!date || date > to))) return false
      if (!text) return true
      const fields = [row.orgName, row.manager, row.projectName, row.caseNo, row.businessCategory, row.caseType, row.party, row.result,
        ...(row.reports || []).map(report => report.fileName)]
      return fields.filter(Boolean).join(' ').toLowerCase().includes(text)
    })
  }, [rows, search, org, manager, from, to, safety, year, task, today])
  const filtered = useMemo(() => category ? matches.filter(row => row.businessCategory === category) : matches, [category, matches])
  const projectCount = useMemo(() => safety
    ? new Set(filtered.map(row => row.projectName?.trim()).filter(Boolean)).size
    : 0, [filtered, safety])
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const current = Math.min(page, pages)
  const offset = (current - 1) * PAGE_SIZE
  const visible = filtered.slice(offset, offset + PAGE_SIZE)
  const amounts = visible.map(row => yuanToWan(row.amount))
  const precision = Math.max(2, ...amounts.map(value => value.split('.')[1]?.length || 0))
  const hasFilter = Boolean(search || org || manager || from || to || year || category || task)
  function clear() {
    setSearch(''); setOrg(''); setManager(''); setFrom(''); setTo(''); setDatesOpen(false)
    replaceLedgerQuery({ year: '', category: '', task: '', today: '' })
    goTo(1)
  }
  const invalidRange = from && to && from > to
  return <div className="business-ledger">
    <header className="page-header">
      <h1>{config.title}</h1>
      <div className="business-actions">
        <LedgerExcel kind={kind} rows={filtered} canWrite={canWrite} onChanged={reload} />
        <button type="button" className="btn-secondary" onClick={reload} disabled={loading} aria-label="刷新" title="刷新">
          <RefreshCw size={16} aria-hidden /><span>刷新</span>
        </button>
        {canWrite && <button type="button" className="btn-primary" onClick={() => setTarget('new')}><Plus size={16} aria-hidden />新增{config.singular}</button>}
      </div>
    </header>
    <section className="card-elevated business-sheet" aria-label={`${config.title}台账`}>
      <div className="business-filters" role="search" aria-label={`筛选${config.title}`}>
        <label className="business-keyword" htmlFor={`${kind}-search`}>关键词
          <span><Search size={16} aria-hidden /><input id={`${kind}-search`} type="search" className="input-refined" value={search} placeholder={safety ? '搜索项目或附件名称' : '搜索案号、当事人或案件结果'} onChange={e => { setSearch(e.target.value); goTo(1) }} /></span>
        </label>
        <label htmlFor={`${kind}-year`}>{safety ? '检查年度' : '开庭年度'}
          <select id={`${kind}-year`} className="input-refined" value={year} onChange={e => {
            if (e.target.value === 'undated') { setFrom(''); setTo(''); setDatesOpen(false) }
            selectPeriod(e.target.value, category)
          }}>
            <option value="">全部年度</option>
            {years.map(y => <option key={y} value={y}>{y} 年</option>)}
            <option value="undated">未填日期</option>
          </select>
        </label>
        <label htmlFor={`${kind}-org`}>归属建制
          <select id={`${kind}-org`} className="input-refined" title={org || '全部建制'} value={org} onChange={e => { setOrg(e.target.value); goTo(1) }}>
            <option value="">全部建制</option>{orgs.map(v => <option key={v}>{v}</option>)}
          </select>
        </label>
        <label htmlFor={`${kind}-manager`}>负责人
          <select id={`${kind}-manager`} className="input-refined" title={manager || '全部负责人'} value={manager} onChange={e => { setManager(e.target.value); goTo(1) }}>
            <option value="">全部负责人</option>{managers.map(v => <option key={v}>{v}</option>)}
          </select>
        </label>
        <div className="business-filter-tools">
          <button type="button" className="btn-secondary" disabled={year === 'undated'} aria-expanded={datesOpen} aria-controls={`${kind}-dates`} onClick={() => setDatesOpen(!datesOpen)}>
            <CalendarRange size={16} aria-hidden />日期范围<ChevronDown size={14} aria-hidden />
          </button>
          <button type="button" className="btn-ghost" disabled={!hasFilter} onClick={clear}>重置</button>
        </div>
        <div id={`${kind}-dates`} className="business-dates" hidden={!datesOpen}>
          <label htmlFor={`${kind}-from`}>起始日期<input id={`${kind}-from`} type="date" className="input-refined" value={from} max={to || undefined} onChange={e => { setFrom(e.target.value); goTo(1) }} /></label>
          <label htmlFor={`${kind}-to`}>截止日期<input id={`${kind}-to`} type="date" className="input-refined" value={to} min={from || undefined} onChange={e => { setTo(e.target.value); goTo(1) }} /></label>
          {invalidRange && <span role="alert">截止日期应晚于或等于起始日期</span>}
        </div>
      </div>
      <div className="business-summary">
        {task && <button type="button" className="business-task" aria-label={`清除待办筛选，${taskLabel}`}
          onClick={() => replaceLedgerQuery({ task: '', today: '' })}>
          {taskLabel}<X size={14} aria-hidden />
        </button>}
        {safety ? <span className="business-count" aria-live="polite">{loading ? '正在加载…' : error ? '加载失败' : <>共 <b>{filtered.length}</b> 条检查记录，涉及 <b>{projectCount}</b> 个项目</>}</span>
          : <div role="group" aria-label="业务类别" className="business-categories">
            {['', ...BUSINESS_CATEGORIES].map(item => (
              <button type="button" key={item} aria-pressed={category === item} onClick={() => selectPeriod(year, item)}>
                {item || '全部'}<b>{loading || error ? '—' : item ? matches.filter(row => row.businessCategory === item).length : matches.length}</b>
              </button>
            ))}
          </div>}
        {!datesOpen && (from || to) && <button type="button" className="record-name" onClick={() => setDatesOpen(true)}>{from || '不限'} 至 {to || '不限'}</button>}
        <span className="business-tip">点击{safety ? '项目名称' : '案件编号'}查看详情</span>
      </div>
      {error ? <div className="business-empty" role="alert"><p>{error}</p><button className="btn-secondary" onClick={reload}>重新加载</button></div>
        : !loading && !visible.length ? <div className="business-empty" role="status">
          <p>{hasFilter ? '没有符合条件的记录' : `暂无${config.singular}`}</p>
          {hasFilter ? <button className="btn-secondary" onClick={clear}>清空筛选</button>
            : canWrite && <button className="record-name" onClick={() => setTarget('new')}>添加第一条{config.singular}</button>}
        </div>
        : <div className="business-scroll" ref={tableRef} tabIndex={0} role="region" aria-label={`${config.title}明细`} aria-busy={loading}>
          <AlignedTable columns={config.columns} className={`table-premium w-full record-table ${safety ? 'business-safety' : 'business-legal'}`}>
            <caption className="sr-only">{config.title}，金额单位为万元</caption>
            <thead><tr>{config.columns.map(label => <th key={label} scope="col">{label}{label.endsWith('金额') && '（万元）'}</th>)}</tr></thead>
            <tbody>{loading ? <TableRowSkeleton cols={config.columns.length} count={5} /> : visible.map((row, index) => {
              const name = safety ? row.projectName : row.caseNo
              return <tr key={row.id}>
                <td>{offset + index + 1}</td>
                <td><button type="button" className="record-name" onClick={() => setTarget(row)} title={name}><span>{name}</span></button></td>
                <td title={row.orgName || undefined}><span className="business-wrap">{row.orgName || '—'}</span></td>
                <td title={row.manager || undefined}><span className="business-wrap">{row.manager || '—'}</span></td>
                {!safety && <>
                  <td title={row.party || undefined}><span className="business-wrap">{row.party || '—'}</span></td>
                  <td>{row.businessCategory || '—'}</td>
                  <td>{row.caseType || '—'}</td>
                </>}
                <td className="business-money">{amountLabel(amounts[index], precision)}</td>
                <td className="business-date">{(safety ? row.inspectionDate : row.hearingDate) || '—'}</td>
                {safety ? REPORT_GROUPS.map(({ category, label }) => {
                  const reports = row.reports?.filter(report => report.category === category) || []
                  return <td key={category}>{reports.length ? <button type="button" className="business-files" aria-label={`查看 ${reports.length} 份${label}`} onClick={() => {
                    if (reports.length === 1) setAttachment({ source: `/api/${kind}/${row.id}/reports?report=${reports[0].id}&inline=1`, fileName: reports[0].fileName })
                    else setTarget(row)
                  }}><FileText size={15} aria-hidden />{reports.length} 份</button> : <span className="business-missing">未上传</span>}</td>
                }) : <td><span className="business-result" data-result={row.result}>{row.result || '—'}</span></td>}
              </tr>
            })}</tbody>
          </AlignedTable>
        </div>}
      {!error && !loading && visible.length > 0 && <div className="business-pagination">
        <span aria-live="polite">第 {offset + 1}–{offset + visible.length} 条，共 {filtered.length} 条</span>
        <div>
          <button type="button" className="btn-secondary" aria-label="上一页" disabled={current <= 1} onClick={() => goTo(current - 1)}><ChevronLeft size={16} aria-hidden /></button>
          <span>第 {current} / {pages} 页</span>
          <button type="button" className="btn-secondary" aria-label="下一页" disabled={current >= pages} onClick={() => goTo(current + 1)}><ChevronRight size={16} aria-hidden /></button>
        </div>
      </div>}
    </section>
    {target && <RecordModal key={target === 'new' ? 'new' : target.id} kind={kind} initial={target} canWrite={canWrite} onClose={() => setTarget(null)} onChanged={reload} />}
    {attachment && <AttachmentPreview {...attachment} onClose={() => setAttachment(null)} />}
  </div>
}

function RecordModal({ kind, initial, canWrite, onClose, onChanged }: { kind: BusinessKind; initial: BusinessRecord | 'new'; canWrite: boolean; onClose: () => void; onChanged: () => void }) {
  const config = CONFIG[kind]
  const [record, setRecord] = useState<BusinessRecord | null>(initial === 'new' ? null : initial)
  const [form, setForm] = useState<Record<string, string>>(() => Object.fromEntries(config.fields.map(field => [field.key, initial === 'new' ? '' : field.key === 'amount' ? yuanToWan(initial.amount) : String(initial[field.key as keyof BusinessRecord] ?? '')])))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [reportDelete, setReportDelete] = useState<number | null>(null)
  const [files, setFiles] = useState<{ category: ReportCategory; file: File }[]>([])
  const [fileKey, setFileKey] = useState(0)
  const [preview, setPreview] = useState<{ source: string; fileName: string } | null>(null)

  function normalizeAmount() {
    // Validate before scheduling an updater: React can run state updaters later,
    // outside a surrounding try/catch, so an invalid amount must never throw there.
    try {
      const normalized = wanToYuan(form.amount)
      setForm(previous => ({ ...previous, amount: yuanToWan(normalized) }))
      setError('')
    } catch (e) { setError((e as Error).message) }
  }

  async function upload(id: number) {
    // Remove each successful upload from the pending queue so a retry never duplicates it.
    for (const item of files) {
      const data = new FormData(); data.set('file', item.file); data.set('category', item.category)
      const response = await apiFetch(`/api/${kind}/${id}/reports`, { method: 'POST', body: data })
      const report = await response.json()
      setRecord(previous => previous ? { ...previous, reports: [...(previous.reports || []), report] } : previous)
      setFiles(previous => previous.filter(pending => pending !== item))
    }
    setFileKey(previous => previous + 1)
  }

  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (!canWrite || busy || confirmDelete) return
    setError('')
    try { wanToYuan(form.amount) } catch (e) { setError((e as Error).message); return }
    setBusy(true)
    try {
      const previous = record && Object.fromEntries(
        config.fields.map(field => [field.key, record[field.key as keyof BusinessRecord] ?? null])
      )
      const response = await apiFetch(`/api/${kind}${record ? `/${record.id}` : ''}`, {
        method: record ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, amount: wanToYuan(form.amount), previous: previous || undefined }),
      })
      const saved = await response.json() as BusinessRecord
      setRecord(saved)
      try { await upload(saved.id) } catch (e) {
        setError(`记录已保存，附件上传未完成：${(e as Error).message}。可再次保存以重试。`)
        onChanged(); return
      }
      onChanged(); toast('保存成功', 'success'); onClose()
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }

  async function remove() {
    if (!record || !canWrite || busy) return
    setBusy(true); setError('')
    try {
      await apiFetch(`/api/${kind}/${record.id}`, { method: 'DELETE' })
      onChanged(); toast('已删除', 'success'); onClose()
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }

  async function removeReport(id: number) {
    if (!record || !canWrite || busy) return
    setBusy(true); setError('')
    try {
      await apiFetch(`/api/${kind}/${record.id}/reports?report=${id}`, { method: 'DELETE' })
      setRecord({ ...record, reports: record.reports?.filter(report => report.id !== id) }); setReportDelete(null); onChanged()
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }

  return <><Modal title={`${record ? config.singular + '详情' : '新增' + config.singular}`} onClose={() => { if (!busy) onClose() }} size="lg">
    <form onSubmit={save} className="business-form p-6 space-y-5">
      <div className="record-form-grid">{config.fields.map(field => <label key={field.key} className={`record-field ${field.type === 'textarea' ? 'sm:col-span-2' : ''}`} htmlFor={`record-${field.key}`}>
        <span>{field.label}{field.type === 'money' ? '（万元）' : ''}{field.required && <span className="text-red-500"> *</span>}</span>
        {field.options ? <select id={`record-${field.key}`} className="input-refined" value={form[field.key]} disabled={!canWrite || busy} onChange={e => setForm({ ...form, [field.key]: e.target.value })}><option value="">请选择</option>{form[field.key] && !field.options.includes(form[field.key]) && <option value={form[field.key]}>{form[field.key]}（历史值）</option>}{field.options.map(option => <option key={option}>{option}</option>)}</select> : field.type === 'textarea' ? <textarea id={`record-${field.key}`} className="input-refined min-h-24 resize-y" value={form[field.key]} disabled={!canWrite || busy} maxLength={10000} onChange={e => setForm({ ...form, [field.key]: e.target.value })} />
          : <input id={`record-${field.key}`} className={`input-refined ${field.type === 'money' ? 'text-right tabular-nums' : ''}`} type={field.type === 'date' ? 'date' : 'text'} inputMode={field.type === 'money' ? 'decimal' : undefined} required={field.required} maxLength={field.type === 'money' ? 18 : 200} value={form[field.key]} disabled={!canWrite || busy} placeholder={field.type === 'money' ? '0.00' : undefined} onBlur={field.type === 'money' ? normalizeAmount : undefined} onChange={e => setForm({ ...form, [field.key]: e.target.value })} />}
      </label>)}</div>
      {kind === 'safety-inspections' && REPORT_GROUPS.map(({ category, label }) => {
        const reports = record?.reports?.filter(report => report.category === category) || []
        const pending = files.filter(item => item.category === category)
        return <section key={category} className="record-reports" aria-labelledby={`heading-${category}`}>
        <h3 id={`heading-${category}`} className="text-sm font-semibold mb-3">{label}</h3>
        {record && reports.length ? <ul className="space-y-3">{reports.map(report => <li key={report.id} className="record-report-row">
          <div className="min-w-0"><p className="text-sm break-all">{report.fileName}</p><p className="text-xs text-slate-500">{(report.fileSize / 1024).toFixed(1)} KB</p></div>
          <div className="flex items-center gap-3 shrink-0"><button type="button" className="record-name" onClick={() => setPreview({ source: `/api/${kind}/${record.id}/reports?report=${report.id}&inline=1`, fileName: report.fileName })}>查看</button><a className="record-name" href={`/api/${kind}/${record.id}/reports?report=${report.id}`} aria-label={`下载 ${report.fileName}`}><Download size={16} aria-hidden /></a>{canWrite && <button type="button" className="text-red-500" disabled={busy} onClick={() => setReportDelete(report.id)} aria-label={`删除 ${report.fileName}`}><Trash2 size={16} aria-hidden /></button>}</div>
          {reportDelete === report.id && <div className="record-inline-confirm"><span>删除此附件？</span><button type="button" disabled={busy} className="text-red-600" onClick={() => void removeReport(report.id)}>确认删除</button><button type="button" disabled={busy} onClick={() => setReportDelete(null)}>取消</button></div>}
        </li>)}</ul> : <p className="text-sm text-slate-400">尚未上传{label}</p>}
        {canWrite && <div className="mt-4"><label htmlFor={`files-${category}`} className="block text-xs text-slate-500 mb-2">添加{label} · 支持 PDF、图片、Word、Excel、TXT，每份不超过 20 MB</label><input key={fileKey} id={`files-${category}`} type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.xls,.xlsx,.txt" disabled={busy} className="input-refined text-xs" onChange={e => {
          const selected = Array.from(e.target.files || [])
          if (selected.some(file => file.size > 20 * 1024 * 1024 || !file.size)) { setError('请选择非空文件，每份不能超过 20 MB'); e.target.value = ''; setFiles(items => items.filter(item => item.category !== category)); return }
          setFiles(items => [...items.filter(item => item.category !== category), ...selected.map(file => ({ category, file }))]); setError('')
        }} />{pending.length > 0 && <p className="text-xs text-slate-500 mt-2">{pending.length} 份{label}将在保存时上传</p>}</div>}
      </section>})}
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      {confirmDelete && <div className="record-inline-confirm" role="alert"><span>确认删除“{form[config.name]}”？{kind === 'safety-inspections' ? '关联附件也会删除。' : ''}此操作无法撤销。</span><button type="button" className="btn-secondary text-red-600" disabled={busy} onClick={() => void remove()}>确认删除</button><button type="button" className="btn-ghost" disabled={busy} onClick={() => setConfirmDelete(false)}>取消</button></div>}
      <div className="record-form-actions">
        <div>{canWrite && record && !confirmDelete && <button type="button" className="btn-ghost text-red-600" disabled={busy} onClick={() => setConfirmDelete(true)}><Trash2 size={15} aria-hidden />删除{config.singular}</button>}</div>
        <div className="flex gap-2"><button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>{canWrite ? '取消' : '关闭'}</button>{canWrite && <button type="submit" className="btn-primary" disabled={busy || confirmDelete}>{busy && <Spinner size={14} />}{busy ? '正在处理…' : '保存'}</button>}</div>
      </div>
    </form>
  </Modal>
    {preview && <AttachmentPreview key={preview.source} {...preview} onClose={() => setPreview(null)} />}
  </>
}
