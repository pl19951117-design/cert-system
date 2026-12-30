'use client'

import { useAccess } from '@/components/access-provider'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeftRight, Bell, CalendarClock, ChevronRight, ClipboardCheck, FileBadge,
  GraduationCap, RefreshCw, Scale, ShieldAlert,
} from 'lucide-react'
import { accountFetch, WORK_CHANGED } from '@/lib/api'
import { alertsTotal, workTotal, type WorkSummary } from '@/lib/work-items'
import { Modal } from './Modal'
import { ReminderSwitch, StartupReminder } from './startup-reminder'
import './work-center.css'

type WorkState = {
  summary: WorkSummary | null
  failed: boolean
  loading: boolean
  show: () => void
  refresh: () => void
  open: boolean
}
const WorkContext = createContext<WorkState | null>(null)

export function useWorkCenter() {
  const value = useContext(WorkContext)
  if (!value) throw new Error('WorkProvider missing')
  return value
}

export function WorkProvider({ userId, account, initial, children }: {
  userId: number; account: string; initial: WorkSummary | null; children: ReactNode
}) {
  const [summary, setSummary] = useState(initial)
  const [failed, setFailed] = useState(!!account && !initial)
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const last = useRef(initial)
  const pathname = usePathname()
  const router = useRouter()

  const refresh = useCallback(async () => {
    if (!account) return
    controller.current?.abort()
    const request = new AbortController()
    controller.current = request
    const timer = window.setTimeout(() => request.abort(), 15000)
    setLoading(true)
    try {
      const response = await accountFetch('/api/work-items', { cache: 'no-store', signal: request.signal })
      if (!response.ok) throw new Error('work summary unavailable')
      const next: WorkSummary = await response.json()
      if (controller.current !== request || request.signal.aborted) return
      const previous = last.current
      last.current = next
      setSummary(next)
      setFailed(false)
      // 日期或预警数量变化时，同步更新总览上由服务器渲染的证件清单。
      if (pathname === '/' && previous && (next.today !== previous.today || next.expired !== previous.expired ||
        next.urgent !== previous.urgent || next.warning !== previous.warning)) router.refresh()
    } catch {
      if (controller.current === request) setFailed(true)
    } finally {
      window.clearTimeout(timer)
      if (controller.current === request) {
        controller.current = null
        setLoading(false)
      }
    }
  }, [account, pathname, router])

  useEffect(() => {
    if (!account) return
    let debounce: number
    const queue = () => {
      window.clearTimeout(debounce)
      debounce = window.setTimeout(refresh, 180)
    }
    const onVisible = () => { if (!document.hidden) queue() }
    const onChange = (event: Event) => {
      if ((event as CustomEvent<string>).detail === account) queue()
    }
    // 路由切换不会重新挂载 Next 布局。切换页面、前台恢复、同账套保存后同步。
    queue()
    window.addEventListener(WORK_CHANGED, onChange)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    const interval = window.setInterval(onVisible, 60_000)
    return () => {
      window.clearTimeout(debounce)
      window.clearInterval(interval)
      controller.current?.abort()
      controller.current = null
      window.removeEventListener(WORK_CHANGED, onChange)
      window.removeEventListener('focus', onVisible)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [account, refresh])

  const show = useCallback(() => { setOpen(true); void refresh() }, [refresh])
  const close = useCallback(() => setOpen(false), [])
  return (
    <WorkContext.Provider value={{ summary, failed, loading, show, refresh, open }}>
      {children}
      {account && <StartupReminder userId={userId} account={account} summary={failed ? null : summary} onOpen={show} />}
      {account && open && (
        <Modal title="待办中心" size="md" onClose={close} closeOnBackdrop cardClassName="work-dialog">
          <div className="work-dialog-body">
            <header>
              <strong title={account}>{account}</strong>
              {summary && <time dateTime={summary.today}>{summary.today}</time>}
              <button type="button" disabled={loading} onClick={refresh} aria-label="刷新待办"><RefreshCw size={15} aria-hidden />刷新</button>
            </header>
            <WorkList onChoose={close} />
            {summary && !failed && (
              <div className="work-shortcuts">
                {summary.expired > 0 && <Link href="/alerts?status=expired" onClick={close}>已过期 {summary.expired} 本</Link>}
                {summary.urgent > 0 && <Link href="/alerts?status=urgent" onClick={close}>30 天内到期 {summary.urgent} 本</Link>}
                {summary.warning > 0 && <Link href="/alerts?status=warning" onClick={close}>31–90 天到期 {summary.warning} 本</Link>}
                {summary.reminderDays !== 30 && summary.reminderCount > 0 && <Link href="/alerts?status=reminder" onClick={close}>{summary.reminderDays} 天内到期 {summary.reminderCount} 本</Link>}
                {summary.overdueReplies > 0 && <Link href={`/safety-inspections?task=overdue-reply&today=${summary.today}`} onClick={close}>整改超期 {summary.overdueReplies} 条</Link>}
                {summary.overdueTransfers > 0 && <Link href={`/transfers?task=overdue&today=${summary.today}`} onClick={close}>转入转出超期 {summary.overdueTransfers} 条</Link>}
              </div>
            )}
            <ReminderSwitch account={account} userId={userId} />
          </div>
        </Modal>
      )}
    </WorkContext.Provider>
  )
}

export function WorkBell({ disabled }: {disabled: boolean}) {
  const { summary, show, open, failed } = useWorkCenter()
  const total = summary && !failed ? workTotal(summary) : null
  const label = disabled ? '请先选择账套' : failed ? '待办加载失败，点击重试' : `待办中心，共 ${total ?? 0} 项`
  return (
    <button className="work-bell" data-work-bell type="button" disabled={disabled}
      aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={open} onClick={show}>
      <Bell size={18} strokeWidth={1.8} aria-hidden />
      <span>待办</span>
      {(failed || !!total) && <b aria-hidden>{failed ? '!' : total && total > 99 ? '99+' : total}</b>}
    </button>
  )
}

function WorkList({ onChoose }: {onChoose?: () => void}) {
  const { visible } = useAccess()
  const { summary: s, failed, loading, refresh } = useWorkCenter()
  if (!s || failed) return <div role="status" className="work-retry">
    {loading ? '正在同步待办…' : <>待办暂时无法加载<button type="button" onClick={refresh}>重新加载</button></>}
  </div>
  const items = [
    { key: 'alerts', icon: ShieldAlert, text: '到期预警', count: alertsTotal(s), unit: '本', href: '/alerts',
      note: s.expired ? `过期 ${s.expired}` : '', late: s.expired > 0 },
    { key: 'hearing', icon: CalendarClock, text: '7 天内开庭', count: s.hearings, unit: '件', href: '/legal-cases?task=hearing&today=' + s.today },
    { key: 'reply', icon: ClipboardCheck, text: '整改待回复', count: s.rectifications, unit: '条', href: '/safety-inspections?task=reply',
      note: s.overdueReplies ? `超期 ${s.overdueReplies}` : '', late: s.overdueReplies > 0 },
    { key: 'open', icon: Scale, text: '未结案', count: s.openCases, unit: '件', href: '/legal-cases?task=open' },
    { key: 'exam', icon: FileBadge, text: '考试通过待取证', count: s.passedExams, unit: '人次', href: '/exams?filter=已通过' },
    { key: 'education', icon: GraduationCap, text: `${s.educationYear} 年继续教育`, count: s.education, unit: '本', href: `/education?year=${s.educationYear}&task=pending` },
    { key: 'transfer', icon: ArrowLeftRight, text: '转入转出待办', count: s.transfers, unit: '条', href: '/transfers?task=pending',
      note: s.overdueTransfers ? `超期 ${s.overdueTransfers}` : '', late: s.overdueTransfers > 0 },
  ].filter(item => visible(item.href))
  if (!items.length) return <p className="work-caption">当前没有可查看的待办。</p>
  const duplicateCases = s.hearings - s.unclassifiedHearings
  return (
    <>
      <nav data-work-list aria-label="按事项查看待办" aria-busy={loading}>
        {items.map(({key, icon: Icon, text, count, unit, href, note, late}) => (
          <Link href={href} data-task={key} key={key} prefetch={false} onClick={onChoose}
            className={count === 0 ? 'work-clear' : late ? 'work-late' : undefined}>
            <Icon size={16} strokeWidth={1.8} aria-hidden />
            <span>{text}{note && <small>{note}</small>}</span>
            <b>{count}</b><em>{unit}</em><ChevronRight size={14} aria-hidden />
          </Link>
        ))}
      </nav>
      {duplicateCases > 0 && <p className="work-caption">近期开庭中有 {duplicateCases} 件未结案，合计只计一次。</p>}
    </>
  )
}

export function WorkOverview() {
  const { summary, failed, show } = useWorkCenter()
  const total = summary && !failed ? workTotal(summary) : null
  return (
    <section className="work-overview card-elevated">
      <header>
        <h2>待办事项</h2>
        <button type="button" onClick={show} aria-haspopup="dialog">
          {total === null ? '查看待办' : total ? `共 ${total} 项` : '暂无待办'}<ChevronRight size={15} aria-hidden />
        </button>
      </header>
      <WorkList />
    </section>
  )
}
