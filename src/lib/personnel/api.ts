// 人员证件 API 客户端
// 设计说明：
// - 大多数方法走 apiFetch（服务端错误消息自动 toast）
// - 例外：`create` / `syncSocial` 用 accountFetch，因为对应的 modal 自己显示内联错误
//   不想让 apiFetch 多弹一个 toast

import { accountFetch, apiFetch, getJSON } from '@/lib/api'
import type { Cert, Person } from './types'

export type ImportRow = Record<string, string>
export type ImportMode = 'append' | 'update' | 'skip'

export type ImportSummary = {
  created: number; updated: number; appended: number; skipped: number; invalidId?: number; certsAdded: number; duplicateCerts: number
}

export type SyncSocialChange = {
  id: number
  name: string
  orgName: string | null
  manager: string | null
  idCard: string
  before: string         // 同步前的 socialSecurity（'' 表示原本没填）
  after: string          // 同步后的 socialSecurity
  setToUnpaid: boolean   // 是否因「不在清单中」而被置为「未参保」
}

export type SyncSocialResult = {
  revision: string
  totalPeople: number; matched: number; changed: number; setUnpaid: number
  skippedNoId: number; listCount: number; notInSystem: number
  /** 所有改动明细，按服务端遍历顺序（与 personnel 列表顺序一致） */
  changes: SyncSocialChange[]
}

const json = (data: unknown) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(data),
}) as const

// 剔除个人档案中的考试、教育等独立数据，只比较本次涉及的字段。
export function personExpected({ id, name, orgName, manager, idCard, birthYear, education, engineer,
  employmentStatus, socialSecurity, sortOrder, certificates }: Person) {
  return { id, name, orgName, manager, idCard, birthYear, education, engineer,
    employmentStatus, socialSecurity, sortOrder, certificates }
}

export const personnelApi = {
  list: () => getJSON<Person[]>('/api/personnel'),

  // accountFetch — modal 内联处理错误（避免与 apiFetch 的 toast 重复）
  create: (data: Record<string, string>, firstCert?: Record<string, string>) =>
    accountFetch('/api/personnel', json({ ...data, firstCert })),
  syncSocial: (rows: ImportRow[], revision?: string) =>
    accountFetch('/api/personnel/sync-social', json({ rows, preview: !revision, revision })),

  // apiFetch — 失败时自动 toast 服务端的错误消息
  update: (person: Person, data: Record<string, string>, changed: Record<string, string>[] = []) => {
    const certChanges = changed.map(c => ({ ...c, expected: person.certificates.find(item => item.id === Number(c.id)) }))
    return apiFetch(`/api/personnel/${person.id}`, { ...json({
      ...data, expected: personExpected(person), certChanges,
    }), method: 'PUT' })
  },

  updateCert: (personId: number, cert: Cert, data: Record<string, string>) =>
    apiFetch(`/api/personnel/${personId}/certs/${cert.id}`, { ...json({ ...data, expected: cert }), method: 'PUT' }),

  remove: (person: Person) =>
    apiFetch(`/api/personnel/${person.id}`, { ...json({ expected: personExpected(person) }), method: 'DELETE' }),

  createCert: (personId: number, data: Record<string, string>) =>
    apiFetch(`/api/personnel/${personId}/certs`, json(data)),

  extendCert: (personId: number, cert: Cert) =>
    apiFetch(`/api/personnel/${personId}/certs/${cert.id}/extend`, json({ expected: cert })),

  deleteCert: (personId: number, cert: Cert) =>
    apiFetch(`/api/personnel/${personId}/certs/${cert.id}`, { ...json({ expected: cert }), method: 'DELETE' }),

  importBatch: (rows: ImportRow[], mode: ImportMode, matches: Person[]): Promise<ImportSummary> => {
    const expected = mode === 'update' ? matches.map(p => ({ ...personExpected(p), certificates: undefined })) : undefined
    return apiFetch('/api/personnel/import', json({ rows, mode, expected })).then(r => r.json())
  },
}
