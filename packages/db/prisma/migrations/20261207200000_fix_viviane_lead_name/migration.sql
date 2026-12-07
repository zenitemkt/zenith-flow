-- Viviane disse o nome à Milena antes da ferramenta save_contact existir: corrige o card que ficou "Contato do WhatsApp".
UPDATE "lead" SET "name" = 'Viviane', "firstName" = 'Viviane', "lastName" = NULL
WHERE "phone" = '+5519992683723' AND "name" = 'Contato do WhatsApp';
UPDATE "assistant_conversation" SET "profileName" = 'Viviane'
WHERE "phone" = '5519992683723' AND "profileName" IS NULL;
