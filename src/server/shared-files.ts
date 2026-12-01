import { httpErrors } from './http'

const LIMIT = 20 * 1024 * 1024
const previewTypes: Record<string, string> = {
  pdf: 'application/pdf', txt: 'text/plain', png: 'image/png', jpg: 'image/jpeg',
  jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
}

export function fileName(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 200 || /[\x00-\x1f/\\]/.test(value))
    throw httpErrors.badRequest('文件名不能为空，最多 200 字，不能包含路径分隔符')
  return value.trim()
}

export async function readUpload(req: Request) {
  if (Number(req.headers.get('content-length')) > LIMIT + 65536)
    throw httpErrors.badRequest('单个文件不能超过 20 MB')
  const file = (await req.formData()).get('file')
  if (!(file instanceof File) || !file.size || file.size > LIMIT) throw httpErrors.badRequest('请选择不超过 20 MB 的非空文件')
  const name = fileName(file.name)
  const ext = name.split('.').pop()?.toLowerCase() || ''
  return { name, mime: Object.hasOwn(previewTypes, ext) ? previewTypes[ext] : 'application/octet-stream',
    size: file.size, data: Buffer.from(await file.arrayBuffer()) }
}
