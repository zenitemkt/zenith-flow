CREATE TABLE "channel_metric_daily" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "platform" "SocialPlatform" NOT NULL,
    "date" DATE NOT NULL,
    "metrics" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "channel_metric_daily_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "channel_metric_daily_clientId_platform_date_key" ON "channel_metric_daily"("clientId", "platform", "date");
CREATE INDEX "channel_metric_daily_agencyId_idx" ON "channel_metric_daily"("agencyId");

CREATE TABLE "channel_post" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "platform" "SocialPlatform" NOT NULL,
    "externalId" TEXT NOT NULL,
    "format" TEXT,
    "caption" TEXT,
    "permalink" TEXT,
    "thumbnailUrl" TEXT,
    "publishedAt" TIMESTAMP(3) NOT NULL,
    "metrics" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "channel_post_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "channel_post_platform_externalId_key" ON "channel_post"("platform", "externalId");
CREATE INDEX "channel_post_clientId_publishedAt_idx" ON "channel_post"("clientId", "publishedAt");

CREATE TABLE "channel_goal" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "platform" "SocialPlatform" NOT NULL,
    "metric" TEXT NOT NULL,
    "target" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "channel_goal_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "channel_goal_clientId_platform_metric_key" ON "channel_goal"("clientId", "platform", "metric");
