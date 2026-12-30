'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, ChevronLeft, ChevronRight, ListFilter, Search, ShieldCheck } from 'lucide-react'
import { remainingText, statusLabel } from '@/lib/cert-status'
import { filterQueue, type QueueEntry, type QueueFilter } from '@/lib/expiry-queue'
import { FOLLOW_STATUSES } from '@/lib/follow-ups'
import './expiry-queue.css'

const badges = { expired: 'badge-red', urgent: 'badge-orange', warning: 'badge-amber', ok: 'badge-green' }

type Props = {
  rows: QueueEntry[]
  overview?: boolean
  initialFilter?: QueueFilter
  initialQuery?: string
  reminderDays?: number
  onFollow?: (row: QueueEntry) => void
  exportRows?: (entries: QueueEntry[], grouped: boolean) => void
}

export function ExpiryQueue({ rows, overview, initialFilter = 'alert', initialQuery = '', reminderDays = 30, onFollow, exportRows }: Props) {
  const [filter, setFilter] = useState(initialFilter)
  const [query, setQuery] = useState(initialQuery)
  const [org, setOrg] = useState('')
  const [manager, setManager] = useState('')
  const [progress, setProgress] = useState('')
  const [page, setPage] = useState(1)
  const orgs = useMemo(() => overview ? [] : [...new Set(rows.map(r => r.orgName).filter((org): org is string => !!org))], [overview, rows])
  const managers = useMemo(() => overview ? [] : [...new Set(rows.map(row => row.manager?.trim() || '未填写'))], [overview, rows])
  const { filtered, counts, reminders } = useMemo(
    () => filterQueue(rows, filter, query, org, manager, progress, reminderDays),
    [rows, filter, query, org, manager, progress, reminderDays],
  )
  const perPage = overview ? 6 : 30
  const pages = Math.max(1, Math.ceil(filtered.length / perPage))
  const current = Math.min(page, pages)
  const start = (current - 1) * perPage
  const entries = filtered.slice(start, start + perPage)
  const params = new URLSearchParams()
  if (filter !== 'alert') params.set('status', filter)
  if (query.trim()) params.set('q', query.trim())
  const filters: [QueueFilter, string][] = [
    ['alert', overview ? '全部关注' : '全部预警'], ['expired', '已过期'], ['urgent', '30 天内'], ['warning', '31–90 天'],
  ]
  if (!overview) filters.push(['ok', '正常'], ['all', '全部证件'], ['reminder', `提醒期 · ${reminderDays} 天`])
  const isFiltered = Boolean(query || org || manager || progress || filter !== 'alert')
  function reset() {
    setPage(1)
    setQuery('')
    setOrg('')
    setManager('')
    setProgress('')
    setFilter('alert')
  }

  return (
    <section className={`duty-queue${overview ? ' queue-preview' : ' queue-full'}`} aria-labelledby="queue-title">
      <header className="duty-heading">
        <h2 id="queue-title">{overview ? '证件关注清单' : '证件有效期清单'}</h2>
        {overview ? (
          <Link className="duty-action" href={params.size ? '/alerts?' + params : '/alerts'}>
            {isFiltered ? '查看筛选结果' : '全部预警'} <ArrowUpRight size={16} aria-hidden />
          </Link>
        ) : (
          exportRows && <div className="queue-exports">
            <button className="btn-secondary" disabled={!filtered.length} onClick={() => exportRows?.(filtered, true)}>按负责人分表</button>
            <button className="btn-primary" disabled={!filtered.length} onClick={() => exportRows?.(filtered, false)}>导出数据</button>
          </div>
        )}
      </header>
      <div className="queue-tools">
        <div className="duty-status" role="group" aria-label="按有效期筛选">
          {filters.map(([key, label]) =>
            <button key={key} aria-pressed={key === filter} data-status={key}
              onClick={() => { setPage(1); setFilter(key) }}>
              {label}<b>{key === 'reminder' ? reminders : counts[key]}</b>
            </button>
          )}
        </div>
        <div className="queue-fields">
          <label className="queue-search">
            <Search size={15} aria-hidden />
            <input type="search" aria-label="搜索姓名、证件、建制或负责人" placeholder="姓名或证件编号"
              value={query} onChange={e => { setPage(1); setQuery(e.target.value) }} />
          </label>
          {!overview && (
            <select className="input-refined" value={org} aria-label="归属建制"
              onChange={e => { setPage(1); setOrg(e.target.value) }}>
              <option value="">全部建制</option>
              {orgs.map(value => <option key={value} value={value}>{value}</option>)}
            </select>
          )}
          {!overview && <>
            <select className="input-refined" aria-label="负责人" value={manager}
              onChange={e => { setPage(1); setManager(e.target.value) }}>
              <option value="">全部负责人</option>
              {managers.map(value => <option key={value}>{value}</option>)}
            </select>
            <select className="input-refined" aria-label="跟进状态" value={progress}
              onChange={e => { setPage(1); setProgress(e.target.value) }}>
              <option value="">全部跟进状态</option>
              {['未跟进', ...FOLLOW_STATUSES].map(value => <option key={value}>{value}</option>)}
            </select>
          </>}
          {!overview && <button disabled={!isFiltered} className="btn-secondary" onClick={reset}>重置</button>}
        </div>
      </div>
      {entries.length ? (
        <div className="duty-scroll" tabIndex={0} aria-label="证件按到期日期升序排列">
          <table className="duty-table">
            <thead><tr>
              <th scope="col">姓名 / 归属建制</th>
              <th scope="col">证件类别 / 编号</th>
              {!overview && <th scope="col">负责人</th>}
              {onFollow && <th scope="col" className="queue-follow-cell">跟进 / 经办人</th>}
              <th scope="col" aria-sort="ascending">到期日期</th>
              <th scope="col">状态</th>
              <th scope="col">剩余天数</th>
            </tr></thead>
            <tbody>{entries.map(row => {
              const unit = [row.orgName, overview && row.manager].filter(Boolean).join(' · ')
              return <tr key={row.id}>
                <td>
                  <Link href={`/personnel/${row.personId}`} title={row.name}>{row.name}</Link>
                  <small title={unit}>{unit || '—'}</small>
                </td>
                <td>
                  <span className="queue-type" title={row.certType || undefined}>{row.certType || '—'}</span>
                  <small title={row.certNo || undefined}>{row.certNo || '—'}</small>
                </td>
                {!overview && <td>{row.manager || '—'}</td>}
                {onFollow && <td className="queue-follow-cell">
                  <button type="button" className="queue-follow" data-progress={row.followUp?.status}
                    aria-label={`${row.name} · ${row.certNo || row.certType || '证件'} · ${row.followUp?.status ?? '未跟进'}`}
                    onClick={() => onFollow(row)}>{row.followUp?.status ?? '未跟进'}</button>
                  {row.followUp && <small title={row.followUp.handler}>{row.followUp.handler}</small>}
                </td>}
                <td><time dateTime={row.expiryDate ?? undefined}>{row.expiryDate}</time></td>
                <td><span className={`badge ${badges[row.status]}`}>{statusLabel[row.status]}</span></td>
                <td className={`queue-days days-${row.status}`}>{remainingText(row.days)}</td>
              </tr>
            })}</tbody>
          </table>
        </div>
      ) : (
        <div className="queue-empty">
          {isFiltered ? <ListFilter size={24} aria-hidden /> : <ShieldCheck size={28} aria-hidden />}
          <h3>{isFiltered ? '没有符合筛选条件的证件' : '当前没有需要关注的证件'}</h3>
          {isFiltered ? <button onClick={reset}>清除筛选</button> : <Link href="/personnel">查看人员证件</Link>}
        </div>
      )}
      {!!entries.length && <footer className="queue-footer">
        <span role="status">第 {start + 1}–{start + entries.length} 条，共 {filtered.length} 条</span>
        {pages > 1 && <div>
          <button aria-label="上一页" disabled={current <= 1} onClick={() => setPage(current - 1)}><ChevronLeft size={15} /></button>
          <span>{current} / {pages}</span>
          <button aria-label="下一页" disabled={current >= pages} onClick={() => setPage(current + 1)}><ChevronRight size={15} /></button>
        </div>}
      </footer>}
    </section>
  )
}
