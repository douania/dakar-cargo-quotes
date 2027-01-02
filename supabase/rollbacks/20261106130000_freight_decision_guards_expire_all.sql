-- B1 : rend périmés tous les calculs de fret export existants. Aucun montant, décision, refus ni version n'est modifié.
-- Nécessaire seulement si un déclencheur de compteur a cessé d'agir : on ne sait plus quelles offres ont changé entre-temps.
-- Conséquence : tout dossier de fret export devra être recalculé, puis décidé de nouveau.
BEGIN;
SET LOCAL lock_timeout = '30s';
INSERT INTO public.freight_offer_revisions AS r (case_id, revision)
 SELECT id, 1 FROM (SELECT id FROM public.quote_cases UNION SELECT case_id FROM public.freight_offer_revisions) known ORDER BY id
 ON CONFLICT (case_id) DO UPDATE SET revision = r.revision + 1;
INSERT INTO public.client_tariff_revisions AS r (client_code, service_code, revision)
 SELECT code, 'SEA_FREIGHT', 1 FROM (SELECT client_code AS code FROM public.pricing_client_overrides UNION SELECT client_code FROM public.client_tariff_revisions
  UNION SELECT freight_basis ->> 'client_code' FROM public.pricing_runs) known WHERE code IS NOT NULL ORDER BY code
 ON CONFLICT (client_code, service_code) DO UPDATE SET revision = r.revision + 1;
COMMIT;
