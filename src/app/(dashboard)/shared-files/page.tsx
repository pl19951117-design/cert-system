'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { File, FileSpreadsheet, FileText, FolderOpen, Image as Picture, RefreshCw, Search, Upload, X } from 'lucide-react'
import { accountFetch } from '@/lib/api'
import { useAccess } from '@/components/access-provider'
import { toast } from '@/components/toast'
import { Manage } from './manage'
import { PreviewFile } from './preview'
import { download, endpoint, sendFile, size, source, when, type Shared, type Preview } from './sharing'
import './shared-files.css'

function icon(file: Shared) {
  if (file.mime.startsWith('image/')) return Picture
  if (/\.xlsx?$/i.test(file.name)) return FileSpreadsheet
  if (/\.(docx?|pdf|txt)$/i.test(file.name)) return FileText
  return File
}

function folderList(files: Shared[]) {
  const names = new Set<string>()
  for (const file of files) {
    const parts = file.folder.split('/')
    if (file.folder) parts.forEach((_, i) => names.add(parts.slice(0, i+1).join('/')))
  }
  return [...names].sort((a,b) => a.localeCompare(b,'zh-CN'))
}

function accountId() {
  return document.getElementById('main-content')?.dataset.account || ''
}

type Scope = 'all' | 'mine' | 'trash'
type Progress = { name: string; index: number; count: number; percent: number }

export default function SharedFilesPage() {
  const {can} = useAccess()
  const [scope, setScope] = useState<Scope>('all')
  const [items, setItems] = useState<{ rows: Shared[]; trash: boolean }>()
  const [failed, setFailed] = useState(false)
  const [folder, setFolder] = useState('')
  const [query, setQuery] = useState('')
  const [selection, setSelection] = useState(new Map<number,number>())
  const [manage, setManage] = useState<Shared | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [dragging, setDragging] = useState(false)
  const [progress, setProgress] = useState<Progress>()
  const [errors, setErrors] = useState<string[]>([])
  const [packing, setPacking] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const upload = useRef<AbortController | null>(null)
  const request = useRef<AbortController | null>(null)
  const trash = scope === 'trash'
  const loading = items?.trash !== trash
  const canUpload = !trash && can('files','create')
  const canDownload = !trash && can('files','export')
  const canManage = can('files','edit') || can('files','delete')
  const refresh = useCallback(async () => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const {signal} = controller
    try {
      const data = await accountFetch(endpoint + (trash ? '?trash=1' : ''), {cache:'no-store', signal})
      if (!data.ok) throw new Error('加载失败')
      const rows = await data.json() as Shared[]
      if (!signal.aborted) {
        setItems({ rows, trash })
        setFailed(false)
      }
    } catch { if (!signal.aborted) setFailed(true) }
  }, [trash])
  useEffect(() => {
    const initial = window.setTimeout(refresh, 0)
    const visible = () => { if (!document.hidden) void refresh() }
    const interval = window.setInterval(visible, 20000)
    document.addEventListener('visibilitychange',visible)
    window.addEventListener('focus',visible)
    return () => {
      request.current?.abort()
      window.clearTimeout(initial)
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange',visible)
      window.removeEventListener('focus',visible)
    }
  }, [refresh])
  useEffect(() => () => upload.current?.abort(), [])

  const files = useMemo(() => loading ? [] : items.rows, [items,loading])
  const folders = useMemo(() => folderList(files),[files])
  const path = folder.trim().split('/').map(s => s.trim()).join('/')
  const visible = useMemo(() => {
    const text = query.trim().toLowerCase()
    return files.filter(file => (scope !== 'mine' || file.mine) &&
      (!path || file.folder === path || file.folder.startsWith(path+'/')) &&
      (!text || [file.name,file.folder,file.uploader].some(v => v.toLowerCase().includes(text))))
  }, [files,scope,path,query])
  const selected = visible.filter(f => selection.get(f.id) === f.revision)
  const all = !!visible.length && visible.length === selected.length
  const stale = selection.size !== selected.length
  const clear = () => setSelection(new Map())
  function change(scope: Scope) {
    setScope(scope)
    setQuery('')
    setFolder('')
    clear()
  }

  async function uploadFiles(files: File[]) {
    if (!canUpload || !files.length || upload.current) return
    const controller = new AbortController()
    const {signal} = controller
    upload.current = controller
    const account = accountId()
    const failed: string[] = []
    setErrors([])
    for (const [i,file] of files.entries()) {
      if (signal.aborted) return
      const track = (percent: number) => setProgress({ percent, index:i+1, count:files.length, name:file.name })
      track(0)
      try { await sendFile(file,path,account,signal,track) }
      catch (error) { failed.push(file.name + '　' + (error instanceof Error ? error.message : '上传失败')) }
    }
    if (signal.aborted) return
    upload.current = null
    setProgress(undefined)
    setErrors(failed)
    if (files.length > failed.length) {
      toast('已上传 ' + (files.length-failed.length) + ' 份文件', 'success')
      setQuery('')
      clear()
    }
    void refresh()
  }

  async function archive() {
    if (selected.length > 500 || selected.reduce((n,r) => n+r.size,0) > 100*1024*1024) {
      toast('一次最多下载 500 份、合计 100 MB，请减少所选文件', 'error')
      return
    }
    setPacking(true)
    try {
      await download(endpoint + '/archive','共享文件.zip',{
        ids: selected.map(f=>f.id), revisions: selected.map(f=>f.revision),
      })
    } finally { setPacking(false) }
  }

  return <div className="share-page" data-dragging={dragging}
    onDragOver={e => {
      e.preventDefault()
      if (canUpload && !progress && e.dataTransfer.types.includes('Files')) setDragging(true)
    }}
    onDragLeave={e => { if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDragging(false) }}
    onDrop={e => {
      e.preventDefault()
      setDragging(false)
      if (!manage && !preview) void uploadFiles([...e.dataTransfer.files])
    }}>
    <header className="page-header">
      <div><h1>文件共享</h1><p>{trash ? '只有你能查看自己移入回收站的文件。' :
        '同账套可见，仅上传者可管理。' + (canUpload ? '支持拖入多个文件，每份不超过 20 MB。' : '')}</p></div>
      {canUpload && <>
        <input ref={picker} type="file" multiple hidden onChange={e => {
          void uploadFiles([...(e.target.files || [])])
          e.target.value = ''
        }} />
        <button data-share-upload className="btn-primary" disabled={!!progress} onClick={() => picker.current?.click()}>
          <Upload size={16}/>上传文件
        </button>
      </>}
    </header>
    {progress && <div className="share-progress" role="status">
      <span>{progress.index} / {progress.count}　{progress.name}</span>
      <progress max={100} value={progress.percent} aria-label="文件上传进度" />{progress.percent}%
    </div>}
    {!!errors.length && <div className="share-errors" role="alert">
      <button aria-label="关闭失败提示" onClick={() => setErrors([])}><X size={16}/></button>
      <strong>{errors.length} 份文件未确认上传</strong>
      {errors.map((error,i) => <p key={i}>{error}</p>)}
    </div>}
    <section className="card-elevated share-ledger">
      <div className="share-tools">
        <div className="segmented" role="group" aria-label="文件范围">
          <button aria-pressed={scope === 'all'} onClick={() => change('all')}>全部文件</button>
          <button aria-pressed={scope === 'mine'} onClick={() => change('mine')}>我上传的</button>
          <button data-share-trash aria-pressed={trash} onClick={() => change('trash')}>回收站</button>
        </div>
        <label className="share-search"><Search size={16}/><input data-share-search type="search" aria-label="搜索文件名、文件夹或上传人"
          value={query} placeholder="文件名、文件夹或上传人" onChange={e => { setQuery(e.target.value); clear() }}/></label>
        <button className="btn-secondary" onClick={() => void refresh()} title="每 20 秒自动刷新"><RefreshCw size={15}/>刷新</button>
      </div>
      <div className="share-folders">
        <label><FolderOpen size={17}/>文件夹
          <input className="input-refined" data-share-folder list="share-folders" maxLength={96} value={folder} disabled={!!progress}
            onChange={e => { setFolder(e.target.value); clear() }} placeholder={canUpload ? '全部，可输入新路径后上传' : '全部文件夹'}/>
        </label>
        <datalist id="share-folders">{folders.map(name => <option key={name} value={name}/>)}</datalist>
        {folder && <button disabled={!!progress} onClick={() => { setFolder(''); clear() }}>清除</button>}
        {canUpload && <span title="文件夹最多 4 层，多层用 / 分隔">上传至 {path || '根目录'}</span>}
        {canDownload && selection.size > 0 && <>
          <button data-share-selected className="btn-secondary" disabled={packing || stale} onClick={archive}>
            {packing ? '正在打包…' : '批量下载 ('+selected.length+')'}</button>
          <button onClick={clear}>取消选择</button>
        </>}
        <span className="share-count" role="status">{loading ? '' : '共 '+visible.length+' 份'}</span>
      </div>
      {failed && <p role="alert" className="share-errors">刷新失败，请检查连接后重试。</p>}
      {stale && <p className="share-errors" role="status">所选文件有变动，请取消选择后重新核对。</p>}
      <div className="share-scroll" tabIndex={0} role="region" aria-label="共享文件清单">
        <table className="table-premium" data-share-list>
          <thead><tr>{canDownload && <th><input type="checkbox" aria-label="全选筛选结果" checked={all}
            disabled={!visible.length} onChange={() => setSelection(all ? new Map() : new Map(visible.map(f=>[f.id,f.revision])))}/></th>}
            <th>文件名</th><th>上传者</th><th>{trash ? '删除时间' : '最近更新'}</th><th>大小</th><th>操作</th></tr></thead>
          <tbody>{visible.map(file => {
            const Icon = icon(file)
            const show = () => setPreview({ item:file, url:source(file) })
            return <tr key={file.id}>
              {canDownload && <td><input type="checkbox" aria-label={'选择 '+file.name} checked={selection.get(file.id)===file.revision}
                onChange={e => {
                  const next = new Map(selection)
                  if (e.target.checked) next.set(file.id,file.revision)
                  else next.delete(file.id)
                  setSelection(next)
                }}/></td>}
              <td><div className="share-title">
                <Icon size={20} aria-hidden/>
                <div>{trash ? <strong>{file.name}</strong> : <button onClick={show}>{file.name}</button>}
                  <small>{file.folder || '根目录'}　v{file.revision}</small></div>
              </div></td>
              <td>{file.uploader}{file.mine && <small>本人</small>}</td>
              <td title={'上传时间 '+when(file.createdAt)}>{when(file.deletedAt || file.updatedAt || file.createdAt)}</td>
              <td>{size(file.size)}</td>
              <td><div className="share-actions">
                {!trash && <button onClick={show}>查看</button>}
                {canDownload && <button onClick={() => void download(source(file),file.name)}>下载</button>}
                {file.mine && (!trash ? canManage : can('files','edit')) &&
                  <button data-share-owner onClick={() => setManage(file)}>{trash ? '还原' : '管理'}</button>}
              </div></td>
            </tr>
          })}</tbody>
        </table>
      </div>
      {!visible.length && !failed && <div className="share-empty">
        {loading ? '正在加载…' : query || folder ? '没有符合筛选条件的文件' : trash ? '回收站为空' :
          scope === 'mine' ? '你还没有上传文件' : '当前账套暂无共享文件'}
      </div>}
    </section>
    {dragging && <div className="share-drop">松开以上传至 {path || '根目录'}</div>}
    {manage && <Manage file={manage} account={accountId()} close={() => setManage(null)} refresh={refresh} preview={setPreview}/>}
    {preview && <PreviewFile {...preview} close={() => setPreview(null)} allowDownload={canDownload} />}
  </div>
}
