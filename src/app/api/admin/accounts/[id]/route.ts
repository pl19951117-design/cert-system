import { resolvePolicy } from '@/lib/access'
import { NextRequest, NextResponse } from 'next/server'
import { getSessionFromRequest } from '@/lib/auth'
import { createBackup } from '@/lib/backup'
import { logOp } from '@/lib/audit'
import { prisma } from '@/lib/prisma'

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionFromRequest(req)
  if (!session || session.role !== 'super_admin') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const { id } = await params
  const account = await prisma.account.findUnique({ where: { id }, select: { createdAt: true } })
  if (!account) return NextResponse.json({ error: '账套不存在，请刷新列表' }, { status: 404 })

  // 删除账套会级联删除业务记录。单独保留删除前的数据库快照，原磁盘附件仍留在本机。
  let backup
  try {
    backup = await createBackup('pre-account-delete')
  } catch {
    return NextResponse.json({ error: '无法创建删除前备份，已停止删除。请检查可用磁盘空间和备份目录。' }, { status: 500 })
  }
  try {
    const removed = await prisma.$transaction(async tx => {
      const result = await tx.account.deleteMany({ where: { id, createdAt: account.createdAt } })
      if (!result.count) return false
      // Explicit grants must not revive if the same account ID is used again.
      const users = await tx.user.findMany({ where: { accessPolicy: { not: null } },
        select: { id: true, role: true, accessPolicy: true } })
      for (const user of users) {
        const policy = resolvePolicy(user.role, user.accessPolicy)
        if (!policy.accounts?.includes(id)) continue
        policy.accounts = policy.accounts.filter(key => key !== id)
        await tx.user.update({ where: { id: user.id }, data: {
          accessPolicy: JSON.stringify(policy), revision: { increment: 1 }, sessionVersion: { increment: 1 }, lastSeenAt: null,
        } })
      }
      await logOp(session, '删除账套', id, { backup: backup.fileName }, tx)
      return true
    })
    if (!removed) return NextResponse.json({ error: '账套已变更，请刷新列表' }, { status: 409 })
    return NextResponse.json({ ok: true, backup: backup.fileName })
  } catch {
    return NextResponse.json({ error: '删除失败' }, { status: 500 })
  }
}
