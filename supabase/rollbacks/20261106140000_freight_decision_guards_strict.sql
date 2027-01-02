-- Retour arrière de B1, à appliquer AVANT de remettre l'ancien code. Ce n'est pas une désinstallation.
-- Effet : aucune nouvelle version de fret export, même depuis une décision valide ; les calculs de l'ancien code aboutissent.
-- Conservés : compteurs, refus, garde des versions, correction I1, colonne freight_basis. Ne jamais les supprimer ni les vider :
-- l'ancien code ignore les refus et pourrait réutiliser une décision invalide.
-- Un contrôle en échec annule tout : rester alors sur le nouveau code.
BEGIN;
SET LOCAL lock_timeout = '30s';
-- 1. Protections présentes et actives.
DO $$
DECLARE missing text;
BEGIN
 SELECT string_agg(w.t || '.' || w.n, ', ') INTO missing FROM (VALUES ('quotation_versions','freight_version_guard'),('quotation_version_lines','freight_line_guard'),
   ('external_quote_requests','freight_offer_bump_insert'),('external_quote_requests','freight_offer_bump_update'),('external_quote_requests','freight_offer_bump_delete'),
   ('external_quote_response_facts','freight_offer_bump_insert'),('external_quote_response_facts','freight_offer_bump_update'),('external_quote_response_facts','freight_offer_bump_delete'),
   ('pricing_client_overrides','client_tariff_bump_insert'),('pricing_client_overrides','client_tariff_bump_update'),('pricing_client_overrides','client_tariff_bump_delete'),
   ('commercial_decision_outcomes','commercial_outcome_immutable'),('commercial_decision_outcomes','commercial_outcome_no_truncate')) w(t, n)
  WHERE NOT EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = ('public.' || w.t)::regclass AND g.tgname = w.n AND g.tgenabled IN ('O','A'));
 IF missing IS NOT NULL THEN RAISE EXCEPTION 'Retour arrière arrêté, protection absente ou désactivée : %', missing; END IF;
END $$;
-- 2. Suspension. Cette écriture attend la fin des créations de version en cours ; toutes les suivantes la voient.
UPDATE public.freight_version_gate SET mode = 'strict', suspended = true, reason = 'Retour arrière : ancien code en service.', changed_at = clock_timestamp() WHERE singleton;
-- 3. Essai réel : la garde doit refuser une version fictive. L'essai est toujours annulé, sans dossier ni donnée réelle.
DO $$
DECLARE refused boolean := false;
BEGIN
 BEGIN
  INSERT INTO public.quotation_versions(case_id, version_number, status, source_kind, pricing_run_id, snapshot)
  VALUES (gen_random_uuid(), 1, 'draft', 'canonical', gen_random_uuid(), '{"raw_lines":[{"category":"SEA_FREIGHT","source":{"sea_freight":{"schema_version":1}}}]}');
 EXCEPTION WHEN SQLSTATE 'PT409' THEN refused := SQLERRM = 'EXPORT_FREIGHT_VERSIONS_SUSPENDED';
 END;
 IF NOT refused THEN RAISE EXCEPTION 'Retour arrière arrêté : la garde n''a pas refusé l''essai'; END IF;
END $$;
-- 4. L'ancien code n'écrit pas freight_basis : ce contrôle bloquerait ses calculs, dont les versions restent de toute façon suspendues.
DROP TRIGGER IF EXISTS freight_basis_run_guard ON public.pricing_runs;
-- 5. Valeurs à noter pour le contrôle d'après retour.
SELECT (SELECT count(*) FROM public.commercial_decision_outcomes) AS issues,
 (SELECT count(*) FROM public.commercial_decision_outcomes WHERE outcome = 'refused') AS refus,
 (SELECT count(DISTINCT case_id) FROM public.commercial_decision_outcomes WHERE outcome = 'refused') AS dossiers_avec_refus,
 (SELECT md5(string_agg(md5(v.id::text || v.snapshot::text), '' ORDER BY v.id)) FROM public.quotation_versions v) AS empreinte_versions;
COMMIT;
