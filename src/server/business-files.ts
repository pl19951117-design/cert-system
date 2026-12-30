import { NextResponse, type NextRequest } from 'next/server'
import { httpErrors } from './http'

const TYPES: Record<string, string> = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  txt: 'text/plain; charset=utf-8',
}

export async function parseBusinessFile(req: NextRequest, groups: readonly { category: string }[], fallback: string) {
  if (Number(req.headers.get('content-length') || 0) > 21 * 1024 * 1024) throw httpErrors.badRequest('单份附件不能超过 20 MB')
  let form: FormData
  try { form = await req.formData() }
  catch { throw httpErrors.badRequest('附件文件无法读取，请检查文件大小后重试') }
  const category = form.get('category') ?? fallback
  if (typeof category !== 'string' || !groups.some(group => group.category === category))
    throw httpErrors.badRequest('附件类别无效')
  const file = form.get('file')
  if (!(file instanceof File) || !file.size) throw httpErrors.badRequest('请选择非空附件文件')
  if (file.size > 20 * 1024 * 1024) throw httpErrors.badRequest('单份附件不能超过 20 MB')
  const name = file.name.replace(/[\x00-\x1f/\\]/g, '_')
  const suffix = name.slice(name.lastIndexOf('.'))
  const extension = suffix.slice(1).toLowerCase()
  if (!Object.hasOwn(TYPES, extension)) throw httpErrors.badRequest('支持 PDF、图片、Word、Excel 和 TXT 文件')
  const mimeType = TYPES[extension]
  const fileName = [...name.slice(0, -suffix.length)].slice(0, 200 - suffix.length).join('') + suffix
  return { category, fileName, mimeType, fileSize: file.size, fileData: Buffer.from(await file.arrayBuffer()) }
}

export function businessFileResponse(req: NextRequest, report: { fileName: string; mimeType: string; fileData: Uint8Array }, allowDownload: boolean) {
  const inline = req.nextUrl.searchParams.get('inline') === '1' && /^(application\/pdf|image\/(png|jpeg|gif|webp|bmp)|text\/plain)(;|$)/.test(report.mimeType)
  if (!inline && !allowDownload) throw httpErrors.forbidden('无附件下载权限')
  return new NextResponse(new Uint8Array(report.fileData), { headers: {
    'Content-Type': report.mimeType,
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(report.fileName)}`,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "sandbox; default-src 'none'",
    'Cache-Control': 'private, no-store',
  } })
}
