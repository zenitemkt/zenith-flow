ALTER TABLE "freelancer" ADD COLUMN "favorite" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "freelancer" ADD COLUMN "source" TEXT;
ALTER TABLE "freelancer" ADD COLUMN "city" TEXT;
ALTER TABLE "freelancer" ADD COLUMN "document" TEXT;

CREATE TABLE "freelancer_job" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "freelancerId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "clientName" TEXT,
    "date" TIMESTAMP(3) NOT NULL,
    "dueDate" TIMESTAMP(3),
    "amountCents" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'contratado',
    "rating" INTEGER,
    "review" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "freelancer_job_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "freelancer_job_freelancerId_idx" ON "freelancer_job"("freelancerId");
ALTER TABLE "freelancer_job" ADD CONSTRAINT "freelancer_job_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "freelancer_job" ADD CONSTRAINT "freelancer_job_freelancerId_fkey" FOREIGN KEY ("freelancerId") REFERENCES "freelancer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "freelancer_payment" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "freelancerId" TEXT NOT NULL,
    "jobId" TEXT,
    "amountCents" INTEGER NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "method" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "freelancer_payment_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "freelancer_payment_freelancerId_idx" ON "freelancer_payment"("freelancerId");
ALTER TABLE "freelancer_payment" ADD CONSTRAINT "freelancer_payment_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "freelancer_payment" ADD CONSTRAINT "freelancer_payment_freelancerId_fkey" FOREIGN KEY ("freelancerId") REFERENCES "freelancer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "freelancer_payment" ADD CONSTRAINT "freelancer_payment_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "freelancer_job"("id") ON DELETE SET NULL ON UPDATE CASCADE;
