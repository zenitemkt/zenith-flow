-- AlterTable
ALTER TABLE "assistant_conversation" ADD COLUMN     "outreachProspectId" TEXT;

-- AlterTable
ALTER TABLE "outreach_prospect" ADD COLUMN     "leadId" TEXT,
ADD COLUMN     "returnAt" TIMESTAMP(3),
ADD COLUMN     "returnedAt" TIMESTAMP(3);

