export type ActivityView = '证件' | '个人附件' | '考试' | '继续教育' | '变更时间线'
type CertificateRef = { certType: string | null; certNo: string | null }
export type Activity = {
  exams: (CertificateRef & { id: number; regDate: string | null; isPassed: string })[]
  educations: {
    id: number; year: number; attended: boolean; attendedDate: string | null; note: string | null
    certificate: CertificateRef
  }[]
  history: (CertificateRef & {
    id: number; certId: number; action: string
    expiryDate: string | null; prevExpiry: string | null
    changedBy: string | null; changedAt: string; note: string | null
  })[]
}

function certLabel(c: CertificateRef) {
  return [c.certType || '未分类', c.certNo].filter(Boolean).join(' · ')
}

export function DossierActivity({ view, exams, educations, history }: Activity & {
  view: Exclude<ActivityView, '证件' | '个人附件'>
}) {
  const empty = <p className="p-5 text-sm text-slate-600">暂无{view === '变更时间线' ? '证件变更' : view}记录</p>
  const list = 'divide-y divide-slate-100 text-sm tabular-nums break-all'
  if (view === '考试') return !exams.length ? empty : (
    <ul className={list}>
      {exams.map(item => <li key={item.id} className="flex justify-between items-center gap-3 px-5 py-3">
        <div>
          <strong className="font-medium">{certLabel(item)}</strong>
          <p className="text-xs text-slate-500 mt-1">报名日期　{item.regDate || '未填写'}</p>
        </div>
        <span className="shrink-0 text-slate-700">{item.isPassed}</span>
      </li>)}
    </ul>
  )
  if (view === '继续教育') return !educations.length ? empty : (
    <ul className={list}>
      {educations.map(item => <li key={item.id} className="flex items-start gap-3 px-5 py-3">
        <strong className="shrink-0 font-semibold">{item.year} 年</strong>
        <div className="flex-1">
          <span>{certLabel(item.certificate)}</span>
          {item.attendedDate && <p className="text-xs text-slate-600 mt-1">参加日期　{item.attendedDate}</p>}
          {item.note && <p className="text-xs text-slate-600 mt-1">{item.note}</p>}
        </div>
        <span className={`badge shrink-0 ${item.attended ? 'badge-green' : 'badge-slate'}`}>
          {item.attended ? '已参加' : '未参加'}
        </span>
      </li>)}
    </ul>
  )
  return !history.length ? empty : (
    <ol className="px-5 pt-4 text-[13px] tabular-nums break-all">
      {history.map(h => <li key={h.id} className="flex gap-3">
        <div className="flex flex-col items-center">
          <span className={`badge shrink-0 ${h.action === '删除' ? 'badge-red' : h.action === '续期' ? 'badge-amber' : 'badge-blue'}`}>
            {h.action}
          </span>
          <div className="flex-1 w-px bg-slate-200 my-1" />
        </div>
        <div className="pb-4">
          <strong className="font-semibold">{certLabel(h)}</strong>
          <p className="text-slate-600">到期日　{h.prevExpiry && h.prevExpiry !== h.expiryDate && <>{h.prevExpiry} → </>}
            {h.expiryDate || '未填写'}</p>
          {h.note && <p className="text-slate-600">{h.note}</p>}
          <p className="text-xs text-slate-500 mt-1">
            <time dateTime={h.changedAt}>{new Date(h.changedAt).toLocaleString('zh-CN')}</time> · {h.changedBy || '系统'}
          </p>
        </div>
      </li>)}
    </ol>
  )
}
