-- Fin du retour arrière de B1 : à appliquer APRÈS le redéploiement du code qui lit les compteurs.
-- Si un déclencheur de compteur a été supprimé ou désactivé, même un instant : appliquer d'abord
-- 20261106130000_freight_decision_guards_expire_all.sql. Sinon une ancienne base semblerait encore à jour.
BEGIN;
SET LOCAL lock_timeout = '30s';
DO $$
DECLARE missing text; mismatched bigint;
BEGIN
 SELECT string_agg(w.t || '.' || w.n, ', ') INTO missing FROM (VALUES ('quotation_versions','freight_version_guard'),('quotation_version_lines','freight_line_guard'),
   ('external_quote_requests','freight_offer_bump_insert'),('external_quote_requests','freight_offer_bump_update'),('external_quote_requests','freight_offer_bump_delete'),
   ('external_quote_response_facts','freight_offer_bump_insert'),('external_quote_response_facts','freight_offer_bump_update'),('external_quote_response_facts','freight_offer_bump_delete'),
   ('pricing_client_overrides','client_tariff_bump_insert'),('pricing_client_overrides','client_tariff_bump_update'),('pricing_client_overrides','client_tariff_bump_delete'),
   ('commercial_decision_outcomes','commercial_outcome_immutable'),('commercial_decision_outcomes','commercial_outcome_no_truncate')) w(t, n)
  WHERE NOT EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = ('public.' || w.t)::regclass AND g.tgname = w.n AND g.tgenabled IN ('O','A'));
 IF missing IS NOT NULL THEN RAISE EXCEPTION 'Reprise arrêtée, protection absente ou désactivée : %', missing; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.freight_version_gate WHERE singleton AND suspended) THEN RAISE EXCEPTION 'Reprise sans objet : aucune suspension en cours'; END IF;
 -- Aucune version de fret export n'a dû naître pendant la suspension.
 SELECT count(*) INTO mismatched FROM public.quotation_versions v JOIN public.pricing_runs r ON r.id = v.pricing_run_id
  WHERE v.created_at > (SELECT changed_at FROM public.freight_version_gate WHERE singleton) AND public._has_export_freight(r.tariff_lines, r.inputs_json);
 IF mismatched > 0 THEN RAISE EXCEPTION 'Reprise arrêtée : % version(s) de fret export créée(s) pendant la suspension', mismatched; END IF;
END $$;
DROP TRIGGER IF EXISTS freight_basis_run_guard ON public.pricing_runs;
CREATE TRIGGER freight_basis_run_guard BEFORE INSERT OR UPDATE ON public.pricing_runs FOR EACH ROW EXECUTE FUNCTION public.freight_basis_run_guard();
UPDATE public.freight_version_gate SET mode = 'strict', suspended = false, reason = 'Règle stricte active après retour arrière.', changed_at = clock_timestamp() WHERE singleton;
COMMIT;
