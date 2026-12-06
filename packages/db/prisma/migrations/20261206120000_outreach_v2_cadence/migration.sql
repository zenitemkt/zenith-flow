-- Prospecção V2: textos da cadência por campanha e etapas por empresa (só ADD COLUMN / índices).
-- AlterTable
ALTER TABLE "outreach_campaign" ADD COLUMN     "directBody" TEXT,
ADD COLUMN     "emailBody" TEXT,
ADD COLUMN     "emailSubject" TEXT,
ADD COLUMN     "lastTouchBody" TEXT,
ADD COLUMN     "whatsappBody" TEXT;

-- AlterTable
ALTER TABLE "outreach_prospect" ADD COLUMN     "cadenceStartedAt" TIMESTAMP(3),
ADD COLUMN     "directAt" TIMESTAMP(3),
ADD COLUMN     "directSkipped" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "emailAt" TIMESTAMP(3),
ADD COLUMN     "emailSkipped" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "endedAt" TIMESTAMP(3),
ADD COLUMN     "instagram" TEXT,
ADD COLUMN     "lastTouchAt" TIMESTAMP(3),
ADD COLUMN     "lastTouchSkipped" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "optOutToken" TEXT,
ADD COLUMN     "repliedAt" TIMESTAMP(3),
ADD COLUMN     "replyChannel" TEXT,
ADD COLUMN     "whatsappAt" TIMESTAMP(3),
ADD COLUMN     "whatsappSkipped" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE UNIQUE INDEX "outreach_prospect_optOutToken_key" ON "outreach_prospect"("optOutToken");

-- CreateIndex
CREATE INDEX "outreach_prospect_agencyId_stage_idx" ON "outreach_prospect"("agencyId", "stage");

