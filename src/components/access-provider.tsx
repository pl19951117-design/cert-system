'use client'

import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import Link from 'next/link'
import { moduleFor, type AccessPolicy, type ModuleKey, type Action } from '@/lib/access'

type Access = {
  policy: AccessPolicy
  can: (key: ModuleKey, action?: Action) => boolean
  visible: (page: string) => boolean
}
const Context = createContext<Access | null>(null)

export function useAccess() {
  const value = useContext(Context)
  if (!value) throw new Error('AccessProvider missing')
  return value
}

export function AccessProvider({ policy, admin, account, children }: {
  policy: AccessPolicy; admin: boolean; account: string; children: ReactNode
}) {
  const access = useMemo(() => {
    const can: Access['can'] = (key, action = 'view') =>
      !!account && policy.grants[key].includes('view') && policy.grants[key].includes(action)
    const visible = (href: string) => {
      const key = moduleFor(href)
      if (key) return can(key)
      return href === '/' || admin
    }
    return { policy, can, visible }
  }, [policy, admin, account])

  useEffect(() => {
    const controller = new AbortController()
    const update = async () => {
      try {
        const res = await fetch('/api/auth/presence', { method: 'POST', signal: controller.signal })
        if (res.status === 401 && !controller.signal.aborted) window.location.replace('/login')
      } catch { /* Allow temporary LAN outages without logging the user out. */ }
    }
    void update()
    const timer = setInterval(update, 60_000)
    window.addEventListener('focus', update)
    return () => {
      controller.abort()
      clearInterval(timer)
      window.removeEventListener('focus', update)
    }
  }, [])
  return <Context.Provider value={access}>{children}</Context.Provider>
}

export function PageAccess({ children }: { children: ReactNode }) {
  const { visible } = useAccess()
  const pathname = usePathname()
  if (visible(pathname)) return children
  return <section className="card-elevated p-6 space-y-3" data-access-denied>
    <h1 className="text-xl font-semibold">当前账号无法查看此页面</h1>
    <p>请确认所选账套和业务权限，或联系管理员调整授权。</p>
    <Link href="/" className="btn-secondary">返回总览</Link>
  </section>
}
