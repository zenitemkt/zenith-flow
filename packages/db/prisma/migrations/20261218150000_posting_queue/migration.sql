CREATE TABLE "posting_queue" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "platform" "SocialPlatform" NOT NULL,
    "weekdays" INTEGER[],
    "times" TEXT[],
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "posting_queue_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "posting_queue_clientId_platform_key" ON "posting_queue"("clientId", "platform");
ALTER TABLE "posting_queue" ADD CONSTRAINT "posting_queue_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
