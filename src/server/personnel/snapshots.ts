import type { Certificate, Person } from '@prisma/client'
import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { maskIdCard } from '@/lib/access'
import { httpErrors } from '../http'
import { certSnapshot, personSnapshot } from './schemas'

type CertSnapshot = z.infer<typeof certSnapshot>
type PersonSnapshot = z.infer<typeof personSnapshot>

export function checkCertificate(current: Certificate, expected?: CertSnapshot) {
  if (!expected) return
  const keys = Object.keys(certSnapshot.shape) as (keyof CertSnapshot)[]
  if (keys.some(key => current[key] !== expected[key])) {
    throw httpErrors.conflict('证件已变更，请刷新后核对')
  }
}

export function checkPerson(current: Person & { certificates: Certificate[] }, expected?: PersonSnapshot, masked = false) {
  if (!expected) return
  const keys = Object.keys(personSnapshot.shape) as (keyof PersonSnapshot)[]
  const stale = keys.some(key => {
    if (key === 'certificates') return false
    if (key === 'idCard' && masked && current.idCard) return maskIdCard(current.idCard) !== expected.idCard
    return current[key] !== expected[key]
  })
  if (stale) throw httpErrors.conflict('人员资料已变更，请刷新后核对')
  if (expected.certificates) {
    const byId = new Map(current.certificates.map(c => [c.id, c]))
    if (expected.certificates.length !== byId.size) throw httpErrors.conflict('人员名下证件已变更，请刷新后核对')
    for (const row of expected.certificates) {
      const cert = byId.get(row.id)
      if (!cert) throw httpErrors.conflict('人员名下证件已变更，请刷新后核对')
      checkCertificate(cert, row)
      byId.delete(row.id)
    }
  }
}

// 旧版的延期、删除请求没有请求体。带快照的新请求必须完整且合法。
export async function optionalExpected<T>(req: NextRequest, schema: z.ZodType<T>) {
  const body = await req.text()
  if (!body.trim()) return undefined
  let data: unknown
  try { data = JSON.parse(body) }
  catch { throw httpErrors.badRequest('请求体不是合法的 JSON') }
  return z.object({ expected: schema }).parse(data).expected
}
