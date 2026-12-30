'use client'

import { useAccess } from '@/components/access-provider'

import { LedgerExcel } from '@/components/ledger-excel'
import { AlignedTable } from '@/components/aligned-table'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { apiFetch, getJSON } from '@/lib/api'
import { toast } from '@/components/toast'
import { replaceLedgerQuery } from '@/lib/ledger-filters'
import { EXAM_STATUS, canAdmit } from '@/lib/exam-stats'
import { AdmitModal } from './_components/AdmitModal'
import { ExamResults, ExamRates, ExamTimeline } from './_components/ExamTools'
import type { ExamSnapshot as Exam } from '@/server/exams/schemas'
import { matchExamPeople, candidateCard } from '@/lib/exam-workflow'
import { Modal } from '@/components/Modal'
import './exams.css'

type CertLite = { id: number; certType: string | null; certNo: string | null; issueDate: string | null; expiryDate: string | null; issuer: string | null }
type PersonLite = { id: number; name: string; idCard: string | null; orgName: string | null; manager: string | null; certificates: CertLite[] }

const EMPTY_CERT = { certType: '', certNo: '', issueDate: '', expiryDate: '', issuer: '' }
const STATUS_OPTIONS: string[] = Object.values(EXAM_STATUS)
/** 筛选里额外的「待准入」：考试通过但还没进人员库 */
const PENDING_ADMIT = '待准入'
const STATUS_BADGE: Record<string, string> = {
  '待考': 'badge-slate', '已通过': 'badge-green', '未通过': 'badge-red', '已取证': 'badge-navy',
}

const FIELDS = [
  { key: 'orgName', label: '归属建制' },
  { key: 'manager', label: '负责人' },
  { key: 'name', label: '姓名', required: true },
  { key: 'idCard', label: '身份证号' },
  { key: 'certType', label: '证件类别' },
  { key: 'regDate', label: '报名日期', type: 'date' },
  { key: 'certNo', label: '证件编号' },
  { key: 'issueDate', label: '发证日期', type: 'date' },
  { key: 'expiryDate', label: '到期日期', type: 'date' },
  { key: 'issuer', label: '发证机构' },
]

function FormModal({ editing = false, title, f, setF, onSubmit, onClose, saving, people, linkedStatus }: {
  title: string
  editing?: boolean
  f: Record<string, string>
  setF: React.Dispatch<React.SetStateAction<Record<string, string>>>
  onSubmit: (e: React.FormEvent) => void
  onClose: () => void
  saving: boolean
  people: PersonLite[]
  linkedStatus?: string
}) {
  const { can, policy } = useAccess()
  const linkable = can('personnel') && !policy.maskId
  const issued = linkedStatus !== undefined
  const selectedPerson = people.find(p => String(p.id) === f.personId)
  const certs = selectedPerson?.certificates || []
  const { matches, strong } = useMemo(() => matchExamPeople(
    { name: f.name, idCard: f.idCard }, people,
  ), [f.name, f.idCard, people])
  function selectPerson(id: string) {
    const per = people.find(p => String(p.id) === id)
    setF(prev => ({
      ...prev, personId: id, certId: '',
      // 切换人员或解除续证关联时，原持证人的证件编号和有效期不能带给下一人。
      ...(prev.certId || (prev.personId && id) ? EMPTY_CERT : {}),
      ...(per ? {
        name: per.name,
        idCard: per.idCard || (!prev.personId && per.name === prev.name ? prev.idCard : '') || '',
        orgName: per.orgName || '', manager: per.manager || '',
      } : {}),
    }))
  }
  return (
    <Modal title={title} size="md" onClose={() => { if (!saving) onClose() }}>
        <form onSubmit={onSubmit} className="grid grid-cols-2 gap-3 p-5">
          {linkable && <div className="col-span-2 grid grid-cols-2 gap-3 p-3 bg-navy-50/60 border border-navy-100 rounded-xl">
            <div>
              <label htmlFor="exam-person" className="block text-xs font-semibold text-slate-600 mb-1">关联人员</label>
              <select id="exam-person" disabled={issued} value={f.personId || ''} onChange={e => selectPerson(e.target.value)} className="input-refined">
                <option value="">（不关联，仅记录）</option>
                {people.map(p => <option key={p.id} value={p.id}>{p.name} · {p.orgName || '未填建制'} · {candidateCard(p.idCard)}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="exam-target" className="block text-xs font-semibold text-slate-600 mb-1">续证目标证件（可选）</label>
              <select id="exam-target" value={f.certId || ''} disabled={issued || !f.personId} onChange={e => {
                const cid = e.target.value
                const c = certs.find(x => String(x.id) === cid)
                setF(prev => ({ ...prev, certId: cid, ...(c ? { certType: c.certType || '', certNo: c.certNo || '', issueDate: c.issueDate || '', expiryDate: c.expiryDate || '', issuer: c.issuer || '' } : EMPTY_CERT) }))
              }} className="input-refined disabled:opacity-50">
                <option value="">（新证 / 不指定）</option>
                {certs.map(c => <option key={c.id} value={c.id}>{c.certType || '证件'} {c.certNo || ''} · 到期{c.expiryDate || '—'}</option>)}
              </select>
            </div>
            {!issued && !selectedPerson && matches.length > 0 && (
              <div className="col-span-2 exam-matches">
                <p>{strong ? '身份证号匹配' : '同名候选'} · 请先核对，再选择关联人员</p>
                {matches.map(person => <button key={person.id} type="button" onClick={() => selectPerson(String(person.id))}>
                  <span>{person.name} · {person.orgName || '未填建制'} · {candidateCard(person.idCard)}</span>
                  <strong>选择此人</strong>
                </button>)}
              </div>
            )}
            {issued && <p className="col-span-2 text-xs text-slate-600">证件已生成，人员及证件资料请在人员库维护。</p>}
            {!issued && f.personId && (
              <div className="col-span-2 text-[11px] text-slate-500">
                状态设为「已取证」保存时，将自动{f.certId ? '更新所选证件（续证，记入证件历史）' : '为该人员生成新证件'}。
              </div>
            )}
          </div>}
          {FIELDS.map(field => (
            <div key={field.key}>
              <label htmlFor={`exam-${field.key}`} className="block text-xs font-semibold text-slate-600 mb-1">
                {field.label}{field.required && <span className="text-red-400 ml-0.5">*</span>}
              </label>
              <input id={`exam-${field.key}`} type={field.type || 'text'} required={field.required}
                disabled={issued && !['regDate', 'manager', 'orgName'].includes(field.key)}
                readOnly={(field.key === 'idCard' && policy.maskId && editing) || !!selectedPerson && (field.key === 'name' || (field.key === 'idCard' && !!selectedPerson.idCard))}
                value={f[field.key] || ''}
                onChange={e => setF(p => ({ ...p, [field.key]: e.target.value }))}
                className="input-refined" />
            </div>
          ))}
          <div className="col-span-2">
            <label htmlFor="exam-status" className="block text-xs font-semibold text-slate-600 mb-1">考试状态</label>
            <select id="exam-status" disabled={issued && linkedStatus !== EXAM_STATUS.PASSED} value={f.isPassed || '待考'} onChange={e => setF(p => ({ ...p, isPassed: e.target.value }))}
              className="input-refined">
              {STATUS_OPTIONS.map(s => <option key={s} value={s} disabled={(issued && s !== linkedStatus && s !== EXAM_STATUS.CERTIFIED) ||
                (!issued && s === EXAM_STATUS.CERTIFIED && !!f.personId && !can('personnel', f.certId ? 'edit' : 'create'))}>{s}</option>)}
            </select>
          </div>
          <div className="col-span-2 flex gap-3 pt-2">
            <button type="button" onClick={onClose} disabled={saving} className="btn-secondary flex-1">取消</button>
            <button type="submit" disabled={saving} className="btn-primary flex-1">
              {saving ? '保存中…' : '确认'}
            </button>
          </div>
        </form>
    </Modal>
  )
}

export default function ExamsPage() {
  const [exams, setExams] = useState<Exam[]>([])
  const [loading, setLoading] = useState(true)
  const { can, policy } = useAccess()
  const canEdit = can('exams', 'edit')
  const canAdd = can('exams', 'create')
  const canDelete = can('exams', 'delete')
  const canLink = can('personnel') && !policy.maskId
  const [showAdd, setShowAdd] = useState(false)
  const [form, setForm] = useState<Record<string, string>>({ isPassed: '待考' })
  const [saving, setSaving] = useState(false)
  const [editingExam, setEditingExam] = useState<Exam | null>(null)
  const [editForm, setEditForm] = useState<Record<string, string>>({})
  const [confirmDel, setConfirmDel] = useState<number | null>(null)
  const requested = useSearchParams().get('filter')
  const statusFilter = requested && (requested === PENDING_ADMIT || STATUS_OPTIONS.includes(requested)) ? requested : ''
  const [people, setPeople] = useState<PersonLite[]>([])
  const [admitting, setAdmitting] = useState<Exam | null>(null)
  const [tool, setTool] = useState<'results' | 'rates' | Exam | null>(null)
  const latest = useRef(0)
  const [failed, setFailed] = useState(false)
  const latestPeople = useRef(0)

  function setStatusFilter(filter: string) {
    setConfirmDel(null)
    replaceLedgerQuery({ filter })
  }

  function load() {
    const id = ++latest.current
    return getJSON<Exam[]>('/api/exams')
      .then(data => { if (id === latest.current) { setExams(data); setFailed(false) } })
      .catch(() => { if (id === latest.current) setFailed(true) })
      .finally(() => { if (id === latest.current) setLoading(false) })
  }

  const loadPeople = useCallback(() => {
    if (!canLink) return
    const version = ++latestPeople.current
    return getJSON<PersonLite[]>('/api/personnel')
      .then(data => { if (version === latestPeople.current) setPeople(data) })
      .catch(() => { if (version === latestPeople.current) setPeople([]) })
  }, [canLink])

  useEffect(() => { load() }, [])
  useEffect(() => { if (canAdd || canEdit) loadPeople() }, [canAdd, canEdit, loadPeople])

  const pendingAdmissions = exams.filter(canAdmit)
  const pendingAdmitCount = pendingAdmissions.length
  const filtered = statusFilter === PENDING_ADMIT ? pendingAdmissions
    : statusFilter ? exams.filter(e => e.isPassed === statusFilter) : exams

  function renewalTarget(fields: Record<string, string>) {
    if (!fields.certId || fields.isPassed !== EXAM_STATUS.CERTIFIED) return
    return people.find(person => person.id === Number(fields.personId))
      ?.certificates.find(cert => cert.id === Number(fields.certId))
  }

  async function addExam(e: React.FormEvent) {
    e.preventDefault()
    if (saving) return
    setSaving(true)
    try {
      await apiFetch('/api/exams', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, expectedTarget: renewalTarget(form) }) })
      toast('报名已添加', 'success')
      setShowAdd(false); setForm({ isPassed: '待考' }); load(); loadPeople()
    } catch { /* toast 已弹 */ }
    setSaving(false)
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault()
    if (!editingExam || saving) return
    setSaving(true)
    try {
      await apiFetch(`/api/exams/${editingExam.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...editForm, expected: editingExam, expectedTarget: renewalTarget(editForm) }) })
      toast('已保存', 'success')
      setEditingExam(null); load(); loadPeople()
    } catch { /* toast 已弹 */ }
    setSaving(false)
  }

  async function deleteExam(exam: Exam) {
    try {
      await apiFetch(`/api/exams/${exam.id}`, {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expected: exam }),
      })
      toast('已删除', 'success')
      setConfirmDel(null); load()
    } catch { /* toast 已弹 */ }
  }

  function startEdit(exam: Exam) {
    setEditingExam(exam)
    setEditForm({
      personId: exam.personId ? String(exam.personId) : '', certId: exam.certId ? String(exam.certId) : '',
      orgName: exam.orgName || '', manager: exam.manager || '', name: exam.name || '',
      idCard: exam.idCard || '',
      certType: exam.certType || '', regDate: exam.regDate || '', isPassed: exam.isPassed,
      certNo: exam.certNo || '', issueDate: exam.issueDate || '',
      expiryDate: exam.expiryDate || '', issuer: exam.issuer || '',
    })
  }

  return (
    <div>
      <div className="page-header exam-header">
        <div className="page-header-bar" />
        <div className="flex-1">
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">考试报名</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            共 {exams.length} 条记录
            {statusFilter ? <> · {statusFilter} {filtered.length} 条</> :
              pendingAdmitCount > 0 && <> · <span className="text-navy-700 font-semibold">{pendingAdmitCount} 人次通过待准入</span></>}
          </p>
        </div>
        <button type="button" className="btn-secondary" data-exam-stats disabled={loading || failed} onClick={() => setTool('rates')}>通过率统计</button>
        {canEdit && <button type="button" className="btn-secondary" data-exam-results
          disabled={loading || failed || !exams.some(e => e.isPassed === EXAM_STATUS.PENDING && !e.certLinked)}
          onClick={() => setTool('results')}>批量录入成绩</button>}
        <LedgerExcel kind="exams" rows={filtered} canWrite={canAdd} onChanged={() => void load()} />
        {canAdd && <button onClick={() => { setShowAdd(true); setForm({ isPassed: '待考' }) }}
          className="btn-primary self-center !py-2 !px-4 !text-sm">
          + 添加报名
        </button>}
      </div>

      <div className="filter-bar flex flex-wrap items-center gap-3" role="group" aria-label="报名状态">
        <div className="flex flex-wrap gap-1 bg-slate-100 p-1 rounded-lg">
          <button aria-pressed={!statusFilter} onClick={() => setStatusFilter('')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-all ${!statusFilter ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>全部</button>
          {STATUS_OPTIONS.map(s => (
            <button key={s} aria-pressed={statusFilter === s} onClick={() => setStatusFilter(s === statusFilter ? '' : s)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-all ${statusFilter === s ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>{s}</button>
          ))}
        </div>
        <button onClick={() => setStatusFilter(statusFilter === PENDING_ADMIT ? '' : PENDING_ADMIT)}
          aria-pressed={statusFilter === PENDING_ADMIT}
          className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all inline-flex items-center gap-1.5 ${statusFilter === PENDING_ADMIT ? 'bg-navy-700 text-white border-navy-700' : 'bg-white text-navy-700 border-navy-200 hover:bg-navy-50'}`}>
          {PENDING_ADMIT}
          <span className={`min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold flex items-center justify-center tabular-nums ${statusFilter === PENDING_ADMIT ? 'bg-white/20' : 'bg-navy-100'}`}>{pendingAdmitCount}</span>
        </button>
        <span className="ml-auto text-[11px] text-slate-400 hidden md:inline">点击状态查看办理进度</span>
      </div>

      {failed ? (
        <div role="alert" className="exam-tools">
          报名名单未能更新，请重试。<button className="btn-secondary" onClick={load}>重新加载</button>
        </div>
      ) : loading ? (
        <div className="text-sm text-slate-400 py-12 text-center">加载中…</div>
      ) : filtered.length === 0 ? (
        <div className="card-elevated p-12 text-center">
          <div className="text-sm font-semibold text-slate-600">
            {statusFilter ? `暂无“${statusFilter}”的报名记录` : '暂无报名记录'}
          </div>
        </div>
      ) : (
        <div className="card-elevated overflow-hidden">
          <div className="overflow-x-auto">
          <AlignedTable columns={['建制','负责人','姓名','证件类别','报名日期','状态','证件编号','到期日期','人员库','证件','操作']} className="w-full table-premium table-compact">
            <thead>
              <tr>
                {['建制','负责人','姓名','证件类别','报名日期','状态','证件编号','到期日期','人员库','证件','操作'].map(h => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map(exam => (
                <tr key={exam.id}>
                  <td>{exam.orgName || '—'}</td>
                  <td>{exam.manager || '—'}</td>
                  <td className="font-medium text-slate-800">{exam.name || '—'}</td>
                  <td>{exam.certType || '—'}</td>
                  <td className="text-xs">{exam.regDate || '—'}</td>
                  <td>
                    <button type="button" onClick={() => setTool(exam)} data-exam-progress title="查看办理进度"
                      aria-label={`${exam.name} · ${exam.isPassed}，查看办理进度`}
                      className={`badge ${STATUS_BADGE[exam.isPassed] ?? 'badge-slate'}`}>{exam.isPassed}</button>
                  </td>
                  <td className="text-xs text-slate-500">{exam.certNo || '—'}</td>
                  <td className="text-xs">{exam.expiryDate || '—'}</td>
                  <td>
                    {exam.personId && !can('personnel') ? '已关联' : exam.personId ? (
                      <Link href={`/personnel?open=${exam.personId}`} className="text-xs text-emerald-600 hover:text-emerald-700 font-medium" title="在人员库中查看此人">
                        ✓ 已在库
                      </Link>
                    ) : exam.certLinked ? (
                      <span className="text-xs text-slate-500">关联人员已删除</span>
                    ) : canEdit && canLink && can('personnel', 'create') && canAdmit(exam) ? (
                      <button onClick={() => setAdmitting(exam)}
                        className="px-2.5 py-1 rounded-md bg-navy-700 hover:bg-navy-800 text-white text-xs font-semibold transition-colors">
                        准入人员库
                      </button>
                    ) : <span className="text-xs text-slate-300">—</span>}
                  </td>
                  <td>
                    {exam.certLinked
                      ? <span className="badge badge-green">已生成</span>
                      : exam.personId ? <span className="badge badge-slate">{exam.isPassed === EXAM_STATUS.CERTIFIED ? '待入库' : exam.isPassed === EXAM_STATUS.PASSED ? '待取证' : '未生成'}</span> : <span className="text-xs text-slate-300">—</span>}
                  </td>
                  <td>
                    {(canEdit || canDelete) && <div className="flex items-center gap-3">
                      {canEdit && <button onClick={() => startEdit(exam)} className="text-xs text-navy-600 hover:text-navy-800 font-medium">编辑</button>}
                      {canDelete && (confirmDel === exam.id ? (
                        <><button onClick={() => deleteExam(exam)} className="text-xs text-red-500 font-semibold">确认</button>
                        <button onClick={() => setConfirmDel(null)} className="text-xs text-slate-400">取消</button></>
                      ) : (
                        <button onClick={() => setConfirmDel(exam.id)} className="text-xs text-slate-400 hover:text-red-500">删除</button>
                      ))}
                    </div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </AlignedTable>
          </div>
        </div>
      )}

      {tool === 'rates' && <ExamRates exams={exams} onClose={() => setTool(null)} />}
      {canEdit && tool === 'results' && <ExamResults exams={exams} onClose={() => setTool(null)} onSaved={() => void load()} />}
      {tool && typeof tool === 'object' && <ExamTimeline exam={tool} onClose={() => setTool(null)} />}
      {showAdd && <FormModal title="添加报名记录" f={form} setF={setForm} onSubmit={addExam} onClose={() => setShowAdd(false)} saving={saving} people={people} />}
      {admitting && (
        <AdmitModal
          exam={admitting}
          people={people}
          onClose={() => setAdmitting(null)}
          onDone={() => { load(); loadPeople() }}
        />
      )}
      {editingExam && <FormModal editing title="编辑报名记录" linkedStatus={editingExam.certLinked ? editingExam.isPassed : undefined} f={editForm} setF={setEditForm} onSubmit={saveEdit} onClose={() => setEditingExam(null)} saving={saving} people={people} />}
    </div>
  )
}
