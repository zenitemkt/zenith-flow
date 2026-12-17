-- Canal separado: notifyTypes passa a ser só WhatsApp; notifyEmailTypes é o e-mail (começa igual ao que já estava marcado).
ALTER TABLE "system_alert_settings" ADD COLUMN "notifyEmailTypes" TEXT[] DEFAULT ARRAY['site-down', 'meta-leads', 'assistant', 'assistant-whatsapp', 'social-connection', 'service-credit', 'asaas-webhook']::TEXT[];
UPDATE "system_alert_settings" SET "notifyEmailTypes" = "notifyTypes" WHERE "notifyTypes" IS NOT NULL;
