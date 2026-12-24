-- CON-007: versioned message templates (comms_templates, comms_template_versions)
-- CreateEnum
CREATE TYPE "CommsChannel" AS ENUM ('EMAIL', 'SMS', 'WHATSAPP', 'IN_APP');

-- CreateEnum
CREATE TYPE "CommsTemplateVersionStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'RETIRED');

-- CreateTable
CREATE TABLE "comms_templates" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "channel" "CommsChannel" NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "variables" JSONB NOT NULL DEFAULT '[]',
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comms_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comms_template_versions" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "subject" TEXT,
    "title" TEXT,
    "body" TEXT NOT NULL,
    "status" "CommsTemplateVersionStatus" NOT NULL DEFAULT 'DRAFT',
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "publishedAt" TIMESTAMP(3),
    "publishedById" TEXT,

    CONSTRAINT "comms_template_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "comms_templates_key_channel_key" ON "comms_templates"("key", "channel");

-- CreateIndex
CREATE INDEX "comms_template_versions_templateId_locale_status_idx" ON "comms_template_versions"("templateId", "locale", "status");

-- CreateIndex
CREATE UNIQUE INDEX "comms_template_versions_templateId_locale_version_key" ON "comms_template_versions"("templateId", "locale", "version");

-- AddForeignKey
ALTER TABLE "comms_template_versions" ADD CONSTRAINT "comms_template_versions_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "comms_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

