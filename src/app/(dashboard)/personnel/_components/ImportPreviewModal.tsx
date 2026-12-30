'use client'

import { useAccess } from '@/components/access-provider'
import { AlignedTable } from '@/components/aligned-table'
import { useState } from 'react'
import { Modal } from '@/components/Modal'
import { Spinner } from '@/components/Spinner'
import { toast } from '@/components/toast'
import { personnelApi, type ImportMode } from '@/lib/personnel/api'
import type { ImportPreviewData } from '@/lib/personnel/import'

export type ImportPreviewModalProps = {
  preview: ImportPreviewData
  onClose: () => void
  onComplete: (msg: string) => void
}

const MODE_OPTIONS: ReadonlyArray<readonly [ImportMode, string]> = [
  ['append', '追加证件'],
  ['update', '更新信息+追加'],
  ['skip',   '跳过'],
]

export function ImportPreviewModal({ preview, onClose, onComplete }: ImportPreviewModalProps) {
  const { can } = useAccess()
  const canCreate = can('personnel', 'create')
  const canEdit = can('personnel', 'edit')
  const [mode, setMode] = useState<ImportMode>(canCreate ? 'append' : 'update')
  const [importing, setImporting] = useState(false)

  async function run() {
    setImporting(true)
    try {
      const d = await personnelApi.importBatch(preview.rows, mode, preview.expected)
      const msg = `新增 ${d.created} · 更新 ${d.updated} · 新增证件 ${d.certsAdded} · 跳过 ${d.skipped} 行`
        + (d.duplicateCerts ? ` · 跳过重复证件 ${d.duplicateCerts} 本` : '')
        + (d.invalidId ? ` · 身份证异常 ${d.invalidId}` : '')
      toast('导入完成', 'success')
      onComplete(msg)
      onClose()
    } catch { /* toast 已弹 */ }
    setImporting(false)
  }

  return (
    <Modal
      onClose={onClose}
      title={`导入预览 · 共 ${preview.total} 行`}
      size="lg"
      cardClassName="flex flex-col"
      cardStyle={{ maxHeight: '85vh' }}
    >
      <div className="p-6 overflow-y-auto">
        <div className="flex flex-wrap gap-2 mb-4">
          <span className="badge badge-green">新增 {preview.newCount} 人</span>
          <span className="badge badge-blue">已存在 {preview.existCount} 行</span>
          {preview.additionalCount > 0 && <span className="badge badge-slate">同批追加 {preview.additionalCount} 行</span>}
          {preview.noName > 0    && <span className="badge badge-slate">缺姓名 {preview.noName}</span>}
          {preview.invalidId > 0 && <span className="badge badge-orange">身份证异常 {preview.invalidId}</span>}
        </div>

        <fieldset className="mb-4">
          <legend className="text-xs font-semibold text-slate-600 mb-1.5">
            导入前已在库的人员（按身份证匹配）如何处理？
          </legend>
          <div role="radiogroup" aria-label="导入模式" className="flex gap-1 bg-slate-100 p-1 rounded-lg w-fit">
            {MODE_OPTIONS.filter(([m]) => m === 'update' ? canEdit : canCreate).map(([m, label]) => {
              const checked = mode === m
              return (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  onClick={() => setMode(m)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-all ${checked ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                >
                  {canCreate ? label : '更新已有人员'}
                </button>
              )
            })}
          </div>
          {!canCreate && <p className="text-xs text-slate-600 mt-2">当前仅可更新已有人员。包含新人员或新证件时整批不会保存。</p>}
          {canCreate && preview.additionalCount > 0 && (
            <p className="text-xs text-slate-600 mt-2">同批新增人员的其他证件会一并导入，即使选择「跳过」也会保留。</p>
          )}
          {preview.duplicateRows.length > 0 && (
            <p className="text-xs text-amber-800 mt-2">
              第 {preview.duplicateRows.slice(0, 10).join('、')} {preview.duplicateRows.length > 10 ? '等' : ''}
              行的证件编号与本账套或本次导入的其他记录重复，共 {preview.duplicateRows.length} 行，请核对。
              同一人员类别、证号和有效期均相同的证件将跳过。
            </p>
          )}
          {preview.invalidId > 0 && (
            <p className="text-[11px] text-orange-500 mt-2">
              提示：{preview.invalidId} 行身份证校验未通过，仍会按原值导入，请核对。
            </p>
          )}
        </fieldset>

        <div className="border border-slate-100 rounded-xl overflow-x-auto">
          <AlignedTable columns={['行','姓名','身份证','状态','问题']} className="w-full table-premium">
            <caption className="sr-only">导入数据预览前 {preview.sample.length} 行</caption>
            <thead>
              <tr>{['行', '姓名', '身份证', '状态', '问题'].map(h => (
                <th key={h} scope="col">{h}</th>
              ))}</tr>
            </thead>
            <tbody>
              {preview.sample.map(s => (
                <tr key={s.row}>
                  <td className="text-xs text-slate-400 tabular-nums">{s.row}</td>
                  <td className="text-xs font-medium text-slate-700">{s.name}</td>
                  <td className="font-mono text-[11px] text-slate-500">{s.idCard || '—'}</td>
                  <td>
                    <span className={`badge ${s.status === '新增' ? 'badge-green' : s.status === '已存在' ? 'badge-blue' : 'badge-slate'}`}>
                      {s.status}
                    </span>
                  </td>
                  <td className="text-[11px] text-orange-500">{s.issue || '—'}</td>
                </tr>
              ))}
            </tbody>
          </AlignedTable>
        </div>
        {preview.total > preview.sample.length && (
          <p className="text-[11px] text-slate-400 mt-2">
            仅预览前 {preview.sample.length} 行，确认后将处理全部 {preview.total} 行。
          </p>
        )}
      </div>
      <div className="flex gap-3 px-6 py-4 border-t border-slate-100">
        <button onClick={onClose} className="btn-secondary flex-1">取消</button>
        <button
          onClick={run}
          disabled={importing}
          aria-busy={importing}
          className="btn-primary flex-1 disabled:opacity-60 flex items-center justify-center gap-2"
        >
          {importing && <Spinner size={14} label="导入中" />}
          {importing ? '导入中…' : `确认导入 ${preview.total} 行`}
        </button>
      </div>
    </Modal>
  )
}
