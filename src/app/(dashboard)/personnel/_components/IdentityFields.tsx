'use client'

import { useState } from 'react'
import { Modal } from '@/components/Modal'
import { apiFetch } from '@/lib/api'
import type { DuplicateCheck } from '@/lib/personnel/duplicates'
import { EMPLOYMENT_STATUSES } from '@/lib/personnel/types'

export function EmploymentField({ value, onChange }: { value?: string; onChange: (value: string) => void }) {
  return (
    <label className="block text-xs font-semibold text-slate-600">人员状态
      <select className="input-refined mt-1" value={value ?? '在职'} onChange={event => onChange(event.target.value)}>
        {EMPLOYMENT_STATUSES.map(s => <option key={s}>{s}</option>)}
      </select>
    </label>
  )
}

export function useDuplicateCheck() {
  const [prompt, setPrompt] = useState<{ warnings: string[]; resolve: (choice: boolean) => void } | null>(null)

  async function check(input: DuplicateCheck) {
    if (!input.idCard?.trim() && !input.certificates?.some(c => c.certNo?.trim())) return true
    const response = await apiFetch('/api/personnel/duplicates', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    })
    const { warnings } = await response.json() as { warnings: string[] }
    if (!warnings.length) return true
    return new Promise<boolean>(resolve => setPrompt({ warnings, resolve }))
  }

  function finish(choice: boolean) {
    prompt?.resolve(choice)
    setPrompt(null)
  }

  const dialog = prompt && (
    <Modal size="sm" title="同账套重复提醒" onClose={() => finish(false)}>
      <div className="p-5 text-sm space-y-4">
        <ul className="max-h-[35vh] overflow-y-auto space-y-1">
          {prompt.warnings.map(w => <li key={w} className="break-all">{w}</li>)}
        </ul>
        <p>请核对后再保存。继续保存会保留各条记录，不会合并人员或证件。</p>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={() => finish(false)}>返回核对</button>
          <button type="button" className="btn-primary" onClick={() => finish(true)}>继续保存</button>
        </div>
      </div>
    </Modal>
  )
  return { check, dialog }
}
