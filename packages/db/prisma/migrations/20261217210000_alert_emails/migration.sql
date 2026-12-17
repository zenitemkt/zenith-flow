-- Destinatários próprios dos alertas por e-mail (vazio = administradores ativos).
ALTER TABLE "system_alert_settings" ADD COLUMN "alertEmails" TEXT[] DEFAULT ARRAY[]::TEXT[];
