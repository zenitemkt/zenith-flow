-- Cards de lead sem empresa: completa pelo telefone nas listas de prospecção (V2, depois V1). Compara os 8 últimos dígitos + DDD.
UPDATE "lead" l SET "company" = sub."name"
FROM (
  SELECT DISTINCT ON (l2."id") l2."id" AS lead_id, op."name"
  FROM "lead" l2
  JOIN "outreach_prospect" op ON op."agencyId" = l2."agencyId" AND op."phone" IS NOT NULL
    AND right(regexp_replace(op."phone", '\D', '', 'g'), 8) = right(regexp_replace(l2."phone", '\D', '', 'g'), 8)
    AND left(right(regexp_replace(op."phone", '\D', '', 'g'), 11), 2) = left(right(regexp_replace(l2."phone", '\D', '', 'g'), 11), 2)
  WHERE (l2."company" IS NULL OR l2."company" = '') AND l2."phone" IS NOT NULL AND length(regexp_replace(l2."phone", '\D', '', 'g')) >= 10
  ORDER BY l2."id", op."createdAt" DESC
) sub
WHERE l."id" = sub.lead_id;

UPDATE "lead" l SET "company" = sub."name"
FROM (
  SELECT DISTINCT ON (l2."id") l2."id" AS lead_id, p."name"
  FROM "lead" l2
  JOIN "prospect" p ON p."agencyId" = l2."agencyId" AND p."phone" IS NOT NULL
    AND right(regexp_replace(p."phone", '\D', '', 'g'), 8) = right(regexp_replace(l2."phone", '\D', '', 'g'), 8)
    AND left(right(regexp_replace(p."phone", '\D', '', 'g'), 11), 2) = left(right(regexp_replace(l2."phone", '\D', '', 'g'), 11), 2)
  WHERE (l2."company" IS NULL OR l2."company" = '') AND l2."phone" IS NOT NULL AND length(regexp_replace(l2."phone", '\D', '', 'g')) >= 10
  ORDER BY l2."id", p."createdAt" DESC
) sub
WHERE l."id" = sub.lead_id;
