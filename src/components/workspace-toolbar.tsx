'use client'

import { useAccess } from '@/components/access-provider'

import { useEffect, useSyncExternalStore, useTransition } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { ChevronDown, ChevronRight, PanelLeft, Search, Building2 } from 'lucide-react'
import { WorkBell } from './work-center'
import { OPEN_PALETTE_EVENT } from '@/components/command-palette'

const TITLES: Record<string, string> = {
  '/': '总览看板', '/personnel': '人员证件管理', '/alerts': '到期预警',
  '/education': '继续教育', '/transfers': '转入转出登记', '/safety-inspections': '安全检查', '/legal-cases': '法务案件',
  '/shared-files': '文件共享', '/exams': '考试报名', '/logs': '变动流水', '/recycle': '回收站',
  '/admin': '系统管理', '/backup': '数据备份', '/audit': '操作审计',
}

function subscribe(callback: () => void) {
  const observer = new MutationObserver(callback)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-sidebar'] })
  return () => observer.disconnect()
}

const getCollapsed = () => document.documentElement.dataset.sidebar === 'collapsed'
const getServerCollapsed = () => false

export function WorkspaceToolbar({ account, accounts }: { account: string; accounts: string[] }) {
  const { can } = useAccess()
  const router = useRouter()
  const [switching, startTransition] = useTransition()
  useEffect(() => {
    if (!account) return
    const saved = document.cookie.split('; ').find(entry => entry.startsWith('cert-account='))?.slice('cert-account='.length)
    if (!saved || !accounts.some(id => encodeURIComponent(id) === saved)) {
      document.cookie = `cert-account=${encodeURIComponent(account)}; path=/`
    }
  }, [account, accounts])
  function switchAccount(next: string) {
    document.cookie = `cert-account=${encodeURIComponent(next)}; path=/`
    startTransition(() => router.refresh())
  }

  const pathname = usePathname()
  const collapsed = useSyncExternalStore(subscribe, getCollapsed, getServerCollapsed)
  const title = TITLES[pathname] ?? (pathname.startsWith('/personnel/') ? '人员详情' : '工作空间')

  function toggleSidebar() {
    if (collapsed) delete document.documentElement.dataset.sidebar
    else document.documentElement.dataset.sidebar = 'collapsed'
    try { localStorage.setItem('sidebar-collapsed', collapsed ? '0' : '1') } catch { /* optional persistence */ }
  }

  return (
    <header className="workspace-toolbar no-print">
      <button type="button" onClick={toggleSidebar} className="toolbar-sidebar-toggle toolbar-icon-button"
        aria-label={collapsed ? '展开侧边栏' : '折叠侧边栏'} aria-expanded={!collapsed} aria-controls="workspace-sidebar">
        <PanelLeft size={19} strokeWidth={1.7} aria-hidden="true" />
      </button>
      <div className="workspace-breadcrumb" aria-label="当前位置">
        <label className="workspace-account" title={account || '当前账套'}>
          <Building2 size={16} aria-hidden />
          <span>{switching ? '切换中…' : account || '暂无账套'}</span>
          <select id="sidebar-account" aria-label="当前账套" value={account} disabled={switching || !accounts.length}
            onChange={e => switchAccount(e.target.value)}>
            {!accounts.length && <option value="">暂无账套</option>}
            {accounts.map(id => <option key={id} value={id}>{id}</option>)}
          </select>
          <ChevronDown size={14} aria-hidden />
        </label>
        <ChevronRight size={13} aria-hidden="true" />
        <span className="workspace-current">{title}</span>
      </div>
      <button type="button" className="toolbar-search" onClick={() => window.dispatchEvent(new Event(OPEN_PALETTE_EVENT))} aria-label="搜索人员或页面">
        <Search size={16} strokeWidth={1.7} aria-hidden="true" />
        <span>{can('personnel') ? '搜索人员、证件编号或页面' : '搜索页面'}</span><kbd>Ctrl K</kbd>
      </button>
      <WorkBell disabled={!account || switching} />
    </header>
  )
}
