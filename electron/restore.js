const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

function checkSource(source) {
  const header = Buffer.alloc(16)
  const fd = fs.openSync(source, 'r')
  try {
    fs.readSync(fd, header, 0, header.length, 0)
    if (header.toString() !== 'SQLite format 3\0' || fs.fstatSync(fd).size < 512) {
      throw new Error('备份数据库无效')
    }
  } finally {
    fs.closeSync(fd)
  }
}

// Save the original database with any pending journal. If the app is interrupted
// while switching files, the next launch can undo even a partially completed swap.
const dbSuffixes = ['-wal', '-shm', '-journal', '']

function rollback(dbPath, attachments, state) {
  if (state.attachmentsStaging) {
    if (!fs.existsSync(state.attachmentsStaging) && fs.existsSync(attachments)) {
      fs.renameSync(attachments, state.attachmentsStaging)
    }
    if (fs.existsSync(state.oldAttachments)) fs.renameSync(state.oldAttachments, attachments)
  }
  for (const suffix of dbSuffixes) {
    const original = state.backup + suffix
    if (fs.existsSync(original)) fs.renameSync(original, dbPath + suffix)
  }
}

function discardStaging(userData, source) {
  const dir = path.dirname(source)
  // Older markers can point directly at a user-selected file. Never remove it.
  if (path.dirname(dir) === userData && /^restore-[a-zA-Z0-9]{6}$/.test(path.basename(dir)) &&
      path.basename(source) === 'cert-system.db') {
    fs.rmSync(dir, { recursive: true, force: true })
  } else if (source === path.join(userData, 'pending-restore.db')) {
    fs.rmSync(source, { force: true })
  }
}

function applyPendingRestore(userData, dbPath) {
  const marker = path.join(userData, 'pending-restore.json')
  if (!fs.existsSync(marker)) return
  const raw = fs.readFileSync(marker, 'utf8')
  let state
  try {
    state = JSON.parse(raw)
    if (typeof state?.source !== 'string' || !state.source ||
        (state.attachmentsStaging != null && typeof state.attachmentsStaging !== 'string') ||
        (state.backup != null && (typeof state.backup !== 'string' || typeof state.oldAttachments !== 'string'))) {
      throw new Error('恢复标记格式错误')
    }
  } catch {
    // Older releases wrote directly to the marker and could leave truncated JSON.
    const saved = marker + '.invalid-' + randomUUID()
    fs.renameSync(marker, saved)
    return '恢复标记损坏，已隔离保存，请重新选择备份。文件位置：' + saved
  }
  const attachments = path.join(userData, 'attachments')
  const prepared = path.join(userData, 'restore-prepared.db')
  const journal = marker + '.tmp'
  let applying = !!state.backup
  try {
    if (applying) throw new Error('上次恢复意外中断')
    checkSource(state.source)
    if (state.attachmentsStaging && !fs.lstatSync(state.attachmentsStaging).isDirectory()) {
      throw new Error('待恢复附件目录不可用')
    }
    // Complete all copies before moving live files. Only same-volume renames
    // are left once we publish the rollback record.
    fs.copyFileSync(state.source, prepared)
    const backups = path.join(userData, 'backups')
    fs.mkdirSync(backups, { recursive: true })
    // Distinguish a missing companion directory from a database-only backup.
    const prefix = state.attachmentsStaging ? 'pre-restore-full-' : 'pre-restore-'
    const stem = path.join(backups, prefix + Date.now() + '-' + randomUUID())
    state.backup = stem + '.db'
    state.oldAttachments = stem + '-attachments'
    fs.writeFileSync(journal, JSON.stringify(state), { flush: true })
    fs.renameSync(journal, marker)
    applying = true
    for (const suffix of dbSuffixes) {
      if (fs.existsSync(dbPath + suffix)) fs.renameSync(dbPath + suffix, state.backup + suffix)
    }
    fs.renameSync(prepared, dbPath)
    if (state.attachmentsStaging) {
      if (fs.existsSync(attachments)) fs.renameSync(attachments, state.oldAttachments)
      else fs.mkdirSync(state.oldAttachments)
      fs.renameSync(state.attachmentsStaging, attachments)
    }
    fs.unlinkSync(marker)
  } catch (error) {
    // A failed rollback must abort startup, retaining the journal for retry.
    if (applying) rollback(dbPath, attachments, state)
    fs.unlinkSync(marker)
    return String(error.message || error)
  } finally {
    if (!fs.existsSync(marker)) {
      try {
        fs.rmSync(prepared, { force: true })
        fs.rmSync(journal, { force: true })
        discardStaging(userData, state.source)
      } catch (error) {
        console.error('清理恢复暂存失败', error)
      }
    }
  }
}

module.exports = { applyPendingRestore }
