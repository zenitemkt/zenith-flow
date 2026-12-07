CREATE TABLE "client_signup" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "createdById" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "form" JSONB,
    "submittedAt" TIMESTAMP(3),
    "reviewedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "clientId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "client_signup_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "client_signup_token_key" ON "client_signup"("token");
CREATE INDEX "client_signup_agencyId_status_idx" ON "client_signup"("agencyId", "status");
