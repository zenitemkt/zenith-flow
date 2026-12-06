-- Prospecção V2: decisor, CNPJ, mini-diagnóstico e gancho por empresa (só ADD COLUMN).
-- AlterTable
ALTER TABLE "outreach_prospect" ADD COLUMN     "cnpj" TEXT,
ADD COLUMN     "decisionMaker" TEXT,
ADD COLUMN     "decisionMakerEvidence" TEXT,
ADD COLUMN     "decisionMakerRole" TEXT,
ADD COLUMN     "decisionMakerSource" TEXT,
ADD COLUMN     "diagnosis" JSONB,
ADD COLUMN     "enrichError" TEXT,
ADD COLUMN     "enrichedAt" TIMESTAMP(3),
ADD COLUMN     "hook" TEXT;

