'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { apiFetch, getJSON } from '@/lib/api'
import { AttachmentPreview } from '@/components/attachment-preview'
import { Modal } from '@/components/Modal'
import { toast } from '@/components/toast'

type SharedFile = { id: number; name: string; uploader: string; createdAt: string; size: number; mine: boolean }
type Edit = { file: SharedFile; action: 'rename' | 'delete' }

export default function SharedFilesPage() {
  const [rows, setRows] = useState<SharedFile[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<SharedFile | null>(null)
  const [edit, setEdit] = useState<Edit | null>(null)
  const [name, setName] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const replace = useRef<number | null>(null)
  const load = useCallback(async () => {
    setLoading(true)
    try { setRows(await getJSON<SharedFile[]>('/api/shared-files')); setFailed(false) }
    catch { setFailed(true) }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  async function save(url: string, init: RequestInit) {
    setBusy(true)
    try { await apiFetch(url, init); setEdit(null); await load(); toast('操作成功', 'success') }
    catch { /* apiFetch displays the server message */ }
    finally { setBusy(false) }
  }

  function choose(id: number | null) {
    replace.current = id
    picker.current?.click()
  }

  return <div className="space-y-6">
    <header className="page-header"><div><h1>文件共享</h1><p>当前账套的共享文件。上传者可以重命名、替换和删除自己的文件。</p></div>
      <button className="btn-primary" disabled={busy} onClick={() => choose(null)}>{busy ? '正在处理…' : '上传文件'}</button></header>
    <input ref={picker} type="file" hidden onChange={e => {
      const file = e.target.files?.[0]
      e.target.value = ''
      if (!file) return
      if (!file.size || file.size > 20 * 1024 * 1024) { toast('请选择不超过 20 MB 的非空文件', 'error'); return }
      const id = replace.current
      const body = new FormData()
      body.set('file', file)
      void save(id === null ? '/api/shared-files' : `/api/shared-files/${id}`, { method: id === null ? 'POST' : 'PUT', body })
    }} />
    <section className="card-elevated overflow-x-auto">
      <table className="table-premium w-full"><thead><tr>{['文件名','上传者','上传时间','大小','操作'].map(s => <th key={s}>{s}</th>)}</tr></thead>
        <tbody>{rows.map(file => <tr key={file.id}><td className="break-all"><button className="record-name text-left" onClick={() => setPreview(file)}>{file.name}</button></td>
          <td>{file.uploader}</td><td>{new Date(file.createdAt).toLocaleString('zh-CN')}</td><td>{Math.ceil(file.size / 1024)} KB</td>
          <td><div className="flex flex-wrap gap-3"><a className="record-name" href={`/api/shared-files/${file.id}`} download={file.name}>下载</a>
          {file.mine && <><button disabled={busy} onClick={() => { setName(file.name); setEdit({ file, action: 'rename' }) }}>重命名</button>
          <button disabled={busy} onClick={() => choose(file.id)}>替换</button><button disabled={busy} className="text-red-600" onClick={() => setEdit({ file, action: 'delete' })}>删除</button></>}</div></td></tr>)}</tbody>
      </table>{failed ? <button className="btn-secondary m-4" onClick={() => void load()}>加载失败，重新加载</button> : !rows.length && <p className="p-8 text-center">{loading ? '正在加载…' : '当前账套还没有共享文件'}</p>}
    </section>
    {preview && <AttachmentPreview source={`/api/shared-files/${preview.id}?inline=1`} fileName={preview.name} onClose={() => setPreview(null)} />}
    {edit && <Modal title={edit.action === 'rename' ? '重命名文件' : '删除文件'} onClose={() => { if (!busy) setEdit(null) }}>
      <form className="p-6 space-y-4" onSubmit={e => {
        e.preventDefault()
        void save(`/api/shared-files/${edit.file.id}`, edit.action === 'delete' ? { method:'DELETE' } :
          { method:'PUT', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ name }) })
      }}>{edit.action === 'rename' ? <label>文件名<input className="input-refined" value={name} maxLength={200} required onChange={e => setName(e.target.value)} /></label> : <p>确认删除「{edit.file.name}」？</p>}
      <button type="button" disabled={busy} className="btn-secondary" onClick={() => setEdit(null)}>取消</button>
      <button disabled={busy} className="btn-primary">{edit.action === 'rename' ? '保存' : '确认删除'}</button></form></Modal>}
  </div>
}
