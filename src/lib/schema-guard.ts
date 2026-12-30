import { prisma } from '@/lib/prisma'

async function hasColumn(table: string, col: string, db: Pick<typeof prisma, '$queryRawUnsafe'> = prisma): Promise<boolean> {
  const cols = await db.$queryRawUnsafe<{ name: string }[]>(`PRAGMA table_info("${table}")`)
  return cols.some(c => c.name === col)
}

// 给现有 userData 库补软删除列与证件历史表（旧库不会自动跑迁移），幂等
export async function ensureSoftDeleteSchema(): Promise<void> {
  if (!(await hasColumn('User', 'sessionVersion')))
    await prisma.$executeRawUnsafe(`ALTER TABLE "User" ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0`)
  if (!(await hasColumn('Person', 'deletedAt')))
    await prisma.$executeRawUnsafe(`ALTER TABLE "Person" ADD COLUMN "deletedAt" DATETIME`)
  if (!(await hasColumn('Certificate', 'deletedAt')))
    await prisma.$executeRawUnsafe(`ALTER TABLE "Certificate" ADD COLUMN "deletedAt" DATETIME`)

  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "CertHistory" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "certId" INTEGER NOT NULL,
    "personId" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "certType" TEXT, "certNo" TEXT, "issueDate" TEXT, "expiryDate" TEXT, "issuer" TEXT,
    "prevExpiry" TEXT, "changedBy" TEXT,
    "changedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT
  )`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "CertHistory_certId_idx" ON "CertHistory"("certId")`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "CertHistory_personId_idx" ON "CertHistory"("personId")`)

  if (!(await hasColumn('Exam', 'certId')))
    await prisma.$executeRawUnsafe(`ALTER TABLE "Exam" ADD COLUMN "certId" INTEGER`)
  // Exam.idCard：报名时记录身份证号，「准入人员库」时直接带入（v0.7.0 新增）
  if (!(await hasColumn('Exam', 'idCard')))
    await prisma.$executeRawUnsafe(`ALTER TABLE "Exam" ADD COLUMN "idCard" TEXT`)

  // Account.sortOrder：自定义账套显示顺序（NULL 退化为按 createdAt 排）
  if (!(await hasColumn('Account', 'sortOrder')))
    await prisma.$executeRawUnsafe(`ALTER TABLE "Account" ADD COLUMN "sortOrder" INTEGER`)

  // 转入/转出登记表（v0.2.0 新增）
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "TransferPlan" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "accountId" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "idCard" TEXT, "orgName" TEXT, "manager" TEXT, "certTypes" TEXT,
    "plannedDate" TEXT, "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "personId" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" DATETIME
  )`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "TransferPlan_accountId_status_idx" ON "TransferPlan"("accountId", "status")`)

  // v0.8.0：人员「工程师」字段 + 继续教育登记表
  if (!(await hasColumn('Person', 'engineer')))
    await prisma.$executeRawUnsafe(`ALTER TABLE "Person" ADD COLUMN "engineer" TEXT`)
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "CertEducation" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "accountId" TEXT NOT NULL,
    "certId" INTEGER NOT NULL,
    "year" INTEGER NOT NULL,
    "attended" BOOLEAN NOT NULL DEFAULT false,
    "attendedDate" TEXT,
    "note" TEXT,
    "updatedBy" TEXT,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "CertEducation_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CertEducation_certId_fkey" FOREIGN KEY ("certId") REFERENCES "Certificate" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "CertEducation_accountId_year_idx" ON "CertEducation"("accountId", "year")`)
  await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "CertEducation_certId_year_key" ON "CertEducation"("certId", "year")`)

  // Upgrade existing desktop databases without replacing their data.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "SafetyInspection" (
 "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, "accountId" TEXT NOT NULL,
 "orgName" TEXT, "manager" TEXT, "projectName" TEXT NOT NULL, "amount" TEXT,
 "inspectionDate" TEXT, "rectification" TEXT, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE
)`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "SafetyInspection_accountId_idx" ON "SafetyInspection"("accountId")`)
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "SafetyReport" (
 "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, "inspectionId" INTEGER NOT NULL,
 "fileName" TEXT NOT NULL, "mimeType" TEXT NOT NULL, "fileSize" INTEGER NOT NULL, "fileData" BLOB NOT NULL,
 "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY ("inspectionId") REFERENCES "SafetyInspection"("id") ON DELETE CASCADE ON UPDATE CASCADE
)`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "SafetyReport_inspectionId_idx" ON "SafetyReport"("inspectionId")`)
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "LegalCase" (
 "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, "accountId" TEXT NOT NULL,
 "orgName" TEXT, "manager" TEXT, "caseNo" TEXT NOT NULL, "caseType" TEXT, "amount" TEXT,
 "hearingDate" TEXT, "result" TEXT, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE
)`)
  if (!(await hasColumn('SafetyReport', 'category')))
    await prisma.$executeRawUnsafe(`ALTER TABLE "SafetyReport" ADD COLUMN "category" TEXT NOT NULL DEFAULT 'report'`)
  if (!(await hasColumn('LegalCase', 'party')))
    await prisma.$executeRawUnsafe(`ALTER TABLE "LegalCase" ADD COLUMN "party" TEXT`)
  if (!(await hasColumn('LegalCase', 'businessCategory')))
    await prisma.$executeRawUnsafe(`ALTER TABLE "LegalCase" ADD COLUMN "businessCategory" TEXT`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "LegalCase_accountId_idx" ON "LegalCase"("accountId")`)
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "SharedFile" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "accountId" TEXT NOT NULL REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "ownerId" INTEGER NOT NULL,
  "uploader" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "mime" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "data" BLOB NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
)`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "SharedFile_accountId_id_idx" ON "SharedFile"("accountId","id")`)
  await ensureBusinessSchema()
}

// Existing desktop installations start directly from their SQLite file.
// Use the same additive definitions as the migration in one restart-safe transaction.
export async function ensureBusinessSchema() {
  await prisma.$transaction(async tx => {
    const replyDeadlineColumns = await tx.$queryRawUnsafe<{ name: string }[]>('PRAGMA table_info("SafetyInspection")')
    if (!replyDeadlineColumns.some(c => c.name === 'replyDeadline')) {
      await tx.$executeRawUnsafe(`ALTER TABLE "SafetyInspection" ADD COLUMN "replyDeadline" TEXT`)
    }
    await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "CertFollowUp" (
        "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
        "certId" INTEGER NOT NULL,
        "expiryDate" TEXT NOT NULL,
        "status" TEXT NOT NULL,
        "notifiedAt" TEXT,
        "handler" TEXT NOT NULL,
        "note" TEXT,
        "recordedBy" TEXT NOT NULL,
        "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "CertFollowUp_certId_fkey" FOREIGN KEY ("certId") REFERENCES "Certificate" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    )`)
    await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "LegalEvent" (
        "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
        "caseId" INTEGER NOT NULL,
        "kind" TEXT NOT NULL,
        "date" TEXT NOT NULL,
        "note" TEXT,
        "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "LegalEvent_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "LegalCase" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    )`)
    await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "LegalFile" (
        "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
        "caseId" INTEGER NOT NULL,
        "category" TEXT NOT NULL,
        "fileName" TEXT NOT NULL,
        "mimeType" TEXT NOT NULL,
        "fileSize" INTEGER NOT NULL,
        "fileData" BLOB NOT NULL,
        "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "LegalFile_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "LegalCase" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    )`)
    const reminderDaysColumns = await tx.$queryRawUnsafe<{ name: string }[]>('PRAGMA table_info("Account")')
    if (!reminderDaysColumns.some(c => c.name === 'reminderDays')) {
      await tx.$executeRawUnsafe(`ALTER TABLE "Account" ADD COLUMN "reminderDays" INTEGER NOT NULL DEFAULT 30`)
    }
    const employmentStatusColumns = await tx.$queryRawUnsafe<{ name: string }[]>('PRAGMA table_info("Person")')
    if (!employmentStatusColumns.some(c => c.name === 'employmentStatus')) {
      await tx.$executeRawUnsafe(`ALTER TABLE "Person" ADD COLUMN "employmentStatus" TEXT NOT NULL DEFAULT '在职'`)
    }
    await tx.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "CertFollowUp_certId_expiryDate_id_idx" ON "CertFollowUp"("certId", "expiryDate", "id")`)
    await tx.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "LegalEvent_caseId_date_idx" ON "LegalEvent"("caseId", "date")`)
    await tx.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "LegalFile_caseId_idx" ON "LegalFile"("caseId")`)

    if (!(await hasColumn("User", "accessPolicy", tx))) {
      await tx.$executeRawUnsafe(`ALTER TABLE "User" ADD COLUMN "accessPolicy" TEXT`)
    }
    if (!(await hasColumn("User", "lastSeenAt", tx))) {
      await tx.$executeRawUnsafe(`ALTER TABLE "User" ADD COLUMN "lastSeenAt" DATETIME`)
    }
    if (!(await hasColumn("User", "revision", tx))) {
      await tx.$executeRawUnsafe(`ALTER TABLE "User" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1`)
    }
    if (!(await hasColumn("SharedFile", "folder", tx))) {
      await tx.$executeRawUnsafe(`ALTER TABLE "SharedFile" ADD COLUMN "folder" TEXT NOT NULL DEFAULT ''`)
    }
    if (!(await hasColumn("SharedFile", "revision", tx))) {
      await tx.$executeRawUnsafe(`ALTER TABLE "SharedFile" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1`)
    }
    if (!(await hasColumn("SharedFile", "deletedAt", tx))) {
      await tx.$executeRawUnsafe(`ALTER TABLE "SharedFile" ADD COLUMN "deletedAt" DATETIME`)
    }
    if (!(await hasColumn("SharedFile", "updatedAt", tx))) {
      await tx.$executeRawUnsafe(`ALTER TABLE "SharedFile" ADD COLUMN "updatedAt" DATETIME`)
    }
    await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "SharedFileVersion" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "fileId" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "folder" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BLOB NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SharedFileVersion_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "SharedFile" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`)
    await tx.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "SharedFileVersion_fileId_revision_key" ON "SharedFileVersion"("fileId", "revision")`)
  })
}
