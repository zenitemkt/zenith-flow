-- Vários links de portfólio por freelancer (cada um com um nome opcional).
ALTER TABLE "freelancer" ADD COLUMN "portfolioLinks" JSONB NOT NULL DEFAULT '[]';
UPDATE "freelancer"
  SET "portfolioLinks" = jsonb_build_array(jsonb_build_object('label', '', 'url', "portfolioUrl"))
  WHERE "portfolioUrl" IS NOT NULL AND "portfolioUrl" <> '';
ALTER TABLE "freelancer" DROP COLUMN "portfolioUrl";
