import { AccessProvider, PageAccess } from '@/components/access-provider'
import { defaultPolicy, canAccess } from '@/lib/access'
import './workspace.css'
import { redirect } from 'next/navigation'
import { getSession, getDashboardAccounts } from '@/lib/auth'
import { getWorkSummary } from '@/server/work-items'
import { AppSidebar } from '@/components/app-sidebar'
import { Toaster } from '@/components/toast'
import { WorkProvider } from '@/components/work-center'
import { CommandPalette } from '@/components/command-palette'
import { WorkspaceToolbar } from '@/components/workspace-toolbar'

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession()
  if (!session) redirect('/login')

  const { account, accountIds } = await getDashboardAccounts()

  const initial = account ? await getWorkSummary(account, new Date(), session).catch(error => {
    console.error('[work-items] 待办汇总失败', error)
    return null
  }) : null

  return (
    <AccessProvider account={account} admin={session.role === 'super_admin'} policy={session.policy ?? defaultPolicy(session.role)}>
    <WorkProvider key={JSON.stringify([session.userId, account])} userId={session.userId} account={account} initial={initial}>
      <div className="flex min-h-full">
        <a href="#main-content" className="skip-link no-print">跳转到主要内容</a>
        <AppSidebar
          user={{ displayName: session.displayName, username: session.username, role: session.role }}
          account={account}
          accounts={accountIds}
        />
        <main id="main-content" data-account={account} tabIndex={-1} className="app-main flex-1 min-h-full">
          <WorkspaceToolbar account={account} accounts={accountIds} />
          {/*
            key={account}：切换账套时整个内容子树 remount，迫使所有客户端页面
            （personnel / alerts / exams 等）重新跑各自的 useEffect 数据加载。
            否则 router.refresh() 只刷新服务端组件，客户端组件维持旧数据。
          */}
          <div className="app-content" key={account || '__none__'}>
            <PageAccess>{children}</PageAccess>
          </div>
        </main>
        <Toaster />
        <CommandPalette key={account} canWrite={canAccess(session, 'personnel', 'create')} isSuperAdmin={session.role === 'super_admin'} />
      </div>
    </WorkProvider>
    </AccessProvider>
  )
}
