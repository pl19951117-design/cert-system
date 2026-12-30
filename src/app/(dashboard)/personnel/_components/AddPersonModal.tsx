'use client'

import { useId, useState } from 'react'
import { EmploymentField, useDuplicateCheck } from './IdentityFields'
import { Modal } from '@/components/Modal'
import { Spinner } from '@/components/Spinner'
import { personnelApi } from '@/lib/personnel/api'
import { CERT_FIELDS_ADD, PERSON_FIELDS, engineerOptions } from './form-config'

export type AddPersonModalProps = {
  onClose: () => void
  onSaved: () => void
  /** 初始预填（如从「转入转出登记」跳转带入姓名/建制） */
  initial?: Record<string, string>
  /** 已有的建制/负责人，用于自动补全 —— 选中已有值才能正确归入同一组 */
  options?: { orgs: string[]; managers: string[]; engineers?: string[] }
}

export function AddPersonModal({ onClose, onSaved, initial, options }: AddPersonModalProps) {
  const [form, setForm]   = useState<Record<string, string>>(() => initial ?? {})
  const duplicates = useDuplicateCheck()
  const [saving, setSaving] = useState(false)
  const [err, setErr]     = useState('')
  const baseId = useId()
  const errId  = `${baseId}-err`

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!form.name?.trim()) { setErr('姓名不能为空'); return }
    const { certType, certNo, issueDate, expiryDate, issuer, ...profile } = form
    if (!certType?.trim() && [certNo, issueDate, expiryDate, issuer].some(value => value?.trim())) {
      setErr('请填写首张证件的证件类别')
      return
    }
    setSaving(true)
    setErr('')
    try {
      if (!await duplicates.check({ idCard: form.idCard, certificates: [{ certNo }] })) return
      const firstCert = certType?.trim() ? { certType, certNo, issueDate, expiryDate, issuer } : undefined
      const res = await personnelApi.create(profile, firstCert)
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        setErr(body?.error || '添加失败，请重试')
        return
      }
      onSaved()
      onClose()
    } catch {
      setErr('添加失败，请检查连接后重试')
    } finally { setSaving(false) }
  }

  return (
    <Modal onClose={onClose} title="添加人员" size="lg">
      {duplicates.dialog}
      <form onSubmit={submit} className="p-6" noValidate>
        <div className="section-label !mb-3">
          <div className="section-label-bar" />
          <span className="section-label-text">基本信息</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-5">
          {PERSON_FIELDS.map(f => {
            const id = `${baseId}-${f.key}`
            const isName = f.key === 'name'
            // 建制/负责人给出已有值的自动补全：选已有值才会被归入同一组
            const listId = f.key === 'orgName' ? `${baseId}-orgs`
                         : f.key === 'manager' ? `${baseId}-mgrs`
                         : f.key === 'engineer' ? `${baseId}-engs` : undefined
            const listItems = f.key === 'orgName' ? options?.orgs
                            : f.key === 'manager' ? options?.managers
                            : f.key === 'engineer' ? engineerOptions(options?.engineers) : undefined
            return (
              <div key={f.key} className={f.col === 2 ? 'sm:col-span-2' : ''}>
                <label htmlFor={id} className="block text-xs font-semibold text-slate-600 mb-1">
                  {f.label}
                  {f.required && <span className="text-red-400 ml-0.5" aria-hidden="true">*</span>}
                  {f.required && <span className="sr-only">必填</span>}
                </label>
                <input
                  id={id}
                  value={form[f.key] || ''}
                  onChange={e => setForm(p => ({ ...p, [f.key]: e.target.value }))}
                  placeholder={f.placeholder || ''}
                  required={f.required}
                  aria-required={f.required || undefined}
                  aria-invalid={isName && !!err || undefined}
                  aria-describedby={isName && err ? errId : undefined}
                  list={listItems?.length ? listId : undefined}
                  className="input-refined"
                />
                {!!listItems?.length && (
                  <datalist id={listId}>
                    {listItems.map(v => <option key={v} value={v} />)}
                  </datalist>
                )}
              </div>
            )
          })}
          <EmploymentField value={form.employmentStatus} onChange={employmentStatus => setForm(p => ({ ...p, employmentStatus }))} />
        </div>
        <div className="section-label !mb-3">
          <div className="section-label-bar" />
          <span className="section-label-text">首张证件（可选，留空则跳过）</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4 p-4 bg-slate-50/80 rounded-xl border border-slate-100">
          {CERT_FIELDS_ADD.map(f => {
            const id = `${baseId}-${f.key}`
            return (
              <div key={f.key}>
                <label htmlFor={id} className="block text-xs font-semibold text-slate-600 mb-1">{f.label}</label>
                <input
                  id={id}
                  type={f.type || 'text'}
                  value={form[f.key] || ''}
                  onChange={e => setForm(p => ({ ...p, [f.key]: e.target.value }))}
                  className="input-refined !bg-white"
                />
              </div>
            )
          })}
        </div>
        {err && (
          <div
            id={errId}
            role="alert"
            className="text-xs text-red-500 bg-red-50 border border-red-100 rounded-lg px-3 py-2 mb-3"
          >
            {err}
          </div>
        )}
        <div className="flex gap-3">
          <button type="button" onClick={onClose} className="btn-secondary flex-1">取消</button>
          <button
            type="submit"
            disabled={saving}
            aria-busy={saving}
            className="btn-primary flex-1 disabled:opacity-60 flex items-center justify-center gap-2"
          >
            {saving && <Spinner size={14} label="提交中" />}
            {saving ? '添加中…' : '确认添加'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
