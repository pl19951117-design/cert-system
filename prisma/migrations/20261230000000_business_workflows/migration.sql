-- AlterTable
ALTER TABLE "SafetyInspection" ADD COLUMN "replyDeadline" TEXT;

-- CreateTable
CREATE TABLE "CertFollowUp" (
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
);

-- CreateTable
CREATE TABLE "LegalEvent" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "caseId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LegalEvent_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "LegalCase" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "LegalFile" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "caseId" INTEGER NOT NULL,
    "category" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "fileData" BLOB NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LegalFile_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "LegalCase" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Keep all existing rows, references and historical attachments in place.
ALTER TABLE "Account" ADD COLUMN "reminderDays" INTEGER NOT NULL DEFAULT 30;
ALTER TABLE "Person" ADD COLUMN "employmentStatus" TEXT NOT NULL DEFAULT '在职';

-- CreateIndex
CREATE INDEX "CertFollowUp_certId_expiryDate_id_idx" ON "CertFollowUp"("certId", "expiryDate", "id");

-- CreateIndex
CREATE INDEX "LegalEvent_caseId_date_idx" ON "LegalEvent"("caseId", "date");

-- CreateIndex
CREATE INDEX "LegalFile_caseId_idx" ON "LegalFile"("caseId");
