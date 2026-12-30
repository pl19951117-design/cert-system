import { mayRequest, forbidden } from '@/server/access'
import { NextRequest, NextResponse } from 'next/server'
import { getSessionFromRequest, getAccountId } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getAttachmentsDir, extOf, mimeOf } from '@/lib/attachments'
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'

type Ctx = { params: Promise<{ id: string }> }

const MAX_SIZE = 20 * 1024 * 1024 // 20MB

/** 账套隔离：确认人员属于当前账套，返回 true/false */
async function personInAccount(personId: number, accountId: string): Promise<boolean> {
  if (!accountId || !Number.isSafeInteger(personId) || personId < 1) return false
  const p = await prisma.person.findFirst({ where: { id: personId, accountId, deletedAt: null }, select: { id: true } })
  return !!p
}

// 列出该人员的所有附件（仅元数据，不含文件内容）
export async function GET(req: NextRequest, { params }: Ctx) {
  const session = await getSessionFromRequest(req)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { id } = await params
  if (!mayRequest(req, session)) return forbidden()
  const accountId = await getAccountId(req, session)
  if (!await personInAccount(Number(id), accountId)) return NextResponse.json({ error: '人员不存在' }, { status: 404 })
  const attachments = await prisma.attachment.findMany({
    where: { personId: Number(id) },
    select: { id: true, certId: true, fileName: true, uploadTime: true },
    orderBy: { uploadTime: 'desc' },
  })
  return NextResponse.json(attachments)
}

// 上传附件（multipart/form-data: file，可选 certId）
export async function POST(req: NextRequest, { params }: Ctx) {
  const session = await getSessionFromRequest(req)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (session.role === 'viewer') return NextResponse.json({ error: '无权限' }, { status: 403 })

  const { id } = await params
  if (!mayRequest(req, session)) return forbidden()
  const accountId = await getAccountId(req, session)
  if (!await personInAccount(Number(id), accountId)) return NextResponse.json({ error: '人员不存在' }, { status: 404 })
  if (Number(req.headers.get('content-length')) > MAX_SIZE + 65536)
    return NextResponse.json({ error: '文件过大（上限 20MB）' }, { status: 400 })
  const form = await req.formData().catch(() => null)
  if (!form) return NextResponse.json({ error: '附件格式无效' }, { status: 400 })
  const file = form.get('file')
  const certIdRaw = form.get('certId')

  if (!file || typeof file === 'string' || !file.size) {
    return NextResponse.json({ error: '未选择文件' }, { status: 400 })
  }
  if (file.size > MAX_SIZE) {
    return NextResponse.json({ error: '文件过大（上限 20MB）' }, { status: 400 })
  }

  const certId = certIdRaw === null || certIdRaw === '' ? null : Number(certIdRaw)
  if (certId !== null && (!Number.isSafeInteger(certId) || certId <= 0))
    return NextResponse.json({ error: '证件编号无效' }, { status: 400 })

  const ext = extOf(file.name)
  const diskName = `att-${crypto.randomUUID()}${ext ? '.' + ext : ''}`
  const target = path.join(getAttachmentsDir(), diskName)
  let committed = false
  try {
    await fs.promises.writeFile(target, Buffer.from(await file.arrayBuffer()), { flag: 'wx' })
    const attachment = await prisma.$transaction(async tx => {
      const personId = Number(id)
      const person = await tx.person.findFirst({
        where: { id: personId, accountId, deletedAt: null,
          ...(certId !== null && { certificates: { some: { id: certId, deletedAt: null } } }) },
        select: { id: true },
      })
      if (!person) return null
      return tx.attachment.create({
        data: { personId, certId, fileName: file.name, filePath: diskName, fileSize: file.size, mimeType: mimeOf(file.name) },
        select: { id: true, certId: true, fileName: true, uploadTime: true },
      })
    })
    if (!attachment) return NextResponse.json({ error: '人员或关联证件不存在' }, { status: 404 })
    committed = true
    return NextResponse.json(attachment)
  } finally {
    if (!committed) await fs.promises.rm(target, { force: true })
  }
}
