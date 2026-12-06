-- Prospecção V2: campanhas por nicho e empresas encontradas (tabelas novas; a V1 não muda).
-- CreateTable
CREATE TABLE "outreach_campaign" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "segment" TEXT NOT NULL,
    "cities" TEXT[],
    "offer" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "maxPerSearch" INTEGER NOT NULL DEFAULT 40,
    "pendingRuns" JSONB,
    "lastSearchAt" TIMESTAMP(3),
    "lastSearchError" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "outreach_campaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outreach_prospect" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "website" TEXT,
    "address" TEXT,
    "city" TEXT NOT NULL,
    "category" TEXT,
    "mapsUrl" TEXT,
    "placeId" TEXT,
    "rating" DOUBLE PRECISION,
    "reviewCount" INTEGER,
    "score" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "temperature" "ProspectTemperature" NOT NULL DEFAULT 'FRIO',
    "potential" TEXT,
    "stage" TEXT NOT NULL DEFAULT 'novo',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "outreach_prospect_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "outreach_campaign_agencyId_status_idx" ON "outreach_campaign"("agencyId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "outreach_campaign_agencyId_name_key" ON "outreach_campaign"("agencyId", "name");

-- CreateIndex
CREATE INDEX "outreach_prospect_agencyId_campaignId_stage_idx" ON "outreach_prospect"("agencyId", "campaignId", "stage");

-- CreateIndex
CREATE INDEX "outreach_prospect_agencyId_phone_idx" ON "outreach_prospect"("agencyId", "phone");

-- CreateIndex
CREATE INDEX "outreach_prospect_agencyId_email_idx" ON "outreach_prospect"("agencyId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "outreach_prospect_agencyId_placeId_key" ON "outreach_prospect"("agencyId", "placeId");

-- AddForeignKey
ALTER TABLE "outreach_campaign" ADD CONSTRAINT "outreach_campaign_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outreach_prospect" ADD CONSTRAINT "outreach_prospect_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outreach_prospect" ADD CONSTRAINT "outreach_prospect_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "outreach_campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

