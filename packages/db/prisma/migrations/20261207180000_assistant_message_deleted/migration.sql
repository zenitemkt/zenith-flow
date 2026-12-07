ALTER TABLE "assistant_message" ADD COLUMN "deletedAt" TIMESTAMP(3);

-- Apagadas antes deste ajuste: viravam um aviso "[mensagem do tipo revoke]". Marca a última fala nossa anterior como apagada e remove o aviso.
UPDATE "assistant_message" m SET "deletedAt" = r."createdAt"
FROM "assistant_message" r
WHERE r."content" = '[mensagem do tipo revoke]'
  AND m."id" = (
    SELECT o."id" FROM "assistant_message" o
    WHERE o."conversationId" = r."conversationId" AND o."role" IN ('assistant', 'partner')
      AND o."createdAt" < r."createdAt" AND o."content" <> '[mensagem do tipo revoke]'
    ORDER BY o."createdAt" DESC LIMIT 1
  );
DELETE FROM "assistant_message" WHERE "content" = '[mensagem do tipo revoke]';
