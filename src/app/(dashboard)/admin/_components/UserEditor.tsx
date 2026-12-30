'use client'

import { useState, type FormEvent } from 'react'
import { Modal } from '@/components/Modal'
import { toast } from '@/components/toast'
import { apiFetch } from '@/lib/api'
import {
  ACTION_LABELS, ACTIONS, MODULE_LABELS, MODULES, defaultPolicy,
  type AccessPolicy, type Action, type ModuleKey,
} from '@/lib/access'

export type Account = { id: string; displayName: string | null }
export type User = {
  id: number
  username: string
  displayName: string
  role: string
  isActive: boolean
  createdAt: string
  lockoutUntil: string | null
  lastSeenAt: string | null
  online: boolean
  revision: number
  accessPolicy: AccessPolicy
}

export const roles: Record<string, string> = {
  viewer: '查看员',
  editor: '编辑员',
  super_admin: '超级管理员',
}

function toggle<T>(list: T[], value: T) {
  return list.includes(value) ? list.filter(v => v !== value) : [...list, value]
}

type Props = {
  accounts: Account[]
  currentUserId: number
  user: User | null
  onClose: () => void
  onSaved: () => void
}

export function UserEditor({ accounts, currentUserId, user, onClose, onSaved }: Props) {
  const [username, setUsername] = useState(user?.username ?? '')
  const [displayName, setDisplayName] = useState(user?.displayName ?? '')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState(user?.role ?? 'viewer')
  const [policy, setPolicy] = useState<AccessPolicy>(() => user?.accessPolicy ?? defaultPolicy(role))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const self = currentUserId === user?.id
  const admin = role === 'super_admin'
  const limit = defaultPolicy(role)
  const selected = policy.accounts
  const grants = policy.grants
  const modules = MODULES.filter(key => grants[key].includes('view'))
  const close = () => { if (!saving) onClose() }

  function changeRole(next: string) {
    setRole(next)
    if (next === 'super_admin') return
    const max = defaultPolicy(next)
    // 对已有账号保留管理员收窄过的权限。提升角色后可按需勾选新增的操作。
    if (user) {
      for (const key of MODULES) max.grants[key] = max.grants[key].filter(action => grants[key].includes(action))
    }
    setPolicy({ ...policy, grants: max.grants })
  }

  function changeGrant(key: ModuleKey, action: Action) {
    const values = grants[key]
    const next = action === 'view' && values.includes('view') ? [] : toggle(values, action)
    setPolicy({ ...policy, grants: { ...grants, [key]: ACTIONS.filter(item => next.includes(item)) } })
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    setError('')
    setSaving(true)
    const unchanged = user?.role === role && JSON.stringify(user.accessPolicy) === JSON.stringify(policy)
    const changes = { role, displayName, accessPolicy: unchanged ? undefined : admin ? null : policy }
    try {
      await apiFetch('/api/admin/users' + (user ? '/' + user.id : ''), {
        method: user ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(user ? { ...changes, revision: user.revision } : { ...changes, username, password }),
      })
      toast(user ? '已保存用户权限' : '已创建用户', 'success')
      onSaved()
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试')
    } finally { setSaving(false) }
  }

  return <Modal title={user ? '编辑用户权限' : '新建用户'} size="lg" onClose={close}>
    <form className="user-editor" onSubmit={submit}>
      <fieldset className="user-fields" disabled={saving}>
        <label>用户名
          <input required name="username" className="input-refined" value={username} onChange={e => setUsername(e.target.value)}
            minLength={3} maxLength={50} pattern="[a-zA-Z0-9_.\-]+" disabled={!!user} autoComplete="off"
            title="可用英文字母、数字、下划线、点和短横线" placeholder="至少 3 个字符" />
        </label>
        <label>显示名称
          <input required name="displayName" className="input-refined" value={displayName} maxLength={50}
            onChange={e => setDisplayName(e.target.value)} placeholder="同事看到的姓名" />
        </label>
        <label>角色
          <select name="role" className="input-refined" value={role} onChange={e => changeRole(e.target.value)} disabled={self}>
            {Object.entries(roles).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
          </select>
        </label>
        {!user && <label>初始密码
          <input required name="password" className="input-refined" type="password" minLength={8} maxLength={100}
            autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} placeholder="至少 8 个字符" />
        </label>}
      </fieldset>

      {admin ? <p className="user-caution">超级管理员可访问所有账套、管理其他账号、备份和恢复数据。该角色的权限固定。</p> :
        <fieldset className="user-access" disabled={saving}>
          <legend>可访问的账套</legend>
          <div className="user-choices">
            <label><input type="radio" name="scope" checked={selected === null} data-account-scope="all"
              onChange={() => setPolicy({ ...policy, accounts: null })} />全部账套（含今后新增）</label>
            <label><input type="radio" name="scope" checked={selected !== null} data-account-scope="selected"
              onChange={() => setPolicy({ ...policy, accounts: [] })} />指定账套</label>
          </div>
          {selected !== null && <div className="user-choices user-accounts">
            {accounts.map(account => <label key={account.id}>
              <input type="checkbox" name="accounts" value={account.id} checked={selected.includes(account.id)}
                onChange={() => setPolicy({ ...policy, accounts: toggle(selected, account.id) })} />
              {account.displayName && account.displayName !== account.id ? account.displayName + '（' + account.id + '）' : account.id}
            </label>)}
            {!accounts.length && <p>请先在账套管理中创建账套。</p>}
          </div>}
          <div className="user-grants-heading">
            <h3>业务权限</h3>
            <button type="button" onClick={() => setPolicy({ ...policy, grants: limit.grants })}>恢复角色默认权限</button>
          </div>
          <div className="user-matrix-scroll">
            <table data-access-matrix aria-label="按业务模块设置权限">
              <thead><tr>
                <th scope="col">业务模块</th>
                {ACTIONS.map(action => <th key={action} scope="col">{ACTION_LABELS[action]}</th>)}
              </tr></thead>
              <tbody>{MODULES.map(key => <tr key={key} data-module={key}>
                <th scope="row">{MODULE_LABELS[key]}</th>
                {ACTIONS.map(action => {
                  const unavailable = !limit.grants[key].includes(action)
                  const needsView = action !== 'view' && !grants[key].includes('view')
                  const hint = unavailable ? '查看员没有此操作权限' : needsView ? '请先允许查看' : ''
                  return <td key={action}><label title={hint}>
                    <input type="checkbox" value={action} aria-label={MODULE_LABELS[key] + ' · ' + ACTION_LABELS[action]}
                      disabled={unavailable || needsView} checked={grants[key].includes(action)} onChange={() => changeGrant(key, action)} />
                  </label></td>
                })}
              </tr>)}</tbody>
            </table>
          </div>
          <p>取消查看会一并清除此行的其他权限。共享文件仅上传者可以修改和删除。</p>
          <label className="user-check"><input type="checkbox" data-mask-id checked={policy.maskId}
            onChange={e => setPolicy({ ...policy, maskId: e.target.checked })} />身份证号脱敏显示</label>
          {(selected?.length === 0 || !modules.length) &&
            <p className="user-caution" role="status">尚未选择账套或可查看的模块。保存后，此账号无法查看业务数据。</p>}
        </fieldset>}
      <footer>
        {error ? <p className="form-error" role="alert">{error}</p> :
          <p>{user ? '变更权限后，用户需重新登录。' : '首次登录后请提醒同事修改密码。'}</p>}
        <button type="button" className="btn-secondary" onClick={close} disabled={saving}>取消</button>
        <button type="submit" disabled={saving || !displayName.trim()} className="btn-primary">
          {saving ? '保存中…' : user ? '保存权限' : '创建用户'}
        </button>
      </footer>
    </form>
  </Modal>
}
