-- Mensagem 3 por dor (site já existe em "thirdBody") e roteiro da recepção (número do Google Maps).
ALTER TABLE "prospect_template" ADD COLUMN "thirdSocialBody" TEXT;
ALTER TABLE "prospect_template" ADD COLUMN "thirdGeneralBody" TEXT;
ALTER TABLE "prospect_template" ADD COLUMN "receptionBody" TEXT;

-- Prospect: tem Instagram (marcado à mão; nulo = não verificado), modelo e dor usados no WhatsApp (funil).
ALTER TABLE "prospect" ADD COLUMN "hasInstagram" BOOLEAN;
ALTER TABLE "prospect" ADD COLUMN "whatsappTemplateId" TEXT;
ALTER TABLE "prospect" ADD COLUMN "whatsappPain" TEXT;

-- Conversa: quando o roteiro sai (atraso humano e horário comercial) e lembrete do lead aquecido parado.
ALTER TABLE "assistant_conversation" ADD COLUMN "prospectScriptDueAt" TIMESTAMP(3);
ALTER TABLE "assistant_conversation" ADD COLUMN "warmAt" TIMESTAMP(3);
ALTER TABLE "assistant_conversation" ADD COLUMN "warmNudgedAt" TIMESTAMP(3);
