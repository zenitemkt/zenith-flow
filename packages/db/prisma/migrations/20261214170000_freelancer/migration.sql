CREATE TABLE "freelancer" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "specialty" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "pixKey" TEXT,
    "rate" TEXT,
    "portfolioUrl" TEXT,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "freelancer_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "freelancer_agencyId_idx" ON "freelancer"("agencyId");
ALTER TABLE "freelancer" ADD CONSTRAINT "freelancer_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;
