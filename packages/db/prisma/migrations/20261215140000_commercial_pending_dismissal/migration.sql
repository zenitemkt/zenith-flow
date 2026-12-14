CREATE TABLE "commercial_pending_dismissal" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "itemKey" TEXT NOT NULL,
    "userId" TEXT,
    "dismissedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "commercial_pending_dismissal_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "commercial_pending_dismissal_agencyId_itemKey_key" ON "commercial_pending_dismissal"("agencyId", "itemKey");
ALTER TABLE "commercial_pending_dismissal" ADD CONSTRAINT "commercial_pending_dismissal_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;
