'use client'

import { accountFetch } from '@/lib/api'
import { useEffect, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { certStatus } from '@/lib/cert-status'
import { todayYMD } from '@/lib/change-log-stats'
import { Modal } from '@/components/Modal'
import { AlertTriangle } from 'lucide-react'

type Cert = { id: number; expiryDate: string | null }
type Counts = { expired: number; urgent: number; warning: number }
type PlanLite = { status: string; plannedDate: string | null }

function notify(c: Counts) {
  try {
    if (typeof Notification === 'undefined') return
    const body = `已过期 ${c.expired} 张 · 30天内到期 ${c.urgent} 张 · 31–90天 ${c.warning} 张`
    const fire = () => new Notification('证件到期提醒', { body })
    if (Notification.permission === 'granted') fire()
    else if (Notification.permission !== 'denied') {
      Notification.requestPermission().then(p => { if (p === 'granted') fire() })
    }
  } catch {
    /* 通知不可用时静默 */
  }
}

export function StartupReminder() {
  const router = useRouter()
  const pathname = usePathname()
  const [counts, setCounts] = useState<Counts | null>(null)
  const [overdueTransfers, setOverdueTransfers] = useState(0)
  const [show, setShow] = useState(false)

  useEffect(() => {
    if (sessionStorage.getItem('cert-reminder-shown')) return
    const controller = new AbortController()
    const { signal } = controller
    ;(async () => {
      try {
        const [certs, plans] = await Promise.all([
          accountFetch('/api/alerts', { signal }).then(r => r.json()).catch(() => []) as Promise<Cert[]>,
          accountFetch('/api/transfer-plans', { signal }).then(r => r.json()).catch(() => []) as Promise<PlanLite[]>,
        ])

        if (signal.aborted) return
        sessionStorage.setItem('cert-reminder-shown', '1')
        const now = new Date()
        const c: Counts = { expired: 0, urgent: 0, warning: 0 }
        if (Array.isArray(certs)) {
          for (const cert of certs) {
            const status = certStatus(cert.expiryDate, now)
            if (status !== 'ok' && status !== 'none') c[status]++
          }
        }

        // 转入转出登记：超过计划日期还未办的待办
        const today = todayYMD(now)
        const overdue = Array.isArray(plans)
          ? plans.filter(p => p.status === 'pending' && p.plannedDate && p.plannedDate < today).length
          : 0

        const hasCertAlerts = c.expired + c.urgent + c.warning > 0
        if (!hasCertAlerts && overdue === 0) return

        if (hasCertAlerts) setCounts(c)
        setOverdueTransfers(overdue)
        // 总览已列出全部预警和超期转入转出，不遮挡正在查看的清单。
        if (pathname !== '/') setShow(true)
        if (c.expired + c.urgent > 0) notify(c)
      } catch {
        /* 静默 */
      }
    })()
    return () => controller.abort()
  }, [pathname])

  if (!show) return null

  const total = counts ? counts.expired + counts.urgent + counts.warning : 0
  const close = () => setShow(false)

  return (
    <Modal title="启动提醒" onClose={close} size="sm" closeOnBackdrop>
        <div className="px-6 pt-6 pb-2 flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center flex-shrink-0">
            <AlertTriangle size={20} strokeWidth={1.7} className="text-amber-600" aria-hidden="true" />
          </div>
          <div>
            <p className="text-sm text-slate-600 leading-relaxed">
              {total > 0 && `有 ${total} 张证件需要关注`}
              {total > 0 && overdueTransfers > 0 && ' · '}
              {overdueTransfers > 0 && `${overdueTransfers} 条转入转出登记已超期`}
            </p>
          </div>
        </div>

        {counts && (
          <div className="px-6 py-3 grid grid-cols-3 gap-3">
            <div className="rounded-lg border border-slate-200 bg-white p-3 text-center">
              <div className="text-2xl font-bold text-red-600 tabular-nums">{counts.expired}</div>
              <div className="text-xs text-slate-500 mt-0.5">已过期</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-3 text-center">
              <div className="text-2xl font-bold text-orange-600 tabular-nums">{counts.urgent}</div>
              <div className="text-xs text-slate-500 mt-0.5">30 天内</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-3 text-center">
              <div className="text-2xl font-bold text-amber-600 tabular-nums">{counts.warning}</div>
              <div className="text-xs text-slate-500 mt-0.5">31–90 天</div>
            </div>
          </div>
        )}

        {overdueTransfers > 0 && (
          <div className="px-6 pb-2">
            <button
              onClick={() => { close(); router.push('/transfers') }}
              className="w-full flex items-center justify-between rounded-xl border border-red-100 bg-red-50/60 px-4 py-3 hover:bg-red-50 transition-colors"
            >
              <span className="text-xs font-semibold text-red-600">
                {overdueTransfers} 条转入/转出登记已超过计划日期
              </span>
              <span className="text-xs text-red-400">去处理 →</span>
            </button>
          </div>
        )}

        <div className="px-6 pb-6 pt-2 flex gap-3">
          <button onClick={close} className="btn-secondary flex-1">知道了</button>
          {total > 0 && (
            <button onClick={() => { close(); router.push('/alerts') }} className="btn-primary flex-1">查看预警清单</button>
          )}
        </div>
    </Modal>
  )
}
