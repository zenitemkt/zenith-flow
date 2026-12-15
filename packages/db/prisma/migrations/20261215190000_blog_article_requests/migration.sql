ALTER TABLE "blog_draft" ADD COLUMN "author" TEXT;
ALTER TABLE "blog_draft" ADD COLUMN "complements" JSONB;

CREATE TABLE "blog_article_request" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "brief" TEXT NOT NULL,
    "referenceLinks" JSONB NOT NULL DEFAULT '[]',
    "publishAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'queued',
    "research" TEXT,
    "draftId" TEXT,
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "blog_article_request_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "blog_article_request_draftId_key" ON "blog_article_request"("draftId");
CREATE INDEX "blog_article_request_agencyId_status_idx" ON "blog_article_request"("agencyId", "status");
CREATE INDEX "blog_article_request_status_lockedUntil_idx" ON "blog_article_request"("status", "lockedUntil");
ALTER TABLE "blog_article_request" ADD CONSTRAINT "blog_article_request_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;
