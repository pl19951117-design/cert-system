'use client'

import { useAccess } from '@/components/access-provider'

import Link from 'next/link'
import { useMemo, useState } from 'react'
import { Modal } from '@/components/Modal'
import { AlignedTable } from '@/components/aligned-table'
import { toast } from '@/components/toast'
import { accountFetch } from '@/lib/api'
import { EXAM_STATUS } from '@/lib/exam-stats'
import { examProgress, examRates } from '@/lib/exam-workflow'
import type { ExamSnapshot } from '@/server/exams/schemas'

type ToolProps = { exams: ExamSnapshot[]; onClose: () => void }

export function ExamTimeline({ exam, onClose }: {exam: ExamSnapshot; onClose: () => void}) {
  const { can } = useAccess()
  return (
    <Modal title={`办理进度 · ${exam.name || '未填写姓名'}`} onClose={onClose} size="sm" closeOnBackdrop>
      <div className="exam-tool-body">
        <p>{[exam.orgName, exam.manager, exam.certType].filter(Boolean).join(' · ') || '报名资料待补全'}</p>
        <dl className="exam-stages">
          {examProgress(exam).map(([stage, value]) => <div key={stage}>
            <dt>{stage}</dt>
            <dd>{stage === '人员库' && exam.personId && can('personnel') ?
              <Link href={`/personnel/${exam.personId}`}>查看人员档案</Link> : value}</dd>
          </div>)}
        </dl>
        {exam.certLinked && <p>证件已入库。再次登记取证不会重复生成，资料修改请前往人员库。</p>}
      </div>
    </Modal>
  )
}

export function ExamRates({ exams, onClose }: ToolProps) {
  const [dimension, setDimension] = useState<'orgName' | 'manager'>('orgName')
  const [year, setYear] = useState('')
  const years = Array.from(new Set(exams.map(e => e.regDate?.slice(0, 4) || 'undated'))).sort().reverse()
  const groups = useMemo(() => examRates(exams, dimension, year), [exams, dimension, year])
  const cols = [dimension === 'orgName' ? '归属建制' : '负责人', '报名', '待考', '通过', '未通过', '通过率']
  return (
    <Modal title="考试通过率" size="lg" onClose={onClose} closeOnBackdrop>
      <div className="exam-tool-body">
        <div className="exam-tools">
          <div className="segmented" role="group" aria-label="统计维度">
            <button aria-pressed={dimension === 'orgName'} onClick={() => setDimension('orgName')}>按建制</button>
            <button aria-pressed={dimension === 'manager'} onClick={() => setDimension('manager')}>按负责人</button>
          </div>
          <select aria-label="报名年度" className="input-refined" value={year} onChange={e => setYear(e.target.value)}>
            <option value="">全部报名年度</option>
            {years.map(y => <option key={y} value={y}>{y === 'undated' ? '未填日期' : y + ' 年'}</option>)}
          </select>
        </div>
        <p>按当前账套全部报名人次统计。通过含已取证，待考不计入通过率。</p>
        <div className="exam-scroll">
          <AlignedTable columns={cols} className="table-premium w-full" aria-label="考试通过率明细">
            <thead><tr>{cols.map(c => <th scope="col" key={c}>{c}</th>)}</tr></thead>
            <tbody>{groups.map(g => <tr key={g.label}>
              <td>{g.label}</td><td>{g.total}</td><td>{g.pending}</td><td>{g.passed}</td><td>{g.failed}</td>
              <td><strong>{g.passRate === null ? '—' : g.passRate.toFixed(1) + '%'}</strong></td>
            </tr>)}</tbody>
          </AlignedTable>
        </div>
        {!groups.length && <p>暂无报名记录</p>}
      </div>
    </Modal>
  )
}

type Grade = typeof EXAM_STATUS.PASSED | typeof EXAM_STATUS.FAILED

export function ExamResults({ exams, onClose, onSaved }: ToolProps & { onSaved: () => void }) {
  const [pending] = useState(() => exams.filter(e => e.isPassed === EXAM_STATUS.PENDING && !e.certLinked))
  const [grades, setGrades] = useState(new Map<number, Grade>())
  const [query, setQuery] = useState('')
  const [preview, setPreview] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const selected = pending.filter(e => grades.has(e.id))
  const keyword = query.trim().toLowerCase()
  const rows = preview ? selected : pending.filter(e =>
    [e.name, e.certType, e.orgName, e.manager, e.regDate].some(field => field?.toLowerCase().includes(keyword)) || !keyword)
  const passed = selected.filter(e => grades.get(e.id) === EXAM_STATUS.PASSED).length
  const cols = ['姓名', '建制 / 负责人', '证件类别', '报名日期', '成绩']

  function setResult(records: ExamSnapshot[], result?: Grade) {
    const next = new Map(grades)
    for (const e of records) {
      if (result) next.set(e.id, result)
      else next.delete(e.id)
    }
    if (next.size > 500) {
      setError('一次最多录入 500 人次，请缩小搜索范围后分批提交。')
      return
    }
    setGrades(next)
    setError('')
  }

  async function submit() {
    if (!preview || !selected.length || saving) return
    setSaving(true)
    setError('')
    try {
      const changes = selected.map(e => ({ id: e.id, expected: e, result: grades.get(e.id) }))
      const res = await accountFetch('/api/exams/results', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: changes }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        setError(body?.error || '未能保存成绩，请关闭并刷新后重试。')
        return
      }
      toast(`已录入 ${selected.length} 人次成绩`, 'success')
      onSaved()
      onClose()
    } catch {
      setError('网络中断，提交结果未知。请先刷新报名名单核对。')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal title={preview ? '核对考试成绩' : '批量录入成绩'} onClose={() => { if (!saving) onClose() }} size="xl">
      <div className="exam-tool-body">
        {preview ? <p>请核对以下所有报名记录。确认后仅更新考试状态，取证和入库需单独办理。</p> :
          <>
            <p>当前账套共 {pending.length} 人次待考。留空的成绩不更新，切换搜索时保留已录入内容。</p>
            <div className="exam-tools">
              <input className="input-refined" type="search" value={query} aria-label="搜索待考报名"
                placeholder="姓名、建制、负责人、类别或日期" onChange={e => setQuery(e.target.value)} />
              <button className="btn-secondary" disabled={!rows.length} onClick={() => setResult(rows, EXAM_STATUS.PASSED)}>当前 {rows.length} 人次通过</button>
              <button className="btn-secondary" disabled={!rows.length} onClick={() => setResult(rows, EXAM_STATUS.FAILED)}>当前 {rows.length} 人次未通过</button>
              <button className="btn-secondary" disabled={!grades.size} onClick={() => setResult(rows)}>清空当前</button>
            </div>
          </>}
        <div className="exam-scroll" key={String(preview)}>
          <AlignedTable columns={cols} className="table-premium w-full" aria-label={preview ? '成绩确认清单' : '待考报名名单'}>
            <thead><tr>{cols.map(c => <th scope="col" key={c}>{c}</th>)}</tr></thead>
            <tbody>{rows.map(e => <tr key={e.id}>
              <td>{e.name || '未填姓名'}</td>
              <td>{e.orgName || '—'}<small>{e.manager || '—'}</small></td>
              <td>{e.certType || '—'}</td><td>{e.regDate || '—'}</td>
              <td>{preview ? <strong>{grades.get(e.id)}</strong> :
                <select className="input-refined" aria-label={`${e.name} ${e.certType || ''} 报名 ${e.id} 成绩`}
                  value={grades.get(e.id) || ''} onChange={event => setResult([e], event.target.value as Grade || undefined)}>
                  <option value="">不更新</option><option>已通过</option><option>未通过</option>
                </select>}</td>
            </tr>)}</tbody>
          </AlignedTable>
          {!rows.length && <p>暂无符合条件的待考记录</p>}
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="exam-tools exam-action-row">
          <span role="status">共 {selected.length} 人次 · 通过 {passed} · 未通过 {selected.length - passed}</span>
          <button className="btn-secondary" disabled={saving} onClick={() => {
            if (preview) { setPreview(false); setError('') }
            else onClose()
          }}>{preview ? '返回修改' : '取消'}</button>
          <button className="btn-primary" disabled={saving || !selected.length} onClick={() => preview ? void submit() : setPreview(true)}>
            {saving ? '保存中…' : preview ? '确认录入' : '预览成绩'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
