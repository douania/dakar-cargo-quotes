-- B1, migration 2 sur 2 (règle stricte) : à appliquer seulement quand le code qui lit les compteurs est déployé.
-- Aucune version de fret export sans décision acceptée et base à jour ; aucun calcul de fret export réussi sur une base changée.
BEGIN;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.quotation_versions'::regclass AND tgname = 'freight_version_guard' AND tgenabled IN ('O','A')) THEN RAISE EXCEPTION 'freight_version_guard missing'; END IF;
END $$;
CREATE OR REPLACE FUNCTION public.freight_basis_run_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE issue text; done boolean := TG_OP = 'UPDATE' AND OLD.status = 'success';
BEGIN
 -- Un calcul réussi garde sa base et ses lignes : la contrôler de nouveau refuserait une simple écriture annexe.
 IF done AND NEW.freight_basis IS DISTINCT FROM OLD.freight_basis THEN RAISE EXCEPTION 'EXPORT_FREIGHT_BASIS_IMMUTABLE' USING ERRCODE = 'PT409'; END IF;
 -- Un calcul réussi garde aussi son dossier : ses versions, ses offres et ses montants en dépendent.
 IF done AND NEW.case_id IS DISTINCT FROM OLD.case_id THEN RAISE EXCEPTION 'EXPORT_FREIGHT_RUN_CASE_IMMUTABLE' USING ERRCODE = 'PT409'; END IF;
 IF NEW.status IS DISTINCT FROM 'success' OR (done AND NEW.tariff_lines IS NOT DISTINCT FROM OLD.tariff_lines) OR NOT public._has_export_freight(NEW.tariff_lines, NEW.inputs_json) THEN RETURN NEW; END IF;
 issue := public._freight_basis_issue(NEW.case_id, NEW.freight_basis, true);
 IF issue IS NOT NULL THEN RAISE EXCEPTION 'EXPORT_FREIGHT_BASIS_CHANGED: %', issue USING ERRCODE = 'PT409'; END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.freight_basis_run_guard() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS freight_basis_run_guard ON public.pricing_runs;
CREATE TRIGGER freight_basis_run_guard BEFORE INSERT OR UPDATE ON public.pricing_runs FOR EACH ROW EXECUTE FUNCTION public.freight_basis_run_guard();
UPDATE public.freight_version_gate SET mode = 'strict', suspended = false, reason = 'Règle stricte active.', changed_at = now() WHERE singleton;
COMMIT;
