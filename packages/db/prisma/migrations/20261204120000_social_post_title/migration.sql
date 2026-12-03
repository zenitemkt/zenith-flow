ALTER TABLE "social_post" ADD COLUMN "title" TEXT;

-- YouTube já agendado: título provisório = título da peça (a equipe ajusta no cartão).
UPDATE "social_post" sp
SET "title" = LEFT(COALESCE(NULLIF(TRIM(ci."title"), ''), 'Novo vídeo'), 100)
FROM "content_item" ci
WHERE sp."contentItemId" = ci."id" AND sp."platform" = 'YOUTUBE' AND sp."title" IS NULL;
