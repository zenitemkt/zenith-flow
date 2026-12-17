-- Primeiro comentário automático dos posts agendados.
ALTER TABLE "social_post" ADD COLUMN "firstComment" TEXT, ADD COLUMN "firstCommentId" TEXT, ADD COLUMN "firstCommentError" TEXT;
