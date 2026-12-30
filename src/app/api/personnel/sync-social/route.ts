import { createHash } from 'node:crypto'
import { z } from 'zod'
import { route, WRITER_ROLES } from '@/server/handler'
import { parseJsonBody } from '@/server/validation'
import { httpErrors, ok } from '@/server/http'
import { prisma } from '@/lib/prisma'
import { logOp } from '@/lib/audit'

function col(row: Record<string, string>, ...keys: string[]) {
  for (const k of keys) {
    const v = String(row[k] ?? '').trim()
    if (v) return v
  }
  return ''
}

const UNPAID = '未参保'

// 用一份社保清单对当前账套做全量同步：
// - 人员在清单中 → 社保情况更新为清单里的值（清单值为空则记为「已参保」）
// - 人员不在清单中 → 社保情况设为「未参保」
// - 人员没有身份证 → 无法判断，跳过不动
const rowsSchema = z.array(z.record(z.string(), z.string())).min(1)
const schema = z.discriminatedUnion('preview', [
  z.object({ rows: rowsSchema, preview: z.literal(true) }),
  z.object({ rows: rowsSchema, preview: z.literal(false), revision: z.string().min(1, '请先预览再同步') }),
])

export const POST = route({ roles: WRITER_ROLES }, async ({ req, session, accountId }) => {
  if (session.policy?.maskId) throw httpErrors.forbidden('身份证脱敏账号无法按身份证号同步社保')
  const input = await parseJsonBody(req, schema)
  const { rows, preview } = input
  // 清单：身份证号 -> 社保情况
  const listMap = new Map<string, string>()
  for (const row of rows) {
    const idCard = col(row, '身份证号', '身份证', '身份证号码').toUpperCase()
    if (!idCard) continue
    const value = col(row, '社保情况', '社保', '社保号') || '已参保'
    if (listMap.has(idCard) && listMap.get(idCard) !== value) throw httpErrors.badRequest('同一身份证号存在不同社保状态，请核对清单')
    listMap.set(idCard, value)
  }
  if (listMap.size === 0) {
    throw httpErrors.badRequest('清单里没有有效的身份证号')
  }

  const people = await prisma.person.findMany({
    orderBy: { id: 'asc' },
    where: { accountId, deletedAt: null },
    select: { id: true, idCard: true, socialSecurity: true, name: true, orgName: true, manager: true },
  })

  let matched = 0
  let changed = 0
  let setUnpaid = 0
  let skippedNoId = 0
  const sysIdCards = new Set<string>()
  // 明细：每条改动一行（before → after），用于前端弹窗的直观展示
  const changes: Array<{
    id: number; name: string; orgName: string | null; manager: string | null
    idCard: string; before: string; after: string; setToUnpaid: boolean
  }> = []

  for (const p of people) {
    const id = (p.idCard ?? '').trim().toUpperCase()
    if (!id) { skippedNoId++; continue }
    sysIdCards.add(id)

    let newVal: string
    if (listMap.has(id)) {
      matched++
      newVal = listMap.get(id)!.trim() || '已参保'
    } else {
      newVal = UNPAID
    }

    const before = p.socialSecurity ?? ''
    if (newVal !== before) {
      changed++
      const setToUnpaid = newVal === UNPAID
      if (setToUnpaid) setUnpaid++
      changes.push({
        id: p.id, name: p.name, orgName: p.orgName, manager: p.manager,
        idCard: id, before, after: newVal, setToUnpaid,
      })
    }
  }

  // 清单里有、但系统中没有的身份证（仅作提示，不新增人员）
  let notInSystem = 0
  for (const k of listMap.keys()) if (!sysIdCards.has(k)) notInSystem++

  if (!matched) throw httpErrors.badRequest('清单与当前账套没有匹配的身份证号，已停止同步')
  const snapshot = createHash('sha256').update(JSON.stringify([accountId, people, changes])).digest('hex')
  if (!preview) {
    if (input.revision !== snapshot) throw httpErrors.conflict('预览后数据已变更，请重新选择清单')
    const byId = new Map(people.map(p => [p.id, p]))
    await prisma.$transaction(async tx => {
      for (const item of changes) {
        const result = await tx.person.updateMany({
          where: { id: item.id, accountId, deletedAt: null, idCard: byId.get(item.id)?.idCard, socialSecurity: byId.get(item.id)?.socialSecurity },
          data: { socialSecurity: item.after },
        })
        if (!result.count) throw httpErrors.conflict('社保数据已变更，请重新选择清单')
      }
      await logOp(session, '社保同步', accountId, {
        matched, changed, setUnpaid, changes: changes.map(({ id, before, after }) => ({ id, before, after })),
      }, tx)
    }, { timeout: 30000 })
  }
  return ok({
    revision: snapshot,
    totalPeople: people.length,
    matched,
    changed,
    setUnpaid,
    skippedNoId,
    listCount: listMap.size,
    notInSystem,
    changes,
  })
})
