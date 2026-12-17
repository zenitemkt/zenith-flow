-- Extras por rede nos posts e locais salvos do Instagram por cliente.
ALTER TABLE "social_post" ADD COLUMN "extras" JSONB;
ALTER TABLE "client" ADD COLUMN "instagramLocations" JSONB NOT NULL DEFAULT '[]';
