import { apiFetch } from '@/lib/api'
import { toast } from '@/components/toast'

export type Version = { name: string; folder: string; mime: string; size: number; revision: number; createdAt: string }
export type Shared = Version & { id: number; uploader: string; mine: boolean; updatedAt: string | null; deletedAt: string | null }
export type Preview = { item: Version; url: string }

export const endpoint = '/api/shared-files'
export function source(file: Shared, previous?: Version) {
  return endpoint + '/' + file.id + '?revision=' + file.revision + (previous ? '&version=' + previous.revision : '')
}
export function when(value: string) {
  return new Date(value).toLocaleString('zh-CN', { hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}
export function size(value: number) {
  return value < 1024 ? value + ' B' : value < 1048576 ? Math.ceil(value / 1024) + ' KB' : (value / 1048576).toFixed(1) + ' MB'
}

export async function download(url: string, name: string, body?: object) {
  try {
    const response = await apiFetch(url, body ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    } : {})
    const link = document.createElement('a')
    link.href = URL.createObjectURL(await response.blob())
    link.download = name
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
  } catch (error) {
    if (error instanceof TypeError) toast('下载中断，请重试', 'error')
  }
}

// XHR exposes actual upload progress. Capture the account when the queue starts, not on each request.
export function sendFile(file: File, folder: string, account: string, signal: AbortSignal, progress: (n: number) => void, replace?: Shared) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new Error('上传已停止'))
    if (!file.size || file.size > 20 * 1024 * 1024) return reject(new Error('文件为空或超过 20 MB'))
    const body = new FormData()
    body.set('file', file)
    body.set('folder', folder)
    const xhr = new XMLHttpRequest()
    xhr.open(replace ? 'PUT' : 'POST', replace ? source(replace) : endpoint)
    xhr.setRequestHeader('X-Ledger-Account', encodeURIComponent(account))
    xhr.responseType = 'json'
    xhr.timeout = 180000
    const abort = () => xhr.abort()
    signal.addEventListener('abort', abort, { once: true })
    xhr.onloadend = () => signal.removeEventListener('abort', abort)
    xhr.upload.onprogress = e => { if (e.lengthComputable) progress(Math.min(99, Math.round(100 * e.loaded / e.total))) }
    xhr.onerror = xhr.ontimeout = () => reject(new Error('网络中断，请刷新核对上传结果'))
    xhr.onabort = () => reject(new Error('上传已停止'))
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300 && (replace || xhr.response?.id)) resolve()
      else reject(new Error(xhr.response?.error || '上传失败，请刷新后确认登录状态'))
    }
    xhr.send(body)
  })
}
