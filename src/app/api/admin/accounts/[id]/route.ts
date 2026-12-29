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
    const removed = await prisma.account.deleteMany({ where: { id, createdAt: account.createdAt } })
    if (!removed.count) return NextResponse.json({ error: '账套已变更，请刷新列表' }, { status: 409 })
    await logOp(session, '删除账套', id, { backup: backup.fileName })
    return NextResponse.json({ ok: true, backup: backup.fileName })
  } catch {
    return NextResponse.json({ error: '删除失败' }, { status: 500 })
  }
}
