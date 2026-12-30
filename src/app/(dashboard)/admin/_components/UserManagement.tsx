'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Plus, RefreshCw } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { MODULES, MODULE_LABELS } from '@/lib/access'
import { toast } from '@/components/toast'
import { Modal } from '@/components/Modal'
import { UserEditor, roles, type User, type Account } from './UserEditor'
import './user-management.css'

type Command = 'reset' | 'disable' | 'enable' | 'delete'
const commands = { reset: '重置密码', disable: '停用用户', enable: '启用用户', delete: '删除用户' }
type Target = { user: User; command: Command }
type Props = { currentUserId: number; accounts: Account[] }

function UpdateDialog({ user, command, onClose, onSaved }: Target & { onClose: () => void; onSaved: () => void }) {
  const [password, setPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const close = () => { if (!saving) onClose() }
  const danger = command === 'delete' || command === 'disable'
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setError('')
    try {
      const url = '/api/admin/users/' + user.id
      const change = command === 'reset' ? { password } : { isActive: command === 'enable' }
      if (command === 'delete') await apiFetch(url + '?revision=' + user.revision, { method: 'DELETE' })
      else await apiFetch(url, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...change, revision: user.revision }),
      })
      toast('已' + commands[command], 'success')
      onSaved()
    } catch (e) { setError(e instanceof Error ? e.message : '保存失败，请重试') }
    finally { setSaving(false) }
  }
  return <Modal title={commands[command]} size="sm" onClose={close}>
    <form className="user-editor" onSubmit={submit}>
      <div className="user-confirm">
        <strong>{user.displayName}（{user.username}）</strong>
        {command === 'delete' && <p>删除后无法恢复此账号。若同事暂时无需登录，可选择停用。</p>}
        {command === 'disable' && <p>停用后，当前登录将失效。账号和权限设置保留。</p>}
        {command === 'enable' && <p>恢复登录后，该用户将继续使用原有权限。</p>}
        {command === 'reset' && <>
          <label>新密码
            <input className="input-refined" name="password" type="password" value={password}
              onChange={e => setPassword(e.target.value)} minLength={8} maxLength={100} required
              placeholder="至少 8 个字符" autoComplete="new-password" />
          </label>
          <p>重置会解除账号锁定，所有设备需重新登录。</p>
        </>}
      </div>
      <footer>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="button" className="btn-secondary" onClick={close} disabled={saving}>取消</button>
        <button type="submit" disabled={saving} className={'btn-primary' + (danger ? ' user-danger' : '')}>
          {saving ? '处理中…' : '确认' + commands[command]}
        </button>
      </footer>
    </form>
  </Modal>
}

export function UserManagement({ currentUserId, accounts }: Props) {
  const [users, setUsers] = useState<User[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [editor, setEditor] = useState<User | 'new' | null>(null)
  const [target, setTarget] = useState<Target | null>(null)
  const [query, setQuery] = useState('')
  const [onlyOnline, setOnlyOnline] = useState(false)
  const request = useRef<AbortController | null>(null)
  const load = useCallback(() => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const { signal } = controller
    return fetch('/api/admin/users', { cache: 'no-store', signal })
      .then(async response => {
        if (!response.ok) {
          if (!signal.aborted && [401, 403].includes(response.status)) setUsers(null)
          throw new Error('用户列表更新失败')
        }
        const rows: User[] = await response.json()
        if (!signal.aborted) {
          setUsers(rows)
          setFailed(false)
        }
      })
      .catch(() => { if (!signal.aborted) setFailed(true) })
  }, [])
  useEffect(() => {
    const refresh = () => { if (!document.hidden) void load() }
    void load()
    const timer = window.setInterval(refresh, 60_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      request.current?.abort()
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [load])

  const word = query.trim().toLowerCase()
  const visible = users?.filter(u => (!onlyOnline || u.online) &&
    (u.username.toLowerCase().includes(word) || u.displayName.toLowerCase().includes(word)))
  const open = (user: User, command: Command) => setTarget({ user, command })
  const saved = () => {
    setTarget(null)
    setEditor(null)
    void load()
  }

  return <section className="user-management" aria-label="用户管理">
    <header className="user-toolbar">
      <div className="segmented" role="group" aria-label="用户在线状态">
        <button type="button" aria-pressed={!onlyOnline} onClick={() => setOnlyOnline(false)}>全部 {users?.length ?? '—'}</button>
        <button type="button" data-online-users aria-pressed={onlyOnline} onClick={() => setOnlyOnline(true)}>
          在线 {users?.filter(u => u.online).length ?? '—'}
        </button>
      </div>
      <input type="search" className="input-refined" aria-label="搜索用户名或姓名" value={query}
        placeholder="用户名或姓名" onChange={event => setQuery(event.target.value)} />
      <button className="btn-secondary" onClick={() => void load()}><RefreshCw size={15} aria-hidden />刷新</button>
      <button data-add-user className="btn-primary" onClick={() => setEditor('new')}><Plus size={16} aria-hidden />新建用户</button>
    </header>
    <p className={failed ? 'form-error' : 'user-note'} role="status">
      {failed ? '用户列表更新失败，请点击刷新后重试。' : '近 3 分钟内连接过系统的用户显示为在线。每分钟自动更新。'}
    </p>
    {!visible ? (!failed && <p className="user-empty">正在读取用户…</p>) :
      <div className="user-table card-elevated" role="region" aria-label="用户列表" tabIndex={0}>
        <table className="table-premium">
          <thead>
            <tr>{['用户 / 登录名', '角色 / 权限', '账套范围', '状态 / 最近在线', '操作'].map(h => <th key={h} scope="col">{h}</th>)}</tr>
          </thead>
          <tbody>
            {visible.map(user => {
              const self = user.id === currentUserId
              const { accounts: ids, grants, maskId } = user.accessPolicy
              const locked = !!user.lockoutUntil && new Date(user.lockoutUntil) > new Date()
              const state = !user.isActive ? '已停用' : locked ? '已锁定' : user.online ? '在线' : '离线'
              const modules = MODULES.filter(key => grants[key].includes('view'))
              const seen = user.lastSeenAt && new Date(user.lastSeenAt).toLocaleString('zh-CN', {
                month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
              })
              return <tr key={user.id} data-user-id={user.id}>
                <td><strong>{user.displayName}{self && '（我）'}</strong>
                  <small title={'创建于 ' + user.createdAt.slice(0, 10)}>{user.username}</small>
                </td>
                <td>{roles[user.role]}
                  <small title={modules.map(k => MODULE_LABELS[k]).join('、')}>
                    {modules.length} 个模块{maskId && ' · 已脱敏'}
                  </small>
                </td>
                <td title={ids?.join('、')}>
                  {ids === null ? '全部账套' : !ids.length ? '未授权' : ids[0]}
                  {ids && ids.length > 1 && <small>共 {ids.length} 个账套</small>}
                </td>
                <td>
                  <span className="user-state" data-state={state}>{state}</span>
                  <small title={user.lastSeenAt ? new Date(user.lastSeenAt).toLocaleString('zh-CN') : undefined}>{seen || '—'}</small>
                </td>
                <td><div className="user-actions">
                  <button type="button" data-edit-access onClick={() => setEditor(user)}>权限设置</button>
                  <button type="button" onClick={() => open(user, 'reset')}>重置密码</button>
                  {!self && <>
                    <button type="button" onClick={() => open(user, user.isActive ? 'disable' : 'enable')}>
                      {user.isActive ? '停用' : '启用'}
                    </button>
                    <button type="button" className="user-delete" onClick={() => open(user, 'delete')}>删除</button>
                  </>}
                </div></td>
              </tr>
            })}
            {!visible.length && <tr><td colSpan={5} className="user-empty">没有符合条件的用户</td></tr>}
          </tbody>
        </table>
      </div>}
    {editor && <UserEditor accounts={accounts} user={editor === 'new' ? null : editor} currentUserId={currentUserId}
      onClose={() => setEditor(null)} onSaved={saved} />}
    {target && <UpdateDialog {...target} onClose={() => setTarget(null)} onSaved={saved} />}
  </section>
}
