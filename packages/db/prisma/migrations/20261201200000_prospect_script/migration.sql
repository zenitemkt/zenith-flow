-- Mensagens 2 (apresentação) e 3 (gancho) do modelo de WhatsApp da prospecção.
ALTER TABLE "prospect_template" ADD COLUMN "secondBody" TEXT;
ALTER TABLE "prospect_template" ADD COLUMN "thirdBody" TEXT;

-- Roteiro pendente da conversa de prospecção: o sistema manda quando a pessoa responder a saudação.
ALTER TABLE "assistant_conversation" ADD COLUMN "prospectScript" TEXT[] DEFAULT ARRAY[]::TEXT[];
-- Etapa do roteiro: script (esperando a resposta à saudação) | sending | awaiting (esperando a resposta à pergunta da mensagem 3).
ALTER TABLE "assistant_conversation" ADD COLUMN "prospectStage" TEXT;
