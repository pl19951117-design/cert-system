import { canAccess } from '@/lib/access'
import { mayRequest, forbidden } from '@/server/access'
import { NextRequest, NextResponse } from 'next/server'
import { getSessionFromRequest, getAccountId } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { attachmentFsPath, mimeOf } from '@/lib/attachments'
import { createReadStream, existsSync, statSync, rmSync } from 'fs'
import { Readable } from 'stream'

type Ctx = { params: Promise<{ id: string; attId: string }> }

function scope(id: string, attId: string, accountId: string) {
  const personId = Number(id)
  const attachmentId = Number(attId)
  if (!accountId || !Number.isSafeInteger(personId) || !Number.isSafeInteger(attachmentId)) return null
  return { id: attachmentId, personId, person: { accountId, deletedAt: null } }
}

// 下载 / 预览附件（优先磁盘，兼容尚未迁移的旧 BLOB）
export async function GET(req: NextRequest, { params }: Ctx) {
  const session = await getSessionFromRequest(req)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { id, attId } = await params
  if (!mayRequest(req, session)) return forbidden()
  const accountId = await getAccountId(req, session)
  const where = scope(id, attId, accountId)
  if (!where) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const att = await prisma.attachment.findFirst({
    where,
    select: { id: true, fileName: true, filePath: true, fileData: true },
  })
  if (!att) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const fileName = att.fileName || `attachment-${att.id}`
  const mime = mimeOf(att.fileName)
  const inline = req.nextUrl.searchParams.get('inline') === '1' &&
    /^(application\/pdf|image\/(png|jpeg|gif|bmp|webp)|text\/plain)(;|$)/.test(mime)
  if (!inline && !canAccess(session, 'personnel', 'export')) return forbidden()
  const disposition = inline ? 'inline' : 'attachment'
  const headers = (len: number) => ({
    'Content-Type': mime,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "sandbox; default-src 'none'",
    'Content-Disposition': `${disposition}; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    'Content-Length': String(len),
  })

  if (att.filePath) {
    const fp = attachmentFsPath(att.filePath)
    if (!existsSync(fp)) return NextResponse.json({ error: '附件文件丢失' }, { status: 404 })
    const size = statSync(fp).size
    const stream = Readable.toWeb(createReadStream(fp)) as unknown as ReadableStream
    return new Response(stream, { headers: headers(size) })
  }

  if (att.fileData) {
    const body = new Uint8Array(att.fileData)
    return new Response(body, { headers: headers(body.byteLength) })
  }

  return NextResponse.json({ error: 'Not found' }, { status: 404 })
}

// 删除附件（同时删除磁盘文件）
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const session = await getSessionFromRequest(req)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (session.role === 'viewer') return NextResponse.json({ error: '无权限' }, { status: 403 })
  const { id, attId } = await params
  if (!mayRequest(req, session)) return forbidden()
  const accountId = await getAccountId(req, session)
  const where = scope(id, attId, accountId)
  if (!where) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const att = await prisma.attachment.findFirst({
    where,
    select: { filePath: true },
  })
  if (!att || !(await prisma.attachment.deleteMany({ where })).count)
    return NextResponse.json({ error: '附件不存在' }, { status: 404 })
  if (att?.filePath) {
    try { rmSync(attachmentFsPath(att.filePath), { force: true }) } catch { /* ignore */ }
  }
  return NextResponse.json({ ok: true })
}
