import './workspace.css'
import { redirect } from 'next/navigation'
import { getSession, getDashboardAccounts } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { AppSidebar } from '@/components/app-sidebar'
import { Toaster } from '@/components/toast'
import { StartupReminder } from '@/components/startup-reminder'
import { CommandPalette } from '@/components/command-palette'
import { WorkspaceToolbar } from '@/components/workspace-toolbar'

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession()
  if (!session) redirect('/login')

  const { account, accountIds } = await getDashboardAccounts()

  // 转入转出登记的待办数 —— 侧边栏角标
  const pendingTransfers = account
    ? await prisma.transferPlan.count({ where: { accountId: account, status: 'pending' } })
    : 0

  return (
    <div className="flex min-h-full">
      <a href="#main-content" className="skip-link no-print">跳转到主要内容</a>
      <AppSidebar
        user={{ displayName: session.displayName, username: session.username, role: session.role }}
        account={account}
        accounts={accountIds}
        pendingTransfers={pendingTransfers}
      />
      <main id="main-content" data-account={account} tabIndex={-1} className="app-main flex-1 min-h-full">
        <WorkspaceToolbar account={account} accounts={accountIds} />
        {/*
          key={account}：切换账套时整个内容子树 remount，迫使所有客户端页面
          （personnel / alerts / exams 等）重新跑各自的 useEffect 数据加载。
          否则 router.refresh() 只刷新服务端组件，客户端组件维持旧数据。
        */}
        <div className="app-content" key={account || '__none__'}>
          {children}
        </div>
      </main>
      <Toaster />
      <StartupReminder key={account} />
      <CommandPalette key={account} canWrite={session.role !== 'viewer'} isSuperAdmin={session.role === 'super_admin'} />
    </div>
  )
}
