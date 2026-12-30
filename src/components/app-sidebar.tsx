'use client'

import { useAccess } from '@/components/access-provider'

import { useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import {
  ArrowLeftRight, ChartNoAxesCombined, ChevronsUpDown, ClipboardList,
  FolderOpen, Database, Scale, ClipboardCheck, GraduationCap, History, KeyRound, LogOut,
  Settings2, ShieldCheck, TriangleAlert, Trash2, UsersRound,
} from 'lucide-react'
import { ChangePasswordModal } from '@/components/change-password-modal'
import { BrandLogo } from '@/components/brand-logo'
import { Modal } from '@/components/Modal'
import { Spinner } from '@/components/Spinner'
import { useWorkCenter } from './work-center'
import { toast } from '@/components/toast'

const NAV = [
  { href: '/', label: '总览看板', icon: ChartNoAxesCombined },
]
const PEOPLE_NAV = [
  { href: '/personnel', label: '人员证件管理', icon: UsersRound },
  { href: '/alerts', label: '到期预警', icon: TriangleAlert },
  { href: '/exams', label: '考试报名', icon: ClipboardList },
  { href: '/education', label: '继续教育', icon: GraduationCap },
  { href: '/transfers', label: '转入转出登记', icon: ArrowLeftRight },
]
const BUSINESS_NAV = [
  { href: '/safety-inspections', label: '安全检查', icon: ClipboardCheck },
  { href: '/legal-cases', label: '法务案件', icon: Scale },
  { href: '/shared-files', label: '文件共享', icon: FolderOpen },
]
const DATA_NAV = [
  { href: '/logs', label: '变动流水', icon: History },
  { href: '/recycle', label: '回收站', icon: Trash2 },
]

const ADMIN_NAV = [
  { href: '/admin', label: '系统管理', icon: Settings2 },
  { href: '/backup', label: '数据备份', icon: Database },
  { href: '/audit', label: '操作审计', icon: ShieldCheck },
]

type Props = {
  user: { displayName: string; username: string; role: string }
  account: string
  accounts: string[]
}

const iconProps = { size: 18, strokeWidth: 1.7, 'aria-hidden': true } as const

export function AppSidebar({ user, account, accounts }: Props) {
  const { visible } = useAccess()
  const { summary, failed } = useWorkCenter()
  const pendingTransfers = failed ? 0 : summary?.transfers ?? 0
  const pathname = usePathname()
  const router = useRouter()
  const [showChangePwd, setShowChangePwd] = useState(false)
  const [showAccountMenu, setShowAccountMenu] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const roleLabel = user.role === 'super_admin' ? '超级管理员' : user.role === 'editor' ? '编辑员' : '查看员'

  function switchAccount(nextAccount: string) {
    document.cookie = `cert-account=${encodeURIComponent(nextAccount)}; path=/`
    setShowAccountMenu(false)
    router.refresh()
  }

  async function handleLogout() {
    setLoggingOut(true)
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST' })
      if (!response.ok) throw new Error('退出登录失败，请重试')
      router.push('/login')
      router.refresh()
    } catch {
      toast('退出登录失败，请重试', 'error')
    } finally {
      setLoggingOut(false)
    }
  }

  function isActive(href: string) {
    return href === '/' ? pathname === '/' : pathname.startsWith(href)
  }

  function navigation(items: typeof NAV) {
    return items.filter(item => visible(item.href)).map(({ href, label, icon: Icon }) => (
      <Link key={href} href={href} title={label} aria-label={label}
        aria-current={isActive(href) ? 'page' : undefined} className="sidebar-link sb-row">
        <Icon {...iconProps} />
        <span className="sb-hide">{label}</span>
        {href === '/transfers' && pendingTransfers > 0 && (
          <span className="sb-badge" aria-label={`${pendingTransfers} 条待办`}>
            {pendingTransfers > 99 ? '99+' : pendingTransfers}
          </span>
        )}
      </Link>
    ))
  }

  return (
    <aside id="workspace-sidebar" className="app-sidebar fixed inset-y-0 left-0 z-50 flex flex-col">
      <Link href="/" aria-label="证件管理系统首页" className="sidebar-brand sb-row">
        <BrandLogo size={34} tile />
        <strong className="sb-hide">证件管理系统</strong>
      </Link>
      <nav aria-label="主导航" className="sidebar-nav">
        {navigation(NAV)}
        {PEOPLE_NAV.some(item => visible(item.href)) && <h2 className="sb-hide">人员与证件</h2>}
        {navigation(PEOPLE_NAV)}
        {BUSINESS_NAV.some(item => visible(item.href)) && <h2 className="sb-hide">业务协作</h2>}
        {navigation(BUSINESS_NAV)}
        {[...DATA_NAV, ...ADMIN_NAV].some(item => visible(item.href)) && <h2 className="sb-hide">系统与数据</h2>}
        {navigation(DATA_NAV)}
        {user.role === 'super_admin' && navigation(ADMIN_NAV)}
      </nav>
      <div className="sidebar-user sb-row">
        <button type="button" onClick={() => setShowAccountMenu(true)}
          aria-label="打开账户与账套菜单" aria-haspopup="dialog" aria-expanded={showAccountMenu}
          title={`${user.displayName || user.username} · ${roleLabel}，账户与账套`}>
          <span className="user-monogram">{(user.displayName || user.username)[0].toUpperCase()}</span>
          <span className="sb-hide sidebar-user-name">{user.displayName || user.username}<small>{roleLabel}</small></span>
          <ChevronsUpDown size={16} className="sb-hide" aria-hidden />
        </button>
      </div>

      {showAccountMenu && (
        <Modal title="账户与账套" size="sm" onClose={() => setShowAccountMenu(false)} closeOnBackdrop>
          <div className="space-y-5 p-6">
            <div className="flex items-center gap-3 border-b border-slate-100 pb-5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-sm font-semibold text-slate-700" aria-hidden="true">
                {(user.displayName || user.username)[0].toUpperCase()}
              </span>
              <div className="min-w-0">
                <p className="break-words text-sm font-medium text-slate-800">{user.displayName || user.username}</p>
                <p className="mt-0.5 text-xs text-slate-500">{roleLabel}</p>
              </div>
            </div>
            <div>
              <label htmlFor="compact-sidebar-account" className="mb-2 block text-[13px] font-medium text-slate-700">当前账套</label>
              <select id="compact-sidebar-account" value={account} onChange={e => switchAccount(e.target.value)} className="input-refined !min-h-11">
                {accounts.map(a => <option key={a} value={a}>{a}</option>)}
              </select>
            </div>
            <div className="grid gap-2 border-t border-slate-100 pt-5">
              <button type="button" className="btn-secondary !min-h-11" onClick={() => { setShowAccountMenu(false); setShowChangePwd(true) }}>
                <KeyRound {...iconProps} />修改密码
              </button>
              <button type="button" className="btn-secondary !min-h-11" onClick={handleLogout} disabled={loggingOut}>
                {loggingOut ? <Spinner size={16} label="正在退出登录" /> : <LogOut {...iconProps} />}
                {loggingOut ? '正在退出…' : '退出登录'}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {showChangePwd && <ChangePasswordModal onClose={() => setShowChangePwd(false)} />}
    </aside>
  )
}
