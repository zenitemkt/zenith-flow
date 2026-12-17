-- Tipos de alerta que avisam fora do portal (WhatsApp dos sócios + e-mail dos administradores).
ALTER TABLE "system_alert_settings" ADD COLUMN "notifyTypes" TEXT[] DEFAULT ARRAY['site-down', 'meta-leads', 'assistant', 'assistant-whatsapp', 'social-connection', 'service-credit', 'asaas-webhook']::TEXT[];
