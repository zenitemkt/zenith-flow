CREATE TABLE "start_order" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "leadId" TEXT,
    "priceCardCents" INTEGER NOT NULL,
    "pricePixCents" INTEGER NOT NULL,
    "maxInstallments" INTEGER NOT NULL,
    "prefill" JSONB,
    "form" JSONB,
    "status" TEXT NOT NULL DEFAULT 'open',
    "method" TEXT,
    "installments" INTEGER,
    "assistantChargeId" TEXT,
    "clientId" TEXT,
    "reminderSentAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "start_order_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "start_order_token_key" ON "start_order"("token");
CREATE UNIQUE INDEX "start_order_assistantChargeId_key" ON "start_order"("assistantChargeId");
CREATE INDEX "start_order_conversationId_idx" ON "start_order"("conversationId");
