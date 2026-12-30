ALTER TABLE "User" ADD COLUMN "accessPolicy" TEXT;
ALTER TABLE "User" ADD COLUMN "lastSeenAt" DATETIME;
ALTER TABLE "User" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "SharedFile" ADD COLUMN "folder" TEXT NOT NULL DEFAULT '';
ALTER TABLE "SharedFile" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "SharedFile" ADD COLUMN "deletedAt" DATETIME;
ALTER TABLE "SharedFile" ADD COLUMN "updatedAt" DATETIME;

CREATE TABLE "SharedFileVersion" (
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
);
CREATE UNIQUE INDEX "SharedFileVersion_fileId_revision_key" ON "SharedFileVersion"("fileId", "revision");
