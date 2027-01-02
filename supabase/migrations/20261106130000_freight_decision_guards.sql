-- B1, migration 1 sur 2 (additive) : achat de fret export, décision de vente et version liés dans une même transaction.
-- Idée : chaque écriture d'offre ou de contrat avance un compteur ; un calcul garde les compteurs qu'il a lus ; une décision
-- et une version ne passent que si ces compteurs n'ont pas bougé. Aucune règle de prix n'est recopiée en SQL.
-- Dossiers sans fret export : aucun changement. Versions, lignes et révisions existantes : jamais réécrites.
BEGIN;

-- ───────────── 1. Tables ─────────────
-- Sans clé étrangère vers quote_cases : sinon l'écrivain d'une offre tiendrait le compteur en attendant le dossier (interblocage).
CREATE TABLE public.freight_offer_revisions (
  case_id uuid PRIMARY KEY, revision bigint NOT NULL CHECK (revision >= 0));
CREATE TABLE public.client_tariff_revisions (
  client_code text NOT NULL, service_code text NOT NULL, revision bigint NOT NULL CHECK (revision >= 0),
  PRIMARY KEY (client_code, service_code));
-- Issue définitive d'un envoi de décisions. Un refus l'emporte toujours, même sur une acceptation antérieure.
CREATE TABLE public.commercial_decision_outcomes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operation_id uuid NOT NULL,
  case_id uuid NOT NULL REFERENCES public.quote_cases(id),
  source_version_id uuid NOT NULL,
  based_on uuid,
  decision_ids uuid[] NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('accepted','refused')),
  stage text NOT NULL CHECK (stage IN ('save','create')),
  reason_code text CHECK (reason_code IN ('OFFER_CHANGED','CONTRACT_CHANGED','BASIS_MISSING','SOURCE_CHANGED','HEAD_CHANGED','DECISION_REFUSED')),
  freight_basis jsonb,
  actor uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((outcome = 'refused') = (reason_code IS NOT NULL)),
  UNIQUE (operation_id, outcome));
CREATE INDEX commercial_decision_outcomes_case ON public.commercial_decision_outcomes (case_id);
-- Règle de la garde et interrupteur de suspension. « refusals » : bloque un contenu refusé ; « strict » : exige un contenu accepté et à jour.
CREATE TABLE public.freight_version_gate (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  mode text NOT NULL CHECK (mode IN ('refusals','strict')),
  suspended boolean NOT NULL DEFAULT false,
  reason text NOT NULL, changed_at timestamptz NOT NULL DEFAULT now());
INSERT INTO public.freight_version_gate(mode, reason) VALUES ('refusals', 'Migration additive : le code lit encore les anciennes fonctions.');
-- Compteurs lus par le calcul AVANT les offres et le contrat.
ALTER TABLE public.pricing_runs ADD COLUMN freight_basis jsonb;
COMMENT ON COLUMN public.pricing_runs.freight_basis IS 'Fret export : dossier, compteurs d''offre et de contrat, client et jour UTC lus avant le chiffrage. Aucun montant.';

ALTER TABLE public.freight_offer_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_tariff_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commercial_decision_outcomes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freight_version_gate ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.freight_offer_revisions, public.client_tariff_revisions, public.commercial_decision_outcomes, public.freight_version_gate
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.commercial_decision_outcomes_id_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.freight_offer_revisions, public.client_tariff_revisions, public.commercial_decision_outcomes, public.freight_version_gate TO service_role;
GRANT SELECT ON public.commercial_decision_outcomes TO authenticated;
CREATE POLICY commercial_decision_outcomes_read ON public.commercial_decision_outcomes FOR SELECT TO authenticated USING (public.has_case_read_access(case_id));
CREATE TRIGGER commercial_outcome_immutable BEFORE UPDATE OR DELETE ON public.commercial_decision_outcomes
  FOR EACH ROW EXECUTE FUNCTION public.commercial_immutable();
CREATE TRIGGER commercial_outcome_no_truncate BEFORE TRUNCATE ON public.commercial_decision_outcomes
  FOR EACH STATEMENT EXECUTE FUNCTION public.commercial_immutable();

-- ───────────── 2. Compteurs ─────────────
-- Déclencheurs de fin d'instruction : toutes les lignes, puis leurs clés étrangères, passent avant le compteur. Cibles triées.
-- Seules comptent les données que lit l'application : demandes de fret et réponses validées de ces demandes.
CREATE FUNCTION public.freight_offer_bump() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE touched uuid[];
BEGIN
 IF TG_TABLE_NAME = 'external_quote_requests' THEN
  IF TG_OP = 'INSERT' THEN SELECT array_agg(DISTINCT case_id) INTO touched FROM new_rows WHERE purpose = 'freight_rate';
  ELSIF TG_OP = 'DELETE' THEN SELECT array_agg(DISTINCT case_id) INTO touched FROM old_rows WHERE purpose = 'freight_rate';
  ELSE SELECT array_agg(DISTINCT case_id) INTO touched FROM (
    (SELECT case_id, id, purpose, purpose_detail, related_lot_index, is_selected FROM old_rows WHERE purpose = 'freight_rate'
     EXCEPT SELECT case_id, id, purpose, purpose_detail, related_lot_index, is_selected FROM new_rows WHERE purpose = 'freight_rate')
    UNION ALL
    (SELECT case_id, id, purpose, purpose_detail, related_lot_index, is_selected FROM new_rows WHERE purpose = 'freight_rate'
     EXCEPT SELECT case_id, id, purpose, purpose_detail, related_lot_index, is_selected FROM old_rows WHERE purpose = 'freight_rate')) changed;
  END IF;
 ELSE
  IF TG_OP = 'INSERT' THEN SELECT array_agg(DISTINCT f.case_id) INTO touched FROM new_rows f JOIN public.external_quote_requests q ON q.id = f.request_id
    WHERE f.validation_status = 'validated' AND q.purpose = 'freight_rate';
  ELSIF TG_OP = 'DELETE' THEN SELECT array_agg(DISTINCT f.case_id) INTO touched FROM old_rows f JOIN public.external_quote_requests q ON q.id = f.request_id
    WHERE f.validation_status = 'validated' AND q.purpose = 'freight_rate';
  ELSE SELECT array_agg(DISTINCT changed.case_id) INTO touched FROM (
    (SELECT case_id, id, request_id, fact_key, validation_status, validated_at, source_excerpt, proposed_value_number, proposed_value_text, currency FROM old_rows WHERE validation_status = 'validated'
     EXCEPT SELECT case_id, id, request_id, fact_key, validation_status, validated_at, source_excerpt, proposed_value_number, proposed_value_text, currency FROM new_rows WHERE validation_status = 'validated')
    UNION ALL
    (SELECT case_id, id, request_id, fact_key, validation_status, validated_at, source_excerpt, proposed_value_number, proposed_value_text, currency FROM new_rows WHERE validation_status = 'validated'
     EXCEPT SELECT case_id, id, request_id, fact_key, validation_status, validated_at, source_excerpt, proposed_value_number, proposed_value_text, currency FROM old_rows WHERE validation_status = 'validated')
   ) changed JOIN public.external_quote_requests q ON q.id = changed.request_id WHERE q.purpose = 'freight_rate';
  END IF;
 END IF;
 INSERT INTO public.freight_offer_revisions AS r (case_id, revision)
  SELECT c, 1 FROM unnest(touched) c WHERE c IS NOT NULL ORDER BY c
  ON CONFLICT (case_id) DO UPDATE SET revision = r.revision + 1;
 RETURN NULL;
END; $$;
CREATE TRIGGER freight_offer_bump_insert AFTER INSERT ON public.external_quote_requests REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.freight_offer_bump();
CREATE TRIGGER freight_offer_bump_update AFTER UPDATE ON public.external_quote_requests REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.freight_offer_bump();
CREATE TRIGGER freight_offer_bump_delete AFTER DELETE ON public.external_quote_requests REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.freight_offer_bump();
CREATE TRIGGER freight_offer_bump_insert AFTER INSERT ON public.external_quote_response_facts REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.freight_offer_bump();
CREATE TRIGGER freight_offer_bump_update AFTER UPDATE ON public.external_quote_response_facts REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.freight_offer_bump();
CREATE TRIGGER freight_offer_bump_delete AFTER DELETE ON public.external_quote_response_facts REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.freight_offer_bump();

CREATE FUNCTION public.client_tariff_bump() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE touched text[];
BEGIN
 -- Une ligne déplacée d'un client à l'autre avance les deux compteurs. Tarifs d'autres services : sans effet.
 IF TG_OP = 'INSERT' THEN SELECT array_agg(DISTINCT client_code) INTO touched FROM new_rows WHERE service_code = 'SEA_FREIGHT';
 ELSIF TG_OP = 'DELETE' THEN SELECT array_agg(DISTINCT client_code) INTO touched FROM old_rows WHERE service_code = 'SEA_FREIGHT';
 ELSE SELECT array_agg(DISTINCT client_code) INTO touched FROM (
   (SELECT client_code, service_code, id, pricing_mode, base_price, min_price, currency, mode_scope, valid_from, valid_to, active FROM old_rows WHERE service_code = 'SEA_FREIGHT'
    EXCEPT SELECT client_code, service_code, id, pricing_mode, base_price, min_price, currency, mode_scope, valid_from, valid_to, active FROM new_rows WHERE service_code = 'SEA_FREIGHT')
   UNION ALL
   (SELECT client_code, service_code, id, pricing_mode, base_price, min_price, currency, mode_scope, valid_from, valid_to, active FROM new_rows WHERE service_code = 'SEA_FREIGHT'
    EXCEPT SELECT client_code, service_code, id, pricing_mode, base_price, min_price, currency, mode_scope, valid_from, valid_to, active FROM old_rows WHERE service_code = 'SEA_FREIGHT')) changed;
 END IF;
 INSERT INTO public.client_tariff_revisions AS r (client_code, service_code, revision)
  SELECT c, 'SEA_FREIGHT', 1 FROM unnest(touched) c ORDER BY c
  ON CONFLICT (client_code, service_code) DO UPDATE SET revision = r.revision + 1;
 RETURN NULL;
END; $$;
CREATE TRIGGER client_tariff_bump_insert AFTER INSERT ON public.pricing_client_overrides REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.client_tariff_bump();
CREATE TRIGGER client_tariff_bump_update AFTER UPDATE ON public.pricing_client_overrides REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.client_tariff_bump();
CREATE TRIGGER client_tariff_bump_delete AFTER DELETE ON public.pricing_client_overrides REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.client_tariff_bump();

-- ───────────── 3. Lectures internes ─────────────
CREATE FUNCTION public._freight_today() RETURNS date LANGUAGE sql VOLATILE SET search_path = '' AS $$ SELECT (clock_timestamp() AT TIME ZONE 'UTC')::date $$;

-- Miroir de hasExportFreight (export-freight-price.ts) ; la parité est testée sur les mêmes jeux d'essai.
CREATE FUNCTION public._has_export_freight(p_lines jsonb, p_inputs jsonb DEFAULT NULL) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
 SELECT EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_lines) = 'array' THEN p_lines ELSE '[]'::jsonb END) l
  WHERE l #> '{source,sea_freight,schema_version}' = '1'::jsonb
   OR (l ->> 'category' = 'SEA_FREIGHT' AND (starts_with(COALESCE(l #>> '{source,reference}', ''), 'P5-export')
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_inputs -> 'lots') = 'array' THEN p_inputs -> 'lots' ELSE '[]'::jsonb END) lot
     WHERE starts_with(upper(btrim(lot ->> 'service_package', E' \t\r\n')), 'EXPORT_') AND lot ->> 'lot_index' = l ->> 'lot_index'))))
$$;

-- NULL si les compteurs du calcul sont encore ceux de la base, sinon le motif. p_lock : les garde jusqu'à la fin de la transaction.
CREATE FUNCTION public._freight_basis_issue(p_case uuid, p_basis jsonb, p_lock boolean) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE offer bigint; tariff bigint; client text := p_basis ->> 'client_code'; read_on date; today date;
BEGIN
 IF jsonb_typeof(p_basis -> 'offer_revision') IS DISTINCT FROM 'number' OR p_basis ->> 'case_id' IS DISTINCT FROM p_case::text
  OR COALESCE(p_basis ->> 'day', '') !~ '^\d{4}-\d{2}-\d{2}$' OR (client IS NOT NULL AND jsonb_typeof(p_basis -> 'tariff_revision') IS DISTINCT FROM 'number')
 THEN RETURN 'BASIS_MISSING'; END IF;
 IF p_lock THEN
  -- La ligne est créée si elle manque : sinon la toute première offre, ou le premier contrat, passerait sans attendre.
  INSERT INTO public.freight_offer_revisions(case_id, revision) VALUES (p_case, 0) ON CONFLICT DO NOTHING;
  SELECT revision INTO offer FROM public.freight_offer_revisions WHERE case_id = p_case FOR SHARE;
 ELSE SELECT revision INTO offer FROM public.freight_offer_revisions WHERE case_id = p_case; END IF;
 IF COALESCE(offer, 0) <> (p_basis ->> 'offer_revision')::bigint THEN RETURN 'OFFER_CHANGED'; END IF;
 IF client IS NULL THEN RETURN NULL; END IF;
 IF p_lock THEN
  INSERT INTO public.client_tariff_revisions(client_code, service_code, revision) VALUES (client, 'SEA_FREIGHT', 0) ON CONFLICT DO NOTHING;
  SELECT revision INTO tariff FROM public.client_tariff_revisions WHERE client_code = client AND service_code = 'SEA_FREIGHT' FOR SHARE;
 ELSE SELECT revision INTO tariff FROM public.client_tariff_revisions WHERE client_code = client AND service_code = 'SEA_FREIGHT'; END IF;
 IF COALESCE(tariff, 0) <> (p_basis ->> 'tariff_revision')::bigint THEN RETURN 'CONTRACT_CHANGED'; END IF;
 -- Un contrat peut aussi entrer en vigueur ou expirer par simple passage du jour, sans écriture. Jour lu après les attentes.
 read_on := (p_basis ->> 'day')::date; today := public._freight_today();
 IF read_on <> today AND EXISTS (SELECT 1 FROM public.pricing_client_overrides WHERE client_code = client AND service_code = 'SEA_FREIGHT' AND active
   AND ((valid_from > LEAST(read_on, today) AND valid_from <= GREATEST(read_on, today)) OR (valid_to >= LEAST(read_on, today) AND valid_to < GREATEST(read_on, today))))
 THEN RETURN 'CONTRACT_CHANGED'; END IF;
 RETURN NULL;
END; $$;

-- Une révision est utilisable si elle-même et TOUTES les décisions qu'elle contient sont acceptées, et aucune refusée.
-- Le contenu est jugé, pas la filiation : une décision refusée contamine donc tout descendant qui la reprend, et lui seul.
CREATE FUNCTION public._freight_revision_state(p_revision uuid) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE r public.quote_commercial_revisions; ids uuid[];
BEGIN
 SELECT * INTO r FROM public.quote_commercial_revisions WHERE id = p_revision;
 IF r.id IS NULL THEN RETURN 'undetermined'; END IF;
 IF NOT public._has_export_freight(r.draft #> '{source_snapshot,raw_lines}') THEN RETURN 'not_concerned'; END IF;
 SELECT COALESCE(array_agg(DISTINCT (e ->> 'operation_id')::uuid), '{}') INTO ids FROM jsonb_array_elements(r.draft -> 'events') e;
 IF EXISTS (SELECT 1 FROM public.commercial_decision_outcomes o WHERE o.case_id = r.case_id AND o.outcome = 'refused' AND (o.operation_id = r.id OR o.decision_ids && ids)) THEN RETURN 'refused'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.commercial_decision_outcomes o WHERE o.operation_id = r.id AND o.case_id = r.case_id AND o.outcome = 'accepted')
  OR EXISTS (SELECT 1 FROM unnest(ids) d WHERE NOT EXISTS (SELECT 1 FROM public.commercial_decision_outcomes o WHERE o.case_id = r.case_id AND o.outcome = 'accepted' AND d = ANY (o.decision_ids)))
 THEN RETURN 'undetermined'; END IF;
 RETURN 'usable';
END; $$;
CREATE FUNCTION public._freight_last_usable(p_case uuid, p_source uuid) RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE candidate uuid;
BEGIN
 FOR candidate IN SELECT id FROM public.quote_commercial_revisions WHERE case_id = p_case AND source_version_id = p_source ORDER BY revision DESC LOOP
  IF public._freight_revision_state(candidate) = 'usable' THEN RETURN candidate; END IF;
 END LOOP;
 RETURN NULL;
END; $$;
CREATE FUNCTION public._freight_source_basis(p_case uuid, p_source uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT r.freight_basis FROM public.quotation_versions v JOIN public.pricing_runs r ON r.id = v.pricing_run_id AND r.case_id = v.case_id WHERE v.id = p_source AND v.case_id = p_case $$;

-- ───────────── 4. Intégrité du contenu ─────────────
-- Le nouveau brouillon doit être la base acceptée, plus les décisions envoyées, et rien d'autre. Aucun prix n'est recalculé :
-- chaque montant final est soit celui de la base, soit celui de la dernière décision humaine sur cette ligne.
CREATE FUNCTION public._commercial_draft_assert(p_base jsonb, p_snapshot jsonb, p_request jsonb, p_draft jsonb, p_actor uuid) RETURNS void LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE raw jsonb := p_snapshot -> 'raw_lines'; base_lines jsonb := p_base -> 'lines'; old_events jsonb := COALESCE(p_base -> 'events', '[]'::jsonb);
 lines jsonb := p_draft -> 'lines'; events jsonb := p_draft -> 'events'; adds jsonb; n integer; k integer := jsonb_array_length(p_request); i integer;
 line jsonb; prev jsonb; src jsonb; act jsonb; last_edit jsonb; lid text; amt jsonb; basis text; incl boolean; money text; freight boolean; touched boolean; code text;
BEGIN
 SELECT COALESCE(jsonb_agg(e -> 'action' ORDER BY o) FILTER (WHERE e #>> '{action,type}' = 'add'), '[]'::jsonb) INTO adds FROM jsonb_array_elements(p_request) WITH ORDINALITY t(e, o);
 n := jsonb_array_length(CASE WHEN p_base IS NULL THEN raw ELSE base_lines END);
 code := 'DRAFT_HISTORY';
 IF jsonb_typeof(events) IS DISTINCT FROM 'array' OR jsonb_typeof(lines) IS DISTINCT FROM 'array' OR p_draft -> 'source_snapshot' IS DISTINCT FROM p_snapshot
  OR (p_base IS NOT NULL AND p_base -> 'source_snapshot' IS DISTINCT FROM p_snapshot) OR jsonb_array_length(events) <> jsonb_array_length(old_events) + k
  OR (p_draft ->> 'revision')::integer IS DISTINCT FROM COALESCE((p_base ->> 'revision')::integer, 0) + k
  OR EXISTS (SELECT 1 FROM jsonb_array_elements(old_events) WITH ORDINALITY t(e, o) WHERE events -> (o::integer - 1) IS DISTINCT FROM e)
  OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_request) WITH ORDINALITY t(e, o), LATERAL (SELECT events -> (jsonb_array_length(old_events) + o::integer - 1)) s(saved)
    WHERE saved -> 'operation_id' IS DISTINCT FROM e -> 'operation_id' OR saved -> 'action' IS DISTINCT FROM e -> 'action' OR saved ->> 'actor_id' IS DISTINCT FROM p_actor::text)
 THEN RAISE EXCEPTION 'Commercial draft does not match its base: %', code USING ERRCODE = '22023'; END IF;
 IF jsonb_array_length(lines) <> n + jsonb_array_length(adds) THEN RAISE EXCEPTION 'Commercial draft does not match its base: DRAFT_LINES' USING ERRCODE = '22023'; END IF;
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_request) e WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(lines) l WHERE l -> 'id' = e #> '{action,line_id}'))
  OR (SELECT count(DISTINCT l ->> 'id') FROM jsonb_array_elements(lines) l) <> jsonb_array_length(lines)
 THEN RAISE EXCEPTION 'Commercial draft does not match its base: DRAFT_TARGET' USING ERRCODE = '22023'; END IF;
 FOR i IN 0 .. jsonb_array_length(lines) - 1 LOOP
  line := lines -> i; lid := line ->> 'id'; prev := NULL; src := NULL; last_edit := NULL; code := NULL;
  IF i < n AND p_base IS NOT NULL THEN prev := base_lines -> i; src := NULLIF(prev -> 'original', 'null'::jsonb);
  ELSIF i < n THEN
   -- Ligne neuve du calcul : montant repris seulement s'il est établi et en francs CFA (même règle que prepareCommercialQuote).
   src := raw -> i; money := upper(btrim(COALESCE(src ->> 'currency', p_snapshot #>> '{totals,currency}', p_snapshot ->> 'currency', '')));
   amt := CASE WHEN money IN ('XOF','FCFA','CFA') AND jsonb_typeof(src -> 'amount') = 'number' AND (src ->> 'amount')::numeric >= 0 AND (src ->> 'amount')::numeric < 1e12
     AND upper(split_part(split_part(btrim(COALESCE(CASE WHEN jsonb_typeof(src -> 'source') = 'string' THEN src ->> 'source' ELSE src #>> '{source,type}' END, '')), '+', 1), ':', 1)) <> 'TO_CONFIRM'
     AND src ->> 'type' IS DISTINCT FROM 'provisional_reserve' AND upper(COALESCE(src ->> 'category', '')) <> 'CUSTOMS_RESERVE' THEN src -> 'amount' ELSE 'null'::jsonb END;
   prev := jsonb_build_object('id', 'source:' || i, 'kind', 'source', 'included', true, 'original', src, 'client_amount_xof', amt, 'amount_basis', 'unknown',
     'status', CASE WHEN amt = 'null'::jsonb THEN 'to_confirm' ELSE 'source' END);
  ELSE act := adds -> (i - n);
   prev := jsonb_build_object('id', act ->> 'line_id', 'kind', act ->> 'kind', 'label', btrim(act ->> 'label', E' \t\r\n'), 'included', true, 'original', NULL, 'client_amount_xof', NULL, 'amount_basis', 'unknown');
  END IF;
  freight := public._has_export_freight(jsonb_build_array(src));
  amt := prev -> 'client_amount_xof'; basis := prev ->> 'amount_basis'; incl := (prev ->> 'included')::boolean; touched := false;
  FOR act IN SELECT e -> 'action' FROM jsonb_array_elements(p_request) WITH ORDINALITY t(e, o) WHERE e #>> '{action,line_id}' = lid ORDER BY o LOOP
   touched := true;
   CASE act ->> 'type'
    WHEN 'add', 'edit' THEN amt := COALESCE(act -> 'amount', 'null'::jsonb); basis := CASE WHEN freight AND amt = 'null'::jsonb THEN 'unknown' ELSE act ->> 'basis' END; last_edit := act;
    WHEN 'remove' THEN incl := false;
    WHEN 'restore' THEN incl := true;
    WHEN 'storage' THEN amt := 'null'::jsonb; basis := 'unknown'; last_edit := act;
    ELSE code := 'ACTION';
   END CASE;
  END LOOP;
  IF prev ->> 'id' IS DISTINCT FROM lid THEN code := 'ID';
  ELSIF NOT touched AND p_base IS NOT NULL AND line IS DISTINCT FROM prev THEN code := 'INHERITED';
  ELSIF line -> 'client_amount_xof' IS DISTINCT FROM amt THEN code := 'AMOUNT';
  ELSIF line ->> 'amount_basis' IS DISTINCT FROM basis OR (line ->> 'included')::boolean IS DISTINCT FROM incl THEN code := 'BASIS';
  ELSIF line ->> 'kind' IS DISTINCT FROM prev ->> 'kind' OR NULLIF(line -> 'original', 'null'::jsonb) IS DISTINCT FROM src OR (prev ? 'label' AND line -> 'label' IS DISTINCT FROM prev -> 'label') THEN code := 'IDENTITY';
  ELSIF last_edit IS NOT NULL AND line ->> 'status' IS DISTINCT FROM (CASE WHEN amt = 'null'::jsonb THEN 'to_confirm' ELSE 'estimated' END) THEN code := 'STATUS';
  ELSIF last_edit IS NULL AND prev ? 'status' AND line -> 'status' IS DISTINCT FROM prev -> 'status' THEN code := 'STATUS';
  -- Fret export : tout montant porte l'origine choisie et l'empreinte de l'achat de ce calcul ; sans décision, aucun montant.
  ELSIF freight AND amt <> 'null'::jsonb AND (line #> '{sea_freight_sale,cost,fingerprint}' IS DISTINCT FROM src #> '{source,sea_freight,fingerprint}'
    OR (last_edit IS NOT NULL AND line #> '{sea_freight_sale,origin}' IS DISTINCT FROM last_edit #> '{sea_freight,origin}')) THEN code := 'FREIGHT_SALE';
  ELSIF freight AND amt = 'null'::jsonb AND line ? 'sea_freight_sale' THEN code := 'FREIGHT_SALE'; END IF;
  IF code IS NOT NULL THEN RAISE EXCEPTION 'Commercial draft does not match its base: % (line %)', code, i USING ERRCODE = '22023'; END IF;
 END LOOP;
END; $$;
-- La version imprimable reprend exactement les montants décidés, et son total est leur somme.
CREATE FUNCTION public._commercial_snapshot_assert(p_draft jsonb, p_snapshot jsonb) RETURNS void LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE lines jsonb := p_draft -> 'lines'; printed jsonb := p_snapshot -> 'lines'; line jsonb; shown jsonb; expected jsonb; total numeric; i integer;
BEGIN
 IF jsonb_typeof(printed) IS DISTINCT FROM 'array' OR jsonb_array_length(printed) <> jsonb_array_length(lines) THEN RAISE EXCEPTION 'Version does not match its decision: LINES' USING ERRCODE = '22023'; END IF;
 FOR i IN 0 .. jsonb_array_length(lines) - 1 LOOP
  line := lines -> i; shown := printed -> i;
  expected := CASE WHEN (line ->> 'included')::boolean AND ((line ->> 'status' = 'source' AND line ->> 'kind' = 'source') OR line ->> 'amount_basis' <> 'unknown') THEN line -> 'client_amount_xof' ELSE 'null'::jsonb END;
  IF shown #>> '{commercial,line_id}' IS DISTINCT FROM line ->> 'id' OR shown -> 'amount' IS DISTINCT FROM expected OR shown -> 'label' IS DISTINCT FROM line -> 'label'
  THEN RAISE EXCEPTION 'Version does not match its decision: line %', i USING ERRCODE = '22023'; END IF;
  IF expected <> 'null'::jsonb THEN total := COALESCE(total, 0) + (expected #>> '{}')::numeric; END IF;
 END LOOP;
 IF (p_snapshot #>> '{totals,total_ht}' IS NULL) <> (total IS NULL) OR abs((p_snapshot #>> '{totals,total_ht}')::numeric - total) >= 0.01
 THEN RAISE EXCEPTION 'Version does not match its decision: TOTAL' USING ERRCODE = '22023'; END IF;
END; $$;

-- ───────────── 5. Garde des versions, quel que soit le code appelant ─────────────
-- Hors préparation commerciale, aucune décision ne fixe la vente du fret. La référence est le CALCUL enregistré, jamais le contenu
-- proposé : mêmes lignes, même ordre, mêmes montants et mêmes totaux, et le fret sans aucun montant. Rendu : ce qui s'en écarte, ou NULL.
CREATE FUNCTION public._freight_lines_issue(p_shown jsonb, p_computed jsonb, p_inputs jsonb) RETURNS text LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE shown jsonb; computed jsonb; expected jsonb; i integer;
BEGIN
 IF jsonb_typeof(p_shown) IS DISTINCT FROM 'array' OR jsonb_typeof(p_computed) IS DISTINCT FROM 'array' OR jsonb_array_length(p_shown) <> jsonb_array_length(p_computed) THEN RETURN 'LINES'; END IF;
 FOR i IN 0 .. jsonb_array_length(p_shown) - 1 LOOP
  shown := p_shown -> i; computed := p_computed -> i;
  IF public._has_export_freight(jsonb_build_array(computed), p_inputs) OR public._has_export_freight(jsonb_build_array(shown), p_inputs) THEN
   -- Montant inconnu : absent, null, ou 0 accompagné de la réserve. Tout autre contenu, même en texte ou négatif, est un prix.
   IF COALESCE(computed -> 'amount', 'null') NOT IN ('null', '0') OR COALESCE(shown -> 'amount', 'null') NOT IN ('null', '0') OR COALESCE(shown -> 'unit_price', 'null') NOT IN ('null', '0') THEN RETURN 'FREIGHT'; END IF;
  ELSE
   -- Même lecture que normalizeLinePricing : « amount », à défaut « total », à défaut 0.
   expected := CASE WHEN jsonb_typeof(computed -> 'amount') = 'number' THEN computed -> 'amount' WHEN jsonb_typeof(computed -> 'total') = 'number' THEN computed -> 'total' ELSE '0' END;
   IF COALESCE(NULLIF(shown -> 'amount', 'null'), '0') IS DISTINCT FROM expected THEN RETURN 'AMOUNT'; END IF;
  END IF;
 END LOOP;
 RETURN NULL;
END; $$;
CREATE FUNCTION public._freight_reserve_issue(p_run public.pricing_runs, p_snapshot jsonb) RETURNS text LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE computed jsonb := COALESCE(p_run.tariff_lines, '[]'); totals jsonb := COALESCE(NULLIF(p_snapshot -> 'totals', 'null'), '{}'); outputs jsonb := COALESCE(p_run.outputs_json, '{}'); lots jsonb := NULLIF(p_snapshot -> 'lots', 'null'); lot jsonb; origin jsonb; issue text; i integer;
BEGIN
 IF p_snapshot -> 'raw_lines' IS DISTINCT FROM computed THEN RETURN 'RAW_LINES'; END IF;
 issue := public._freight_lines_issue(p_snapshot -> 'lines', computed, p_run.inputs_json); IF issue IS NOT NULL THEN RETURN issue; END IF;
 IF jsonb_typeof(totals) <> 'object' OR totals -> 'total_ht' IS DISTINCT FROM to_jsonb(COALESCE(p_run.total_ht, 0)) OR totals -> 'total_ttc' IS DISTINCT FROM to_jsonb(COALESCE(NULLIF(p_run.total_ttc, 0), p_run.total_ht, 0))
  OR EXISTS (SELECT 1 FROM jsonb_each(totals) t(k, v) WHERE k NOT IN ('total_ht', 'total_ttc', 'currency') AND v IS DISTINCT FROM outputs -> 'totals' -> k) THEN RETURN 'TOTAL'; END IF;
 IF lots IS NULL THEN RETURN NULL; END IF;
 IF jsonb_typeof(lots) <> 'array' OR jsonb_typeof(outputs -> 'lots') IS DISTINCT FROM 'array' OR jsonb_array_length(lots) <> jsonb_array_length(outputs -> 'lots') THEN RETURN 'LOTS'; END IF;
 FOR i IN 0 .. jsonb_array_length(lots) - 1 LOOP
  lot := lots -> i; origin := outputs -> 'lots' -> i;
  issue := public._freight_lines_issue(COALESCE(lot -> 'lines', '[]'), COALESCE(NULLIF(origin -> 'lines', 'null'), '[]'), p_run.inputs_json); IF issue IS NOT NULL THEN RETURN 'LOT_' || issue; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(lot -> 'totals') = 'object' THEN lot -> 'totals' ELSE '{}' END) t(k, v) WHERE k <> 'currency'
   AND v IS DISTINCT FROM COALESCE(NULLIF(origin -> 'totals' -> k, 'null'), CASE WHEN k IN ('ht', 'ttc') THEN COALESCE(NULLIF(origin -> 'totals' -> ('total_' || k), 'null'), '0') END)) THEN RETURN 'LOT_TOTAL'; END IF;
 END LOOP;
 RETURN NULL;
END; $$;
CREATE FUNCTION public.freight_version_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE gate public.freight_version_gate; rev public.quote_commercial_revisions; run public.pricing_runs; state text; issue text;
BEGIN
 -- Une version ne change jamais de dossier, avec ou sans fret : reçue d'ailleurs, elle contaminerait aussi un dossier de fret.
 IF TG_OP = 'UPDATE' AND NEW.case_id IS DISTINCT FROM OLD.case_id THEN RAISE EXCEPTION 'EXPORT_FREIGHT_VERSION_CASE_IMMUTABLE' USING ERRCODE = 'PT409'; END IF;
 IF NEW.source_kind IS DISTINCT FROM 'canonical' THEN RETURN NEW; END IF;
 -- Désélectionner, écarter ou changer un autre statut reste libre ; un retour en usage est contrôlé, et le contenu ne change plus.
 IF TG_OP = 'UPDATE' AND NEW.snapshot IS NOT DISTINCT FROM OLD.snapshot AND NEW.source_kind IS NOT DISTINCT FROM OLD.source_kind AND NOT ((NEW.is_selected AND NOT OLD.is_selected) OR (OLD.status = 'superseded' AND NEW.status <> 'superseded')) THEN RETURN NEW; END IF;
 SELECT * INTO run FROM public.pricing_runs WHERE id = NEW.pricing_run_id;
 IF NEW.commercial_revision_id IS NOT NULL THEN SELECT * INTO rev FROM public.quote_commercial_revisions WHERE id = NEW.commercial_revision_id; END IF;
 IF NOT (public._has_export_freight(rev.draft #> '{source_snapshot,raw_lines}') OR public._has_export_freight(run.tariff_lines, run.inputs_json)
  OR public._has_export_freight(NEW.snapshot -> 'raw_lines', run.inputs_json) OR public._has_export_freight(NEW.snapshot -> 'lines', run.inputs_json)
  OR public._has_export_freight(jsonb_path_query_array(NEW.snapshot, '$.lots[*].lines[*]'), run.inputs_json)) THEN RETURN NEW; END IF;
 IF TG_OP = 'UPDATE' AND (NEW.snapshot IS DISTINCT FROM OLD.snapshot OR NEW.source_kind IS DISTINCT FROM OLD.source_kind) THEN RAISE EXCEPTION 'EXPORT_FREIGHT_VERSION_IMMUTABLE' USING ERRCODE = 'PT409'; END IF;
 -- Partagé jusqu'à la fin : activer la suspension attend les créations en cours, puis toutes les suivantes la voient.
 SELECT * INTO gate FROM public.freight_version_gate WHERE singleton FOR SHARE;
 IF TG_OP = 'INSERT' AND COALESCE(gate.suspended, true) THEN RAISE EXCEPTION 'EXPORT_FREIGHT_VERSIONS_SUSPENDED' USING ERRCODE = 'PT409'; END IF;
 IF run.case_id IS DISTINCT FROM NEW.case_id OR (NEW.commercial_revision_id IS NOT NULL AND (rev.case_id IS DISTINCT FROM NEW.case_id
  OR run.id IS DISTINCT FROM (SELECT pricing_run_id FROM public.quotation_versions WHERE id = rev.source_version_id AND case_id = NEW.case_id)))
 THEN RAISE EXCEPTION 'EXPORT_FREIGHT_WRONG_CASE' USING ERRCODE = '22023'; END IF;
 IF TG_OP = 'UPDATE' AND NEW.is_selected AND NEW.status = 'superseded' THEN RAISE EXCEPTION 'EXPORT_FREIGHT_VERSION_WITHDRAWN' USING ERRCODE = 'PT409'; END IF;
 IF NEW.commercial_revision_id IS NOT NULL THEN
  state := public._freight_revision_state(rev.id);
  IF state = 'refused' OR (state <> 'usable' AND gate.mode = 'strict') THEN RAISE EXCEPTION 'EXPORT_FREIGHT_DECISION_NOT_ACCEPTED' USING ERRCODE = 'PT409'; END IF;
 END IF;
 IF gate.mode = 'strict' THEN
  issue := public._freight_basis_issue(NEW.case_id, run.freight_basis, true);
  IF issue IS NOT NULL THEN RAISE EXCEPTION 'EXPORT_FREIGHT_BASIS_CHANGED: %', issue USING ERRCODE = 'PT409'; END IF;
  IF TG_OP = 'INSERT' AND NEW.commercial_revision_id IS NOT NULL THEN PERFORM public._commercial_snapshot_assert(rev.draft, NEW.snapshot);
  ELSIF TG_OP = 'INSERT' THEN issue := public._freight_reserve_issue(run, NEW.snapshot);
   IF issue IS NOT NULL THEN RAISE EXCEPTION 'EXPORT_FREIGHT_PRICE_WITHOUT_DECISION: %', issue USING ERRCODE = 'PT409'; END IF;
  END IF;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER freight_version_guard BEFORE INSERT OR UPDATE OF is_selected, status, snapshot, source_kind, case_id ON public.quotation_versions FOR EACH ROW EXECUTE FUNCTION public.freight_version_guard();
-- Lignes enregistrées à part : celles de la version, sans autre montant. Les versions commerciales ont déjà leur garde (commercial_line_guard).
CREATE FUNCTION public.freight_line_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE version public.quotation_versions; shown jsonb;
BEGIN
 -- Une ligne enregistrée reste à sa version : sinon elle passerait d'un dossier à l'autre.
 IF TG_OP = 'UPDATE' AND NEW.quotation_version_id IS DISTINCT FROM OLD.quotation_version_id THEN RAISE EXCEPTION 'EXPORT_FREIGHT_LINE_CASE_IMMUTABLE' USING ERRCODE = 'PT409'; END IF;
 SELECT * INTO version FROM public.quotation_versions WHERE id = NEW.quotation_version_id;
 IF version.source_kind IS DISTINCT FROM 'canonical' OR version.commercial_revision_id IS NOT NULL OR (SELECT mode FROM public.freight_version_gate WHERE singleton) IS DISTINCT FROM 'strict'
  OR NOT (SELECT public._has_export_freight(r.tariff_lines, r.inputs_json) FROM public.pricing_runs r WHERE r.id = version.pricing_run_id) THEN RETURN NEW; END IF;
 shown := version.snapshot -> 'lines' -> NEW.line_order;
 IF shown IS NULL OR NEW.line_order < 0 OR to_jsonb(COALESCE(NEW.amount, 0)) <> COALESCE(NULLIF(shown -> 'amount', 'null'), '0') OR to_jsonb(COALESCE(NEW.unit_price, 0)) <> COALESCE(NULLIF(shown -> 'unit_price', 'null'), '0')
 THEN RAISE EXCEPTION 'EXPORT_FREIGHT_PRICE_WITHOUT_DECISION: STORED_LINE' USING ERRCODE = 'PT409'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER freight_line_guard BEFORE INSERT OR UPDATE ON public.quotation_version_lines FOR EACH ROW EXECUTE FUNCTION public.freight_line_guard();

-- ───────────── 6. Fonctions du serveur ─────────────
-- Lu par run-pricing avant les offres et le contrat, puis conservé avec le calcul.
CREATE FUNCTION public.freight_revisions_read(p_case uuid, p_client text) RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
 SELECT jsonb_build_object('case_id', p_case, 'offer_revision', COALESCE((SELECT revision FROM public.freight_offer_revisions WHERE case_id = p_case), 0),
  'client_code', p_client, 'tariff_revision', CASE WHEN p_client IS NULL THEN NULL ELSE COALESCE((SELECT revision FROM public.client_tariff_revisions WHERE client_code = p_client AND service_code = 'SEA_FREIGHT'), 0) END,
  'day', public._freight_today()) $$;

-- Enregistre une décision et son issue ensemble. Un refus est RETOURNÉ, pas levé : une erreur annulerait aussi son inscription.
-- p_app_refusal : motif déjà constaté par l'application. Il peut seulement durcir le résultat, jamais l'assouplir.
CREATE FUNCTION public.commercial_store_v2(p_id uuid, p_case uuid, p_source uuid, p_parent uuid, p_based_on uuid, p_actor uuid, p_source_hash text, p_context_hash text, p_request jsonb, p_draft jsonb, p_app_refusal text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE old public.quote_commercial_revisions; prior public.commercial_decision_outcomes; ids uuid[]; ctx jsonb; basis jsonb; issue text; head uuid; saved jsonb;
BEGIN
 PERFORM public.commercial_actor_guard(p_actor, p_case);
 PERFORM 1 FROM public.quote_cases WHERE id = p_case FOR UPDATE;
 PERFORM pg_advisory_xact_lock(hashtext('qv_select_' || p_case::text));
 PERFORM public.commercial_actor_guard(p_actor, p_case);
 IF p_id IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'array' OR jsonb_array_length(p_request) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid commercial draft' USING ERRCODE = '22023'; END IF;
 SELECT array_agg((e ->> 'operation_id')::uuid) INTO ids FROM jsonb_array_elements(p_request) e;
 IF array_position(ids, NULL) IS NOT NULL OR (SELECT count(DISTINCT d) FROM unnest(ids) d) <> cardinality(ids) THEN RAISE EXCEPTION 'Invalid commercial draft' USING ERRCODE = '22023'; END IF;
 basis := public._freight_source_basis(p_case, p_source);
 -- Un refus déjà inscrit le reste, quel que soit l'état actuel de l'offre.
 SELECT * INTO prior FROM public.commercial_decision_outcomes WHERE operation_id = p_id AND outcome = 'refused';
 IF prior.id IS NOT NULL THEN
  IF prior.case_id <> p_case THEN RAISE EXCEPTION 'Operation belongs to another case' USING ERRCODE = 'PT409'; END IF;
  RETURN jsonb_build_object('outcome', 'refused', 'reason_code', prior.reason_code, 'replay', true);
 END IF;
 SELECT * INTO old FROM public.quote_commercial_revisions WHERE id = p_id;
 IF old.id IS NOT NULL THEN
  IF old.case_id <> p_case THEN RAISE EXCEPTION 'Operation belongs to another case' USING ERRCODE = 'PT409'; END IF;
  -- Double envoi ou réponse perdue : même révision, rien n'est écrit, et un contenu différent est rejeté.
  saved := public.commercial_store(p_id, p_case, p_source, p_parent, p_actor, p_source_hash, p_context_hash, p_request, p_draft);
  RETURN jsonb_build_object('outcome', CASE public._freight_revision_state(p_id) WHEN 'usable' THEN 'accepted' WHEN 'refused' THEN 'refused' ELSE 'undetermined' END,
   'replay', true, 'revision', saved, 'basis_issue', COALESCE(public._freight_basis_issue(p_case, basis, false), p_app_refusal));
 END IF;
 IF NOT public._has_export_freight(p_draft #> '{source_snapshot,raw_lines}') THEN RAISE EXCEPTION 'Export freight decision expected' USING ERRCODE = '22023'; END IF;
 SELECT id INTO head FROM public.quote_commercial_revisions WHERE case_id = p_case AND source_version_id = p_source ORDER BY revision DESC LIMIT 1;
 IF EXISTS (SELECT 1 FROM public.commercial_decision_outcomes WHERE case_id = p_case AND outcome = 'refused' AND decision_ids && ids) THEN issue := 'DECISION_REFUSED';
 -- Décision déjà acceptée sous un autre envoi : erreur sans inscription, sinon un double envoi invaliderait une décision valable.
 ELSIF EXISTS (SELECT 1 FROM public.commercial_decision_outcomes WHERE decision_ids && ids) THEN RAISE EXCEPTION 'Decision already recorded' USING ERRCODE = 'PT409';
 ELSIF head IS DISTINCT FROM p_parent THEN issue := 'HEAD_CHANGED';
 ELSE
  BEGIN
   ctx := public.commercial_source_context(p_case, p_source);
   IF ctx ->> 'source_hash' IS DISTINCT FROM p_source_hash OR ctx ->> 'context_hash' IS DISTINCT FROM p_context_hash THEN issue := 'SOURCE_CHANGED'; END IF;
  EXCEPTION WHEN SQLSTATE 'PT409' OR SQLSTATE '40001' THEN issue := 'SOURCE_CHANGED';
  END;
  issue := COALESCE(issue, public._freight_basis_issue(p_case, basis, true), p_app_refusal);
  -- La base déclarée est toujours la dernière décision utilisable : ni une décision refusée ou sans issue, ni une base vide qui l'effacerait.
  IF issue IS NULL AND p_based_on IS DISTINCT FROM public._freight_last_usable(p_case, p_source) THEN issue := 'HEAD_CHANGED'; END IF;
 END IF;
 IF issue IS NOT NULL THEN
  INSERT INTO public.commercial_decision_outcomes(operation_id, case_id, source_version_id, based_on, decision_ids, outcome, stage, reason_code, freight_basis, actor)
  VALUES (p_id, p_case, p_source, p_based_on, ids, 'refused', 'save', issue, basis, p_actor);
  RETURN jsonb_build_object('outcome', 'refused', 'reason_code', issue, 'replay', false);
 END IF;
 PERFORM public._commercial_draft_assert((SELECT draft FROM public.quote_commercial_revisions WHERE id = p_based_on), ctx -> 'snapshot', p_request, p_draft, p_actor);
 saved := public.commercial_store(p_id, p_case, p_source, p_parent, p_actor, p_source_hash, p_context_hash, p_request, p_draft);
 INSERT INTO public.commercial_decision_outcomes(operation_id, case_id, source_version_id, based_on, decision_ids, outcome, stage, freight_basis, actor)
 VALUES (p_id, p_case, p_source, p_based_on, ids, 'accepted', 'save', basis, p_actor);
 RETURN jsonb_build_object('outcome', 'accepted', 'replay', false, 'revision', saved, 'basis_issue', NULL);
END; $$;

-- Crée la version d'une décision de fret export, ou inscrit son refus définitif si la base a changé.
CREATE FUNCTION public.commercial_create_version_v2(p_revision uuid, p_actor uuid, p_snapshot jsonb, p_app_refusal text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r public.quote_commercial_revisions; existing public.quotation_versions; basis jsonb; issue text; state text; ids uuid[];
BEGIN
 SELECT * INTO r FROM public.quote_commercial_revisions WHERE id = p_revision;
 PERFORM public.commercial_actor_guard(p_actor, r.case_id);
 PERFORM 1 FROM public.quote_cases WHERE id = r.case_id FOR UPDATE;
 PERFORM pg_advisory_xact_lock(hashtext('qv_select_' || r.case_id::text));
 PERFORM public.commercial_actor_guard(p_actor, r.case_id);
 IF NOT public._has_export_freight(r.draft #> '{source_snapshot,raw_lines}') THEN RAISE EXCEPTION 'Export freight decision expected' USING ERRCODE = '22023'; END IF;
 basis := public._freight_source_basis(r.case_id, r.source_version_id);
 SELECT * INTO existing FROM public.quotation_versions WHERE commercial_revision_id = r.id;
 IF existing.id IS NOT NULL THEN
  IF existing.status = 'superseded' THEN RETURN jsonb_build_object('outcome', 'withdrawn', 'version_number', existing.version_number); END IF;
  RETURN public.commercial_create_version(p_revision, p_actor, p_snapshot)
   || jsonb_build_object('outcome', 'accepted', 'basis_issue', COALESCE(public._freight_basis_issue(r.case_id, basis, false), p_app_refusal));
 END IF;
 -- Décision dépassée ou source changée : simple conflit. Rien n'est inscrit, la décision humaine reste valable.
 IF r.id IS DISTINCT FROM (SELECT id FROM public.quote_commercial_revisions WHERE case_id = r.case_id AND source_version_id = r.source_version_id ORDER BY revision DESC LIMIT 1)
 THEN RAISE EXCEPTION 'Commercial source or revision changed' USING ERRCODE = 'PT409'; END IF;
 state := public._freight_revision_state(r.id);
 IF state <> 'usable' THEN RETURN jsonb_build_object('outcome', CASE state WHEN 'refused' THEN 'refused' ELSE 'undetermined' END, 'replay', true, 'reason_code',
  (SELECT reason_code FROM public.commercial_decision_outcomes WHERE operation_id = r.id AND outcome = 'refused')); END IF;
 PERFORM public.commercial_source_context(r.case_id, r.source_version_id);
 IF COALESCE((SELECT suspended FROM public.freight_version_gate WHERE singleton FOR SHARE), true) THEN RAISE EXCEPTION 'EXPORT_FREIGHT_VERSIONS_SUSPENDED' USING ERRCODE = 'PT409'; END IF;
 issue := COALESCE(public._freight_basis_issue(r.case_id, basis, true), p_app_refusal);
 IF issue IS NOT NULL THEN
  -- Base changée : toutes les décisions contenues reposaient sur elle. Un nouveau calcul puis une nouvelle décision sont nécessaires.
  SELECT array_agg(DISTINCT (e ->> 'operation_id')::uuid) INTO ids FROM jsonb_array_elements(r.draft -> 'events') e;
  INSERT INTO public.commercial_decision_outcomes(operation_id, case_id, source_version_id, based_on, decision_ids, outcome, stage, reason_code, freight_basis, actor)
  VALUES (r.id, r.case_id, r.source_version_id, r.id, ids, 'refused', 'create', issue, basis, p_actor);
  RETURN jsonb_build_object('outcome', 'refused', 'reason_code', issue, 'replay', false);
 END IF;
 RETURN public.commercial_create_version(p_revision, p_actor, p_snapshot) || jsonb_build_object('outcome', 'accepted', 'basis_issue', NULL);
END; $$;

-- Lecture existante, complétée : état de la dernière décision, dernière décision utilisable, fraîcheur de la base. Clés ajoutées seulement.
DO $$ BEGIN
 IF md5(replace(pg_get_functiondef('public.commercial_read(uuid)'::regprocedure), chr(13), '')) <> '5bd7589d7cede9be3313170e45a58d2e' THEN RAISE EXCEPTION 'Unexpected commercial_read definition'; END IF;
END $$;
CREATE OR REPLACE FUNCTION public.commercial_read(p_case_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE sid uuid; ctx jsonb; head public.quote_commercial_revisions; usable uuid; freight jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'authenticated' OR NOT public.has_case_read_access(p_case_id) THEN RAISE EXCEPTION 'Commercial read forbidden' USING ERRCODE='42501'; END IF;
 SELECT COALESCE((snapshot->'meta'->>'commercial_source_version_id')::uuid,id) INTO sid FROM public.quotation_versions WHERE case_id=p_case_id AND is_selected;
 IF sid IS NULL THEN RETURN jsonb_build_object('available',false); END IF;
 ctx:=public.commercial_source_context(p_case_id,sid);
 SELECT * INTO head FROM public.quote_commercial_revisions WHERE case_id=p_case_id AND source_version_id=sid ORDER BY revision DESC LIMIT 1;
 IF public._has_export_freight(ctx #> '{snapshot,raw_lines}') THEN
  usable := public._freight_last_usable(p_case_id, sid);
  freight := jsonb_build_object('freight_decision', jsonb_build_object('usable_id', usable, 'head_state', CASE WHEN head.id IS NULL THEN NULL ELSE public._freight_revision_state(head.id) END,
   'usable_draft', CASE WHEN usable IS DISTINCT FROM head.id THEN (SELECT draft FROM public.quote_commercial_revisions WHERE id = usable) END,
   'basis_issue', public._freight_basis_issue(p_case_id, public._freight_source_basis(p_case_id, sid), false)));
 END IF;
 RETURN ctx||jsonb_build_object('available',true,'source_version_id',sid,'head_id',head.id,'draft',head.draft,'can_write',public.has_case_write_access(p_case_id),
 'case_status',(SELECT status FROM public.quote_cases WHERE id=p_case_id))||COALESCE(freight,'{}'::jsonb);
END; $$;

-- ───────────── 7. I1 : interblocage scénario contre version ─────────────
-- Le scénario prenait qv_insert_ puis le dossier ; toutes les versions font l'inverse. Une ligne ajoutée, aucun corps recopié.
-- Place exacte : juste avant qv_insert_, donc après la ligne du calcul de scénario. Plus tôt, un interblocage à trois reste
-- possible : le calcul de scénario tient cette ligne puis demande le dossier (essai C11).
DO $scenario_lock_order$
DECLARE target regprocedure := 'public.create_scenario_quotation_version(uuid,uuid,uuid,text,text,uuid)'::regprocedure; definition text := replace(pg_get_functiondef(target), chr(13), '');
 anchor text := E'  perform pg_advisory_xact_lock(hashtext(''qv_insert_'' || p_case_id::text));';
BEGIN
 IF md5(definition) <> 'b9d914ae1a5390f788a3ff421bdec363' OR length(definition) - length(replace(definition, anchor, '')) <> length(anchor) THEN RAISE EXCEPTION 'Unexpected scenario version definition'; END IF;
 EXECUTE replace(definition, anchor, E'  -- STRUCTURAL_PATCH_ALLOWED : dossier avant qv_insert_, même ordre que les autres créations de version.\n  perform 1 from public.quote_cases where id = p_case_id for share;\n' || anchor);
END $scenario_lock_order$;

-- Même famille, trouvée par les essais aléatoires et présente avant B1 : choisir la version DÉJÀ sélectionnée écrit deux fois sa ligne.
-- PostgreSQL revérifie alors la clé étrangère et demande le dossier, après qv_select_ ; les décisions font l'inverse. Une ligne ajoutée.
-- La définition en ligne porte un accent détérioré (relevé du 02/01/2027) : lui seul est réparé avant le contrôle, qui reste exact.
DO $selection_lock_order$
DECLARE target regprocedure := 'public.select_quotation_version(uuid,uuid)'::regprocedure; definition text := replace(replace(pg_get_functiondef(target), chr(13), ''), 'sc' || chr(65533) || 'nario', 'scénario');
 anchor text := E'  PERFORM pg_advisory_xact_lock(hashtext(''qv_select_'' || p_case_id::text));';
BEGIN
 IF md5(definition) <> '2b42f4fe913d6bb056641465ff7c6e0c' OR length(definition) - length(replace(definition, anchor, '')) <> length(anchor) THEN RAISE EXCEPTION 'Unexpected version selection definition'; END IF;
 EXECUTE replace(definition, anchor, E'  -- STRUCTURAL_PATCH_ALLOWED : dossier avant qv_select_, même ordre que les décisions et les créations de version.\n  PERFORM 1 FROM public.quote_cases WHERE id = p_case_id FOR KEY SHARE;\n' || anchor);
END $selection_lock_order$;

-- ───────────── 8. Droits ─────────────
REVOKE ALL ON FUNCTION public.freight_offer_bump(), public.client_tariff_bump(), public._freight_today(), public._has_export_freight(jsonb,jsonb), public._freight_basis_issue(uuid,jsonb,boolean),
  public._freight_revision_state(uuid), public._freight_last_usable(uuid,uuid), public._freight_source_basis(uuid,uuid), public._commercial_draft_assert(jsonb,jsonb,jsonb,jsonb,uuid),
  public._commercial_snapshot_assert(jsonb,jsonb), public.freight_version_guard(), public.freight_line_guard(), public._freight_lines_issue(jsonb,jsonb,jsonb), public._freight_reserve_issue(public.pricing_runs,jsonb), public.freight_revisions_read(uuid,text),
  public.commercial_store_v2(uuid,uuid,uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,text), public.commercial_create_version_v2(uuid,uuid,jsonb,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.freight_revisions_read(uuid,text), public.commercial_store_v2(uuid,uuid,uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,text),
  public.commercial_create_version_v2(uuid,uuid,jsonb,text) TO service_role;
COMMIT;
