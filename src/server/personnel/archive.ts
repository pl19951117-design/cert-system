import { createReadStream } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import JSZip from 'jszip'
import { attachmentFsPath } from '@/lib/attachments'
import { prisma } from '@/lib/prisma'
import { httpErrors } from '../http'

/** 目录和文件均加数字前缀，规避 Windows 保留名称、同名覆盖和路径穿越。 */
function segment(id: number, text: string, max = 40) {
  const chars = [...text.normalize('NFKC')].map(c => c.charCodeAt(0) < 32 || /[<>:"/\\|?*]/.test(c) ? '_' : c)
  const clipped = chars.length > max ? [...chars.slice(0, max - 12), ...chars.slice(-12)] : chars
  return `${id}-${clipped.join('').replace(/[. ]+$/g, '') || '未命名'}`
}

export async function personnelArchive(ids: number[], accountId: string) {
  const people = await prisma.person.findMany({
    where: { accountId, deletedAt: null, id: { in: ids } },
    select: {
      id: true, name: true,
      attachments: {
        select: {
          id: true, filePath: true, fileName: true, certId: true,
          cert: { select: { personId: true, certType: true, deletedAt: true } },
        },
      },
    },
  })
  if (people.length !== ids.length) throw httpErrors.notFound('部分人员不存在，请刷新后重新选择')
  const zip = new JSZip()
  let count = 0
  let size = 0
  for (const person of people) {
    for (const file of person.attachments) {
      if (file.certId != null && (file.cert?.personId !== person.id || file.cert.deletedAt)) continue
      const category = file.certId == null ? '个人附件' : segment(file.certId, file.cert?.certType || '证件')
      const name = [segment(person.id, person.name), category, segment(file.id, file.fileName || '附件', 80)].join('/')
      const missing = httpErrors.notFound(`${person.name} 的附件 #${file.id} 无法读取，请检查附件目录`)
      if (file.filePath) {
        if (!/^[\w.-]+$/.test(file.filePath) || file.filePath.startsWith('.')) throw missing
        const path = attachmentFsPath(file.filePath)
        const stat = await lstat(path).catch(() => null)
        if (!stat?.isFile()) throw missing
        size += stat.size
        // 轮到这个文件时才打开，避免同时占用数百个文件句柄。
        zip.file(name, Readable.from((async function* () {
          yield* createReadStream(path)
        })()))
      } else {
        const legacy = await prisma.attachment.findFirst({
          where: { id: file.id, personId: person.id, person: { accountId, deletedAt: null } },
          select: { fileData: true },
        })
        if (!legacy?.fileData) throw missing
        size += legacy.fileData.byteLength
        zip.file(name, legacy.fileData)
      }
      count++
      if (size > 512 * 1024 * 1024 || count > 10000) throw httpErrors.badRequest('附件超过 512 MB 或 1 万份，请分批下载')
    }
  }
  if (!count) throw httpErrors.notFound('所选人员暂无可下载附件')
  const stream = new Readable().wrap(zip.generateNodeStream({ streamFiles: true }))
  return { count, body: Readable.toWeb(stream) as ReadableStream }
}
