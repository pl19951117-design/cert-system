import { NextResponse, type NextRequest } from 'next/server'
import { canAccess, maskIdCard, moduleFor, type Action } from '@/lib/access'
import { decodeAccountCookie, type SessionUser } from '@/lib/auth'

// Only business endpoints use this matrix. The admin, audit and backup handlers
// keep their mandatory super_admin checks, independent of configurable grants.
export function mayRequest(req: NextRequest, actor: SessionUser): boolean {
  let path: string
  try { path = decodeURIComponent(req.nextUrl.pathname).replace(/\/+$/, '') }
  catch { return false }
  const key = moduleFor(path)
  if (!key) return true
  const account = decodeAccountCookie(req.cookies.get('cert-account')?.value)
  const assigned = actor.policy?.accounts
  if (assigned && (!assigned.length || (account && !assigned.includes(account)))) return false
  if (!canAccess(actor, key)) return false
  const allows = (action: Action) => canAccess(actor, key, action)
  const method = req.method
  if (method === 'DELETE') return allows('delete')
  if (/\/(roster|archive|attachments-zip)$/.test(path)) return allows('export')
  if (method === 'GET' || method === 'HEAD') {
    if (/\/(files|reports|shared-files\/[^/]+|attachments\/[^/]+)$/.test(path))
      return req.nextUrl.searchParams.get('inline') === '1' || allows('export')
    return true
  }
  if (method === 'PATCH' || method === 'PUT') return allows('edit')
  if (method !== 'POST') return false
  if (path.endsWith('/bulk-delete')) return allows('delete')
  if (path.endsWith('/recycle')) return allows('delete') || allows('edit')
  if (path.endsWith('/admit')) return allows('edit') && canAccess(actor, 'personnel', 'create') && !actor.policy?.maskId
  if (/\/personnel\/(duplicates|import)$/.test(path)) return allows('create') || allows('edit')
  if (/\/(batch|regroup|sync-social|extend|results|follow-ups|education\/import)$/.test(path)) return allows('edit')
  return allows('create')
}

export function forbidden() {
  return NextResponse.json({ error: '当前账号没有该账套或操作权限', code: 'forbidden' }, { status: 403 })
}

export async function protectFields(response: NextResponse, actor: SessionUser) {
  if (!actor.policy?.maskId || !response.headers.get('content-type')?.includes('application/json')) return response
  const body = JSON.parse(await response.text(), (key, value) =>
    (key === 'idCard' || key === '身份证号') && typeof value === 'string' ? maskIdCard(value) : value)
  return NextResponse.json(body, { status: response.status, headers: { 'Cache-Control': 'private, no-store' } })
}
