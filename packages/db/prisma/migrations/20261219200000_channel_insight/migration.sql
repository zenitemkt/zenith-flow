-- CreateTable
CREATE TABLE "channel_insight" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "platform" "SocialPlatform" NOT NULL,
    "kind" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "channel_insight_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "channel_insight_clientId_platform_kind_key" ON "channel_insight"("clientId", "platform", "kind");

-- CreateIndex
CREATE INDEX "channel_insight_agencyId_idx" ON "channel_insight"("agencyId");
