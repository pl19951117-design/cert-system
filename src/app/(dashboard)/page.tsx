import { canAccess } from '@/lib/access'
import './overview.css'
import { WorkOverview } from '@/components/work-center'
import { ExpiryQueue } from '@/components/expiry-queue'
import { BusinessYearSummary } from '@/components/business-year-summary'
import { computeBusinessYearStats } from '@/lib/business-year-stats'
import { AlignedTable } from '@/components/aligned-table'
import Link from 'next/link'
import { getSession, getDashboardAccounts } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { redirect } from 'next/navigation'
import { getAge, expiryList } from '@/lib/cert-status'
import { DashboardCharts } from '@/components/dashboard-charts'
import { MonthlyChangeChart } from '@/components/monthly-change-chart'
import { DataReportLauncher } from '@/components/data-report-modal'
import { computeCertSocialStats } from '@/lib/cert-social-stats'
import { CHANGE_TYPES, computeMonthlyChange, reconstructTotals, todayYMD } from '@/lib/change-log-stats'
import { Sparkline } from '@/components/sparkline'
import { computeExamStats } from '@/lib/exam-stats'
import { ArrowUpRight, CircleAlert, FileCheck2, ShieldCheck, Users, CalendarDays } from 'lucide-react'

export default async function DashboardPage() {
  const actor = await getSession()
  if (!actor) redirect('/login')
  const personnel = canAccess(actor, 'personnel')
  const examsAllowed = canAccess(actor, 'exams')
  const { account } = await getDashboardAccounts()

  if (!account) {
    return (
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 mb-2">总览看板</h1>
        <p className="text-slate-500">{actor.role === 'super_admin' ? '暂无账套，请先在系统管理中创建账套。' : '尚未分配可用账套，请联系管理员。'}</p>
      </div>
    )
  }

  const nowDate = new Date()
  const now = nowDate.getFullYear()
  const [people, certs, exams, inspections, legalCases] = await Promise.all([
    !personnel ? [] : prisma.person.findMany({
      where: { accountId: account, deletedAt: null },
      select: { idCard: true, birthYear: true, socialSecurity: true, orgName: true },
    }),
    !personnel ? [] : prisma.certificate.findMany({
      where: { deletedAt: null, person: { accountId: account, deletedAt: null } },
      select: { id: true, certType: true, certNo: true, expiryDate: true,
        person: { select: { id: true, name: true, orgName: true, manager: true, socialSecurity: true } } },
    }),
    !examsAllowed ? [] : prisma.exam.findMany({
      where: { accountId: account },
      select: { isPassed: true, certType: true, personId: true, certLinked: true, regDate: true },
    }),
    !canAccess(actor, 'safety') ? [] : prisma.safetyInspection.findMany({ where: { accountId: account }, select: { projectName: true, inspectionDate: true } }),
    !canAccess(actor, 'legal') ? [] : prisma.legalCase.findMany({ where: { accountId: account }, select: { businessCategory: true, hearingDate: true } }),
  ])
  const today = todayYMD(nowDate)
  const businessStats = computeBusinessYearStats(inspections, legalCases, String(now))
  // 考试情况（报名 / 通过率 / 按类别 / 待准入人员库）
  const examStats = computeExamStats(exams)

  const { counts, rows } = expiryList(certs, nowDate)
  const { expired, urgent, warning } = counts
  const alertCerts = rows.flatMap(({cert, days, status}) => status === 'ok' ? [] : [{
    id: cert.id, certNo: cert.certNo, certType: cert.certType, expiryDate: cert.expiryDate, days, status,
    personId: cert.person.id, name: cert.person.name, orgName: cert.person.orgName, manager: cert.person.manager,
  }])
  const alertN = alertCerts.length

  const socialMap = new Map<string, number>()
  for (const p of people) {
    const key = p.socialSecurity?.trim() || '未填写'
    socialMap.set(key, (socialMap.get(key) || 0) + 1)
  }
  const socialData = Array.from(socialMap, ([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value)

  const ageBuckets = { '30岁以下': 0, '31-40岁': 0, '41-50岁': 0, '51-60岁': 0, '60岁以上': 0, '未知': 0 }
  for (const p of people) {
    const age = getAge(p.idCard, p.birthYear)
    if (age === null) ageBuckets['未知']++
    else if (age <= 30) ageBuckets['30岁以下']++
    else if (age <= 40) ageBuckets['31-40岁']++
    else if (age <= 50) ageBuckets['41-50岁']++
    else if (age <= 60) ageBuckets['51-60岁']++
    else ageBuckets['60岁以上']++
  }
  const ageData = Object.entries(ageBuckets)
    .filter(([, v]) => v > 0)
    .map(([name, value]) => ({ name, value }))

  // 证件 × 社保 聚合（总数、缴纳社保数、占比；以及按类型分组的同口径数据）
  const certSocial = computeCertSocialStats(certs)

  // 每月新增 / 减少证件（近 12 个月，含当月）—— 仅取窗口内的相关行，减少 IO
  const sinceDate = new Date(nowDate.getFullYear(), nowDate.getMonth() - 11, 1)
  const sinceStr = `${sinceDate.getFullYear()}-${String(sinceDate.getMonth() + 1).padStart(2, '0')}-01`
  const monthlyRows = !personnel ? [] : await prisma.changeLog.findMany({
    where: {
      accountId: account,
      changeType: { in: [CHANGE_TYPES.CERT_ADD, CHANGE_TYPES.CERT_REMOVE, CHANGE_TYPES.PERSON_ADD, CHANGE_TYPES.PERSON_REMOVE] },
      changeDate: { gte: sinceStr },
    },
    select: { changeType: true, certType: true, changeDate: true },
  })
  const monthly = computeMonthlyChange(monthlyRows, { now: nowDate, months: 12 })
  const thisMonth = monthly[monthly.length - 1] ?? { added: 0, removed: 0 }
  const peopleMonthly = computeMonthlyChange(monthlyRows, {
    now: nowDate, months: 12,
    kinds: { add: CHANGE_TYPES.PERSON_ADD, remove: CHANGE_TYPES.PERSON_REMOVE },
  })
  // 趋势小图：由当前总数 + 逐月增减倒推每月末的总数
  const certTrend = reconstructTotals(certs.length, monthly)
  const peopleTrend = reconstructTotals(people.length, peopleMonthly)
  const orgCount = new Set(people.map(p => p.orgName).filter(Boolean)).size

  return (
    <div className="overview-page">
      <div className="page-header overview-header">
        <h1>总览看板</h1>
        <time dateTime={today}>
          <CalendarDays size={15} aria-hidden />
          {nowDate.toLocaleDateString('zh-CN', {year:'numeric', month:'long', day:'numeric', weekday:'long'})}
        </time>
        {canAccess(actor, 'personnel', 'export') && <DataReportLauncher />}
      </div>

      {personnel && <section className="overview-metrics" aria-label="账套核心指标">
        <Link href="/personnel" className="overview-metric">
          <div className="metric-label"><FileCheck2 size={17} aria-hidden="true" />证件总数</div>
          <div className="metric-number">{certs.length}<span>本</span></div>
          <div className="metric-foot"><span>本月 <b>+{thisMonth.added}</b> / −{thisMonth.removed}</span><Sparkline values={certTrend} width={88} height={24} color="#006f72" label="近 12 个月证件总数趋势" /></div>
        </Link>
        <Link href="/personnel" className="overview-metric">
          <div className="metric-label"><Users size={17} aria-hidden="true" />在册人员</div>
          <div className="metric-number">{people.length}<span>人</span></div>
          <div className="metric-foot"><span>{orgCount} 个建制 · 人均 {people.length ? (certs.length / people.length).toFixed(1) : 0} 证</span><Sparkline values={peopleTrend} width={60} height={24} color="#527a95" label="近 12 个月员工数趋势" /></div>
        </Link>
        <a href="#coverage" className="overview-metric">
          <div className="metric-label"><ShieldCheck size={17} aria-hidden="true" />证件参保率</div>
          <div className="metric-number">{certSocial.paidPct.toFixed(1)}<span>%</span></div>
          <div className="metric-foot"><span>{certSocial.paid} / {certSocial.total} 本已缴社保</span>
            <span className="metric-gauge" aria-hidden><i style={{width: certSocial.paidPct + '%'}} /></span>
          </div>
        </a>
        <Link href="/alerts" className="overview-metric">
          <div className="metric-label"><CircleAlert size={17} aria-hidden="true" />需关注证件</div>
          <div className={`metric-number ${alertN > 0 ? 'metric-attention' : ''}`}>{alertN}<span>本</span></div>
          <div className="metric-foot"><span>已过期 {expired} · 90 天内 {urgent + warning}</span><ArrowUpRight size={16} aria-hidden="true" /></div>
        </Link>
      </section>}

      <div className={personnel ? 'overview-work' : 'grid grid-cols-1 gap-4 lg:grid-cols-2'}>
        {!personnel && <section className="card-elevated p-5 space-y-4">
          <h2 className="font-semibold">业务台账</h2>
          <div className="flex gap-3 flex-wrap">
            {canAccess(actor, 'safety') && <Link className="btn-secondary" href="/safety-inspections">安全检查</Link>}
            {canAccess(actor, 'legal') && <Link className="btn-secondary" href="/legal-cases">法务案件</Link>}
            {examsAllowed && <><Link className="btn-secondary" href="/exams">考试报名</Link><Link className="btn-secondary" href="/education">继续教育</Link></>}
            {canAccess(actor, 'files') && <Link className="btn-secondary" href="/shared-files">文件共享</Link>}
            {!examsAllowed && !canAccess(actor, 'legal') && !canAccess(actor, 'safety') && !canAccess(actor, 'files') && <p>尚未分配业务权限，请联系管理员。</p>}
          </div>
        </section>}
        {personnel && <ExpiryQueue rows={alertCerts} overview />}
        <div className="overview-side">
          <WorkOverview />
          <BusinessYearSummary stats={businessStats} currentYear={String(now)} />
        </div>
      </div>

      {personnel && <section className="overview-trend-panel card-elevated">
        <MonthlyChangeChart data={monthly} embedded />
      </section>}

      <div className="overview-details-grid">
        {personnel && <section className="card-elevated overview-table-panel" id="coverage">
          <div className="panel-heading"><div><h2>证件与社保</h2><p>按证件类别查看社保覆盖情况</p></div><span className="panel-pill">{certSocial.paidPct.toFixed(1)}% 已参保</span></div>
          <div className="overflow-x-auto">
            <AlignedTable columns={['证件类别','证件总数','已缴社保','参保率']} className="table-premium w-full"><caption className="sr-only">当前账套按证件类别统计的社保缴纳情况</caption>
              <thead><tr><th>证件类别</th><th className="text-right">证件总数</th><th className="text-right">已缴社保</th><th className="text-right">参保率</th></tr></thead>
              <tbody>{certSocial.byType.length ? certSocial.byType.map(row => (
                <tr key={row.type}><td><span className="cert-type-token">{row.type}</span></td><td className="text-right">{row.total}</td><td className="text-right">{row.paid}</td><td className="text-right"><span className="inline-rate"><i aria-hidden="true"><i style={{width: `${Math.min(100, row.paidPct)}%`}} /></i>{row.paidPct.toFixed(1)}%</span></td></tr>
              )) : <tr><td colSpan={4} className="!py-10 text-center">暂无证件数据</td></tr>}</tbody>
            </AlignedTable>
          </div>
          <div className="panel-footer">按持有人的社保情况统计<Link href="/personnel">查看人员台账<ArrowUpRight size={13} aria-hidden="true" /></Link></div>
        </section>}
        {examsAllowed && <section className="card-elevated overview-table-panel">
          <div className="panel-heading"><div><h2>考试与取证</h2><p>今年报名 {examStats.thisYear} 人次 · 已取证 {examStats.certified} 人次</p></div><Link href="/exams" className="panel-text-link">查看报名<ArrowUpRight size={14} aria-hidden="true" /></Link></div>
          <div className="exam-summary-row">
            {[
              {label:'报名人次',value:examStats.total}, {label:'待考',value:examStats.pending},
              {label:'通过',value:examStats.passed + examStats.certified}, {label:'未通过',value:examStats.failed},
            ].map(item => <div key={item.label}><span>{item.label}</span><strong>{item.value}</strong></div>)}
          </div>
          <div className="overflow-x-auto"><AlignedTable columns={['类别','报名','待考','通过','未通过','通过率']} className="table-premium w-full"><caption className="sr-only">按证件类别统计的考试报名及通过情况</caption>
            <thead><tr><th>类别</th><th className="text-right">报名</th><th className="text-right">待考</th><th className="text-right">通过</th><th className="text-right">未通过</th><th className="text-right">通过率</th></tr></thead>
            <tbody>{examStats.byType.length ? examStats.byType.map(row => <tr key={row.type}><td><span className="cert-type-token">{row.type}</span></td><td className="text-right">{row.total}</td><td className="text-right">{row.pending}</td><td className="text-right">{row.passed}</td><td className="text-right">{row.failed}</td><td className="text-right">{row.passed + row.failed ? `${row.passRate.toFixed(1)}%` : '—'}</td></tr>) : <tr><td colSpan={6} className="!py-10 text-center">暂无考试报名</td></tr>}</tbody>
          </AlignedTable></div>
          <div className="panel-footer">
            <Link href="/exams?filter=待准入">待准入人员库 {examStats.pendingAdmission} 人次<ArrowUpRight size={13} aria-hidden /></Link>
            <span>{examStats.decided} 人次已出结果 · 通过率 <b>{examStats.passRate.toFixed(1)}%</b></span>
          </div>
        </section>}
      </div>

      {personnel && <DashboardCharts socialData={socialData} ageData={ageData} />}


    </div>
  )
}
