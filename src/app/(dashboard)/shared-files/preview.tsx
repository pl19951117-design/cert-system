'use client'

import { useEffect, useState } from 'react'
import type JSZip from 'jszip'
import { accountFetch } from '@/lib/api'
import { AttachmentPreview } from '@/components/attachment-preview'
import { Modal } from '@/components/Modal'
import { download, type Preview } from './sharing'

type Props = Preview & { close: () => void; allowDownload: boolean }
type Sample = { paragraphs: string[] } | { rows: string[][] }

// Only extract the requested XML records. Bound the expanded data while streaming, even if a ZIP
// misreports the uncompressed size. Render text nodes, never imported markup or formulas.
async function readPart(zip: JSZip, name: string) {
  const entry = zip.file(name)
  if (!entry) throw new Error('缺少正文')
  const xml = await new Promise<string>((resolve, reject) => {
    // jszip 3 supports internalStream on ZIP members but only types it on the outer archive.
    const stream = (entry as JSZip.JSZipObject & {
      internalStream: (type: 'uint8array') => JSZip.JSZipStreamHelper<Uint8Array>
    }).internalStream('uint8array')
    const decoder = new TextDecoder()
    let data = '', length = 0
    stream.on('data', chunk => {
      length += chunk.byteLength
      if (length > 2 * 1024 * 1024) {
        stream.pause()
        reject(new Error('预览内容过大'))
      } else data += decoder.decode(chunk, {stream:true})
    }).on('error', reject).on('end', () => resolve(data + decoder.decode())).resume()
  })
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('文档格式不支持')
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.querySelector('parsererror')) throw new Error('文档解析失败')
  return doc
}

async function extract(url: string, word: boolean, signal: AbortSignal): Promise<Sample> {
  const response = await accountFetch(url, { signal })
  if (!response.ok) throw new Error('文件已更新或无法读取')
  const { default: JSZip } = await import('jszip')
  const zip = await JSZip.loadAsync(await response.arrayBuffer())
  if (signal.aborted || Object.keys(zip.files).length > 2000) throw new Error('文件较复杂')
  function text(node: Element) {
    return Array.from(node.getElementsByTagNameNS('*', 't'), item => item.textContent || '').join('')
  }
  if (word) {
    const doc = await readPart(zip, 'word/document.xml')
    const paragraphs = Array.from(doc.getElementsByTagNameNS('*','p')).slice(0,300).map(text)
    if (!paragraphs.length) throw new Error('无正文')
    return { paragraphs }
  }
  const doc = await readPart(zip,'xl/worksheets/sheet1.xml')
  const strings = zip.file('xl/sharedStrings.xml')
    ? Array.from((await readPart(zip,'xl/sharedStrings.xml')).getElementsByTagNameNS('*','si'), text) : []
  const rows = Array.from(doc.getElementsByTagNameNS('*','row')).slice(0,100).map(row => {
    const values = Array<string>(20).fill('')
    for (const [index, cell] of Array.from(row.getElementsByTagNameNS('*', 'c')).entries()) {
      const ref = cell.getAttribute('r')
      const col = ref ? (/^[A-T]\d+$/.test(ref) ? ref.charCodeAt(0) - 65 : 20) : index
      if (col >= 20) continue
      const raw = cell.getElementsByTagNameNS('*','v')[0]?.textContent || ''
      const type = cell.getAttribute('t')
      const value = type === 's' ? strings[Number(raw)] || '' : type === 'inlineStr' ? text(cell) : raw
      values[col] = value.slice(0, 300)
    }
    return values
  })
  if (!rows.length) throw new Error('无数据')
  const columns = Math.max(...rows.map(row => row.findLastIndex(Boolean) + 1))
  return { rows: rows.map(row => row.slice(0, columns)) }
}

function Office({ item, url, close, allowDownload }: Props) {
  const [sample, setSample] = useState<Sample | null>()
  const word = /\.docx$/i.test(item.name)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    extract(url + '&inline=1', word, signal)
      .then(result => { if (!signal.aborted) setSample(result) })
      .catch(() => { if (!signal.aborted) setSample(null) })
    return () => controller.abort()
  }, [url, word])
  return <Modal title={item.name} onClose={close} size="xl">
    <div className="share-manage">
      <p>{word ? '正文预览，最多 300 段。' : '预览工作表 sheet1 的原始值，最多 100 行、20 列，每格最多 300 字。'}格式、图片和公式请查看原文件。</p>
      {allowDownload && <div><button className="btn-secondary" onClick={() => void download(url,item.name)}>下载原文件</button></div>}
      {sample === undefined ? <p role="status">读取正文中…</p> : !sample ?
        <p role="alert">正文过大、加密、格式不支持或文件已更新，暂时无法预览。</p> :
        'paragraphs' in sample ? <article>{sample.paragraphs.map((line,i) => <p key={i}>{line}</p>)}</article> :
          <div className="share-sheet"><table className="table-premium"><tbody>{sample.rows.map((row,i) =>
            <tr key={i}>{row.map((v,j) => <td key={j}>{v}</td>)}</tr>)}</tbody></table></div>}
    </div>
  </Modal>
}

export function PreviewFile(props: Props) {
  const { item, url, close, allowDownload } = props
  if (/\.(docx|xlsx)$/i.test(item.name)) return <Office {...props} />
  if (item.mime === 'application/octet-stream') return <Modal title={item.name} onClose={close}>
    <div className="share-manage"><p>此格式暂不支持应用内预览。</p>
      {allowDownload && <div><button className="btn-primary" onClick={() => void download(url,item.name)}>下载后查看</button></div>}
    </div>
  </Modal>
  return <AttachmentPreview source={url + '&inline=1'} fileName={item.name} onClose={close} allowDownload={allowDownload} />
}
