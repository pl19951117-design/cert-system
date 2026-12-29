import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createRequire } from 'node:module'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import JSZip from 'jszip'
import { PrismaClient } from '@prisma/client'
import { createBackup, createFullExport, getBackupsDir, pruneBackups, stageRestore, stageRestoreFromPath } from '../backup'
import { applyPendingRestore } from '../../../electron/restore'

// node:sqlite is available on the Node 22 CI runtime, ahead of the project's Node 20 types.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')

let prisma: PrismaClient
vi.mock('@/lib/prisma', () => ({ get prisma() { return prisma } }))

let root: string
let live: string
let attachments: string
let marker: string

function makeDatabase(file: string, name: string, legacy = false) {
  const db = new DatabaseSync(file)
  try {
    db.exec(fs.readFileSync('prisma/migrations/20260521140524_init/migration.sql', 'utf8'))
    db.prepare('INSERT INTO Account(id) VALUES(?)').run(name)
    if (!legacy) {
      db.exec(fs.readFileSync('prisma/migrations/20260525200000_add_attachment_disk_storage/migration.sql', 'utf8'))
      db.prepare("INSERT INTO Person(accountId, name) VALUES(?, '测试')").run(name)
      db.exec("INSERT INTO Attachment(personId,filePath,fileSize) VALUES(1,'att-1.txt',3)")
    }
  } finally { db.close() }
}

function account(file: string) {
  const db = new DatabaseSync(file, { readOnly: true })
  try { return db.prepare('SELECT id FROM Account').get().id }
  finally { db.close() }
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cert-backup-test-'))
  live = path.join(root, 'cert-system.db')
  attachments = path.join(root, 'attachments')
  marker = path.join(root, 'pending-restore.json')
  fs.mkdirSync(attachments)
  fs.writeFileSync(path.join(attachments, 'att-1.txt'), 'old')
  makeDatabase(live, 'original')
  prisma = new PrismaClient({ datasourceUrl: 'file:' + live.replaceAll('\\', '/') })
  vi.stubEnv('DATABASE_URL', 'file:' + live.replace(/\\/g, '/'))
})

afterEach(async () => {
  vi.restoreAllMocks()
  await prisma.$disconnect()
  vi.unstubAllEnvs()
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 })
})

it('keeps manual backups and restores a private copy after its source is moved', async () => {
  const backup = await createBackup()
  await createBackup('cert-system-auto')
  pruneBackups(0)
  expect(fs.readdirSync(getBackupsDir())).toEqual([backup.fileName])
  expect((await stageRestore(backup.fileName)).ok).toBe(true)
  fs.unlinkSync(backup.filePath)
  await prisma.$disconnect()
  fs.unlinkSync(live)
  makeDatabase(live, 'changed')
  expect(applyPendingRestore(root, live)).toBeUndefined()
  expect(account(live)).toBe('original')
  expect(fs.readFileSync(path.join(attachments, 'att-1.txt'), 'utf8')).toBe('old')
})

it('round trips a complete backup and preserves the former database and attachments', async () => {
  const backup = await createFullExport()
  try {
    await prisma.$disconnect()
    fs.unlinkSync(live)
    makeDatabase(live, 'changed')
    fs.writeFileSync(path.join(attachments, 'att-1.txt'), 'new')
    expect(await stageRestoreFromPath(backup.filePath)).toEqual({ ok: true })
    expect(applyPendingRestore(root, live)).toBeUndefined()
    expect(account(live)).toBe('original')
    expect(fs.readFileSync(path.join(attachments, 'att-1.txt'), 'utf8')).toBe('old')
    const backups = getBackupsDir()
    const old = fs.readdirSync(backups).find(f => f.endsWith('.db'))!
    expect(account(path.join(backups, old))).toBe('changed')
    const priorFiles = path.join(backups, old.slice(0, -3) + '-attachments')
    expect(fs.readFileSync(path.join(priorFiles, 'att-1.txt'), 'utf8')).toBe('new')
    fs.renameSync(priorFiles, priorFiles + '.moved')
    expect((await stageRestore(old)).ok).toBe(false)
    fs.renameSync(priorFiles + '.moved', priorFiles)
    expect(await stageRestore(old)).toEqual({ ok: true })
    fs.renameSync(priorFiles, priorFiles + '.moved')
    expect(applyPendingRestore(root, live)).toBeUndefined()
    expect(account(live)).toBe('changed')
    expect(fs.readFileSync(path.join(attachments, 'att-1.txt'), 'utf8')).toBe('new')
  } finally { fs.rmSync(backup.tmpDir, { recursive: true, force: true }) }
})

it('recovers uncheckpointed data from a local pre-restore snapshot without modifying it', async () => {
  const source = path.join(root, 'external.db')
  makeDatabase(source, 'before', true)
  const old = 'pre-restore-20260521-140524.db'
  const backup = path.join(getBackupsDir(), old)
  const db = new DatabaseSync(source)
  try {
    db.exec("PRAGMA journal_mode=WAL; UPDATE Account SET id='after'")
    fs.copyFileSync(source, backup)
    fs.copyFileSync(source + '-wal', backup + '-wal')
  } finally { db.close() }
  const wal = fs.readFileSync(backup + '-wal')
  expect(await stageRestore(old)).toEqual({ ok: true })
  expect(applyPendingRestore(root, live)).toBeUndefined()
  expect(account(live)).toBe('after')
  expect(fs.readFileSync(backup + '-wal')).toEqual(wal)
})

it.each(['{"source":', 'null', '{}'])('quarantines an invalid restore marker (%s) without blocking the next launch', contents => {
  fs.writeFileSync(marker, contents)
  expect(applyPendingRestore(root, live)).toContain('隔离')
  expect(fs.existsSync(marker)).toBe(false)
  const saved = fs.readdirSync(root).find(name => name.startsWith('pending-restore.json.invalid-'))!
  expect(fs.readFileSync(path.join(root, saved), 'utf8')).toBe(contents)
  expect(applyPendingRestore(root, live)).toBeUndefined()
  expect(account(live)).toBe('original')
  expect(fs.readFileSync(path.join(attachments, 'att-1.txt'), 'utf8')).toBe('old')
})

it('refuses unrelated databases, incomplete archives and replacing a pending legacy restore', async () => {
  const other = path.join(root, 'other.db')
  const db = new DatabaseSync(other)
  db.exec('CREATE TABLE unrelated(id INT)')
  db.close()
  expect((await stageRestoreFromPath(other)).ok).toBe(false)
  const zip = new JSZip().file('cert-system.db', fs.readFileSync(live))
  const archive = path.join(root, 'missing.zip')
  fs.writeFileSync(archive, await zip.generateAsync({ type: 'nodebuffer' }))
  expect((await stageRestoreFromPath(archive)).ok).toBe(false)
  expect(fs.existsSync(marker)).toBe(false)
  const legacy = path.join(root, 'old.db')
  makeDatabase(legacy, 'legacy', true)
  expect((await stageRestoreFromPath(legacy)).ok).toBe(true)
  expect((await stageRestoreFromPath(live)).ok).toBe(false)
  expect(applyPendingRestore(root, live)).toBeUndefined()
  expect(account(live)).toBe('legacy')
  expect(fs.existsSync(legacy)).toBe(true)
})

it('rolls back both resources if Windows cannot move the new attachment directory', () => {
  const source = path.join(root, 'pending-restore.db')
  const staging = path.join(root, 'pending-attachments')
  makeDatabase(source, 'backup')
  fs.mkdirSync(staging)
  fs.writeFileSync(marker, JSON.stringify({ source, attachmentsStaging: staging }))
  const rename = fs.renameSync
  vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
    if (from === staging) throw new Error('busy')
    return rename(from, to)
  })
  expect(applyPendingRestore(root, live)).toContain('busy')
  expect(account(live)).toBe('original')
  expect(fs.readFileSync(path.join(attachments, 'att-1.txt'), 'utf8')).toBe('old')
  expect(fs.existsSync(marker)).toBe(false)
})

it('stops full export when the stored attachment size no longer matches', async () => {
  fs.writeFileSync(path.join(attachments, 'att-1.txt'), 'truncated')
  await expect(createFullExport()).rejects.toThrow('附件大小与记录不一致')
})
