import path from 'path'
import fs from 'fs'
import os from 'os'
import JSZip from 'jszip'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { PrismaClient } from '@prisma/client'
import { prisma } from '@/lib/prisma'

// 备份保留份数（自动备份滚动保留）
const KEEP = 14

// 从 DATABASE_URL 推导出 SQLite 文件的绝对路径
function resolveDbPath(): string {
  const url = process.env.DATABASE_URL || ''
  let p = url.startsWith('file:') ? url.slice(5) : url
  p = p.split('?')[0]
  if (!path.isAbsolute(p)) p = path.resolve(process.cwd(), p)
  return p
}

export function getDbPath(): string {
  return resolveDbPath()
}

export function getBackupsDir(): string {
  const dir = path.join(path.dirname(resolveDbPath()), 'backups')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function stamp(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${String(d.getMilliseconds()).padStart(3, '0')}`
}

// 只允许我们自己生成的文件名，防止路径穿越
function safeName(fileName: string): boolean {
  return /^[A-Za-z0-9._-]+\.db$/.test(fileName)
}

export function backupFilePath(fileName: string): string | null {
  if (!safeName(fileName)) return null
  const fp = path.join(getBackupsDir(), fileName)
  return fs.existsSync(fp) && fs.lstatSync(fp).isFile() ? fp : null
}

// Only publish finished snapshots. A failed VACUUM may leave an incomplete file.
async function snapshot(filePath: string) {
  const escaped = filePath.replace(/\\/g, '/').replace(/'/g, "''")
  await prisma.$executeRawUnsafe(`VACUUM INTO '${escaped}'`)
}

export async function createBackup(prefix = 'cert-system'): Promise<{ fileName: string; filePath: string; size: number }> {
  const dir = getBackupsDir()
  const fileName = `${prefix}-${stamp()}-${randomUUID().slice(0, 8)}.db`
  const filePath = path.join(dir, fileName)
  const pending = filePath + '.tmp'
  try {
    await snapshot(pending)
    const size = fs.statSync(pending).size
    fs.renameSync(pending, filePath)
    return { fileName, filePath, size }
  } finally {
    fs.rmSync(pending, { force: true })
  }
}

export function listBackups(): { fileName: string; size: number; time: number }[] {
  const dir = getBackupsDir()
  return fs
    .readdirSync(dir)
    .filter(f => safeName(f) && fs.lstatSync(path.join(dir, f)).isFile())
    .map(f => {
      const st = fs.statSync(path.join(dir, f))
      return { fileName: f, size: st.size, time: st.mtimeMs }
    })
    .sort((a, b) => b.time - a.time)
}

export function pruneBackups(keep = KEEP): void {
  // 只清理自动备份，保留手动/恢复前的安全备份(pre-restore-*)
  const auto = listBackups().filter(b => b.fileName.startsWith('cert-system-auto-'))
  for (const b of auto.slice(keep)) {
    try {
      fs.unlinkSync(path.join(getBackupsDir(), b.fileName))
    } catch {
      /* ignore */
    }
  }
}

// Older backups store attachment data in SQLite, before filePath/fileSize existed.
async function checkSnapshot(db: string) {
  const client = new PrismaClient({ datasourceUrl: 'file:' + db.replace(/\\/g, '/') + '?connection_limit=1' })
  try {
    // Only inspect private copies. The desktop process installs the main file alone.
    if (fs.existsSync(db + '-wal')) {
      const [result] = await client.$queryRawUnsafe<{ busy: number | bigint }[]>('PRAGMA wal_checkpoint(TRUNCATE)')
      if (Number(result?.busy) !== 0) throw new Error('数据库日志合并失败')
    }
    const check = await client.$queryRawUnsafe<{ quick_check: string }[]>('PRAGMA quick_check')
    if (check.length !== 1 || check[0].quick_check !== 'ok') throw new Error('数据库完整性校验失败')
    const tables = await client.$queryRawUnsafe<{ name: string }[]>("SELECT name FROM sqlite_master WHERE type='table'")
    const names = new Set(tables.map(t => t.name))
    if (['User', 'Account', 'Person', 'Certificate', 'Attachment', 'Exam', 'ChangeLog'].some(t => !names.has(t)))
      throw new Error('备份缺少业务数据表')
    const columns = await client.$queryRawUnsafe<{ name: string }[]>('PRAGMA table_info("Attachment")')
    if (!columns.some(c => c.name === 'filePath')) return []
    const files = await client.attachment.findMany({
      where: { filePath: { not: null } }, select: { filePath: true, fileSize: true },
    })
    return files.map(({ filePath, fileSize }) => {
      if (!filePath || !/^[a-zA-Z0-9_.-]+$/.test(filePath) || filePath === '.' || filePath === '..')
        throw new Error('备份中的附件名称无效')
      return { name: filePath, size: fileSize }
    })
  } finally {
    await client.$disconnect()
  }
}

function verifySize(actual: number, expected: number | null) {
  if (expected !== null && actual !== expected) throw new Error('附件大小与记录不一致')
}

// JSZip 会缓存直接传入的 Buffer。等该条目轮到压缩时再打开文件并逐块读取。
async function* attachmentChunks(file: string, expected: number | null) {
  let count = 0
  for await (const chunk of fs.createReadStream(file)) {
    count += chunk.length
    yield chunk
  }
  verifySize(count, expected)
}

export async function createFullExport(): Promise<{ filePath: string; fileName: string; tmpDir: string }> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cert-export-'))
  try {
    const db = path.join(tmpDir, 'cert-system.db')
    await snapshot(db)
    const files = await checkSnapshot(db)
    const zip = new JSZip()
    const attachments = path.join(path.dirname(getDbPath()), 'attachments')
    for (const { name, size } of files) {
      const fp = path.join(attachments, name)
      if (!fs.existsSync(fp) || !fs.lstatSync(fp).isFile()) throw new Error('完整备份缺少附件 ' + name)
      verifySize(fs.statSync(fp).size, size)
      zip.file('attachments/' + name, Readable.from(attachmentChunks(fp, size), { objectMode: false }))
    }

    zip.file('cert-system.db', fs.createReadStream(db))
    const fileName = `cert-system-full-${stamp()}.zip`
    const filePath = path.join(tmpDir, fileName)
    await pipeline(
      zip.generateNodeStream({ type: 'nodebuffer', streamFiles: true, compression: 'DEFLATE', compressionOptions: { level: 1 } }),
      fs.createWriteStream(filePath),
    )
    fs.rmSync(db)
    return { filePath, fileName, tmpDir }
  } catch (error) {
    fs.rmSync(tmpDir, { recursive: true, force: true })
    throw error
  }
}

export async function stageRestore(fileName: string) {
  const fp = backupFilePath(fileName)
  if (!fp) return { ok: false, error: '备份文件不存在' }
  return stageRestoreFromPath(fp)
}

// Validate a private copy first. Another request or a disconnected external drive
// cannot replace the files referenced by an already published restore marker.
export async function stageRestoreFromPath(absPath: string): Promise<{ ok: boolean; error?: string }> {
  if (!path.isAbsolute(absPath) || !fs.existsSync(absPath) || !fs.lstatSync(absPath).isFile())
    return { ok: false, error: '文件不存在' }
  const dir = path.dirname(getDbPath())
  const marker = path.join(dir, 'pending-restore.json')
  const conflict = { ok: false, error: '已有待恢复的备份，请重启后再操作' }
  if (fs.existsSync(marker)) return conflict
  const staging = fs.mkdtempSync(path.join(dir, 'restore-'))
  const source = path.join(staging, 'cert-system.db')
  let published = false
  try {
    const zip = absPath.toLowerCase().endsWith('.zip')
      ? await JSZip.loadAsync(fs.readFileSync(absPath), { checkCRC32: true }) : null
    let pairedDir: string | undefined
    if (zip) {
      const entry = zip.file('cert-system.db')
      if (!entry) return { ok: false, error: '完整备份内缺少数据库' }
      await pipeline(entry.nodeStream(), fs.createWriteStream(source))
    } else {
      fs.copyFileSync(absPath, source)
      // Pre-restore files are moved SQLite databases, unlike VACUUM snapshots.
      const base = path.basename(absPath)
      if (base.startsWith('pre-restore-') && base.endsWith('.db') &&
          path.relative(getBackupsDir(), path.dirname(absPath)) === '') {
        for (const suffix of ['-wal', '-journal']) {
          if (!fs.existsSync(absPath + suffix)) continue
          if (!fs.lstatSync(absPath + suffix).isFile()) throw new Error('数据库日志无效')
          fs.copyFileSync(absPath + suffix, source + suffix)
        }
        const companion = absPath.slice(0, -3) + '-attachments'
        if (base.startsWith('pre-restore-full-') || fs.existsSync(companion)) {
          if (!fs.existsSync(companion) || !fs.lstatSync(companion).isDirectory())
            return { ok: false, error: '恢复前备份缺少配套附件目录' }
          pairedDir = companion
        }
      }
    }
    const files = await checkSnapshot(source)
    let attachmentsStaging: string | undefined
    if (zip || pairedDir) {
      attachmentsStaging = path.join(staging, 'attachments')
      fs.mkdirSync(attachmentsStaging)
      for (const { name, size } of files) {
        const fp = path.join(attachmentsStaging, name)
        if (pairedDir) {
          const original = path.join(pairedDir, name)
          if (!fs.existsSync(original) || !fs.lstatSync(original).isFile())
            return { ok: false, error: '恢复前备份缺少附件 ' + name }
          fs.copyFileSync(original, fp)
        } else {
          const entry = zip?.file('attachments/' + name)
          if (!entry) return { ok: false, error: '完整备份缺少附件 ' + name }
          await pipeline(entry.nodeStream(), fs.createWriteStream(fp))
        }
        verifySize(fs.statSync(fp).size, size)
      }
    }
    const manifest = path.join(staging, 'ready.json')
    fs.writeFileSync(manifest, JSON.stringify({ source, attachmentsStaging, requestedAt: Date.now() }))
    if (fs.existsSync(marker)) return conflict
    fs.renameSync(manifest, marker)
    published = true
    return { ok: true }
  } catch {
    return { ok: false, error: '备份读取或校验失败，请检查数据库、附件和可用磁盘空间' }
  } finally {
    if (!published) fs.rmSync(staging, { recursive: true, force: true })
  }
}

let started = false
// 自动备份调度：启动后 8s 一次，之后每 24h 一次
export function startBackupScheduler(): void {
  if (started) return
  started = true
  const run = async () => {
    try {
      await createBackup('cert-system-auto')
      pruneBackups()
    } catch (e) {
      console.error('[backup] 自动备份失败:', e)
    }
  }
  setTimeout(run, 8000)
  setInterval(run, 24 * 60 * 60 * 1000)
}
