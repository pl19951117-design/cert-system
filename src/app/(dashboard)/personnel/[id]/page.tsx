'use client'

import { AttachmentPreview } from '@/components/attachment-preview'
import { Modal } from '@/components/Modal'
import { EmploymentField, useDuplicateCheck } from '../_components/IdentityFields'
import { DossierActivity, type Activity, type ActivityView } from '../_components/DossierActivity'
import type { Cert, Person as BasicPerson } from '@/lib/personnel/types'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { certExpiry, remainingText } from '@/lib/cert-status'
import { apiFetch, getJSON } from '@/lib/api'
import { toast } from '@/components/toast'

type Attachment = {
  id: number; certId: number | null; fileName: string | null; uploadTime: string
}
type Person = BasicPerson & Pick<Activity, 'exams' | 'educations'>
const statusLabel: Record<string, string> = {
  expired: '已过期', urgent: '紧急', warning: '预警', ok: '正常', none: '未填日期',
}

const PERSON_FIELDS: { key: Exclude<keyof BasicPerson, 'certificates'>; label: string; required?: boolean }[] = [
  { key: 'name', label: '姓名', required: true },
  { key: 'orgName', label: '归属建制' },
  { key: 'manager', label: '负责人' },
  { key: 'idCard', label: '身份证号' },
  { key: 'birthYear', label: '出生年份' },
  { key: 'education', label: '学历' },
  { key: 'engineer', label: '工程师' },
  { key: 'socialSecurity', label: '社保情况' },
  { key: 'sortOrder', label: '排序' },
]

const CERT_FIELDS = [
  { key: 'certType', label: '证件类别', required: true },
  { key: 'certNo', label: '证件编号' },
  { key: 'issueDate', label: '发证日期', type: 'date' },
  { key: 'expiryDate', label: '到期日期', type: 'date' },
  { key: 'issuer', label: '发证机构' },
]

export default function PersonDetailPage() {
  const params = useParams()
  const personId = params.id as string
  return <PersonDetail key={personId} personId={personId} />
}

function PersonDetail({ personId }: { personId: string }) {
  const router = useRouter()
  const duplicates = useDuplicateCheck()
  const query = useSearchParams()
  const [view, setView] = useState<ActivityView>(() => query.get('tab') === 'history' ? '变更时间线' : '证件')

  const [canWrite, setCanWrite] = useState(false)
  useEffect(() => {
    let active = true
    getJSON<{ role: string }>('/api/auth/me')
      .then(({ role }) => { if (active) setCanWrite(role === 'editor' || role === 'super_admin') })
      .catch(() => { /* 未确认权限时仅显示查阅、打印和下载操作 */ })
    return () => { active = false }
  }, [])

  const [person, setPerson] = useState<Person | null>(null)
  const [loading, setLoading] = useState(true)
  const [editingPerson, setEditingPerson] = useState(false)
  const [personForm, setPersonForm] = useState<Record<string, string>>({})
  const [personSaving, setPersonSaving] = useState(false)

  const [showAddCert, setShowAddCert] = useState(false)
  const [certForm, setCertForm] = useState<Record<string, string>>({})
  const [certSaving, setCertSaving] = useState(false)
  const [editingCert, setEditingCert] = useState<Cert | null>(null)
  const [editCertForm, setEditCertForm] = useState<Record<string, string>>({})
  const [confirmDelCert, setConfirmDelCert] = useState<number | null>(null)

  // 附件
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [uploadingCertId, setUploadingCertId] = useState<number | null | undefined>(undefined)
  const [confirmDelAtt, setConfirmDelAtt] = useState<number | null>(null)
  const uploadCertId = useRef<number | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // 附件预览（应用内，避免在桌面端被转到无登录态的外部浏览器）
  const [preview, setPreview] = useState<Attachment | null>(null)

  const [history, setHistory] = useState<Activity['history']>([])
  const [historyCertId, setHistoryCertId] = useState<number | null>(null)

  const loadHistory = useCallback(() =>
    getJSON<Activity['history']>(`/api/personnel/${personId}/history`)
      .then(setHistory)
      .catch(() => setHistory([])), [personId])

  const load = useCallback(() =>
    getJSON<Person>(`/api/personnel/${personId}`)
      .then(setPerson)
      .catch(() => setPerson(null))
      .finally(() => setLoading(false)), [personId])

  const loadAttachments = useCallback(() =>
    getJSON<Attachment[]>(`/api/personnel/${personId}/attachments`)
      .then(setAttachments)
      .catch(() => setAttachments([])), [personId])

  useEffect(() => { load(); loadAttachments(); loadHistory() }, [load, loadAttachments, loadHistory])

  function triggerUpload(certId: number | null) {
    uploadCertId.current = certId
    fileInputRef.current?.click()
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const certId = uploadCertId.current
    setUploadingCertId(certId)
    const fd = new FormData()
    fd.append('file', file)
    if (certId != null) fd.append('certId', String(certId))
    try {
      await apiFetch(`/api/personnel/${personId}/attachments`, { method: 'POST', body: fd })
      toast('附件已上传', 'success')
      loadAttachments()
    } catch { /* toast 已弹 */ }
    setUploadingCertId(undefined)
  }

  async function deleteAttachment(attId: number) {
    try {
      await apiFetch(`/api/personnel/${personId}/attachments/${attId}`, { method: 'DELETE' })
      toast('附件已删除', 'success')
      setConfirmDelAtt(null)
      loadAttachments()
    } catch { /* toast 已弹 */ }
  }

  function startEditPerson() {
    if (!person) return
    setPersonForm({
      name: person.name,
      employmentStatus: person.employmentStatus || '在职',
      orgName: person.orgName || '',
      manager: person.manager || '',
      idCard: person.idCard || '',
      birthYear: person.birthYear?.toString() || '',
      education: person.education || '',
      engineer: person.engineer || '',
      socialSecurity: person.socialSecurity || '',
      sortOrder: person.sortOrder?.toString() || '',
    })
    setEditingPerson(true)
  }

  async function savePerson(e: React.FormEvent) {
    e.preventDefault()
    setPersonSaving(true)
    try {
      if (!await duplicates.check({ personId: Number(personId), idCard: personForm.idCard })) return
      await apiFetch(`/api/personnel/${personId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(personForm),
      })
      toast('已保存', 'success')
      setEditingPerson(false)
      load()
    } catch { /* toast 已弹 */ }
    finally { setPersonSaving(false) }
  }

  async function addCert(e: React.FormEvent) {
    e.preventDefault()
    setCertSaving(true)
    try {
      if (!await duplicates.check({ personId: Number(personId), certificates: [{ certNo: certForm.certNo }] })) return
      await apiFetch(`/api/personnel/${personId}/certs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(certForm),
      })
      toast('证件已添加', 'success')
      setShowAddCert(false)
      setCertForm({})
      load(); loadHistory()
    } catch { /* toast 已弹 */ }
    finally { setCertSaving(false) }
  }

  async function saveEditCert(e: React.FormEvent) {
    e.preventDefault()
    if (!editingCert) return
    setCertSaving(true)
    try {
      if (!await duplicates.check({
        personId: Number(personId), certificates: [{ id: editingCert.id, certNo: editCertForm.certNo }],
      })) return
      await apiFetch(`/api/personnel/${personId}/certs/${editingCert.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editCertForm),
      })
      toast('已保存', 'success')
      setEditingCert(null)
      load(); loadHistory()
    } catch { /* toast 已弹 */ }
    finally { setCertSaving(false) }
  }

  async function deleteCert(certId: number) {
    try {
      await apiFetch(`/api/personnel/${personId}/certs/${certId}`, { method: 'DELETE' })
      toast('证件已删除', 'success')
      setConfirmDelCert(null)
      load(); loadHistory()
    } catch { /* toast 已弹 */ }
  }

  if (loading) return <div className="text-sm text-slate-500 py-12 text-center">加载中…</div>
  if (!person) return <div className="text-sm text-red-400 py-12 text-center">人员不存在</div>

  function renderAttachments(certId: number | null) {
    const files = attachments.filter(a => a.certId === certId)
    return (
      <div className={certId === null ? 'p-5' : 'mt-3 pt-3 border-t border-slate-100'}>
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-semibold text-slate-600">
            {certId === null ? '个人附件' : '证件附件'}（{files.length}）
          </span>
          {canWrite && <button onClick={() => triggerUpload(certId)} disabled={uploadingCertId !== undefined}
            className="text-sm text-navy-700 hover:underline font-medium disabled:opacity-50">
            {uploadingCertId === certId ? '上传中…' : '+ 上传附件'}
          </button>}
        </div>
        {!files.length && <p className="text-xs text-slate-500">暂无附件</p>}
        {files.map(a => (
          <div key={a.id} className="flex items-center gap-3 text-xs bg-slate-50 rounded px-2 py-2 my-1">
            <button className="flex-1 min-w-0 text-left truncate text-navy-700 hover:underline"
              title={a.fileName || ''} onClick={() => setPreview(a)}>
              {a.fileName || `附件 ${a.id}`}
            </button>
            <button onClick={() => setPreview(a)} className="shrink-0 text-navy-700 hover:underline">预览</button>
            <a href={`/api/personnel/${personId}/attachments/${a.id}`} download={a.fileName || undefined}
              className="shrink-0 text-navy-700 hover:underline">下载</a>
            {canWrite && (confirmDelAtt === a.id ? (
              <>
                <button onClick={() => deleteAttachment(a.id)} className="text-red-700 font-semibold shrink-0">确认</button>
                <button onClick={() => setConfirmDelAtt(null)} className="text-slate-600 shrink-0">取消</button>
              </>
            ) : <button onClick={() => setConfirmDelAtt(a.id)} className="text-red-700 hover:underline shrink-0">删除</button>)}
          </div>
        ))}
      </div>
    )
  }

  const tabs: Record<ActivityView, number> = {
    证件: person.certificates.length,
    个人附件: attachments.filter(a => a.certId === null).length,
    考试: person.exams.length,
    继续教育: person.educations.length,
    变更时间线: history.length,
  }

  return (
    <div data-person-dossier={person.id}>
      {canWrite && <input ref={fileInputRef} type="file" onChange={handleFileChange} className="hidden" />}
      {/* 返回 + 页头 */}
      <div className="flex items-center gap-3 mb-6">
        <button aria-label="返回人员证件管理" onClick={() => router.push('/personnel')} className="text-slate-500 hover:text-slate-600 transition-colors">
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <div className="page-header !border-b-0 !pb-0 !mb-0 flex-1 min-w-0">
          <div className="page-header-bar" />
          <div className="min-w-0 break-all">
            <h1 className="!whitespace-normal">{person.name}</h1>
            <p className="text-xs text-slate-500 mt-0.5">{person.employmentStatus ?? '在职'} · {person.orgName || '未分配建制'} · {person.certificates.length} 本证件</p>
          </div>
        </div>
        <button onClick={() => router.push(`/personnel/${personId}/print`)}
          className="btn-secondary self-center !py-2 !px-4 !text-sm">打印档案</button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-[minmax(230px,32%)_minmax(0,1fr)] gap-4">
        {/* 左：人员信息 */}
        <div className="min-w-0">
          <div className="card-elevated overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100 bg-slate-50/60">
              <span className="text-sm font-semibold text-slate-800">人员信息</span>
              {canWrite && !editingPerson && (
                <button onClick={startEditPerson} className="text-xs text-navy-600 hover:text-navy-800 font-medium">编辑</button>
              )}
            </div>
            {canWrite && editingPerson ? (
              <form onSubmit={savePerson} className="p-5 space-y-3">
                {PERSON_FIELDS.map(f => (
                  <div key={f.key}>
                    <label htmlFor={`profile-${f.key}`} className="block text-xs font-semibold text-slate-500 mb-1">{f.label}</label>
                    <input id={`profile-${f.key}`} required={f.required}
                      value={personForm[f.key] || ''}
                      onChange={e => setPersonForm(prev => ({ ...prev, [f.key]: e.target.value }))}
                      className="input-refined !py-1.5"
                    />
                  </div>
                ))}
                <EmploymentField value={personForm.employmentStatus}
                  onChange={employmentStatus => setPersonForm(prev => ({ ...prev, employmentStatus }))} />
                <div className="flex gap-2 pt-1">
                  <button type="button" onClick={() => setEditingPerson(false)} className="btn-secondary flex-1 !py-1.5">取消</button>
                  <button type="submit" disabled={personSaving} className="btn-primary flex-1 !py-1.5">
                    {personSaving ? '保存中…' : '保存'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="p-5 space-y-3">
                {PERSON_FIELDS.map(f => (
                  <div key={f.key} className="grid grid-cols-[88px_minmax(0,1fr)] items-start gap-3">
                    <span className="text-xs text-slate-500 flex-shrink-0 w-16">{f.label}</span>
                    <span className="text-xs text-slate-700 text-left break-all">
                      {person[f.key] ?? '—'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <section className="min-w-0" aria-label="个人档案">
          <div className="card-elevated overflow-hidden">
            <div className="flex gap-1 flex-wrap p-2 border-b border-slate-200" role="group" aria-label="档案内容">
              {(Object.keys(tabs) as ActivityView[]).map(tab => <button key={tab} type="button" data-dossier-tab={tab}
                aria-pressed={view === tab} onClick={() => setView(tab)}
                className="px-2 h-9 text-[13px] rounded text-slate-600 hover:bg-slate-100 aria-pressed:font-semibold aria-pressed:bg-[var(--brand-tint)] aria-pressed:text-[var(--brand-ink)]">
                {tab} <span className="tabular-nums">{tabs[tab]}</span>
              </button>)}
            </div>
            {view === '个人附件' ? renderAttachments(null)
              : view !== '证件' ? <DossierActivity view={view} exams={person.exams} educations={person.educations} history={history} />
              : <>
                <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100 bg-slate-50/60">
                  <span className="text-sm font-semibold text-slate-800">证件列表</span>
                  {canWrite && <button
                    onClick={() => { setShowAddCert(true); setCertForm({}) }}
                    className="text-xs text-navy-600 hover:text-navy-800 font-medium"
                  >
                    + 添加证件
                  </button>}
                </div>

                {person.certificates.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500">{canWrite ? '暂无证件，点击右上角添加' : '暂无证件'}</div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {person.certificates.map(c => {
                      const { status: st, days } = certExpiry(c.expiryDate)
                      return (
                        <div key={c.id} className="px-5 py-4">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="flex-1 basis-72 min-w-0 break-all">
                              <div className="flex items-center gap-2 mb-1.5">
                                <span className="font-medium text-sm text-slate-800">{c.certType || '未知类别'}</span>
                                <span className={`badge ${st === 'expired' ? 'badge-red' : st === 'urgent' ? 'badge-orange' : st === 'warning' ? 'badge-amber' : st === 'ok' ? 'badge-green' : 'badge-slate'}`} style={{ fontSize: '12px' }}>
                                  {statusLabel[st]}
                                </span>
                              </div>
                              <div className="grid grid-cols-2 gap-x-4 gap-y-0.5">
                                <span className="text-xs text-slate-500">编号：<span className="text-slate-600 tabular-nums">{c.certNo || '—'}</span></span>
                                <span className="text-xs text-slate-500">发证：<span className="text-slate-600">{c.issueDate || '—'}</span></span>
                                <span className="text-xs text-slate-500">到期：<span className={`font-medium ${st === 'expired' ? 'text-red-500' : st === 'urgent' ? 'text-orange-500' : 'text-slate-600'}`}>{c.expiryDate || '—'}</span></span>
                                <span className="text-xs text-slate-600">{remainingText(days)}</span>
                                {c.issuer && <span className="text-xs text-slate-500 col-span-2">机构：<span className="text-slate-600">{c.issuer}</span></span>}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 flex-shrink-0">
                              <button onClick={() => setHistoryCertId(c.id)} className="text-xs text-slate-500 hover:text-blue-500">历史</button>
                              {canWrite && <button
                                onClick={() => { setEditingCert(c); setEditCertForm({ certType: c.certType || '', certNo: c.certNo || '', issueDate: c.issueDate || '', expiryDate: c.expiryDate || '', issuer: c.issuer || '' }) }}
                                className="text-xs text-slate-500 hover:text-navy-700"
                              >编辑</button>}
                              {canWrite && (confirmDelCert === c.id ? (
                                <>
                                  <button onClick={() => deleteCert(c.id)} className="text-xs text-red-500 font-semibold">确认</button>
                                  <button onClick={() => setConfirmDelCert(null)} className="text-xs text-slate-500">取消</button>
                                </>
                              ) : (
                                <button onClick={() => setConfirmDelCert(c.id)} className="text-xs text-slate-500 hover:text-red-500">删除</button>
                              ))}
                            </div>
                          </div>

                          {renderAttachments(c.id)}
                        </div>
                      )
                    })}
                  </div>
                )}
            </>}
          </div>
        </section>
      </div>

      {canWrite && (showAddCert || editingCert) && (
        <Modal size="sm" title={editingCert ? '编辑证件' : '添加证件'} onClose={() => {
          if (!certSaving) {
            setShowAddCert(false)
            setEditingCert(null)
          }
        }}>
          <form onSubmit={editingCert ? saveEditCert : addCert} className="space-y-3 p-5">
            {CERT_FIELDS.map(f => (
              <div key={f.key}>
                <label htmlFor={`cert-${f.key}`} className="block text-xs font-semibold text-slate-600 mb-1">
                  {f.label}{f.required && <span className="text-red-600 ml-0.5">*</span>}
                </label>
                <input id={`cert-${f.key}`} required={f.required} type={f.type || 'text'}
                  value={(editingCert ? editCertForm : certForm)[f.key] || ''}
                  onChange={e => (editingCert ? setEditCertForm : setCertForm)(prev => ({ ...prev, [f.key]: e.target.value }))}
                  className="input-refined" />
              </div>
            ))}
            <div className="flex gap-3 pt-2">
              <button type="button" disabled={certSaving} onClick={() => { setShowAddCert(false); setEditingCert(null) }}
                className="btn-secondary flex-1">取消</button>
              <button type="submit" disabled={certSaving} className="btn-primary flex-1">
                {certSaving ? '保存中…' : editingCert ? '保存修改' : '确认添加'}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {preview && <AttachmentPreview key={preview.id} source={`/api/personnel/${personId}/attachments/${preview.id}?inline=1`}
        fileName={preview.fileName || `附件 ${preview.id}`} onClose={() => setPreview(null)} />}
      {historyCertId !== null && (
        <Modal size="md" title="证件变更历史" onClose={() => setHistoryCertId(null)}>
          <DossierActivity view="变更时间线" exams={[]} educations={[]} history={history.filter(h => h.certId === historyCertId)} />
        </Modal>
      )}
      {duplicates.dialog}
    </div>
  )
}
