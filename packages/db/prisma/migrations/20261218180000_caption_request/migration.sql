CREATE TABLE "caption_request" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "input" JSONB NOT NULL,
    "result" JSONB,
    "error" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "caption_request_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "caption_request_agencyId_status_createdAt_idx" ON "caption_request"("agencyId", "status", "createdAt");
