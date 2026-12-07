CREATE TABLE "assistant_charge" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "asaasPaymentId" TEXT NOT NULL,
    "asaasInstallmentId" TEXT,
    "method" TEXT NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "installments" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "invoiceUrl" TEXT,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "assistant_charge_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "assistant_charge_asaasPaymentId_key" ON "assistant_charge"("asaasPaymentId");
CREATE UNIQUE INDEX "assistant_charge_asaasInstallmentId_key" ON "assistant_charge"("asaasInstallmentId");
CREATE INDEX "assistant_charge_conversationId_idx" ON "assistant_charge"("conversationId");
