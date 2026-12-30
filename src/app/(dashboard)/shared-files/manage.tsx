'use client'

import { useEffect, useRef, useState } from 'react'
import { History, Trash2, Upload } from 'lucide-react'
import { Modal } from '@/components/Modal'
import { useAccess } from '@/components/access-provider'
import { apiFetch, getJSON } from '@/lib/api'
import { toast } from '@/components/toast'
import { endpoint, source, download, sendFile, when, size, type Preview, type Shared, type Version } from './sharing'

type Props = {
  file: Shared
  account: string
  close: () => void
  refresh: () => void
  preview: (target: Preview) => void
}

export function Manage({file, account, close, refresh, preview}: Props) {
  const { can } = useAccess()
  const editable = can('files', 'edit')
  const [name, setName] = useState(file.name)
  const [folder, setFolder] = useState(file.folder)
  const [replace, setReplace] = useState<File>()
  const [history, setHistory] = useState<Version[]>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [confirm, setConfirm] = useState<'delete' | 'restore' | Version | null>(file.deletedAt ? 'restore' : null)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])

  async function loadHistory() {
    try { setHistory(await getJSON<Version[]>(endpoint + '/' + file.id + '/versions?revision=' + file.revision)) }
    catch { refresh() }
  }

  async function submit() {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      if (!confirm && replace) {
        controller.current = new AbortController()
        await sendFile(replace, file.folder, account, controller.current.signal, setProgress, file)
      } else {
        const change = !confirm ? {name, folder} : confirm === 'restore' ? {restore:true} :
          confirm === 'delete' ? undefined : {version:confirm.revision}
        await apiFetch(source(file), {
          method: change ? 'PUT' : 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change),
        })
      }
      toast(confirm === 'delete' ? '已移入回收站' : confirm ? '文件已恢复' : '文件已更新', 'success')
      close()
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '操作失败，请刷新后重试')
    } finally {
      setBusy(false)
      refresh()
    }
  }

  return <Modal title={file.deletedAt ? '从回收站还原' : '管理我的文件'} onClose={() => { if (!busy) close() }}>
    <div className="share-manage">
      <header><strong>{file.name}</strong><p>第 {file.revision} 版　{size(file.size)}　{when(file.updatedAt || file.createdAt)}</p></header>
      {confirm ? <>
        <p>{confirm === 'delete' ? '移入回收站后，同事将无法查看这个文件。你可以在自己的回收站中还原。'
          : confirm === 'restore' ? '将文件还原到原文件夹，同账套用户可再次查看。'
          : '确认将第 ' + confirm.revision + ' 版的文件内容、文件名和文件夹恢复为最新版本？当前版本会保存在历史记录中。'}</p>
        <footer>
          <button disabled={busy} className="btn-secondary" onClick={() => file.deletedAt ? close() : setConfirm(null)}>取消</button>
          <button disabled={busy} className={confirm === 'delete' ? 'btn-secondary share-danger' : 'btn-primary'} onClick={submit}>
            {confirm === 'delete' ? '确认移入回收站' : '确认恢复'}
          </button>
        </footer>
      </> : <>
        {editable && <form onSubmit={e => { e.preventDefault(); void submit() }}>
          <fieldset disabled={busy}>
            <label>文件名<input className="input-refined" value={name} maxLength={200} disabled={!!replace} required onChange={e => setName(e.target.value)} /></label>
            <label>文件夹<input className="input-refined" list="share-folders" value={folder} maxLength={96} disabled={!!replace}
              placeholder="留空存入根目录，多层用 / 分隔" onChange={e => setFolder(e.target.value)} /></label>
            <div className="share-replace">
              <label className="btn-secondary"><Upload size={16}/>替换文件<input type="file" disabled={name !== file.name || folder !== file.folder}
                onChange={e => { setReplace(e.target.files?.[0]); e.target.value = '' }} /></label>
              {replace ? <><span>{replace.name}　{size(replace.size)}</span><button type="button" onClick={() => setReplace(undefined)}>撤销</button></>
                : <p>{name !== file.name || folder !== file.folder ? '请先保存文件名和位置。' : '替换后保留旧版，使用新文件名。'}</p>}
            </div>
            {busy && replace && <progress max={100} value={progress} aria-label="替换进度" />}
            <footer><button className="btn-primary" disabled={!replace && ((!name.trim()) || (name === file.name && folder === file.folder))}>
              {busy ? '正在保存…' : replace ? '确认替换' : '保存修改'}</button></footer>
          </fieldset>
        </form>}
        <div className="share-history">
          {history ? <><strong>历史版本</strong>{!history.length && <p>尚未修改过文件。</p>}
            {history.map(item => <div className="share-version" key={item.revision}>
              <div><b>第 {item.revision} 版　{item.name}</b><p>{item.folder || '根目录'}　{when(item.createdAt)}　{size(item.size)}</p></div>
              <button disabled={busy} onClick={() => preview({item,url:source(file,item)})}>查看</button>
              {can('files','export') && <button disabled={busy} onClick={() => void download(source(file,item),item.name)}>下载</button>}
              {editable && <button disabled={busy} onClick={() => setConfirm(item)}>恢复</button>}
            </div>)}</> :
            <button className="btn-secondary" data-share-history disabled={busy} onClick={loadHistory}><History size={16}/>历史版本</button>}
        </div>
        {can('files','delete') && <footer><button className="btn-secondary share-danger" disabled={busy} onClick={() => setConfirm('delete')}>
          <Trash2 size={15}/>移入回收站</button></footer>}
      </>}
      {message && <p role="alert" className="form-error">{message}</p>}
    </div>
  </Modal>
}
