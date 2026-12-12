CREATE TABLE "linkedin_member_tag" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "personUrn" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "linkedin_member_tag_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "linkedin_member_tag_agencyId_personUrn_key" ON "linkedin_member_tag"("agencyId", "personUrn");
ALTER TABLE "linkedin_member_tag" ADD CONSTRAINT "linkedin_member_tag_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;
