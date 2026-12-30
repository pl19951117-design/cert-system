'use client'

import { useAccess } from '@/components/access-provider'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, ClipboardCheck, Scale } from 'lucide-react'
import type { computeBusinessYearStats } from '@/lib/business-year-stats'

export function BusinessYearSummary({ stats, currentYear }: { stats: ReturnType<typeof computeBusinessYearStats>; currentYear: string }) {
  const { can } = useAccess()
  const safety = can('safety'), cases = can('legal')
  const [year, setYear] = useState(currentYear)
  const selected = stats.years.find(row => row.year === year) ?? stats.years[0]
  if (!selected || (!safety && !cases)) return null
  const { projects, prosecutions, defenses, unclassified } = selected
  const total = prosecutions + defenses + unclassified
  const legal = '/legal-cases?year=' + selected.year
  return (
    <section className="year-summary card-elevated" aria-label="安全与法务年度统计">
      <header>
        <h2>{safety && cases ? '安全与法务年度统计' : safety ? '安全年度统计' : '法务年度统计'}</h2>
        <select className="input-refined" aria-label="统计年度" value={selected.year} onChange={e => setYear(e.target.value)}>
          {stats.years.map(row => <option key={row.year} value={row.year}>{row.year} 年</option>)}
        </select>
      </header>
      <div aria-live="polite">
        {safety && <><Link className="annual-link" href={'/safety-inspections?year=' + selected.year}>
          <ClipboardCheck size={17} aria-hidden />年度检查项目
          <strong>{projects}</strong>个<ArrowUpRight size={14} aria-hidden />
        </Link>
        <p>按检查时间统计，同名项目只计一次</p></>}
        {cases && <><Link className="annual-link" href={legal}>
          <Scale size={17} aria-hidden />年度法务案件
          <strong>{total}</strong>件<ArrowUpRight size={14} aria-hidden />
        </Link>
        <p>按开庭时间统计</p>
        <div className="case-comparison">
          <Link href={{ pathname: '/legal-cases', query: { year: selected.year, category: '起诉' } }}>起诉 <b>{prosecutions}</b> 件</Link>
          <Link href={{ pathname: '/legal-cases', query: { year: selected.year, category: '应诉' } }}>应诉 <b>{defenses}</b> 件</Link>
          {unclassified > 0 && <span>未分类 {unclassified} 件</span>}
        </div>
        {total > 0 && <div className="case-split" aria-hidden>
          <i style={{width: prosecutions / total * 100 + '%'}} />
          <i style={{width: defenses / total * 100 + '%'}} />
        </div>}</>}
      </div>
      {(stats.undatedCases > 0 || stats.undatedInspections > 0) && (
        <footer>
          未填日期，未计入年度统计
          <div>{safety && <Link href="/safety-inspections?year=undated">检查 {stats.undatedInspections} 条</Link>}
            {cases && <Link href="/legal-cases?year=undated">案件 {stats.undatedCases} 件</Link>}</div>
        </footer>
      )}
    </section>
  )
}
