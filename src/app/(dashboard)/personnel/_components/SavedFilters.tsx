'use client'

import { useState } from 'react'
import { Bookmark } from 'lucide-react'
import { Modal } from '@/components/Modal'
import { toast } from '@/components/toast'
import { hasAnyFilter } from '@/lib/personnel/filter'
import { parseSavedFilters, type SavedFilter } from '@/lib/personnel/saved-filters'
import type { FilterState } from '@/lib/personnel/types'

type Props = { storageKey: string; filters: FilterState; apply: (filters: FilterState) => void }

export function SavedFilters({ storageKey, filters, apply }: Props) {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<SavedFilter[]>([])
  const [name, setName] = useState('')
  function show() {
    try {
      setItems(parseSavedFilters(localStorage.getItem(storageKey)))
      setName('')
      setOpen(true)
    } catch { toast('无法读取本机筛选条件', 'error') }
  }
  function store(next: SavedFilter[]) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      setItems(next)
      setName('')
    } catch { toast('无法保存筛选条件，请检查本机存储空间', 'error') }
  }

  return (
    <>
      <button type="button" className="ml-auto" onClick={show}><Bookmark size={15} aria-hidden />常用筛选</button>
      {open && <Modal size="md" title="常用筛选" onClose={() => setOpen(false)}>
        <div className="p-5 space-y-4 text-sm">
          <p className="text-slate-600">仅保存在本机，按当前用户和账套分别管理。</p>
          <form className="flex gap-2" onSubmit={e => {
            e.preventDefault()
            const key = name.trim()
            if (!key || !hasAnyFilter(filters)) return
            if (items.some(item => item.name === key)) return toast('名称已存在，请换一个名称', 'error')
            store([...items, { name: key, filters }])
          }}>
            <input className="input-refined min-w-0" aria-label="筛选名称" value={name} maxLength={40}
              placeholder={hasAnyFilter(filters) ? '为本次筛选命名' : '请先设置筛选条件'} disabled={!hasAnyFilter(filters)}
              onChange={e => setName(e.target.value)} />
            <button className="btn-primary shrink-0" disabled={!hasAnyFilter(filters) || !name.trim()}>保存当前筛选</button>
          </form>
          {!items.length && <p className="text-slate-500">尚未保存筛选。</p>}
          <ul className="divide-y divide-slate-100 max-h-[40vh] overflow-y-auto">
            {items.map(item => <li key={item.name} className="flex items-center gap-3 py-2">
              <span className="flex-1 break-all">{item.name}</span>
              <button className="btn-secondary" onClick={() => { apply(item.filters); setOpen(false) }}>应用</button>
              <button className="text-red-700 hover:underline" onClick={() => store(items.filter(i => i !== item))}>删除</button>
            </li>)}
          </ul>
        </div>
      </Modal>}
    </>
  )
}
