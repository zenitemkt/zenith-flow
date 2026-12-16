CREATE TABLE "service_usage_daily" (
    "id" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "feature" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "calls" INTEGER NOT NULL DEFAULT 0,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "units" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "costUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "service_usage_daily_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "service_usage_daily_service_feature_day_key" ON "service_usage_daily"("service", "feature", "day");
CREATE INDEX "service_usage_daily_day_idx" ON "service_usage_daily"("day");

CREATE TABLE "service_account_setting" (
    "id" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "planName" TEXT,
    "monthlyCostBrl" DOUBLE PRECISION,
    "creditBalanceUsd" DOUBLE PRECISION,
    "creditUpdatedAt" TIMESTAMP(3),
    "monthlyBudgetUsd" DOUBLE PRECISION,
    "notes" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "service_account_setting_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "service_account_setting_service_key" ON "service_account_setting"("service");
