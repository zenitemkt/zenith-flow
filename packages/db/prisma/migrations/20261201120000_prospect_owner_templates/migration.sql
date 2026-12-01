-- AlterTable
ALTER TABLE "prospect" ADD COLUMN     "emailTemplateId" TEXT,
ADD COLUMN     "emailExportedAt" TIMESTAMP(3),
ADD COLUMN     "cnpj" TEXT,
ADD COLUMN     "ownerName" TEXT,
ADD COLUMN     "ownerPhone" TEXT,
ADD COLUMN     "ownerEmail" TEXT,
ADD COLUMN     "ownerWhatsappSentAt" TIMESTAMP(3),
ADD COLUMN     "ownerWhatsappFollowUpAt" TIMESTAMP(3),
ADD COLUMN     "ownerEmailStep" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "ownerNextEmailAt" TIMESTAMP(3),
ADD COLUMN     "ownerEmailTemplateId" TEXT,
ADD COLUMN     "ownerEmailExportedAt" TIMESTAMP(3),
ADD COLUMN     "routineDay" DATE;

-- CreateIndex
CREATE INDEX "prospect_agencyId_routineDay_idx" ON "prospect"("agencyId", "routineDay");

-- CreateTable
CREATE TABLE "prospect_template" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "segment" TEXT,
    "subject" TEXT,
    "followUpSubject" TEXT,
    "body" TEXT NOT NULL,
    "followUpBody" TEXT,
    "imageKey" TEXT,
    "imageMode" TEXT,
    "attachments" JSONB,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "prospect_template_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "prospect_template_agencyId_channel_idx" ON "prospect_template"("agencyId", "channel");

-- CreateIndex
CREATE UNIQUE INDEX "prospect_template_agencyId_channel_name_key" ON "prospect_template"("agencyId", "channel", "name");

-- AddForeignKey
ALTER TABLE "prospect_template" ADD CONSTRAINT "prospect_template_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;
