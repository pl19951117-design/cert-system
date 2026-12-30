'use client'

import { useAccess } from '@/components/access-provider'
// 人员证件管理 — 编排层
// 关注点分布：
//   - 领域/派生数据 → @/lib/personnel/{types,precompute,filter,exporter,api}
//   - UI 原件      → @/components/MultiSelect
//   - 4 个模态框    → ./_components/*
// 本文件只负责：data state、filters state、table/filter/stats/pagination 的 JSX 编排

import { AlignedTable } from '@/components/aligned-table'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { ChevronDown, Columns3, Download, FileDown, FileUp, ListTree, Plus, RefreshCw, Search, Users } from 'lucide-react'
import { SavedFilters } from './_components/SavedFilters'
import { BatchActions } from './_components/BatchActions'
import { duplicateIds } from '@/lib/personnel/duplicates'
import { filtersKey } from '@/lib/personnel/saved-filters'
import { RosterExport } from './_components/RosterExport'
import { ActionMenu } from '@/components/action-menu'
import { toast } from '@/components/toast'
import { Modal } from '@/components/Modal'
import { apiFetch, getJSON } from '@/lib/api'
import { MultiSelect } from '@/components/MultiSelect'
import { TableRowSkeleton } from '@/components/Skeleton'
import { statusLabel, type CertStatusKey } from '@/lib/cert-status'
import { buildImportPreview, type ImportPreviewData } from '@/lib/personnel/import'
import { personnelApi } from '@/lib/personnel/api'
import {
  buildDropdownOptions,
  buildPrecomputedMaps,
} from '@/lib/personnel/precompute'
import {
  EMPTY_FILTERS,
  derivePersonnelView,
  hasAnyFilter,
  type PersonnelView,
} from '@/lib/personnel/filter'
import {
  downloadImportTemplate,
  exportPersonnelExcel,
  parseExcelRows,
} from '@/lib/personnel/exporter'
import { EMPLOYMENT_STATUSES, type FilterState, type FlatRow, type Person } from '@/lib/personnel/types'

import { AddPersonModal }        from './_components/AddPersonModal'
import { EditPersonModal }       from './_components/EditPersonModal'
import { ImportPreviewModal } from './_components/ImportPreviewModal'
import { BulkSocialModal }       from './_components/BulkSocialModal'
import { PersonDrawer }          from './_components/PersonDrawer'
import { groupRowsByOrg } from '@/lib/personnel/grouping'
import { ADD_PERSON_EVENT, OPEN_PERSON_EVENT } from '@/components/command-palette'
import './personnel.css'

// 静态查表：避免 JSX 每行重算三元链
const STATUS_BADGE_CLASS: Record<CertStatusKey, string> = {
  expired: 'badge-red',
  urgent:  'badge-orange',
  warning: 'badge-amber',
  ok:      'badge-green',
  none:    'badge-slate',
}

const STATUS_FILTERS = [
  { value: '', label: '全部人员' },
  { value: 'expired', label: '已过期' },
  { value: 'urgent', label: '30 天内到期' },
  { value: 'warning', label: '31–90 天内到期' },
  { value: 'ok', label: '正常' },
  { value: 'none', label: '无证件或无日期' },
]

type RowAction = { action: '延期' | '删除证件' | '删除人员'; row: FlatRow }

const PAGE_SIZE = 50
// 分组视图：数据量超过这个行数且没有筛选时，默认把各建制收起（先看全局，再按需展开）
const AUTO_COLLAPSE_ROWS = 200

function tableColumns(grouped: boolean, details: boolean, selectable: boolean) {
  return [...(selectable ? ['选择'] : []), '序号', '姓名', '证件类别', '证件编号', '有效期', '证书状态',
    ...(grouped ? [] : ['归属建制']), '负责人', '社保情况',
    ...(details ? ['人员状态', '身份证号', '年龄', '学历', '工程师'] : []), '操作']
}

type ViewMode = 'grouped' | 'flat'

function subscribeToViewMode(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === 'personnel-view' || event.key === null) onChange()
  }
  window.addEventListener('storage', onStorage)
  return () => window.removeEventListener('storage', onStorage)
}

function getSavedViewMode(): ViewMode {
  try { return localStorage.getItem('personnel-view') === 'flat' ? 'flat' : 'grouped' } catch { return 'grouped' }
}

const getServerViewMode = (): ViewMode => 'grouped'

export default function PersonnelPage() {
  const { can, policy } = useAccess()
  const canEdit = can('personnel', 'edit')
  const canCreate = can('personnel', 'create')
  const canDelete = can('personnel', 'delete')
  const canExport = can('personnel', 'export')
  const canImport = !policy.maskId && (canEdit || canCreate)
  const canRoster = canExport && !policy.maskId && (policy.accounts === null || policy.accounts.length >= 3)
  const canSelect = canEdit || canExport
  const searchParams = useSearchParams()
  // URL 指令只在本次挂载初始化时消费；清理 URL 不会清空已经填写的表单/筛选。
  const [initialCommand] = useState(() => {
    const add = searchParams.get('add') === '1'
    const prefill: Record<string, string> = {}
    if (add) {
      for (const key of ['name', 'orgName', 'manager', 'idCard'] as const) {
        const value = searchParams.get(key)
        if (value && !(key === 'idCard' && value.includes('*'))) prefill[key] = value
      }
    }
    const search = searchParams.get('search') || ''
    const candidate = Number(searchParams.get('open'))
    const personId = Number.isInteger(candidate) && candidate > 0 ? candidate : null
    return { add, prefill: add ? prefill : null, search, personId, consumed: add || !!search || personId !== null }
  })

  // === 数据 ===
  const [people, setPeople]   = useState<Person[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)

  // === 模态/确认态（modal 的 form state 全部下沉到 modal 内部，这里只管开关）===
  const [showAdd, setShowAdd]               = useState(initialCommand.add)
  const [editPerson, setEditPerson]         = useState<Person | null>(null)
  const [showBulk, setShowBulk]             = useState(false)
  const [importPreview, setImportPreview]   = useState<ImportPreviewData | null>(null)
  const [importMsg, setImportMsg]           = useState('')
  const [savedKey, setSavedKey] = useState('')
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [pendingAction, setPendingAction] = useState<RowAction | null>(null)
  const [saving, setSaving] = useState(false)
  const [details, setDetails] = useState(false)
  const tableRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  // === 筛选 ===
  const [fOrg,        setFOrg]        = useState('')
  const [fManager,    setFManager]    = useState('')
  const [fName,       setFName]       = useState(initialCommand.search)
  const [fEducation,  setFEducation]  = useState('')
  const [fEngineer,   setFEngineer]   = useState('')
  const [fEmployment, setFEmployment] = useState('')
  const [fAge,        setFAge]        = useState('')
  const [fSocial,     setFSocial]     = useState('')
  const [fCertType,   setFCertType]   = useState<string[]>([])
  const [fCertStatus, setFCertStatus] = useState('')

  const [showStats, setShowStats] = useState(false)
  const [page, setPage]           = useState(1)
  const [showMoreFilters, setShowMoreFilters] = useState(false)
  const [regrouping, setRegrouping] = useState(false)
  // 「转入转出登记」跳转过来时的添加预填
  const [addPrefill, setAddPrefill] = useState<Record<string, string> | null>(initialCommand.prefill)
  // 右侧详情抽屉
  const [drawerId, setDrawerId] = useState<number | null>(initialCommand.personId)

  // 视图：按建制分组 / 平铺列表（记住用户的选择）
  const savedViewMode = useSyncExternalStore(subscribeToViewMode, getSavedViewMode, getServerViewMode)
  const [viewChoice, setViewChoice] = useState<ViewMode | null>(null)
  const viewMode = viewChoice ?? savedViewMode
  function switchView(m: ViewMode) {
    if (m !== viewMode) setSelected(new Set())
    setViewChoice(m)
    try { localStorage.setItem('personnel-view', m) } catch { /* 忽略 */ }
  }
  // 分组展开状态：'auto' 由数据量决定；用户点「全部展开/收起」或单组切换后记录覆盖值
  const [groupMode, setGroupMode] = useState<'auto' | 'open' | 'closed'>('auto')
  const [groupOverrides, setGroupOverrides] = useState<Map<string, boolean>>(new Map())

  // 筛选事件与分页/分组重置一起提交，避免先渲染旧页再用 effect 纠正。
  function resetFilterView() {
    setSelected(new Set())
    tableRef.current?.scrollTo(0, 0)
    setPage(1)
    setGroupMode('auto')
    setGroupOverrides(new Map())
  }

  function changeFilter<T>(setValue: React.Dispatch<React.SetStateAction<T>>, value: T) {
    setValue(value)
    resetFilterView()
  }

  // 接收登记页跳转指令：?add=1&name=..（打开添加弹窗并预填）或 ?search=..（按姓名筛选）
  useEffect(() => {
    // 清掉 query，避免刷新/返回时重复触发
    if (initialCommand.consumed) window.history.replaceState(null, '', '/personnel')
  }, [initialCommand])

  // 全局搜索（Ctrl+K）在本页选中人员 / 「添加人员」时，直接响应，无需跳转
  useEffect(() => {
    const onOpen = (e: Event) => {
      const id = (e as CustomEvent<number>).detail
      if (typeof id === 'number') setDrawerId(id)
    }
    const onAdd = () => setShowAdd(true)
    window.addEventListener(OPEN_PERSON_EVENT, onOpen)
    window.addEventListener(ADD_PERSON_EVENT, onAdd)
    return () => {
      window.removeEventListener(OPEN_PERSON_EVENT, onOpen)
      window.removeEventListener(ADD_PERSON_EVENT, onAdd)
    }
  }, [])

  // 常用筛选按账号和账套分别保存在本机。
  useEffect(() => {
    let active = true
    getJSON<{ userId: number }>('/api/auth/me')
      .then(({ userId }) => {
        if (!active) return
        const account = document.getElementById('main-content')?.dataset.account
        if (account) setSavedKey(filtersKey(userId, account))
      })
      .catch(() => { /* 身份尚未确认时只显示读取入口 */ })
    return () => { active = false }
  }, [])

  // === 数据加载 ===
  async function load() {
    setSelected(new Set())
    setLoading(true)
    setLoadError(false)
    try {
      const data = await personnelApi.list()
      setPeople(Array.isArray(data) ? data : [])
    } catch {
      setLoadError(true)
    }
    setLoading(false)
  }
  useEffect(() => {
    let active = true
    personnelApi.list()
      .then(data => { if (active) setPeople(Array.isArray(data) ? data : []) })
      .catch(() => { if (active) setLoadError(true) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  // === 派生数据（precompute → filter → page）===
  const maps = useMemo(() => buildPrecomputedMaps(people), [people])
  const duplicates = useMemo(() => duplicateIds(people, !policy.maskId), [people, policy.maskId])
  const dropdowns = useMemo(() => buildDropdownOptions(people), [people])

  const filters: FilterState = useMemo(() => ({
    org: fOrg, manager: fManager, name: fName, education: fEducation, engineer: fEngineer,
    age: fAge, employment: fEmployment, social: fSocial, certTypes: fCertType, certStatus: fCertStatus,
  }), [fOrg, fManager, fName, fEducation, fEngineer, fAge, fEmployment, fSocial, fCertType, fCertStatus])

  const view: PersonnelView = useMemo(
    () => derivePersonnelView(people, filters, maps),
    [people, filters, maps],
  )
  const { filtered, flatRows, certStats, totalCerts } = view
  const columns = tableColumns(viewMode === 'grouped', details, canSelect)
  const extraCount = [fEducation, fEngineer, fAge, fSocial, fEmployment].filter(Boolean).length

  const totalPages = Math.max(1, Math.ceil(flatRows.length / PAGE_SIZE))
  const pageSafe = Math.min(page, totalPages)
  const pagedRows = useMemo(
    () => flatRows.slice((pageSafe - 1) * PAGE_SIZE, pageSafe * PAGE_SIZE),
    [flatRows, pageSafe],
  )

  const hasFilter = hasAnyFilter(filters)

  const groups = useMemo(
    () => (viewMode === 'grouped' ? groupRowsByOrg(flatRows, maps.certStatusMap) : []),
    [viewMode, flatRows, maps],
  )
  const defaultOpen =
    groupMode === 'open' ? true
    : groupMode === 'closed' ? false
    : hasFilter || flatRows.length <= AUTO_COLLAPSE_ROWS
  const isGroupOpen = (org: string) => groupOverrides.get(org) ?? defaultOpen
  function toggleGroup(org: string) {
    setGroupOverrides(prev => {
      const next = new Map(prev)
      next.set(org, !(prev.get(org) ?? defaultOpen))
      return next
    })
  }
  function setAllGroups(open: boolean) {
    setGroupMode(open ? 'open' : 'closed')
    setGroupOverrides(new Map())
  }
  const openGroupCount = groups.filter(g => isGroupOpen(g.org)).length

  // 每本证件一行，但勾选和修改都以人员为单位。平铺可跨页勾选。
  const visibleIds = [...new Set((viewMode === 'flat'
    ? pagedRows
    : groups.filter(group => isGroupOpen(group.org)).flatMap(group => group.rows)
  ).map(row => row.person.id))]
  const selectedVisible = visibleIds.filter(id => selected.has(id)).length
  function toggleSelection(ids: number[], checked: boolean) {
    const next = new Set(selected)
    for (const id of ids) {
      if (checked) next.add(id)
      else next.delete(id)
    }
    if (next.size > 5000) return toast('一次最多选择 5000 人，请缩小筛选范围', 'error')
    setSelected(next)
  }

  const drawerPerson = drawerId !== null ? people.find(p => p.id === drawerId) ?? null : null

  async function confirmAction() {
    if (!pendingAction || saving || !(pendingAction.action === '延期' ? canEdit : canDelete)) return
    const { action, row: { person, cert } } = pendingAction
    setSaving(true)
    try {
      if (action === '删除人员') await personnelApi.remove(person)
      else if (!cert) return
      else if (action === '延期') await personnelApi.extendCert(person.id, cert)
      else await personnelApi.deleteCert(person.id, cert)
      toast(`已${action}`, 'success')
      setPendingAction(null)
      await load()
    } catch { /* apiFetch 已提示 */ }
    finally { setSaving(false) }
  }

  // === Excel 导入（解析 + 预览在 parent，落库在 modal）===
  async function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ''
    setImportMsg('')
    try {
      const rows = await parseExcelRows(file)
      if (rows.length === 0) { toast('文件没有数据', 'error'); return }
      setImportPreview(buildImportPreview(rows, people))
    } catch (e) {
      toast(e instanceof Error ? e.message : '解析失败，请检查文件格式', 'error')
    }
  }

  const [showRoster, setShowRoster] = useState(false)
  const exportExcel = () => exportPersonnelExcel(flatRows, maps)

  /** 一键把同建制、同负责人的人员重排到一起 */
  async function regroup() {
    setRegrouping(true)
    try {
      const res = await apiFetch('/api/personnel/regroup', { method: 'POST' })
      const r = await res.json() as { total: number; moved: number }
      toast(r.moved === 0 ? '已经是归类好的顺序' : `已归类，调整了 ${r.moved} 人的位置`, 'success')
      await load()
    } catch { /* toast 已弹 */ }
    setRegrouping(false)
  }

  function applyFilters(next: FilterState) {
    setFOrg(next.org)
    setFManager(next.manager)
    setFName(next.name)
    setFEducation(next.education)
    setFEngineer(next.engineer)
    setFAge(next.age)
    setFSocial(next.social)
    setFEmployment(next.employment ?? '')
    setFCertType(next.certTypes)
    setFCertStatus(next.certStatus)
    resetFilterView()
  }

  const resetFilters = () => applyFilters(EMPTY_FILTERS)

  /** 证件字段优先，切换详细列只影响当前视图，不改变导出范围。 */
  function renderRow(row: FlatRow, seq: number, grouped: boolean) {
    const { person: p, cert: c } = row
    const st: CertStatusKey = c ? (maps.certStatusMap.get(c.id) ?? 'none') : 'none'
    return (
      <tr key={`${p.id}-${c?.id ?? 'no'}`} data-selected={drawerId === p.id || selected.has(p.id)}>
        {canSelect && <td className="people-select">
          <input type="checkbox" data-person-select={p.id} aria-label={`选择 ${p.name}（#${p.id}）`}
            checked={selected.has(p.id)} onChange={e => toggleSelection([p.id], e.target.checked)} />
        </td>}
        <td className="people-seq">{seq}</td>
        <td>
          <button type="button" className="people-name" onClick={() => setDrawerId(p.id)}
            title={p.name} aria-label={`查看 ${p.name} 的详情`}>{p.name}</button>
          {p.employmentStatus && p.employmentStatus !== '在职' && <span className="people-employment">{p.employmentStatus}</span>}
          {duplicates.has(p.id) && <span className="people-duplicate" title="本账套存在相同身份证号或证件编号，请核对">疑似重复</span>}
        </td>
        <td className="people-text" title={c?.certType ?? undefined}>{c?.certType || '—'}</td>
        <td className="people-number" title={c?.certNo ?? undefined}>{c?.certNo || '—'}</td>
        <td data-expiry={st}>{c?.expiryDate || '—'}</td>
        <td><span className={`badge ${STATUS_BADGE_CLASS[st]}`}>{st === 'none' && c ? '无日期' : statusLabel[st]}</span></td>
        {!grouped && <td className="people-text" title={p.orgName ?? undefined}>{p.orgName || '—'}</td>}
        <td className="people-text" title={p.manager ?? undefined}>{p.manager || '—'}</td>
        <td className="people-text" title={p.socialSecurity ?? undefined}>{p.socialSecurity || '—'}</td>
        {details && <>
          <td>{p.employmentStatus ?? '在职'}</td>
          <td>{p.idCard || '—'}</td>
          <td>{maps.ageMap.get(p.id) ?? '—'}</td>
          <td className="people-text">{p.education || '—'}</td>
          <td className="people-text">{p.engineer || '—'}</td>
        </>}
        <td>
          <div className="people-actions">
            {canEdit && <button onClick={() => setEditPerson(p)}>编辑</button>}
            <Link href={`/personnel/${p.id}`}>个人档案</Link>
            {canEdit && c && <button onClick={() => setPendingAction({ action: '延期', row })}
              disabled={!c.expiryDate} title={c.expiryDate ? '有效期延长三年' : '请先填写有效期'}>延期</button>}
            {canDelete && <button className="people-remove" onClick={() => setPendingAction({ action: c ? '删除证件' : '删除人员', row })}>
              {c ? '删除证件' : '删除人员'}
            </button>}
          </div>
        </td>
      </tr>
    )
  }

  return (
    <div className="personnel-ledger">
      <header className="page-header people-heading">
        <div className="people-heading-title">
          <h1>人员证件管理</h1>
          {!loading && !loadError && <p>在册 <b>{people.length}</b> 人，分属 <b>{dropdowns.orgs.length}</b> 个建制</p>}
        </div>
        <div className="people-heading-tools">
          <ActionMenu label="数据工具" openHash="#personnel-import">
            <button onClick={downloadImportTemplate}><FileDown size={16} aria-hidden />下载模板</button>
            {canImport && <button onClick={() => fileRef.current?.click()} disabled={loading || loadError}><FileUp size={16} aria-hidden />导入数据</button>}
            {canRoster && <button onClick={() => setShowRoster(true)}><Download size={16} aria-hidden />导出数据（三类人员名单）</button>}
            {canExport && <button onClick={exportExcel} disabled={loading || loadError || flatRows.length === 0}><Download size={16} aria-hidden />导出当前筛选明细</button>}
            {canEdit && <button onClick={regroup} disabled={regrouping || loading || loadError || !people.length}
              title="把同建制、同负责人的人员重新排到一起">
              <ListTree size={16} aria-hidden />{regrouping ? '整理中…' : '按建制归类（调整排序）'}
            </button>}
          </ActionMenu>
          {canImport && <input ref={fileRef} id="personnel-import" type="file" accept=".xlsx,.xls" onChange={handleImport} className="hidden" />}
          {canEdit && !policy.maskId && <button onClick={() => setShowBulk(true)} disabled={loading || loadError || !people.length} className="btn-secondary">批量更新社保</button>}
          {canCreate && <button onClick={() => setShowAdd(true)} className="btn-primary">
            <Plus size={16} strokeWidth={1.8} aria-hidden />添加人员
          </button>}
        </div>
      </header>
      {importMsg && <p role="status" className="people-import-result">{importMsg}</p>}
      {canRoster && showRoster && <RosterExport onClose={() => setShowRoster(false)} />}

      <div className="people-sheet">
        <section className="people-filters" aria-label="筛选人员">
          <div className="people-criteria">
            <div>
              <label htmlFor="person-f-name">姓名</label>
              <div className="people-query">
                <Search size={15} aria-hidden />
                <input id="person-f-name" type="search" value={fName} onChange={e => changeFilter(setFName, e.target.value)} placeholder="输入姓名" className="input-refined" />
              </div>
            </div>
            <div>
              <label htmlFor="person-f-org">归属建制</label>
              <input id="person-f-org" type="search" value={fOrg} onChange={e => changeFilter(setFOrg, e.target.value)} placeholder="输入建制名称" className="input-refined" />
            </div>
            <div>
              <label htmlFor="person-f-manager">负责人</label>
              <input id="person-f-manager" type="search" value={fManager} onChange={e => changeFilter(setFManager, e.target.value)} placeholder="输入负责人" className="input-refined" />
            </div>
            <div>
              <label htmlFor="person-f-type">证件类别</label>
              <MultiSelect id="person-f-type" ariaLabel="证件类别" options={dropdowns.certTypes} selected={fCertType} onChange={value => changeFilter(setFCertType, value)} />
            </div>
            <div className="people-filter-actions">
              <button type="button" onClick={() => setShowMoreFilters(v => !v)} aria-expanded={showMoreFilters}>
                {showMoreFilters ? '收起筛选' : '更多筛选'}{extraCount > 0 && ` (${extraCount})`}
                <ChevronDown size={14} aria-hidden className={showMoreFilters ? 'rotate-180' : ''} />
              </button>
              <button type="button" onClick={resetFilters} disabled={!hasFilter} aria-label="清除所有筛选">清空</button>
            </div>
          </div>

        {showMoreFilters && (
          <div className="people-criteria people-extra">
            <div>
              <label htmlFor="person-more-employment">人员状态</label>
              <select id="person-more-employment" value={fEmployment} onChange={e => changeFilter(setFEmployment, e.target.value)}
                className="input-refined">
                <option value="">全部</option>
                {EMPLOYMENT_STATUSES.map(status => <option key={status}>{status}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="person-more-education">学历</label>
              <select id="person-more-education" value={fEducation} onChange={e => changeFilter(setFEducation, e.target.value)}
                className="input-refined">
                <option value="">全部</option>
                {dropdowns.educations.map(ed => <option key={ed} value={ed}>{ed}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="person-more-engineer">工程师</label>
              <select id="person-more-engineer" value={fEngineer} onChange={e => changeFilter(setFEngineer, e.target.value)}
                className="input-refined">
                <option value="">全部</option>
                {dropdowns.engineers.map(g => <option key={g} value={g}>{g}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="person-more-age">年龄</label>
              <select id="person-more-age" value={fAge} onChange={e => changeFilter(setFAge, e.target.value)}
                className="input-refined">
                <option value="">全部</option>
                <option value="30-">30岁及以下</option>
                <option value="31-40">31-40岁</option>
                <option value="41-50">41-50岁</option>
                <option value="51-60">51-60岁</option>
                <option value="60+">60岁以上</option>
              </select>
            </div>
            <div>
              <label htmlFor="person-more-social">社保情况</label>
              <select id="person-more-social" value={fSocial} onChange={e => changeFilter(setFSocial, e.target.value)}
                className="input-refined">
                <option value="">全部</option>
                {dropdowns.socials.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          </div>
        )}

        </section>

        <div className="people-status" role="group" aria-label="证件状态快捷筛选">
          {STATUS_FILTERS.map(item => (
            <button key={item.value} type="button" aria-pressed={fCertStatus === item.value}
              onClick={() => changeFilter(setFCertStatus, item.value)}>{item.label}</button>
          ))}
          {savedKey && <SavedFilters storageKey={savedKey} filters={filters} apply={applyFilters} />}
        </div>

        {!loading && !loadError && (
          <div className="people-toolbar">
            <div className="segmented" role="group" aria-label="表格视图">
              <button type="button" aria-pressed={viewMode === 'grouped'} onClick={() => switchView('grouped')}>按建制分组</button>
              <button type="button" aria-pressed={viewMode === 'flat'} onClick={() => switchView('flat')}>平铺列表</button>
            </div>
            <span aria-live="polite" className="people-match">
              {hasFilter ? `筛选到 ${filtered.length} 人，` : '共 '}{totalCerts} 本证件
            </span>
            <div className="people-view-actions">
              {viewMode === 'grouped' && groups.length > 0 && <>
                <button type="button" onClick={() => setAllGroups(true)} disabled={openGroupCount === groups.length}>全部展开</button>
                <button type="button" onClick={() => setAllGroups(false)} disabled={!openGroupCount}>全部收起</button>
              </>}
              <button type="button" onClick={() => setDetails(v => !v)} aria-pressed={details}
                title="显示人员状态、身份证号、年龄、学历和工程师信息"><Columns3 size={15} aria-hidden />详细列</button>
              <button type="button" onClick={() => setShowStats(v => !v)} aria-expanded={showStats && totalCerts > 0}
                disabled={!totalCerts}>分类统计<ChevronDown size={14} aria-hidden className={showStats && totalCerts > 0 ? 'rotate-180' : ''} /></button>
            </div>
          </div>
        )}

        {selected.size > 0 && !loading && !loadError && <BatchActions
          ids={[...selected]} canWrite={canEdit} canExport={canExport} options={dropdowns} clear={() => setSelected(new Set())} reload={load}
        />}

        {showStats && !loading && !loadError && totalCerts > 0 && (
          <div className="people-stats">
            <table>
              <caption className="sr-only">当前结果的证件分类统计</caption>
              <thead><tr>{['证件类别','合计','占比','正常','预警','紧急','过期','无日期'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
              <tbody>{certStats.map(stat => (
                <tr key={stat.type}>
                  <th scope="row">{stat.type}</th>
                  <td>{stat.total}</td><td>{Math.round(stat.total / totalCerts * 100)}%</td>
                  <td>{stat.ok}</td><td>{stat.warning}</td><td>{stat.urgent}</td>
                  <td>{stat.expired}</td><td>{stat.none}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}

      {loading ? (
        <div className="overflow-hidden" role="status" aria-live="polite" aria-busy="true">
          <span className="sr-only">数据加载中…</span>
          <div className="overflow-x-auto">
            <AlignedTable columns={columns} className="w-full table-premium table-compact">
              <thead>
                <tr>
                  {columns.map(h => (
                    <th key={h} scope="col">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <TableRowSkeleton cols={columns.length} count={8} />
              </tbody>
            </AlignedTable>
          </div>
        </div>
      ) : loadError ? (
        <div className="p-10 text-center" role="alert">
          <RefreshCw size={24} strokeWidth={1.5} className="mx-auto mb-3 text-slate-400" aria-hidden="true" />
          <p className="text-sm font-semibold text-slate-800">人员信息暂时无法加载</p>
          <p className="mt-1 text-xs text-slate-500">请检查连接后重试，当前筛选条件会保留。</p>
          <button className="btn-secondary mt-4" onClick={load}>重新加载</button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="px-4 py-12 text-center" role="status">
          <Users size={32} strokeWidth={1.5} className="text-slate-400 mx-auto mb-3" aria-hidden="true" />
          <div className="text-sm font-semibold text-slate-600">
            {people.length === 0 ? '暂无人员' : '没有符合条件的人员'}
          </div>
          <div className="mt-3 flex items-center justify-center gap-3">
            {people.length === 0 ? canCreate && (
              <>
                <button onClick={() => setShowAdd(true)} className="text-xs text-navy-600 hover:text-navy-800 font-semibold">+ 添加第一个人员</button>
                {canImport && <>
                  <span className="text-slate-200">|</span>
                  <button onClick={() => fileRef.current?.click()} className="text-xs text-slate-400 hover:text-slate-600 font-medium">导入 Excel</button>
                </>}
              </>
            ) : (
              <button onClick={resetFilters} className="text-xs text-navy-600 hover:text-navy-800 font-semibold">清除所有筛选</button>
            )}
          </div>
        </div>
      ) : (
        <div ref={tableRef} className="people-scroll" tabIndex={0} role="region" aria-label="人员证件列表">
          <AlignedTable columns={columns} className="people-table w-full table-premium table-compact">
            <caption className="sr-only">
              {viewMode === 'grouped'
                ? `人员证件列表，按归属建制分为 ${groups.length} 组，共 ${flatRows.length} 行`
                : `人员证件列表 — 第 ${(pageSafe - 1) * PAGE_SIZE + 1} 至 ${Math.min(pageSafe * PAGE_SIZE, flatRows.length)} 行，共 ${flatRows.length} 行`}
            </caption>
            {/* 分组全部收起时只剩组标题行，表头没有意义且会被拉散，隐藏 */}
            <thead className={viewMode === 'grouped' && openGroupCount === 0 ? 'sr-only' : undefined}>
              <tr>
                {columns.map(h => (
                  <th key={h} scope="col" className={h === '选择' ? 'people-select' : undefined}>
                    {h === '选择' ? <input type="checkbox"
                      aria-label={viewMode === 'flat' ? '全选当前页人员' : '全选已展开的人员'}
                      disabled={!visibleIds.length}
                      ref={node => { if (node) node.indeterminate = selectedVisible > 0 && selectedVisible < visibleIds.length }}
                      checked={visibleIds.length > 0 && selectedVisible === visibleIds.length}
                      onChange={e => toggleSelection(visibleIds, e.target.checked)} /> : h}
                  </th>
                ))}
              </tr>
            </thead>
            {viewMode === 'grouped' ? (
              groups.map(g => {
                const open = isGroupOpen(g.org)
                const clean = g.certs > 0 && g.expired + g.urgent + g.warning === 0
                return (
                  <tbody key={g.org}>
                    <tr className="group-row">
                      <td colSpan={columns.length} className="!p-0">
                        <button
                          type="button"
                          onClick={() => toggleGroup(g.org)}
                          aria-expanded={open}
                          className="people-group"
                        >
                          <svg className={`w-3.5 h-3.5 text-navy-400 flex-shrink-0 transition-transform duration-200 ${open ? 'rotate-90' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
                          </svg>
                          <span className="people-org" title={g.org}>{g.org}</span>
                          <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap">{g.people} 人 · {g.certs} 本</span>
                          {g.managers.length > 0 && (
                            <span className="people-managers">
                              负责人：{g.managers.slice(0, 3).join('、')}{g.managers.length > 3 ? ` 等 ${g.managers.length} 人` : ''}
                            </span>
                          )}
                          <span className="people-group-status">
                            {g.expired > 0 && <span className="badge badge-red">过期 {g.expired}</span>}
                            {g.urgent > 0  && <span className="badge badge-orange">紧急 {g.urgent}</span>}
                            {g.warning > 0 && <span className="badge badge-amber">预警 {g.warning}</span>}
                            {clean && <span className="text-xs font-medium text-emerald-700">暂无到期预警</span>}
                          </span>
                        </button>
                      </td>
                    </tr>
                    {open && g.rows.map((row, i) => renderRow(row, i + 1, true))}
                  </tbody>
                )
              })
            ) : (
              <tbody>
                {pagedRows.map((row, i) => renderRow(row, (pageSafe - 1) * PAGE_SIZE + i + 1, false))}
              </tbody>
            )}
          </AlignedTable>
        </div>
      )}
      </div>

      {/* 分页 */}
      {!loading && !loadError && viewMode === 'flat' && flatRows.length > PAGE_SIZE && (
        <nav aria-label="分页" className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mt-4">
          <span className="text-xs text-slate-400" aria-live="polite">
            第 {(pageSafe - 1) * PAGE_SIZE + 1}–{Math.min(pageSafe * PAGE_SIZE, flatRows.length)} 条 · 共 {flatRows.length} 条
          </span>
          <div className="flex items-center gap-2">
            <button onClick={() => { tableRef.current?.scrollTo(0, 0); setPage(pageSafe - 1) }} disabled={pageSafe <= 1}
              aria-label="上一页"
              className="btn-secondary !py-1.5 !px-3 !text-xs disabled:opacity-40">上一页</button>
            <span className="text-xs text-slate-500 tabular-nums" aria-current="page">{pageSafe} / {totalPages}</span>
            <button onClick={() => { tableRef.current?.scrollTo(0, 0); setPage(pageSafe + 1) }} disabled={pageSafe >= totalPages}
              aria-label="下一页"
              className="btn-secondary !py-1.5 !px-3 !text-xs disabled:opacity-40">下一页</button>
          </div>
        </nav>
      )}

      {drawerPerson && (
        <PersonDrawer
          key={drawerPerson.id}
          person={drawerPerson}
          maps={maps}
          onClose={() => setDrawerId(null)}
          onEdit={canEdit ? setEditPerson : undefined}
        />
      )}

      {/* 模态框：state 全部在 modal 内部，parent 只控开关 + 接收完成事件 */}
      {pendingAction && (pendingAction.action === '延期' ? canEdit : canDelete) && (
        <Modal size="sm" title={`确认${pendingAction.action}`} onClose={() => { if (!saving) setPendingAction(null) }}>
          <div className="p-5 space-y-4">
            <p className="break-all">
              <strong>{pendingAction.row.person.name}</strong>
              {pendingAction.row.cert && `　${pendingAction.row.cert.certType || '未分类'}　${pendingAction.row.cert.certNo || '未填编号'}`}
            </p>
            <p>{pendingAction.action === '延期'
              ? `将从原有效期 ${pendingAction.row.cert?.expiryDate} 起延长三年。`
              : pendingAction.action === '删除人员' ? '该人员会移入回收站。' : '仅将这本证件移入回收站，保留人员信息。'}</p>
            <div className="flex justify-end gap-2">
              <button className="btn-secondary" disabled={saving} onClick={() => setPendingAction(null)}>取消</button>
              <button className={pendingAction.action === '延期' ? 'btn-primary' : 'btn-primary !bg-[#b53936] hover:!bg-[#952d2b]'}
                disabled={saving} onClick={confirmAction}>{saving ? '处理中…' : `确认${pendingAction.action}`}</button>
            </div>
          </div>
        </Modal>
      )}

      {canCreate && showAdd && (
        <AddPersonModal
          initial={addPrefill ?? undefined}
          options={{ orgs: dropdowns.orgs, managers: dropdowns.managers, engineers: dropdowns.engineers }}
          onClose={() => { setShowAdd(false); setAddPrefill(null) }}
          onSaved={load}
        />
      )}

      {canEdit && editPerson && (
        <EditPersonModal
          person={editPerson}
          options={{ orgs: dropdowns.orgs, managers: dropdowns.managers, engineers: dropdowns.engineers }}
          onClose={() => setEditPerson(null)}
          onSaved={load}
        />
      )}

      {canImport && importPreview && (
        <ImportPreviewModal
          preview={importPreview}
          onClose={() => setImportPreview(null)}
          onComplete={msg => { setImportMsg(msg); load() }}
        />
      )}

      {canEdit && !policy.maskId && showBulk && (
        <BulkSocialModal people={people}
          onClose={() => setShowBulk(false)}
          onSynced={load}
        />
      )}
    </div>
  )
}
