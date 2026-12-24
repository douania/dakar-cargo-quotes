/**
 * M3.7 — price-service-lines (Phase T3)
 * 
 * Deterministic pricing lookup for auto-injected service lines.
 * NO LLM — pure rate card matching with progressive fallback.
 * 
 * T3: Quantity computed from service_quantity_rules + unit_conversions tables
 * DTHC-1: DTHC resolved from the canonical DP World grid (port_tariffs,
 *         DPW_TARIFS_2025_0001.pdf) before catalogue and rate cards, via the
 *         fail-closed resolver in _shared/dpw-dthc-tariff.ts
 * 
 * P0-1: Canonical service_key with whitelist
 * P0-2: Deterministic quantity via DB rules (no silent assumption)
 * P0-4: Idempotent audit via upsert (case_id, service_line_id)
 * P0-5: Ignores any rate from client, validates quantity/currency
 * P0-6: JWT client for RLS reads, service_role for pricing + audit
 * P1-A: Explicit match scoring (40–100)
 * P1-B: Date filtering on rate cards
 * P1-C: Unit normalization + mismatch detection
 * CTO-1: Currency normalization (FCFA → XOF canonical)
 * CTO-T3: COUNT depends on service_key (TRUCKING ≥40' rule)
 */

import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { partialKgQuantity, partialDestinationDdpEligible, partialAirDeliveryCardApplicable, type PartialQuoteFact } from '../_shared/partial-destination-quote.ts';
import { selectedTariffReference } from '../_shared/selected-tariff-reference.ts';
import { loadAirHandling } from '../_shared/air-handling-store.ts';
import { PACKAGE_SERVICE_DEFAULT_UNITS, readOverridesFromFacts, resolveEffectiveServiceKeys } from '../_shared/service-scope.ts';
import { handleCors } from "../_shared/cors.ts";
import { collectFeeLineCodes, isInternalFeeServiceKey } from "../_shared/internal-fees.ts";
import { isXofCurrency, selectCurrentTariff } from "../_shared/billable-amount.ts";
import { knownQuantity, multiplierFor as multiplier, unitFamily } from "../_shared/tariff-unit.ts";
import {
  type FeeLineRow,
  type FeeRuleRow,
  resolveFeeLine,
} from "../_shared/fee-rules.ts";
import { buildFeeCaseContextFromFacts } from "../_shared/fee-case-facts.ts";
import {
  deriveCargoWeightPerContainerKg,
  resolveOfficialLocalTransportRate,
} from "../_shared/local-transport-destination.ts";
import {
  DPW_DTHC_EVIDENCE_WHITELIST,
  DPW_DTHC_PROVIDERS,
  normalizeDpwDthcFamily,
  resolveDpwDthcTariff,
  type DpwDthcFamily,
  type DpwDthcTariffRow,
} from "../_shared/dpw-dthc-tariff.ts";
import {
  getCorrelationId,
  respondOk,
  respondError,
  structuredLog,
  logRuntimeEvent,
} from "../_shared/runtime.ts";
import { requireUser } from "../_shared/auth.ts";
import {
  LOCAL_TRANSPORT_DEBOURS_ACCOUNTING,
  type LocalTransportDeboursAccounting,
} from "../_shared/local-transport-debours.ts";

import { PAD_SCOPE_SERVICE_KEYS } from '../_shared/pad-scope-blocker.ts';
import { projectPartialInputRead, type QuantityPrerequisite } from '../_shared/partial-pricing-input-read.ts';
import { computeCanonicalHash } from '../_shared/canonical-hash.ts';

const FUNCTION_NAME = "price-service-lines";

// ═══ P0-1: Service key whitelist ═══
const VALID_SERVICE_KEYS = new Set([
  "DTHC", "ON_CARRIAGE", "EMPTY_RETURN", "DISCHARGE",
  "PORT_CHARGES", "TRUCKING", "CUSTOMS", "PORT_DAKAR_HANDLING",
  "CUSTOMS_DAKAR", "CUSTOMS_EXPORT", "BORDER_FEES", "AGENCY",
  "SURVEY", "CUSTOMS_BAMAKO", "TRANSIT_DOCS",
  "AIR_HANDLING", "AIR_FREIGHT",
  // P5: New service keys for EXW/origin packages
  "PICKUP_ORIGIN", "PRE_CARRIAGE", "SEA_FREIGHT",
  // P7: Export-specific service keys
  "THC_EXPORT", "DOCUMENTATION_BL", "VGM_WEIGHING",
  "STUFFING_FACTORY", "STUFFING_CFS", "EMPTY_REPO",
]);

// ═══ CTO-1: Currency normalization ═══
const CURRENCY_ALIASES: Record<string, string> = {
  FCFA: "XOF",
  CFA: "XOF",
};
const VALID_CURRENCIES = new Set(["XOF", "USD", "EUR"]);

// ═══ Lot 1 / Lot 1-B : services export susceptibles d'être placeholders ═══
// Whitelist stricte. Hissée au niveau module pour être lisible par :
//   - bloc catalogue (Lot 1-B : détecte placeholder catalogue 0 XOF "Tarif à confirmer")
//   - bloc fallback no_match (Lot 1 : produit signal TO_CONFIRM)
const EXPORT_PLACEHOLDER_SERVICE_KEYS = new Set<string>([
  "THC_EXPORT",
  "DOCUMENTATION_BL",
  "VGM_WEIGHING",
  "STUFFING_FACTORY",
  "STUFFING_CFS",
  "EMPTY_REPO",
  "PORT_CHARGES",
  "CUSTOMS_EXPORT",
  "SEA_FREIGHT",
]);

// Lot 1-B : détection d'un libellé "Tarif à confirmer" (signal placeholder catalogue)
// Normalisation diacritiques + casse + espaces. Match exact sur "tarif a confirmer"
// pour éviter tout faux positif (les vraies entrées catalogue ont une description métier).
function isTarifAConfirmer(value?: string | null): boolean {
  const normalized = (value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
  return normalized === "tarif a confirmer";
}

function normalizeCurrency(raw: string): string | null {
  const upper = (raw || "").toUpperCase().trim();
  const mapped = CURRENCY_ALIASES[upper] || upper;
  return VALID_CURRENCIES.has(mapped) ? mapped : null;
}

// ═══ P1-C: Unit normalization ═══
const UNIT_ALIASES: Record<string, string> = {
  EVP: "EVP", TEU: "EVP",
  tonne: "TON", t: "TON", ton: "TON", TON: "TON",
  déclaration: "DECL", declaration: "DECL", decl: "DECL", DECL: "DECL",
  voyage: "VOYAGE", VOYAGE: "VOYAGE",
  forfait: "FORFAIT", FORFAIT: "FORFAIT",
  kg: "KG", KG: "KG",
};

function normalizeUnit(raw: string): string {
  return UNIT_ALIASES[raw] || UNIT_ALIASES[raw.toLowerCase()] || raw.toUpperCase();
}

// ═══ Types ═══
interface ServiceLineInput {
  id: string;
  service: string;
  unit: string;
  quantity: number;
  currency: string;
}

interface PricingContext {
  imo_facts?: readonly import("../_shared/imo-pricing-facts.ts").ImoFact[];
  scope: string;
  container_type: string | null;
  container_count: number | null;
  corridor: string | null;
  origin_port: string | null;
  destination_port: string | null;
  origin_country: string | null;
  destination_country: string | null;
  containers: Array<{ type: string; quantity: number }>;
  weight_kg: number | null;
  partial_kg_facts?: PartialQuoteFact[];
  caf_value: number | null; // Phase PRICING V2: CAF value from canonical fact cargo.caf_value
  client_code: string | null; // Phase PRICING V3.2: canonical fact client.code
  destination_city: string | null; // Phase V4.1: for local_transport_rates matching
  pad_category: string | null; // PAD droit de passage category, cargo.* takes precedence over pricing.*
  pad_rate_fcfa_per_ton: number | null;
  cargo_description: string | null; // DTHC-1: canonical fact cargo.description
  dthc_family: DpwDthcFamily | null; // DTHC-2: famille choisie par l'opérateur (fait pricing.dthc_family), jamais inférée ici
  weight_per_container_kg: number | null; // TRUCKING-22T: poids marchandise par conteneur (fait cargo.weight_per_container_kg)
  // MULTI-LOT-TERMINAL-1 (GO CTO 2026-09-26, option B): set by run-pricing's per-lot override only.
  // The per-container weight is the explicit lot value or unknown (never total ÷ boxes); an unknown
  // 20' weight gives a transport to confirm; a weight-based quantity without lot weight is not priced.
  lot_weight_strict?: boolean;
  cargo_value: number | null; // H2-c: fait cargo.value (assiette « valeur marchandise » des règles d'honoraires)
  customs_regime_code: string | null; // H2-c: fait customs.regime_code
  service_package: string | null; // H2-c: fait service.package (profil d'envoi)
}

interface PricedLine {
  air_handling?: import('../_shared/air-handling.ts').AirResolution;
  id: string;
  rate: number | null;
  currency: string;
  source: string;
  confidence: number;
  explanation: string;
  quantity_used: number | null;
  unit_used: string;
  rule_id: string | null;
  conversion_used?: string;
  tariff_reference?: import("../_shared/selected-tariff-reference.ts").SelectedTariffReference;
  accounting?: LocalTransportDeboursAccounting;
}

interface QuantityRule {
  id: string;
  service_key: string;
  quantity_basis: string;
  default_unit: string;
  requires_fact_key: string | null;
  notes: string | null;
}

interface UnitConversion {
  key: string;
  factor: number;
}

interface RateCardRow {
  id: string;
  service_key: string;
  scope: string;
  currency: string;
  unit: string;
  value: number;
  source: string;
  confidence: number;
  container_type: string | null;
  corridor: string | null;
  origin_port: string | null;
  destination_port: string | null;
  origin_country: string | null;
  destination_country: string | null;
  effective_from: string | null;
  effective_to: string | null;
  min_charge: number | null;
  notes: string | null;
}

// ═══════════════════════════════════════════════════════════════
// T3: COMPUTE QUANTITY FROM DB RULES
// CTO-T3: COUNT depends on service_key
// ═══════════════════════════════════════════════════════════════

/**
 * STRUCTURAL_PATCH_ALLOWED (GO utilisateur 24/12/2026, lot 2.2 bis, T2). `quantity_unknown` : la
 * quantité du dossier est inconnue. `quantity_used` vaut alors 1 pour un forfait seulement ; tout
 * prix unitaire est refusé (`multiplier`), jamais multiplié par un 1 supposé.
 */
interface ComputedQuantity {
  quantity_used: number | null; unit_used: string; rule_id: string | null; conversion_used?: string;
  quantity_unknown?: true;
  /** Base de la règle : dit quelle unité est réellement comptée (`_shared/tariff-unit.ts`). */
  basis?: string;
}

function computeQuantity(serviceKey: string, rule: QuantityRule | undefined, ...context: [PricingContext, Map<string, number>, boolean, boolean]): ComputedQuantity {
  return { basis: rule?.quantity_basis, ...computeRuleQuantity(serviceKey, rule, ...context) };
}

function computeRuleQuantity(
  serviceKey: string,
  rule: QuantityRule | undefined,
  ctx: PricingContext,
  evpConversions: Map<string, number>,
  isAirMode: boolean,
  isLCL: boolean,
): ComputedQuantity {

  if (!rule) {
    // No rule found — one service at a fixed price; the multiplier of a unit price stays unknown.
    return { quantity_used: 1, unit_used: "FORFAIT", rule_id: null, conversion_used: "no_rule" };
  }

  const basis = rule.quantity_basis;

  // Phase S1.3: Skip container-based quantity for AIR mode
  if (isAirMode && (basis === "EVP" || basis === "COUNT")) {
    return {
      quantity_used: null,
      unit_used: rule.default_unit,
      rule_id: rule.id,
      conversion_used: "air_mode_skip_container_basis",
    };
  }

  // Lot 2.2 bis (T2) : une seule quantité de conteneurs inconnue rend le nombre total inconnu.
  if ((basis === "EVP" || basis === "COUNT") && !(isLCL && ["TRUCKING", "ON_CARRIAGE"].includes(serviceKey)) &&
    ctx.containers.some((c) => !(Number(c.quantity) > 0))) {
    return { quantity_used: 1, quantity_unknown: true, unit_used: rule.default_unit, rule_id: rule.id, conversion_used: "missing_container_quantity" };
  }

  if (basis === "EVP") {
    // Sum EVP factors for each container in cargo.containers
    if (ctx.containers.length === 0) {
      return { quantity_used: 1, quantity_unknown: true, unit_used: rule.default_unit, rule_id: rule.id, conversion_used: "missing_containers" };
    }
    let totalEvp = 0, unknownType = false;
    const details: string[] = [];
    for (const c of ctx.containers) {
      const key = normalizeContainerKey(c.type);
      const factor = evpConversions.get(key) ?? evpConversions.get(key.replace(/['\s]/g, "").toUpperCase()) ?? null;
      if (factor !== null) {
        totalEvp += factor * c.quantity;
        details.push(`${c.quantity}×${key}(${factor})`);
      } else {
        // Unknown container type — its EVP factor is unknown, never assumed to be 1.
        unknownType = true;
        details.push(`${c.quantity}×${key}(?)`);
      }
    }
    if (unknownType) {
      return { quantity_used: 1, quantity_unknown: true, unit_used: rule.default_unit, rule_id: rule.id, conversion_used: details.join("+") };
    }
    return {
      quantity_used: totalEvp,
      unit_used: rule.default_unit,
      rule_id: rule.id,
      conversion_used: details.join("+"),
    };
  }

  if (basis === "COUNT") {
    // LCL mode: TRUCKING/ON_CARRIAGE use weight-based or forfait instead of container count
    if (isLCL && (serviceKey === "TRUCKING" || serviceKey === "ON_CARRIAGE")) {
      const weightKg = ctx.weight_kg;
      if (ctx.lot_weight_strict === true && !(weightKg && weightKg > 0)) {
        return { quantity_used: null, unit_used: rule.default_unit, rule_id: rule.id, conversion_used: "lot_weight_unknown_no_pricing" };
      }
      if (weightKg && weightKg > 0) {
        const tonnes = Math.ceil(weightKg / 1000);
        return {
          quantity_used: tonnes,
          unit_used: "tonne",
          basis: "TONNE", // le groupage est compté au poids, pas en conteneurs
          rule_id: rule.id,
          conversion_used: `lcl_weight_${weightKg}kg=${tonnes}t`,
        };
      }
      return {
        quantity_used: 1,
        quantity_unknown: true,
        unit_used: "forfait",
        rule_id: rule.id,
        conversion_used: "lcl_missing_weight",
      };
    }
    if (ctx.containers.length === 0) {
      return { quantity_used: 1, quantity_unknown: true, unit_used: rule.default_unit, rule_id: rule.id, conversion_used: "missing_containers" };
    }

    // CTO-T3: TRUCKING counts containers ≥40' only
    if (serviceKey === "TRUCKING") {
      let count40plus = 0;
      let has20Only = true;
      for (const c of ctx.containers) {
        const key = normalizeContainerKey(c.type);
        const size = extractContainerSize(key);
        if (size >= 40) {
          count40plus += c.quantity;
          has20Only = false;
        }
      }
      // If only 20DV containers, 1 voyage minimum
      const qty = has20Only ? Math.max(1, ctx.containers.reduce((s, c) => s + c.quantity, 0)) : count40plus;
      return {
        quantity_used: qty,
        unit_used: rule.default_unit,
        rule_id: rule.id,
        conversion_used: has20Only ? "20DV_only_count" : `count_gte40=${count40plus}`,
      };
    }

    // Other COUNT services: sum physical containers
    const total = ctx.containers.reduce((s, c) => s + c.quantity, 0);
    return {
      quantity_used: total,
      unit_used: rule.default_unit,
      rule_id: rule.id,
      conversion_used: `count_physical=${total}`,
    };
  }

  if (basis === "TONNE") {
    const weightKg = ctx.weight_kg;
    if (ctx.lot_weight_strict === true && (!weightKg || weightKg <= 0)) {
      return { quantity_used: null, unit_used: rule.default_unit, rule_id: rule.id, conversion_used: "lot_weight_unknown_no_pricing" };
    }
    if (!weightKg || weightKg <= 0) {
      return { quantity_used: 1, quantity_unknown: true, unit_used: rule.default_unit, rule_id: rule.id, conversion_used: "missing_weight" };
    }
    const tonnes = Math.ceil(weightKg / 1000);
    return {
      quantity_used: tonnes,
      unit_used: rule.default_unit,
      rule_id: rule.id,
      conversion_used: `${weightKg}kg/${1000}=${tonnes}t`,
    };
  }

  // A1: KG basis for air freight (P0-3 CTO: null if missing, no pricing)
  if (basis === "KG") {
    // STRUCTURAL_PATCH_ALLOWED (GO local 2026-10-13): requested partial mono-air
    // destination only. Honor the rule's explicit weight fact, never infer its
    // basis from KG/AIR_HANDLING. FLAT/other modes remain unchanged.
    if (isAirMode && ctx.partial_kg_facts) {
      const retained = partialKgQuantity(rule, ctx.partial_kg_facts);
      return { quantity_used: retained.kg, unit_used: rule.default_unit, rule_id: rule.id,
        conversion_used: `partial_kg_basis:${retained.factKey ?? 'unspecified'}:${retained.reason ?? `${retained.kg}kg`}` };
    }
    const chargeableKg = ctx.weight_kg;
    if (!chargeableKg || chargeableKg <= 0) {
      return {
        quantity_used: null as any,
        unit_used: rule.default_unit,
        rule_id: rule.id,
        conversion_used: "missing_weight_no_pricing",
      };
    }
    return {
      quantity_used: chargeableKg,
      unit_used: rule.default_unit,
      rule_id: rule.id,
      conversion_used: `chargeable=${chargeableKg}kg`,
    };
  }

  // FLAT or unknown
  return { quantity_used: 1, unit_used: rule.default_unit || "FORFAIT", rule_id: rule.id, conversion_used: "flat" };
}

function normalizeContainerKey(raw: string): string {
  let ct = raw.replace(/['\s_-]/g, "").toUpperCase();
  ct = ct.replace(/^(\d{2})FT/, "$1");   // "40FTHC" -> "40HC"
  if (ct === "40") ct = "40HC";
  if (ct === "20") ct = "20DV";
  if (ct === "20GP") ct = "20DV";
  return ct;
}

function extractContainerSize(key: string): number {
  const m = key.match(/^(\d+)/);
  return m ? parseInt(m[1], 10) : 20;
}

// ═══════════════════════════════════════════════════════════════
// PRICING CONTEXT FROM FACTS
// ═══════════════════════════════════════════════════════════════

function buildPricingContext(
  factsMap: Map<string, { value_text: string | null; value_json: unknown; value_number: number | null }>
): PricingContext {
  const flowType = factsMap.get("service.flow_type")?.value_text || "";
  const servicePackage = factsMap.get("service.package")?.value_text?.trim().toUpperCase() || "";
  let scope = "import";
  if (/EXPORT/i.test(flowType)) scope = "export";
  else if (/TRANSIT/i.test(flowType)) scope = "transit";
  else if (servicePackage === "EXPORT_SENEGAL") scope = "export";

  let containerType: string | null = null;
  let containerCount: number | null = null;
  const containers: Array<{ type: string; quantity: number }> = [];

  const containersFact = factsMap.get("cargo.containers");
  let containersRaw = containersFact?.value_json;

  // V4.1.5: Defensive parse for double-encoded JSON strings
  if (typeof containersRaw === "string") {
    try {
      containersRaw = JSON.parse(containersRaw);
    } catch {
      containersRaw = null;
    }
  }

  if (containersRaw && Array.isArray(containersRaw)) {
    const raw = containersRaw as Array<{ type: string; quantity: number }>;
    for (const c of raw) {
      // Lot 2.2 bis (T2) : quantité absente ou invalide = 0 (inconnue), jamais 1.
      containers.push({ type: c.type, quantity: Number(c.quantity) > 0 ? Number(c.quantity) : 0 });
    }
    if (containers.length > 0) {
      containerType = normalizeContainerKey(containers[0].type);
      containerCount = containers.reduce((sum, c) => sum + c.quantity, 0);
    }
  }

  const destCity = factsMap.get("routing.destination_city")?.value_text?.toUpperCase() || "";
  const destCountry = factsMap.get("routing.destination_country")?.value_text?.toUpperCase() || "";
  let corridor: string | null = null;
  if (destCity.includes("BAMAKO") || destCountry.includes("MALI")) corridor = "DAKAR_BAMAKO";
  else if (destCity.includes("BANJUL") || destCountry.includes("GAMBI")) corridor = "DAKAR_BANJUL";

  const originPort = factsMap.get("routing.origin_port")?.value_text || null;
  const destPort = factsMap.get("routing.destination_port")?.value_text || null;
  const originCountry = factsMap.get("routing.origin_country")?.value_text || null;
  const destCountryVal = factsMap.get("routing.destination_country")?.value_text || null;

  // A1: Prioritize chargeable_weight_kg for air freight
  const chargeableWeight = factsMap.get("cargo.chargeable_weight_kg")?.value_number;
  const rawWeight = factsMap.get("cargo.weight_kg")?.value_number;
  const weightKg = chargeableWeight ?? rawWeight ?? null;

  // Phase PRICING V2 — CTO correction 3: CAF from canonical fact only
  const cafValue = factsMap.get("cargo.caf_value")?.value_number ?? null;

  // Phase PRICING V3.2 — CTO Fix #3: canonical fact client.code (no heuristic)
  const clientCode = factsMap.get("client.code")?.value_text ?? null;

  // Phase V4.1: Extract destination_city for transport rate matching
  const destinationCity = factsMap.get("routing.destination_city")?.value_text || null;

  const padCategory =
    factsMap.get("cargo.pad_category")?.value_text?.trim().toUpperCase() ||
    factsMap.get("pricing.pad_category")?.value_text?.trim().toUpperCase() ||
    null;
  const padRateFcfaPerTon = factsMap.get("cargo.pad_rate_fcfa_per_ton")?.value_number ?? null;

  return {
    scope,
    container_type: containerType,
    container_count: containerCount,
    corridor,
    origin_port: originPort,
    destination_port: destPort,
    origin_country: originCountry,
    destination_country: destCountryVal,
    containers,
    weight_kg: weightKg,
    caf_value: cafValue,
    client_code: clientCode,
    destination_city: destinationCity,
    pad_category: padCategory,
    pad_rate_fcfa_per_ton: padRateFcfaPerTon,
    // DTHC-1 : désignation marchandise, seule entrée qui permet de trancher la
    // famille DTHC d'un conteneur sec.
    cargo_description: factsMap.get("cargo.description")?.value_text ?? null,
    // DTHC-2 : famille fournie par l'opérateur. Absente ou invalide ⇒ null ⇒ le
    // résolveur garde son inférence fail-closed (désignation validée seulement).
    dthc_family: normalizeDpwDthcFamily(factsMap.get("pricing.dthc_family")?.value_text),
    // TRUCKING-22T : poids marchandise par boîte, tel que saisi ; la dérivation
    // (poids total ÷ boîtes) et la tare sont gérées par le résolveur partagé.
    weight_per_container_kg: factsMap.get("cargo.weight_per_container_kg")?.value_number ?? null,
    // H2-c : entrées du résolveur d'honoraires, faits canoniques uniquement.
    cargo_value: factsMap.get("cargo.value")?.value_number ?? null,
    customs_regime_code: factsMap.get("customs.regime_code")?.value_text?.trim().toUpperCase() || null,
    service_package: servicePackage || null,
  };
}

// ═══════════════════════════════════════════════════════════════
// RATE CARD MATCHING — P1-A DETERMINISTIC SCORING
// ═══════════════════════════════════════════════════════════════

function findBestRateCard(
  allCards: RateCardRow[],
  serviceKey: string,
  ctx: PricingContext,
  lineUnit: string,
  lineCurrency: string,
  isAirMode: boolean = false,
  isLCL: boolean = false,
): { card: RateCardRow; score: number; explanation: string } | null {
  const candidates = allCards.filter((c) => c.service_key === serviceKey);
  if (candidates.length === 0) return null;

  let bestCard: RateCardRow | null = null;
  let bestScore = -1;
  let bestExplanation = "";

  for (const card of candidates) {
    // Phase S1.3: Exclure rate cards container pour mode AIR
    if (isAirMode && card.container_type) continue;
    // LCL mode: exclure rate cards par conteneur
    if (isLCL && card.container_type) continue;
    let score = 40;
    const matchParts: string[] = [serviceKey];

    const cardUnit = normalizeUnit(card.unit);
    if (cardUnit !== lineUnit) continue;

    if (card.scope === ctx.scope) {
      score += 20;
      matchParts.push(ctx.scope);
    } else {
      continue;
    }

    if (ctx.container_type && card.container_type) {
      if (card.container_type === ctx.container_type) {
        score += 20;
        matchParts.push(ctx.container_type);
      } else {
        score -= 10;
      }
    }

    if (ctx.corridor && card.corridor) {
      if (card.corridor === ctx.corridor) {
        score += 20;
        matchParts.push(card.corridor);
      } else {
        score -= 5;
      }
    }

    const cardCurrency = normalizeCurrency(card.currency) || card.currency;
    if (cardCurrency === lineCurrency) {
      score += 5;
    }

    score += Math.round(card.confidence * 5);

    if (score > bestScore) {
      bestScore = score;
      bestCard = card;
      bestExplanation = `match: ${matchParts.join("+")}, score=${score}, rate_card=${card.id.slice(0, 8)}`;
    }
  }

  if (!bestCard || bestScore < 40) return null;
  return { card: bestCard, score: bestScore, explanation: bestExplanation };
}

// ═══════════════════════════════════════════════════════════════
// Phase V4.1: LOCAL TRANSPORT RATES RESOLVER
// CTO Correction A: No fallback to first candidate if container unmatched → return null
// CTO Correction B: Skip entirely in AIR mode → return null
// ═══════════════════════════════════════════════════════════════

interface LocalTransportRate {
  origin: string;
  destination: string;
  container_type: string;
  rate_amount: number;
  rate_currency: string | null;
  is_active: boolean;
  validity_start: string | null;
  validity_end: string | null;
  provider: string | null;
  cargo_category: string | null;
  // Lot 2A : scoping client. NULL = générique (utilisable pour tous, sous réserve d'evidence_level).
  // Non-NULL = client-spécifique (utilisable UNIQUEMENT si pricingCtx.client_code matche exactement).
  // Champ optionnel défensif : si la colonne n'existe pas encore en base, undefined → traité comme NULL.
  client_code?: string | null;
  // Lot 2A : evidence_level (to_confirm = barème non validé → ne doit pas servir comme tarif).
  evidence_level?: string | null;
}

function findLocalTransportRate(
  preloadedRates: LocalTransportRate[],
  serviceKey: string,
  pricingCtx: PricingContext,
  isAirMode: boolean,
  isLCL: boolean = false,
  onUnresolved?: (message: string) => void,
): { rate: number; currency: string; source: string; confidence: number; explanation: string } | null {
  // Only TRUCKING and ON_CARRIAGE use local transport rates
  if (serviceKey !== "TRUCKING" && serviceKey !== "ON_CARRIAGE") return null;

  // CTO Correction B: Transport routier conteneurisé n'existe pas en AIR
  if (isAirMode) return null;

  // CTO Correction A: pas de conteneur, ou LCL → aucun tarif conteneur applicable.
  if (isLCL) return null;
  if (!pricingCtx.destination_city) return null;
  if (!pricingCtx.container_type) return null;

  // ═══ Lot P0-D-3 : résolution partagée, exacte et fail-closed ═══
  // Remplace le mapping ville→zone par sous-chaîne, le match partiel de
  // destination et le premier-match conteneur. Le helper commun (également
  // utilisé par quotation-engine) exige EXACTEMENT un candidat après
  // destination canonique + conteneur exact + scope client + fenêtre de
  // validité + whitelist de provenance ('official' / 'validated_internal',
  // donc une ligne 'to_confirm' reste non servie). Zéro ou plusieurs
  // candidats → null, ce qui déclenche le fallback TO_CONFIRM en aval (Lot 2C).
  //
  // Gardes anti-fuite client du Lot 2A conservées à l'identique et portées par
  // le helper : sans client_code de contexte, aucune ligne client-spécifique
  // n'est atteignable ; avec un client_code, l'exact prime sur le générique.
  // Champ optionnel défensif : r.client_code peut être undefined si la colonne
  // n'existe pas encore en base → traité comme null.
  const ctxClientCode = (pricingCtx as { client_code?: string | null }).client_code ?? null;
  const today = new Date().toISOString().split("T")[0];

  // TRUCKING-22T : poids marchandise par boîte — fait explicite, sinon poids
  // total ÷ nombre de boîtes si un seul type canonique, sinon null (le chemin
  // aérien, où weight_kg peut porter le poids taxable, est exclu plus haut).
  // Le résolveur ajoute la tare de référence : un 20' au-delà de 22 t est servi
  // au tarif 40' ; poids inconnu ⇒ tarif 20' avec mention.
  const cargoWeightPerContainerKg = pricingCtx.lot_weight_strict === true
    ? deriveCargoWeightPerContainerKg({ explicitPerContainerKg: pricingCtx.weight_per_container_kg })
    : deriveCargoWeightPerContainerKg({
      explicitPerContainerKg: pricingCtx.weight_per_container_kg,
      totalCargoWeightKg: pricingCtx.weight_kg,
      containers: pricingCtx.containers,
    });

  const resolution = resolveOfficialLocalTransportRate(preloadedRates, {
    destination: pricingCtx.destination_city,
    containerType: pricingCtx.container_type,
    clientCode: ctxClientCode,
    asOfDate: today,
    cargoWeightPerContainerKg,
    unknownWeightToConfirm: pricingCtx.lot_weight_strict === true,
  });

  if (resolution.status !== "RESOLVED") {
    onUnresolved?.(resolution.message);
    console.log(
      `[P0-D-3] local_transport not served (no exact validated tariff): dest=${JSON.stringify(pricingCtx.destination_city)}, container=${JSON.stringify(pricingCtx.container_type)}, ctx_client=${JSON.stringify(ctxClientCode)}, reason=${resolution.reason}, matches=${resolution.matchCount}`,
    );
    return null;
  }

  const bestRate = resolution.rate;
  console.log(`[LOT2A] local_transport_rate matched: client_code=${JSON.stringify(bestRate.client_code ?? null)}, dest=${bestRate.destination}, ctx_client=${JSON.stringify(ctxClientCode)}`);

  return {
    rate: resolution.amount,
    // T3 : devise du barème telle quelle ; renseignée mais vide, elle est réservée, jamais lue XOF.
    currency: bestRate.rate_currency ?? resolution.currency,
    source: `local_transport_rate`,
    confidence: 0.90,
    explanation: `local_transport: dest=${bestRate.destination}, container=${bestRate.container_type}, provider=${bestRate.provider || "unknown"}, client_code=${bestRate.client_code ?? "generic"}, rate=${resolution.amount}, weight_rule=${resolution.weight.rule}${resolution.weight.note ? ` — ${resolution.weight.note}` : ""}`,
  };
}

/**
 * Lot 2.2 bis (T2) : le barème est un prix par voyage. Tous les conteneurs du dossier sont chiffrés,
 * comme dans quotation-engine : un seul conteneur sans barème, une seule quantité inconnue ou deux
 * devises, et le transport entier reste à confirmer.
 */
function priceAllLocalTransport(
  preloadedRates: LocalTransportRate[], serviceKey: string, pricingCtx: PricingContext,
  isAirMode: boolean, isLCL: boolean, onUnresolved?: (message: string) => void,
): (NonNullable<ReturnType<typeof findLocalTransportRate>> & { voyages: number }) | null {
  const entries = pricingCtx.containers.length > 0 ? pricingCtx.containers
    : pricingCtx.container_type && Number(pricingCtx.container_count) > 0
      ? [{ type: pricingCtx.container_type, quantity: Number(pricingCtx.container_count) }] : [];
  if (entries.length === 0) { onUnresolved?.("Nombre de conteneurs inconnu"); return null; }
  let total = 0, voyages = 0, first: ReturnType<typeof findLocalTransportRate> = null;
  const details: string[] = [];
  for (const entry of entries) {
    const quantity = Number(entry.quantity);
    if (!Number.isInteger(quantity) || quantity <= 0) { onUnresolved?.(`Quantité inconnue pour ${entry.type}`); return null; }
    const found = findLocalTransportRate(preloadedRates, serviceKey, { ...pricingCtx, container_type: entry.type }, isAirMode, isLCL, onUnresolved);
    if (!found) return null;
    // Deux devises non reconnues mais différentes ne s'additionnent pas.
    if (first && (normalizeCurrency(first.currency) ?? first.currency) !== (normalizeCurrency(found.currency) ?? found.currency)) { onUnresolved?.("Barèmes de transport dans plusieurs devises"); return null; }
    first ??= found; total += found.rate * quantity; voyages += quantity;
    details.push(`${quantity}×${found.rate} (${found.explanation})`);
  }
  return { ...first!, rate: total, voyages, explanation: voyages === 1 ? first!.explanation : `${details.join(" + ")}, voyages=${voyages}` };
}

// ═══════════════════════════════════════════════════════════════
// DTHC-1 : `findPortTariffFallback` a été retiré. Il servait `data[0]` d'un
// `ilike("category","%THC%")` sans distinguer import plein, transbordement ni
// conteneur vide. La sélection vit désormais dans `_shared/dpw-dthc-tariff.ts`.
// ═══════════════════════════════════════════════════════════════

async function findPadExportPortChargesFallback(
  serviceClient: SupabaseClient,
  serviceKey: string,
  ctx: PricingContext,
): Promise<{
  rate: number;
  currency: string;
  source: string;
  confidence: number;
  explanation: string;
  quantity_used: number;
  unit_used: string;
  conversion_used: string;
} | null> {
  if (serviceKey !== "PORT_CHARGES") return null;
  if (ctx.scope !== "export") return null;

  const isContainerized =
    (Array.isArray(ctx.containers) && ctx.containers.length > 0) ||
    !!ctx.container_type ||
    (ctx.container_count != null && ctx.container_count > 0);
  if (!isContainerized) return null;

  const padCategory = ctx.pad_category?.trim().toUpperCase();
  if (!padCategory) return null;

  const existingPadRate = Number(ctx.pad_rate_fcfa_per_ton);
  if (Number.isFinite(existingPadRate) && existingPadRate > 0) return null;

  const weightKg = ctx.weight_kg;
  if (!weightKg || weightKg <= 0) return null;

  const today = new Date().toISOString().split("T")[0];
  const { data, error } = await serviceClient
    .from("port_tariffs")
    .select("id, amount, unit, provider, category, operation_type, cargo_type, classification, effective_date, expiry_date, source_document, evidence_level")
    .eq("provider", "PAD")
    .eq("category", "DROIT_PASSAGE")
    .eq("operation_type", "EXPORT")
    .eq("cargo_type", "CONTENEUR")
    .eq("classification", padCategory)
    .eq("is_active", true)
    .in("evidence_level", ["official", "validated_internal"])
    .lte("effective_date", today)
    .order("effective_date", { ascending: false });

  // Lot 2.2 bis (T8) : ni tarif expiré ou futur, ni choix arbitraire entre deux tarifs de même date.
  const row = error ? null : selectCurrentTariff(data || [], today).tariff;
  // T2 : seul un tarif exprimé à la tonne peut multiplier le tonnage.
  if (!row || unitFamily(row.unit) !== "TON") return null;
  const unitPrice = Number(row.amount);
  if (!Number.isFinite(unitPrice) || unitPrice < 0) return null;

  const tonnes = Math.ceil(weightKg / 1000);
  const rate = Math.round(unitPrice * tonnes);
  const currency = "XOF";
  const evidenceLevel = String(row.evidence_level || "").toLowerCase();

  return {
    rate,
    currency,
    source: `port_tariffs:${row.provider}:${row.id.slice(0, 8)}`,
    confidence: evidenceLevel === "official" ? 0.95 : 0.90,
    explanation: `PAD DROIT_PASSAGE EXPORT CONTENEUR ${row.classification}, ${unitPrice} FCFA/t x ${tonnes} t`,
    quantity_used: tonnes,
    unit_used: "tonne",
    conversion_used: `${weightKg}kg/1000=${tonnes}t`,
  };
}

// Phase V3.3: PERCENTAGE resolver helper (CTO correction)
// Re-executes downstream cascade WITHOUT client_override to find fallback price.
// Returns raw rate (no modifiers, no min_price) or null.
// ═══════════════════════════════════════════════════════════════

/**
 * Lot 2.2 bis (T2) : la valeur d'une grille est un prix par unité, sauf au forfait. Le montant de la
 * ligne est donc multiplié par la quantité connue ; quantité inconnue ⇒ aucun montant.
 */
function rateCardAmount(card: RateCardRow, computed: ComputedQuantity): number | null {
  if (normalizeUnit(card.unit) === "FORFAIT") return card.value;
  const quantity = multiplier(computed, card.unit);
  return quantity === null ? null : Math.round(card.value * quantity);
}

async function resolveWithoutClientOverride(
  serviceKey: string,
  computed: ComputedQuantity & { quantity_used: number },
  pricingCtx: PricingContext,
  isAirMode: boolean,
  currency: string,
  customsTiers: Array<{
    id: string; mode: string; basis: string;
    min_value: number; max_value: number | null;
    min_weight_kg?: number | null; max_weight_kg?: number | null;
    price: number | null; percent: number | null;
    min_price: number | null; max_price: number | null;
    currency: string;
  }>,
  catalogue: Map<string, any>,
  allCards: RateCardRow[],
  // DTHC-1 : `serviceClient` retiré — la seule étape qui interrogeait la base
  // (`findPortTariffFallback`) a disparu au profit du résolveur pur.
  preloadedTransportRates: LocalTransportRate[] = [],
  // Lot P0-D-3 : isLCL était consommé plus bas sans être reçu (identifiant hors
  // portée, la variable est locale au handler). Passage explicite, sans autre
  // changement de signature.
  isLCL: boolean = false,
  preloadedDthcTariffs: DpwDthcTariffRow[] = [],
): Promise<{
  rate: number; currency: string; source: string; confidence: number; explanation: string;
  quantity_used: number; unit_used: string; rule_id: string | null; conversion_used?: string;
} | null> {

  const transportMode = isAirMode ? "AIR" : "SEA";
  const lineUnit = normalizeUnit(computed.unit_used);

  // 1. Customs tier CAF
  if (serviceKey.startsWith("CUSTOMS_")) {
    const caf = pricingCtx.caf_value;
    if (caf && caf > 0) {
      const tier = customsTiers.find(t =>
        t.mode === transportMode && t.basis === "CAF" &&
        caf >= t.min_value && (t.max_value == null || caf < t.max_value)
      );
      if (tier) {
        const rate = tier.percent != null ? caf * tier.percent / 100 : (tier.price ?? 0);
        return {
          rate, currency: tier.currency ?? currency, source: "customs_tier", confidence: 0.90,
          explanation: `fallback customs_tier: CAF=${caf}, percent=${tier.percent}`,
          quantity_used: computed.quantity_used, unit_used: computed.unit_used,
          rule_id: computed.rule_id, conversion_used: computed.conversion_used,
        };
      }
    }

    // 2. Customs weight tier
    const weight = pricingCtx.weight_kg;
    if (weight && weight > 0) {
      const wTier = customsTiers.find(t =>
        t.mode === transportMode && t.basis === "WEIGHT" &&
        weight >= (t.min_weight_kg ?? 0) && (t.max_weight_kg == null || weight < t.max_weight_kg)
      );
      if (wTier) {
        return {
          rate: wTier.price ?? 0, currency: wTier.currency ?? currency, source: "customs_weight_tier", confidence: 0.85,
          explanation: `fallback customs_weight_tier: weight=${weight}`,
          quantity_used: computed.quantity_used, unit_used: computed.unit_used,
          rule_id: computed.rule_id, conversion_used: computed.conversion_used,
        };
      }
    }
  }

  // 2.5 Lot P0-D-3 : transport conteneurisé — barème local exact prioritaire.
  // Même règle que la cascade principale : pour TRUCKING / ON_CARRIAGE en SEA
  // conteneurisé, ni le catalogue ni une rate card générique ne peut remplacer
  // un barème local non résolu. Zéro / ambigu / inconnu ⇒ null immédiat.
  const isContainerisedTransportService =
    (serviceKey === "TRUCKING" || serviceKey === "ON_CARRIAGE") && !isAirMode && !isLCL;

  if (isContainerisedTransportService) {
    const transportFb = priceAllLocalTransport(preloadedTransportRates, serviceKey, pricingCtx, isAirMode, isLCL);
    if (!transportFb) return null;
    return {
      rate: transportFb.rate, currency: transportFb.currency, source: transportFb.source, confidence: transportFb.confidence,
      explanation: `fallback ${transportFb.explanation}`,
      quantity_used: computed.quantity_used, unit_used: computed.unit_used,
      rule_id: computed.rule_id, conversion_used: computed.conversion_used,
    };
  }

  // 2.6 DTHC-1 : même règle que la cascade principale — la grille DP World
  // canonique prime sur le catalogue et les rate cards. Non résolu ⇒ null.
  if (serviceKey === "DTHC") {
    const dthc = resolveDpwDthcTariff(preloadedDthcTariffs, {
      scope: pricingCtx.scope,
      containers: pricingCtx.containers,
      cargoDescription: pricingCtx.cargo_description,
      family: pricingCtx.dthc_family,
      asOfDate: new Date().toISOString().split("T")[0],
    });
    if (dthc.status !== "RESOLVED") return null;
    return {
      rate: dthc.amount,
      currency: "XOF",
      source: `port_tariffs:DPW:${String(dthc.tariff.id ?? "").slice(0, 8)}`,
      confidence: 0.95,
      explanation: `fallback DTHC DP World ${dthc.family}: ${dthc.baseUnitAmount}/EVP x ${dthc.evpQuantity} EVP = ${dthc.amount}`,
      quantity_used: dthc.evpQuantity,
      unit_used: "EVP",
      rule_id: computed.rule_id,
      conversion_used: computed.conversion_used,
    };
  }

  // 3. Catalogue SODATRA
  const catEntry = catalogue.get(serviceKey);
  const catMode = isAirMode ? "AIR" : "SEA";
  const scopeOk = !catEntry?.mode_scope || catEntry.mode_scope === catMode;
  const priceOk = catEntry?.pricing_mode === "UNIT_RATE" ? catEntry.base_price > 0 : true;
  const catQuantity = multiplier(computed, catEntry?.unit_type);

  if (catEntry && scopeOk && priceOk) {
    // Lot 2.2 bis (T2) : prix unitaire sans quantité connue ⇒ aucune base, jamais un ×1 supposé.
    if (catEntry.pricing_mode === "UNIT_RATE" && catQuantity === null) return null;
    const rate = catEntry.pricing_mode === "UNIT_RATE"
      ? catEntry.base_price * catQuantity!
      : catEntry.base_price;
    return {
      rate, currency: catEntry.currency ?? currency, source: "catalogue_sodatra", confidence: 0.95,
      explanation: `fallback catalogue: ${serviceKey}, base=${catEntry.base_price}`,
      quantity_used: computed.quantity_used, unit_used: computed.unit_used,
      rule_id: computed.rule_id, conversion_used: computed.conversion_used,
    };
  }

  // 4. Rate card
  const match = findBestRateCard(allCards, serviceKey, pricingCtx, lineUnit, currency, isAirMode, isLCL);
  const cardAmount = match ? rateCardAmount(match.card, computed) : null;
  if (match && cardAmount !== null) {
    return {
      rate: cardAmount, currency: match.card.currency ?? currency, source: match.card.source, confidence: match.score / 100,
      explanation: `fallback rate_card: ${match.explanation}`,
      quantity_used: computed.quantity_used, unit_used: computed.unit_used,
      rule_id: computed.rule_id, conversion_used: computed.conversion_used,
    };
  }

  // 5. DTHC-1 : l'étape « port tariff » a été retirée. Le seul service qu'elle
  // servait était `DTHC`, désormais tranché en 2.6 par la grille canonique.
  return null;
}

// ═══════════════════════════════════════════════════════════════
// MAIN HANDLER
// ═══════════════════════════════════════════════════════════════

Deno.serve(async (req) => {
  const corsResp = handleCors(req);
  if (corsResp) return corsResp;

  const correlationId = getCorrelationId(req);
  const t0 = Date.now();
  let readOnly = false;
  const diagnosticDay = new Date().toISOString().slice(0,10);

  try {
    // ═══ Phase S0: Unified auth guard ═══
    const auth = await requireUser(req);
    if (auth instanceof Response) return auth;
    const { user } = auth;

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const jwtClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: `Bearer ${auth.token}` } },
    });

    const serviceClient = createClient(supabaseUrl, supabaseServiceKey);

    // ═══ Parse & validate input ═══
    const body = await req.json();
    readOnly = body.action === 'read_input_diagnostic';
    if (readOnly && Object.keys(body).some(k => !['action', 'case_id'].includes(k))) return respondError({ code: 'VALIDATION_FAILED', message: 'Read-only diagnostic accepts only case_id', correlationId });
    const input = body as {
      case_id: string;
      service_lines: ServiceLineInput[];
      active_modifiers?: string[];
      pricing_context_override?: Partial<PricingContext>;
      provisional_destination_quote?: boolean;
    };
    const { case_id, active_modifiers, pricing_context_override } = input;
    let { service_lines, provisional_destination_quote } = input;
    const activeModifierCodes = new Set(active_modifiers || []);

    if (!case_id || (!readOnly && (!Array.isArray(service_lines) || service_lines.length === 0))) {
      return respondError({
        code: "VALIDATION_FAILED",
        message: "case_id and non-empty service_lines required",
        correlationId,
      });
    }

    // ═══ Ownership check via JWT client (RLS) ═══
    const { data: caseData, error: caseError } = await jwtClient
      .from("quote_cases")
      .select("id, status, request_type")
      .eq("id", case_id)
      .single();

    if (caseError || !caseData) {
      return respondError({
        code: "FORBIDDEN_OWNER",
        message: "Case not found or access denied",
        correlationId,
      });
    }

    // Phase S1.3: Derive transport mode from quote_case
    const requestType = caseData?.request_type || "";
    const isAirMode = /AIR/i.test(requestType);
    const isLCL = /LCL/i.test(requestType);

    // ═══ Load facts for pricing context (JWT client, RLS) ═══
    const factsRead = readOnly
      ? await jwtClient.from('quote_facts').select('id, fact_key, value_text, value_json, value_number, source_type, is_validated', {count:'exact'}).eq('case_id',case_id).eq('is_current',true)
      : await jwtClient.from('quote_facts').select('fact_key, value_text, value_json, value_number, source_type, is_validated').eq('case_id',case_id).eq('is_current',true);
    const { data: facts, error: factsError, count: factsCount } = factsRead;

    const factsMap = new Map(
      (facts || []).map((f: { fact_key: string; value_text: string | null; value_json: unknown; value_number: number | null }) => [f.fact_key, f])
    );

    // P5: Build pricing context, then merge optional override (for multi-lot)
    let pricingCtx = buildPricingContext(factsMap);
    if (pricing_context_override) {
      pricingCtx = { ...pricingCtx, ...pricing_context_override };
    }
    // This internal switch is never trusted from pricing_context_override.
    delete pricingCtx.partial_kg_facts;
    let partialDestination = false;
    const readScope = async () => {
      const lots = jwtClient.from('quote_request_lines').select('id', { count: 'exact', head: true }).eq('case_id', case_id);
      if (!readOnly) return await Promise.all([
        jwtClient.from('case_timeline_events').select('actor_type, event_data').eq('case_id', case_id)
          .eq('event_type', 'service_scope_v1').order('created_at', { ascending: false }).limit(1).maybeSingle(), lots,
      ]);
      const [heads, lotRead] = await Promise.all([
        jwtClient.from('case_timeline_events').select('id, created_at, actor_type, event_data').eq('case_id',case_id)
          .eq('event_type','service_scope_v1').order('created_at',{ascending:false}).limit(2), lots,
      ]);
      const tied = heads.data && heads.data.length>1 && heads.data[0].created_at===heads.data[1].created_at;
      return [{...heads,data:heads.data?.[0]??null,error:heads.error || (tied ? {message:'Ambiguous scope head'} : null)},lotRead] as const;
    };
    let initialScope: unknown = null;
    let initialLotCount: number | null = null;
    let diagnosticEligibility: Parameters<typeof partialDestinationDdpEligible>[0] | null = null;
    if (readOnly) provisional_destination_quote = true;
    if (provisional_destination_quote === true) {
      if (factsError) throw new Error('Partial destination facts verification failed');
      if (readOnly && (!Array.isArray(facts) || factsCount !== facts.length)) return respondError({code:'UPSTREAM_DB_ERROR',message:'Diagnostic facts unavailable',correlationId});
      const [scopeRead, lotRead] = await readScope();
      if (scopeRead.error || lotRead.error) throw new Error('Partial destination scope verification failed');
      const packageKey = factsMap.get('service.package')?.value_text?.trim().toUpperCase() ?? '';
      partialDestination = pricing_context_override?.lot_weight_strict !== true && partialDestinationDdpEligible({
        allowProvisional: true, packageKey, requestType: String(requestType).toUpperCase(), lotCount: lotRead.count,
        scopeEvent: scopeRead.data, serviceKeys: resolveEffectiveServiceKeys(packageKey, readOverridesFromFacts(facts || [])),
      });
      if (readOnly) {
        if (!partialDestination) return respondError({ code: 'VALIDATION_FAILED', message: 'Outside existing partial destination contract', correlationId });
        initialScope = scopeRead.data; initialLotCount = lotRead.count;
        diagnosticEligibility = { allowProvisional: true, packageKey, requestType: String(requestType).toUpperCase(),
          lotCount: lotRead.count, scopeEvent: scopeRead.data, serviceKeys: resolveEffectiveServiceKeys(packageKey, readOverridesFromFacts(facts || [])) };
        // Same canonical package services/default units/XOF as provisional run-pricing.
        // No browser-supplied source, rule, quantity, modifiers or pricing context.
        service_lines = diagnosticEligibility.serviceKeys.filter(service => !PAD_SCOPE_SERVICE_KEYS.has(String(service).trim().toUpperCase())).map(service => ({id: service, service,
          unit: PACKAGE_SERVICE_DEFAULT_UNITS[service] || 'forfait', quantity: 1, currency: 'XOF'}));
      }
      if (!partialDestination) throw new Error('Partial destination service mode outside authorized scope');
    }
    if (partialDestination) pricingCtx.partial_kg_facts = facts || [];
    // Lot 1.2: preuve de réception clientCode dans le contexte effectif (post-merge override)
    if (!readOnly) console.log(`[LOT1.2][price-service-lines] effective pricingCtx.client_code=${JSON.stringify((pricingCtx as { client_code?: string | null }).client_code ?? null)}`);

    // ═══ H2-c : contexte du résolveur d'honoraires, dérivé des faits ═══
    // Le fait « marchandise dangereuse » n'existe pas encore (DG-1) : inconnu.
    // H2-d2 : contexte d'honoraires dérivé par le module partagé, celui-là même
    // qu'utilise `simulate-fee-lines` — une simulation ne peut annoncer un
    // montant que ce chiffrage ne produirait pas. Le contexte de chiffrage déjà
    // calculé (faits + `pricing_context_override` du lot en multi-lot) est
    // transmis en override, donc le comportement est inchangé.
    const feeCtx = buildFeeCaseContextFromFacts({
      factsMap,
      requestType,
      asOfDate: new Date().toISOString().slice(0, 10),
      override: {
        scope: pricingCtx.scope,
        service_package: pricingCtx.service_package,
        containers: pricingCtx.containers,
        weight_kg: pricingCtx.weight_kg,
        caf_value: pricingCtx.caf_value,
        cargo_value: pricingCtx.cargo_value,
        client_code: pricingCtx.client_code,
        customs_regime_code: pricingCtx.customs_regime_code,
        imo_facts: pricingCtx.imo_facts,
      },
    });

    // ═══ T3: Load service_quantity_rules + unit_conversions ═══
    const loadLookupInputs = () => Promise.all([
      serviceClient.from("service_quantity_rules").select("*", readOnly ? {count:"exact"} : undefined),
      serviceClient.from("unit_conversions").select("key, factor", readOnly ? {count:"exact"} : undefined).eq("conversion_type", "CONTAINER_TO_EVP"),
      // [LOT3-A] Provenance filter: only consume rate cards with status='active'.
      // Lines with status='to_confirm' (35 as of LOT3-A preflight) must not be served.
      serviceClient
        .from("pricing_rate_cards")
        .select("*", readOnly ? {count:"exact"} : undefined)
        .eq("status", "active")
        .or("effective_from.is.null,effective_from.lte." + new Date().toISOString().split("T")[0])
        .or("effective_to.is.null,effective_to.gte." + new Date().toISOString().split("T")[0]),
      serviceClient.from("pricing_service_catalogue").select("*", readOnly ? {count:"exact"} : undefined).eq("active", true),
      serviceClient.from("pricing_modifiers").select("*", readOnly ? {count:"exact"} : undefined).eq("active", true),
      // Phase PRICING V2: Load customs duty tiers
      serviceClient.from("pricing_customs_tiers").select("*", readOnly ? {count:"exact"} : undefined).eq("active", true),
      // Phase PRICING V3.2: Load client overrides
      serviceClient.from("pricing_client_overrides").select("*", readOnly ? {count:"exact"} : undefined).eq("active", true),
      // Phase V4.1: Preload local transport rates (avoid N+1 queries)
      serviceClient.from("local_transport_rates").select("*", readOnly ? {count:"exact"} : undefined).eq("is_active", true).in("evidence_level", ["official", "validated_internal"]),
      // DTHC-1 : grille DP World. Requête large et non ordonnée (ni `.limit()`,
      // ni `.order()`, ni `ilike`) — la sélection appartient au résolveur pur.
      serviceClient
        .from("port_tariffs")
        .select("*", readOnly ? {count:"exact"} : undefined)
        .in("provider", [...DPW_DTHC_PROVIDERS])
        .eq("is_active", true)
        .in("evidence_level", [...DPW_DTHC_EVIDENCE_WHITELIST]),
      // H2-c : lignes et règles d'honoraires paramétrables (source unique des
      // honoraires internes). Sélection large ; la validité, le scope client et
      // l'unicité appartiennent au résolveur pur.
      serviceClient.from("fee_lines").select("*", readOnly ? {count:"exact"} : undefined).eq("is_active", true),
      serviceClient.from("fee_rules").select("*", readOnly ? {count:"exact"} : undefined).eq("is_active", true),
    ]);

    const lookupInputs = await loadLookupInputs();
    const [rulesResult, conversionsResult, rateCardsResult, catalogueResult, modifiersResult, customsTiersResult, clientOverridesResult, transportRatesResult, dthcTariffsResult, feeLinesResult, feeRulesResult] = lookupInputs;
    if (readOnly && lookupInputs.some(result => result.error || !Array.isArray(result.data) || result.count !== result.data.length)) return respondError({ code: 'UPSTREAM_DB_ERROR', message: 'Diagnostic lookup unavailable', correlationId });
    // STRUCTURAL_PATCH_ALLOWED (GO utilisateur 24/12/2026, lot 2.2 bis, T5) : une table tarifaire
    // illisible n'est pas une table vide. Un tarif manquant ferait servir une source moins
    // prioritaire ou un faux « aucun tarif » : l'appel échoue et l'appelant réserve les services.
    // Exception inchangée : la grille DTHC, dont l'absence donne déjà TO_CONFIRM.
    if (lookupInputs.some(result => result.error && result !== dthcTariffsResult && result !== rulesResult && result !== rateCardsResult) || (rulesResult.error && !partialDestination)) {
      if (!readOnly) structuredLog({ level: "error", service: FUNCTION_NAME, op: "load_pricing_lookups", correlationId, errorCode: "UPSTREAM_DB_ERROR" });
      return respondError({ code: 'UPSTREAM_DB_ERROR', message: 'Failed to load pricing tables', correlationId });
    }
    const feeLines = (feeLinesResult.data || []) as FeeLineRow[];
    if (partialDestination && rulesResult.error) return respondError({ code: 'UPSTREAM_DB_ERROR', message: 'Partial destination tariff quantity rules unavailable', correlationId });
    const feeRules = (feeRulesResult.data || []) as FeeRuleRow[];
    // H2-c2 : les codes des lignes d'honoraires actives sont des clés de service valides.
    const feeLineCodes = collectFeeLineCodes(feeLines);

    // Phase PRICING V2: Customs tiers array
    const customsTiers = (customsTiersResult.data || []) as Array<{
      id: string; mode: string; basis: string;
      min_value: number; max_value: number | null;
      min_weight_kg?: number | null; max_weight_kg?: number | null;
      price: number | null; percent: number | null;
      min_price: number | null; max_price: number | null;
      currency: string;
    }>;

    // Phase PRICING V3.2: Client overrides index (CTO Fix #1: unique index guarantees 1 active per key)
    const clientOverrides = (clientOverridesResult.data || []) as Array<{
      id: string; client_code: string; service_code: string;
      pricing_mode: string; base_price: number; min_price: number;
      currency: string; mode_scope: string | null;
      valid_from: string | null; valid_to: string | null;
      description: string | null;
    }>;
    // CTO Fix: index by client_code::service_code::mode_scope for scoped vs generic lookup
    const clientOverrideMap = new Map(
      clientOverrides.map((o) => [`${o.client_code}::${o.service_code}::${o.mode_scope ?? '*'}`, o])
    );

    // Phase PRICING V1: Build catalogue and modifiers maps
    const catalogue = new Map(
      (catalogueResult.data || []).map((c: any) => [c.service_code, c])
    );
    const allModifiers = (modifiersResult.data || []) as Array<{
      modifier_code: string; label: string; type: string; value: number; applies_to: string[] | null;
    }>;

    const quantityRules = new Map(
      (rulesResult.data || []).map((r: QuantityRule) => [r.service_key, r])
    );
    const evpConversions = new Map(
      (conversionsResult.data || []).map((c: UnitConversion) => [c.key, c.factor])
    );
    const allCards: RateCardRow[] = rateCardsResult.data || [];
    // Phase V4.1: Preloaded transport rates for in-memory matching
    const preloadedTransportRates = (transportRatesResult.data || []) as LocalTransportRate[];
    // DTHC-1 : une erreur de chargement laisse la grille vide, donc TO_CONFIRM
    // plutôt qu'un montant. Tracée pour ne pas être muette.
    if (dthcTariffsResult.error) {
      if (!readOnly) structuredLog({
        level: "error", service: FUNCTION_NAME, op: "load_dthc_tariffs",
        correlationId, errorCode: "UPSTREAM_DB_ERROR",
      });
    }
    const preloadedDthcTariffs = (dthcTariffsResult.data || []) as DpwDthcTariffRow[];

    if (rateCardsResult.error) {
      if (!readOnly) structuredLog({ level: "error", service: FUNCTION_NAME, op: "load_rate_cards", correlationId, errorCode: "UPSTREAM_DB_ERROR" });
      return respondError({ code: "UPSTREAM_DB_ERROR", message: "Failed to load rate cards", correlationId });
    }

    if (!readOnly) structuredLog({
      level: "info",
      service: FUNCTION_NAME,
      op: "pricing_context",
      correlationId,
      userId: user.id,
      meta: {
        case_id,
        scope: pricingCtx.scope,
        corridor: pricingCtx.corridor,
        container_type: pricingCtx.container_type,
        containers: pricingCtx.containers,
        lines_count: service_lines.length,
        rules_loaded: quantityRules.size,
        evp_conversions_loaded: evpConversions.size,
        request_type: requestType,
        is_air_mode: isAirMode,
      },
    });

    // STRUCTURAL_PATCH_ALLOWED (GO Ramzi 2026-10-16): explicit AIR supplier selection
    // is resolved before every generic override/catalogue fallback; no other service changes.
    const airHandling = isAirMode && /^AIR_IMPORT(?:_|$)/.test(requestType) && service_lines.some(l => l.service === 'AIR_HANDLING')
      ? await loadAirHandling(jwtClient, case_id) : null;
    // ═══ Price each line ═══
    const pricedLines: PricedLine[] = [];
    const missing: string[] = [];
    const quantityPrerequisites: QuantityPrerequisite[] = [];

    for (const line of service_lines) {
      if (line.service === 'AIR_HANDLING' && airHandling) {
        pricedLines.push({ id: line.id, rate: null, currency: 'XOF', source: 'TO_CONFIRM', confidence: 0,
          explanation: airHandling.schema_version === 2
            ? 'Handling 2AS : catalogue et bases d’achat fournisseur disponibles en interne ; taxes et vente à confirmer, exclus du total payable.'
            : 'Handling 2AS : détail achat fournisseur disponible en interne ; taxes, magasinage et vente à confirmer, exclus du total payable.',
          quantity_used: 1, unit_used: 'forfait', rule_id: null, air_handling: airHandling });
        missing.push('AIR_HANDLING');
        continue;
      }
      const serviceKey = line.service;
      if (!VALID_SERVICE_KEYS.has(serviceKey) && !feeLineCodes.has(serviceKey)) {
        if (!readOnly) structuredLog({ level: "warn", service: FUNCTION_NAME, op: "unknown_service_key", correlationId, meta: { service_key: serviceKey } });
        missing.push(serviceKey);
        pricedLines.push({
          id: line.id, rate: null, currency: "XOF", source: "unknown_service",
          confidence: 0, explanation: `Service key "${serviceKey}" not in whitelist`,
          quantity_used: line.quantity, unit_used: line.unit, rule_id: null,
        });
        continue;
      }

      const currency = normalizeCurrency(line.currency);
      if (!currency) {
        pricedLines.push({
          id: line.id, rate: null, currency: line.currency, source: "invalid_currency",
          confidence: 0, explanation: `Currency "${line.currency}" not recognized`,
          quantity_used: line.quantity, unit_used: line.unit, rule_id: null,
        });
        missing.push(serviceKey);
        continue;
      }

      // P0-5: Validate quantity
      const quantity = line.quantity;
      if (typeof quantity !== "number" || quantity < 0 || quantity > 10000) {
        pricedLines.push({
          id: line.id, rate: null, currency, source: "invalid_quantity",
          confidence: 0, explanation: `Quantity ${quantity} out of bounds [0, 10000]`,
          quantity_used: line.quantity, unit_used: line.unit, rule_id: null,
        });
        missing.push(serviceKey);
        continue;
      }

      // ═══ T3: Compute quantity from DB rules ═══
      const rule = quantityRules.get(serviceKey);
      // The auto-injected caller unit can be "forfait" even for a KG tariff.
      // Read admissible tariff metadata; a real fixed forfait is independent.
      const quantityCatalogue = catalogue.get(serviceKey);
      const quantityCatalogueApplies = quantityCatalogue && (!quantityCatalogue.mode_scope || quantityCatalogue.mode_scope === (isAirMode ? 'AIR' : 'SEA'));
      const fixedQuantityCatalogue = quantityCatalogueApplies && ['FIXED', 'FLAT'].includes(quantityCatalogue.pricing_mode);
      const quantityOverride = pricingCtx.client_code && !isInternalFeeServiceKey(serviceKey, feeLineCodes)
        ? clientOverrideMap.get(`${pricingCtx.client_code}::${serviceKey}::${isAirMode ? 'AIR' : 'SEA'}`) ?? clientOverrideMap.get(`${pricingCtx.client_code}::${serviceKey}::*`) : null;
      const quantityToday = new Date().toISOString().slice(0, 10);
      const validQuantityOverride = quantityOverride && (!quantityOverride.valid_from || quantityOverride.valid_from <= quantityToday) &&
        (!quantityOverride.valid_to || quantityOverride.valid_to >= quantityToday) ? quantityOverride : null;
      const fixedQuantityTariff = !isInternalFeeServiceKey(serviceKey, feeLineCodes) &&
        (validQuantityOverride ? validQuantityOverride.pricing_mode === 'FIXED' : fixedQuantityCatalogue);
      const quantityKgCard = partialDestination && findBestRateCard(allCards, serviceKey, pricingCtx, 'KG', currency, isAirMode, isLCL);
      const airDelivery = partialDestination && ['TRUCKING', 'ON_CARRIAGE'].includes(serviceKey);
      const quantityForfaitCards = airDelivery ? allCards.filter(card => partialAirDeliveryCardApplicable(card, pricingCtx, currency)) : allCards;
      const quantityForfaitCard = partialDestination && findBestRateCard(quantityForfaitCards, serviceKey, pricingCtx, 'FORFAIT', currency, isAirMode, isLCL);
      const kgTariffWithoutBasis = partialDestination && (!rule || rule.quantity_basis !== 'KG') && !fixedQuantityTariff &&
        ((quantityCatalogueApplies && quantityCatalogue.pricing_mode === 'UNIT_RATE' && normalizeUnit(quantityCatalogue.unit_type || '') === 'KG') ||
          (!quantityCatalogueApplies && !validQuantityOverride && quantityKgCard && !quantityForfaitCard));
      // A selected AIR forfait is independent of a maritime container quantity rule.
      // Preserve resolver priority: the card is eligible only after override/catalogue are absent.
      const fixedQuantityCard = partialDestination && !isInternalFeeServiceKey(serviceKey, feeLineCodes) &&
        !validQuantityOverride && !quantityCatalogueApplies && quantityForfaitCard && normalizeCurrency(quantityForfaitCard.card.currency) === currency;
      const airDeliveryBasisUnknown = partialDestination && ['TRUCKING', 'ON_CARRIAGE'].includes(serviceKey) &&
        (!rule || ['COUNT', 'EVP'].includes(rule.quantity_basis)) && !fixedQuantityTariff && !fixedQuantityCard;
      const computed = partialDestination && (fixedQuantityTariff || fixedQuantityCard)
        ? { quantity_used: 1, unit_used: 'FORFAIT', rule_id: rule?.id ?? null, conversion_used: 'partial_fixed_tariff' }
        : airDeliveryBasisUnknown
        ? { quantity_used: null, unit_used: 'voyage', rule_id: rule?.id ?? null, conversion_used: 'partial_air_delivery_basis:undocumented' }
        : kgTariffWithoutBasis
        ? { quantity_used: null, unit_used: line.unit, rule_id: null, conversion_used: 'partial_kg_basis:unspecified:KG_TARIFF_BASIS_UNSPECIFIED' }
        : computeQuantity(serviceKey, rule, pricingCtx, evpConversions, isAirMode, isLCL);
      const lineUnit = normalizeUnit(computed.unit_used || line.unit);

      function catalogueConditions() {
        const catalogueEntry = catalogue.get(serviceKey);
        const transportMode = isAirMode ? "AIR" : (pricingCtx.scope === "export" ? "SEA" : "SEA");
        const scopeOk = !catalogueEntry?.mode_scope || catalogueEntry.mode_scope === transportMode;
        // CTO R1: UNIT_RATE with base_price=0 → fallback; FIXED with 0 → accepted
        const priceOk = catalogueEntry?.pricing_mode === "UNIT_RATE"
          ? catalogueEntry.base_price > 0
          : true;
        // CTO R2: UNIT_RATE needs valid quantity
        const qtyOk = catalogueEntry?.pricing_mode === "UNIT_RATE"
          ? multiplier(computed, catalogueEntry.unit_type) !== null
          : true;

        // ═══ Lot 1-B : détection placeholder catalogue export ═══
        // Une entrée catalogue FIXED à 0 XOF avec description "Tarif à confirmer"
        // n'est pas un forfait gratuit volontaire : c'est un placeholder explicite.
        // On la fait tomber dans la branche fallback Lot 1 (TO_CONFIRM).
        // Conditions strictes cumulées (toute défaillance → comportement catalogue inchangé).
        // Lot 2.2 bis (T4) : la description fait foi quels que soient le sens et le service ;
        // un « Tarif à confirmer » à 0 n'est jamais une gratuité.
        const isCatalogPlaceholder =
          catalogueEntry?.pricing_mode === "FIXED" &&
          catalogueEntry?.base_price === 0 &&
          isTarifAConfirmer(catalogueEntry?.description);
        return {catalogueEntry,scopeOk,priceOk,qtyOk,isCatalogPlaceholder};
      }

      // ═══ V4.1.6: Business rule — EMPTY_RETURN = 0 for import Senegal ═══
      if (serviceKey === "EMPTY_RETURN") {
        const destCountry = (pricingCtx.destination_country || "").toUpperCase();
        const isSenegal = destCountry === "SN" || destCountry === "SENEGAL" || destCountry === "";
        if (isSenegal && pricingCtx.scope === "import") {
          pricedLines.push({
            id: line.id, rate: 0, currency, source: "business_rule",
            confidence: 1.0,
            explanation: "EMPTY_RETURN: Obligation contractuelle client, non facturé en import SN",
            quantity_used: computed.quantity_used ?? 1, unit_used: computed.unit_used,
            rule_id: computed.rule_id, conversion_used: computed.conversion_used,
          });
          continue;
        }
      }

      // A1: If quantity_used is null (missing weight for KG basis), skip pricing
      if (computed.quantity_used === null || computed.quantity_used === undefined) {
        // Read-only evidence of a prerequisite, never a selected tariff. These bounded
        // AIR services reach catalogue after the guards above, without customs/SEA priorities.
        if (readOnly && partialDestination && isAirMode && pricingCtx.scope==='import' && ['AIR_HANDLING','TRUCKING','ON_CARRIAGE'].includes(serviceKey) &&
            !validQuantityOverride && !isInternalFeeServiceKey(serviceKey,feeLineCodes) && rule?.quantity_basis==='KG' && lineUnit==='KG') {
          const condition=catalogueConditions();
          if(condition.catalogueEntry?.pricing_mode==='UNIT_RATE' && normalizeUnit(condition.catalogueEntry.unit_type||'')==='KG' &&
             condition.scopeOk && condition.priceOk && !condition.isCatalogPlaceholder) {
            quantityPrerequisites.push({service_key:serviceKey,rule_id:rule.id,kind:'applicable_catalogue_unit_rate_kg'});
          }
        }
        pricedLines.push({
          id: line.id, rate: null, currency, source: "missing_quantity",
          confidence: 0, explanation: `Cannot price ${serviceKey}: ${computed.conversion_used}`,
          quantity_used: partialDestination ? null : 0, unit_used: computed.unit_used, rule_id: computed.rule_id,
          conversion_used: computed.conversion_used,
        });
        missing.push(serviceKey);
        continue;
      }

      // ═══ HONORAIRES-1 / H2-c : source unique des honoraires internes ═══
      // AGENCY et CUSTOMS_DAKAR sont servis par les règles paramétrables
      // (fee_lines / fee_rules, scope client inclus). Surcharges client,
      // paliers douaniers et catalogue sont court-circuités pour ces clés ;
      // sans ligne d'honoraires paramétrée, repli rate cards (H1) conservé.
      const singleSourceInternalFee = isInternalFeeServiceKey(serviceKey, feeLineCodes);

      // ═══ Phase PRICING V3.2: Client override resolver (highest priority) ═══
      if (pricingCtx.client_code && !singleSourceInternalFee) {
        // CTO Fix: scoped lookup (AIR/SEA) then fallback to generic (*)
        const transportMode_co = isAirMode ? "AIR" : "SEA";
        const keyScoped = `${pricingCtx.client_code}::${serviceKey}::${transportMode_co}`;
        const keyAny = `${pricingCtx.client_code}::${serviceKey}::*`;
        const override = clientOverrideMap.get(keyScoped) ?? clientOverrideMap.get(keyAny);

        // Lot 2.2 bis (T2/T3) : tarif contractuel applicable mais incalculable (quantité ou devise) :
        // réserve explicite, jamais remplacé en silence par un tarif moins prioritaire.
        const reserveOverride = (source: string, explanation: string, conversion: string | undefined) => {
          pricedLines.push({
            id: line.id, rate: null, currency, source, confidence: 0, explanation,
            quantity_used: computed.quantity_unknown ? null : computed.quantity_used, unit_used: computed.unit_used,
            rule_id: computed.rule_id, conversion_used: conversion,
          });
          missing.push(serviceKey);
        };
        if (override) {
          // CTO Fix #2: Stable UTC date string for temporal validity
          const todayStr = new Date().toISOString().slice(0, 10); // 'YYYY-MM-DD' UTC
          const dateValid = (!override.valid_from || override.valid_from <= todayStr) &&
                            (!override.valid_to || override.valid_to >= todayStr);

          if (dateValid) {
            let lineTotal = 0;
            let skipOverride = false;
            let overrideCurrency = override.currency ?? currency;

            if (override.pricing_mode === "FIXED") {
              lineTotal = override.base_price;
            } else if (override.pricing_mode === "UNIT_RATE") {
              // CTO Fix #4: Use computed.quantity_used, skip if null/<=0. La table contractuelle n'a pas
              // de colonne d'unité : le prix vaut par unité de la règle du service, jamais sans règle.
              const overrideQuantity = computed.basis ? knownQuantity(computed) : null;
              if (overrideQuantity === null) {
                reserveOverride("missing_quantity", `Cannot price ${serviceKey}: ${computed.conversion_used}`, computed.conversion_used);
                continue;
              }
              lineTotal = override.base_price * overrideQuantity;
            } else if (override.pricing_mode === "PERCENTAGE") {
              // Phase V3.3: Percentage override — resolve fallback then apply %
              const fallback = await resolveWithoutClientOverride(
                serviceKey, { ...computed, quantity_used: computed.quantity_used }, pricingCtx, isAirMode, currency,
                customsTiers, catalogue, allCards,
                preloadedTransportRates, isLCL, preloadedDthcTariffs,
              );

              if (fallback) {
                // Le pourcentage garde la devise de sa base ; un minimum dans une autre devise ne s'y compare pas.
                const baseCurrency = normalizeCurrency(fallback.currency) ?? fallback.currency;
                if (baseCurrency !== (normalizeCurrency(overrideCurrency) ?? overrideCurrency)) {
                  reserveOverride("TO_CONFIRM", `Tarif contractuel à confirmer pour ${serviceKey} : base de calcul en ${baseCurrency}, tarif client en ${overrideCurrency}, aucune conversion appliquée.`, computed.conversion_used);
                  continue;
                }
                overrideCurrency = baseCurrency;
                lineTotal = fallback.rate * override.base_price / 100;
              } else {
                skipOverride = true; // No fallback found, line falls to no_match
              }
            } else {
              skipOverride = true;
            }

            if (!skipOverride) {
              const rawTotal = lineTotal;

              // Apply active modifiers FIRST
              const appliedMods: string[] = [];
              for (const mod of allModifiers) {
                if (!activeModifierCodes.has(mod.modifier_code)) continue;
                if (mod.applies_to && mod.applies_to.length > 0 && !mod.applies_to.includes(serviceKey)) continue;
                if (mod.type === "FIXED") {
                  lineTotal += mod.value;
                  appliedMods.push(`${mod.modifier_code}(+${mod.value})`);
                } else if (mod.type === "PERCENT") {
                  lineTotal *= (1 + mod.value / 100);
                  appliedMods.push(`${mod.modifier_code}(${mod.value > 0 ? "+" : ""}${mod.value}%)`);
                }
              }

              // Apply min_price LAST
              lineTotal = Math.max(lineTotal, override.min_price);
              lineTotal = Math.round(lineTotal); // XOF integer

              const isPercentage = override.pricing_mode === "PERCENTAGE";
              const modeLabel = isPercentage ? "client_override_percentage" : "client_override";
              const modSuffix = appliedMods.length > 0 ? "+modifiers" : "";
              pricedLines.push({
                id: line.id,
                rate: lineTotal,
                currency: overrideCurrency,
                source: `${modeLabel}${modSuffix}`,
              ...(partialDestination ? { tariff_reference: selectedTariffReference('pricing_client_overrides', override, new Date().toISOString()) } : {}),
                confidence: 1.0,
                explanation: isPercentage
                  ? `client_override_percentage: client=${pricingCtx.client_code}, base_fallback=${Math.round(lineTotal * 100 / override.base_price)}, percent=${override.base_price}, raw=${Math.round(rawTotal)}, modifiers=[${appliedMods.join(",")}], min_price=${override.min_price}, final=${lineTotal}`
                  : `client_override: client=${pricingCtx.client_code}, service=${serviceKey}, mode=${override.pricing_mode}, base=${override.base_price}, qty=${computed.quantity_used ?? 1}, raw=${Math.round(rawTotal)}, modifiers=[${appliedMods.join(",")}], min_price=${override.min_price}, final=${lineTotal}`,
                quantity_used: computed.quantity_used ?? 1,
                unit_used: computed.unit_used,
                rule_id: computed.rule_id,
                conversion_used: computed.conversion_used,
              });
              continue; // Skip all downstream resolvers
            }
          }
        }
      }

      // ═══ H2-c : honoraires internes par les règles paramétrables ═══
      if (singleSourceInternalFee) {
        const feeLine = feeLines.find((l) => l.code === serviceKey);
        if (feeLine) {
          const resolution = resolveFeeLine(feeLine, feeRules, feeCtx);
          if (resolution.status === "RESOLVED" && resolution.amount !== null) {
            pricedLines.push({
              id: line.id,
              rate: resolution.amount,
              currency: "XOF",
              source: resolution.clientSpecific ? "fee_rule_client" : "fee_rule",
              confidence: 0.95,
              explanation: resolution.detail ? `${resolution.message} — ${resolution.detail}` : resolution.message,
              // Le résolveur rend un montant déjà multiplié (conteneurs, tonnes) : ligne au forfait.
              quantity_used: 1,
              unit_used: "forfait",
              rule_id: computed.rule_id,
              conversion_used: `fee_rule:${resolution.ruleId}`,
              ...(partialDestination ? { tariff_reference: selectedTariffReference('fee_rules', feeRules.find(r => r.id === resolution.ruleId), new Date().toISOString()) } : {}),
            });
          } else if (resolution.status === "SKIPPED") {
            // H2-c2 : signal runtime lu par run-pricing, qui n'ajoute pas la ligne au devis.
            pricedLines.push({
              id: line.id, rate: 0, currency: "XOF", source: "fee_rule_skipped",
              confidence: 1, explanation: resolution.message,
              quantity_used: 1, unit_used: "forfait", rule_id: computed.rule_id,
              conversion_used: "fee_rule:skipped",
            });
          } else {
            pricedLines.push({
              id: line.id, rate: null, currency: "XOF", source: "TO_CONFIRM",
              confidence: 0, explanation: resolution.message,
              quantity_used: computed.quantity_used, unit_used: computed.unit_used,
              rule_id: computed.rule_id,
              conversion_used: `fee_rule:${resolution.reason ?? "TO_CONFIRM"}`,
            });
            missing.push(serviceKey);
          }
          continue;
        }
      }

      // ═══ Lot P0-D-3 : transport conteneurisé — barème local exact prioritaire ═══
      // Décision CTO : pour TRUCKING / ON_CARRIAGE en SEA conteneurisé, une fois
      // l'éventuel client override contractuel ci-dessus épuisé, le barème local
      // exact est prioritaire sur le catalogue ET sur les rate cards génériques.
      // Non résolu (zéro candidat, ambiguïté, destination ou conteneur inconnu)
      // ⇒ TO_CONFIRM immédiat, montant null : jamais un prix catalogue ni une
      // rate card générique en remplacement. Le résolveur amont est exact et
      // fail-closed (voir _shared/local-transport-destination.ts).
      const isContainerisedTransportService =
        (serviceKey === "TRUCKING" || serviceKey === "ON_CARRIAGE") && !isAirMode && !isLCL;

      if (isContainerisedTransportService) {
        let transportUnresolved: string | null = null;
        const transportFallback = priceAllLocalTransport(preloadedTransportRates, serviceKey, pricingCtx, isAirMode, isLCL,
          (message) => { transportUnresolved = message; });

        if (transportFallback) {
          let lineTotal = transportFallback.rate;

          // Apply active modifiers (comportement inchangé)
          const appliedMods: string[] = [];
          for (const mod of allModifiers) {
            if (!activeModifierCodes.has(mod.modifier_code)) continue;
            if (mod.applies_to && mod.applies_to.length > 0 && !mod.applies_to.includes(serviceKey)) continue;
            if (mod.type === "FIXED") {
              lineTotal += mod.value;
              appliedMods.push(`${mod.modifier_code}(+${mod.value})`);
            } else if (mod.type === "PERCENT") {
              lineTotal *= (1 + mod.value / 100);
              appliedMods.push(`${mod.modifier_code}(${mod.value > 0 ? "+" : ""}${mod.value}%)`);
            }
          }
          lineTotal = Math.round(lineTotal);

          const modSuffix = appliedMods.length > 0 ? "+modifiers" : "";
          pricedLines.push({
            id: line.id,
            rate: lineTotal,
            currency: transportFallback.currency,
            source: `local_transport_rate${modSuffix}`,
            confidence: transportFallback.confidence,
            explanation: transportFallback.explanation,
            quantity_used: transportFallback.voyages,
            unit_used: computed.unit_used,
            rule_id: computed.rule_id,
            conversion_used: computed.conversion_used,
            accounting: LOCAL_TRANSPORT_DEBOURS_ACCOUNTING,
          });
          continue;
        }

        // Lot 2C : structure TO_CONFIRM existante, produite ici sans passer par
        // le catalogue ni les rate cards.
        const ctxClientCodeTransport = (pricingCtx as { client_code?: string | null }).client_code ?? null;
        pricedLines.push({
          id: line.id, rate: null, currency, source: "TO_CONFIRM",
          confidence: 0,
          explanation: `${pricingCtx.lot_weight_strict === true && transportUnresolved ? `${transportUnresolved} — ` : ""}Tarif transport à confirmer : aucun barème validé pour ${serviceKey} (client_code=${ctxClientCodeTransport ?? "generic"}, dest=${pricingCtx.destination_city ?? "?"}, container=${pricingCtx.container_type ?? "?"})`,
          quantity_used: computed.quantity_used,
          unit_used: computed.unit_used,
          rule_id: computed.rule_id,
          conversion_used: computed.conversion_used,
        });
        missing.push(serviceKey);
        continue;
      }

      // ═══ DTHC-1 : grille DP World canonique, prioritaire sur catalogue et rate cards ═══
      // Le client override contractuel ci-dessus reste prioritaire et n'est pas touché.
      // Le résolveur rend le montant de ligne DÉJÀ multiplié par les EVP ; non résolu
      // ⇒ TO_CONFIRM immédiat, montant null.
      if (serviceKey === "DTHC") {
        const dthc = resolveDpwDthcTariff(preloadedDthcTariffs, {
          scope: pricingCtx.scope,
          containers: pricingCtx.containers,
          cargoDescription: pricingCtx.cargo_description,
          family: pricingCtx.dthc_family,
          asOfDate: new Date().toISOString().split("T")[0],
        });

        if (dthc.status === "RESOLVED") {
          const surcharge = dthc.surchargePercent > 0 ? `+${dthc.surchargePercent}%` : "";
          pricedLines.push({
            id: line.id,
            rate: dthc.amount,
            currency: "XOF",
            source: `port_tariffs:DPW:${String(dthc.tariff.id ?? "").slice(0, 8)}`,
            confidence: 0.95,
            explanation:
              `DTHC DP World ${dthc.family}: ${dthc.baseUnitAmount}/EVP${surcharge} x ${dthc.evpQuantity} EVP (${dthc.detail}) = ${dthc.amount}, effective=${dthc.tariff.effective_date}`,
            quantity_used: dthc.evpQuantity,
            unit_used: "EVP",
            rule_id: computed.rule_id,
            conversion_used: dthc.detail,
          });
          continue;
        }

        if (!readOnly) console.log(
          `[DTHC-1] not served: reason=${dthc.reason}, family=${dthc.family ?? "?"}, evp=${dthc.evpQuantity ?? "?"}, matches=${dthc.matchCount}`,
        );
        pricedLines.push({
          id: line.id, rate: null, currency, source: "TO_CONFIRM",
          confidence: 0,
          explanation: `${dthc.message} (${dthc.code}/${dthc.reason})`,
          quantity_used: computed.quantity_used,
          unit_used: computed.unit_used,
          rule_id: computed.rule_id,
          conversion_used: computed.conversion_used,
        });
        missing.push(serviceKey);
        continue;
      }

      // ═══ Phase PRICING V2: Customs tier resolver (priority over catalogue for CUSTOMS_*) ═══
      if (serviceKey.startsWith("CUSTOMS_") && !singleSourceInternalFee) {
        const caf = pricingCtx.caf_value;
        const transportMode_v2 = isAirMode ? "AIR" : "SEA";

        if (caf && caf > 0) {
          const tier = customsTiers.find(t =>
            t.mode === transportMode_v2 &&
            t.basis === "CAF" &&
            caf >= t.min_value &&
            (t.max_value == null || caf < t.max_value) // CTO correction 2: max exclusif
          );

          if (tier) {
            // CTO correction 1: percent = taux réel, formule caf * percent / 100
            let lineTotal = tier.percent != null
              ? caf * tier.percent / 100
              : (tier.price ?? 0);

            const rawTotal = lineTotal;

            // Apply active modifiers FIRST (reuse V1 logic)
            const appliedMods: string[] = [];
            for (const mod of allModifiers) {
              if (!activeModifierCodes.has(mod.modifier_code)) continue;
              if (mod.applies_to && mod.applies_to.length > 0 && !mod.applies_to.includes(serviceKey)) continue;
              if (mod.type === "FIXED") {
                lineTotal += mod.value;
                appliedMods.push(`${mod.modifier_code}(+${mod.value})`);
              } else if (mod.type === "PERCENT") {
                lineTotal *= (1 + mod.value / 100);
                appliedMods.push(`${mod.modifier_code}(${mod.value > 0 ? "+" : ""}${mod.value}%)`);
              }
            }

            // Apply min_price / max_price bounds LAST (final guardrails)
            if (tier.min_price != null) lineTotal = Math.max(lineTotal, tier.min_price);
            if (tier.max_price != null) lineTotal = Math.min(lineTotal, tier.max_price);

            lineTotal = Math.round(lineTotal); // XOF integer

            const modSuffix = appliedMods.length > 0 ? "+modifiers" : "";
            pricedLines.push({
              id: line.id,
              rate: lineTotal,
              currency: tier.currency ?? currency,
              source: `customs_tier${modSuffix}`,
              ...(partialDestination ? { tariff_reference: selectedTariffReference('pricing_customs_tiers', tier, new Date().toISOString()) } : {}),
              confidence: 0.90,
              explanation: `customs_tier: mode=${transportMode_v2}, basis=CAF, caf=${caf}, percent=${tier.percent}, raw=${Math.round(rawTotal)}, min_price=${tier.min_price}, max_price=${tier.max_price}, modifiers=[${appliedMods.join(",")}], final=${lineTotal}`,
              quantity_used: computed.quantity_used ?? 1,
              unit_used: computed.unit_used,
              rule_id: computed.rule_id,
              conversion_used: computed.conversion_used,
            });
            continue; // Skip catalogue + rate card fallback
          }
        }
        // No CAF or no tier found → fall through to WEIGHT resolver (V3.1)
      }

      // ═══ Phase PRICING V3.1: Customs WEIGHT tier resolver (only if CAF did NOT resolve) ═══
      const cafResolved = serviceKey.startsWith("CUSTOMS_") && pricingCtx.caf_value && pricingCtx.caf_value > 0 &&
        pricedLines.some(pl => pl.id === line.id && pl.source?.startsWith("customs_tier"));

      if (serviceKey.startsWith("CUSTOMS_") && !cafResolved && !singleSourceInternalFee) {
        const weight = pricingCtx.weight_kg;
        const transportMode_v3 = isAirMode ? "AIR" : "SEA";

        if (weight && weight > 0) {
          const weightTier = customsTiers.find(t =>
            t.mode === transportMode_v3 &&
            t.basis === "WEIGHT" &&
            weight >= (t.min_weight_kg ?? 0) &&
            (t.max_weight_kg == null || weight < t.max_weight_kg)
          );

          if (weightTier) {
            let lineTotal = weightTier.price ?? 0;
            const rawTotal = lineTotal;

            // Apply active modifiers FIRST (reuse V1 logic)
            const appliedMods: string[] = [];
            for (const mod of allModifiers) {
              if (!activeModifierCodes.has(mod.modifier_code)) continue;
              if (mod.applies_to && mod.applies_to.length > 0 && !mod.applies_to.includes(serviceKey)) continue;
              if (mod.type === "FIXED") {
                lineTotal += mod.value;
                appliedMods.push(`${mod.modifier_code}(+${mod.value})`);
              } else if (mod.type === "PERCENT") {
                lineTotal *= (1 + mod.value / 100);
                appliedMods.push(`${mod.modifier_code}(${mod.value > 0 ? "+" : ""}${mod.value}%)`);
              }
            }

            // Apply min_price / max_price bounds LAST (final guardrails)
            if (weightTier.min_price != null) lineTotal = Math.max(lineTotal, weightTier.min_price);
            if (weightTier.max_price != null) lineTotal = Math.min(lineTotal, weightTier.max_price);

            lineTotal = Math.round(lineTotal); // XOF integer

            const modSuffix = appliedMods.length > 0 ? "+modifiers" : "";
            const tierRange = `${weightTier.min_weight_kg ?? 0}-${weightTier.max_weight_kg ?? "∞"}`;
            pricedLines.push({
              id: line.id,
              rate: lineTotal,
              currency: weightTier.currency ?? currency,
              source: `customs_weight_tier${modSuffix}`,
              ...(partialDestination ? { tariff_reference: selectedTariffReference('pricing_customs_tiers', weightTier, new Date().toISOString()) } : {}),
              confidence: 0.85,
              explanation: `customs_weight_tier: mode=${transportMode_v3}, weight=${weight}, tier=${tierRange}, raw=${Math.round(rawTotal)}, min_price=${weightTier.min_price}, max_price=${weightTier.max_price}, modifiers=[${appliedMods.join(",")}], final=${lineTotal}`,
              quantity_used: computed.quantity_used ?? 1,
              unit_used: computed.unit_used,
              rule_id: computed.rule_id,
              conversion_used: computed.conversion_used,
            });
            continue; // Skip catalogue + rate card fallback
          }
        }
        // No weight or no tier found → fall through to catalogue V1 (natural fallback)
      }

      // ═══ Phase PRICING V1: Catalogue resolver (priority over rate cards) ═══
      const {catalogueEntry,scopeOk,priceOk,qtyOk,isCatalogPlaceholder}=catalogueConditions();
      const matchedCard = fixedQuantityCard ? quantityForfaitCard : findBestRateCard(allCards, serviceKey, pricingCtx, lineUnit, currency, isAirMode, isLCL);

      // Lot 2.2 bis (T2) : le tarif applicable est un prix unitaire et la quantité est inconnue.
      const unitTariffApplies = !singleSourceInternalFee && !!catalogueEntry && scopeOk && priceOk && catalogueEntry.pricing_mode === "UNIT_RATE";
      const catalogueServes = !!catalogueEntry && scopeOk && priceOk && qtyOk && !isCatalogPlaceholder && !singleSourceInternalFee;
      if ((unitTariffApplies && !qtyOk) || (!catalogueServes && matchedCard && !fixedQuantityCard && rateCardAmount(matchedCard.card, computed) === null)) {
        // Quantité connue mais dans une autre unité que le tarif : motif exact, pas « quantité manquante ».
        const tariffUnit = unitTariffApplies ? catalogueEntry.unit_type : matchedCard?.card.unit;
        const incompatible = knownQuantity(computed) !== null;
        pricedLines.push({
          id: line.id, rate: null, currency, source: incompatible ? "TO_CONFIRM" : "missing_quantity",
          confidence: 0, explanation: incompatible
            ? `Tarif à confirmer pour ${serviceKey} : prix exprimé par « ${tariffUnit || "unité non renseignée"} », quantité du dossier en « ${computed.unit_used} ». Compatibilité non démontrée.`
            : `Cannot price ${serviceKey}: ${computed.conversion_used}`,
          quantity_used: null, unit_used: computed.unit_used, rule_id: computed.rule_id, conversion_used: computed.conversion_used,
        });
        missing.push(serviceKey);
        continue;
      }

      if (catalogueEntry && scopeOk && priceOk && qtyOk && !isCatalogPlaceholder && !singleSourceInternalFee) {
        // Calculate lineTotal based on pricing_mode
        let lineTotal = 0;
        if (catalogueEntry.pricing_mode === "UNIT_RATE") {
          lineTotal = catalogueEntry.base_price * (computed.quantity_used ?? 1);
        } else {
          // FIXED (or PERCENTAGE reserved for V2)
          lineTotal = catalogueEntry.base_price;
        }

        // Apply active modifiers on lineTotal
        const appliedMods: string[] = [];
        for (const mod of allModifiers) {
          if (!activeModifierCodes.has(mod.modifier_code)) continue;
          if (mod.applies_to && mod.applies_to.length > 0 && !mod.applies_to.includes(serviceKey)) continue;
          if (mod.type === "FIXED") {
            lineTotal += mod.value;
            appliedMods.push(`${mod.modifier_code}(+${mod.value})`);
          } else if (mod.type === "PERCENT") {
            lineTotal *= (1 + mod.value / 100);
            appliedMods.push(`${mod.modifier_code}(${mod.value > 0 ? "+" : ""}${mod.value}%)`);
          }
        }

        // Apply min_price LAST (CTO correction 2)
        lineTotal = Math.max(lineTotal, catalogueEntry.min_price);
        lineTotal = Math.round(lineTotal); // Round to integer for XOF

        const modSuffix = appliedMods.length > 0 ? "+modifiers" : "";
        pricedLines.push({
          id: line.id,
          rate: lineTotal,
          currency: catalogueEntry.currency ?? currency,
          source: `catalogue_sodatra${modSuffix}`,
          ...(partialDestination ? { tariff_reference: selectedTariffReference('pricing_service_catalogue', catalogueEntry, new Date().toISOString()) } : {}),
          confidence: 0.95,
          explanation: `catalogue:${serviceKey}, mode=${catalogueEntry.pricing_mode}, base=${catalogueEntry.base_price}, qty=${computed.quantity_used ?? 1}, modifiers=[${appliedMods.join(",")}], min_price=${catalogueEntry.min_price}, final=${lineTotal}`,
          quantity_used: computed.quantity_used ?? 1,
          unit_used: computed.unit_used,
          rule_id: computed.rule_id,
          conversion_used: computed.conversion_used,
        });
        continue; // Skip rate card fallback
      }

      // ═══ P1-A: Progressive matching with scoring (fallback) ═══
      const match = matchedCard;

      if (match) {
        pricedLines.push({
          id: line.id,
          rate: fixedQuantityCard ? match.card.value : rateCardAmount(match.card, computed),
          currency: match.card.currency ?? currency,
          source: match.card.source,
          ...(partialDestination ? { tariff_reference: selectedTariffReference('pricing_rate_cards', match.card, new Date().toISOString()) } : {}),
          confidence: match.score / 100,
          explanation: match.explanation,
          quantity_used: computed.quantity_used,
          unit_used: computed.unit_used,
          rule_id: computed.rule_id,
          conversion_used: computed.conversion_used,
        });
      } else {
        // DTHC-1 : le fallback port_tariffs a été retiré d'ici. `DTHC` est tranché
        // en amont et ne peut plus atteindre cette cascade.
        const padExportPortChargesFallback = await findPadExportPortChargesFallback(serviceClient, serviceKey, pricingCtx);
        if (padExportPortChargesFallback) {
          pricedLines.push({
            id: line.id,
            rate: padExportPortChargesFallback.rate,
            currency: padExportPortChargesFallback.currency,
            source: padExportPortChargesFallback.source,
            confidence: padExportPortChargesFallback.confidence,
            explanation: padExportPortChargesFallback.explanation,
            quantity_used: padExportPortChargesFallback.quantity_used,
            unit_used: padExportPortChargesFallback.unit_used,
            rule_id: computed.rule_id,
            conversion_used: padExportPortChargesFallback.conversion_used,
          });
        } else {
          // ═══ Lot 1 : Export placeholder → TO_CONFIRM (signal runtime uniquement) ═══
          // Règle métier (whitelist EXPORT_PLACEHOLDER_SERVICE_KEYS définie au niveau module) :
          //   - source: "TO_CONFIRM" UNIQUEMENT si scope=export ET serviceKey ∈ whitelist
          //   - rate reste null (run-pricing garde ce montant absent)
          //   - missing[] est conservé (TO_CONFIRM ≠ résolu)
          //   - missing_quantity n'est PAS converti (cas distinct, donnée manquante)
          // Lot 1-B : alimenté également depuis le bloc catalogue via isCatalogPlaceholder
          //   (entrées FIXED 0 XOF avec description "Tarif à confirmer").
          const isExportPlaceholder =
            pricingCtx.scope === "export" &&
            EXPORT_PLACEHOLDER_SERVICE_KEYS.has(serviceKey);

          // Lot P0-D-3 : la branche TO_CONFIRM transport du Lot 2C ne vit plus ici.
          // TRUCKING / ON_CARRIAGE en SEA conteneurisé sont désormais tranchés en
          // amont du catalogue et des rate cards, et ne peuvent plus atteindre
          // cette cascade — la branche correspondante était devenue morte.
          if (isExportPlaceholder) {
            pricedLines.push({
              id: line.id, rate: null, currency, source: "TO_CONFIRM",
              confidence: 0,
              explanation: `Tarif export à confirmer : aucune grille tarifaire trouvée pour ${serviceKey}`,
              quantity_used: computed.quantity_used,
              unit_used: computed.unit_used,
              rule_id: computed.rule_id,
              conversion_used: computed.conversion_used,
            });
          } else {
            pricedLines.push({
              id: line.id, rate: null, currency, source: "no_match",
              confidence: 0, explanation: `No rate card found for ${serviceKey} (scope=${pricingCtx.scope}, unit=${lineUnit})`,
              quantity_used: computed.quantity_used,
              unit_used: computed.unit_used,
              rule_id: computed.rule_id,
              conversion_used: computed.conversion_used,
            });
          }
          missing.push(serviceKey);
        }
      }
    }

    // Explicit read-only mode: the production loop above is unchanged. Exit BEFORE
    // audit/runtime writes and verbose price explanations; never return amounts/raw tables.
    if (readOnly && diagnosticEligibility) {
      const authAgain = await requireUser(req);
      if (authAgain instanceof Response) return authAgain;
      if (authAgain.user.id !== user.id) return respondError({code:'FORBIDDEN_OWNER',message:'Diagnostic access changed',correlationId});
      const [caseAgain, factsAgain, scopeAgain, lookupAgain] = await Promise.all([
        jwtClient.from('quote_cases').select('id, status, request_type').eq('id',case_id).single(),
        jwtClient.from('quote_facts').select('id, fact_key, value_text, value_json, value_number, source_type, is_validated',{count:'exact'}).eq('case_id',case_id).eq('is_current',true),
        readScope(), loadLookupInputs(),
      ]);
      if (caseAgain.error || !caseAgain.data) return respondError({code:'FORBIDDEN_OWNER',message:'Diagnostic access changed',correlationId});
      if (!Array.isArray(factsAgain.data) || factsAgain.count !== factsAgain.data.length || factsAgain.error || scopeAgain.some(r=>r.error) || lookupAgain.some(r=>r.error || !Array.isArray(r.data) || r.count !== r.data.length)) return respondError({code:'UPSTREAM_DB_ERROR',message:'Diagnostic verification unavailable',correlationId});
      const context = {date:diagnosticDay,case:caseData,facts,scope:initialScope,lot_count:initialLotCount};
      const contextAgain = {date:new Date().toISOString().slice(0,10),case:caseAgain.data,facts:factsAgain.data,scope:scopeAgain[0].data,lot_count:scopeAgain[1].count};
      // Bracket reads detect observed concurrent changes; they are NOT a SQL snapshot.
      if (JSON.stringify(context) !== JSON.stringify(contextAgain) ||
          JSON.stringify(lookupInputs.map(r=>r.data)) !== JSON.stringify(lookupAgain.map(r=>r.data))) {
        return respondError({code:'CONFLICT_INVALID_STATE',message:'Diagnostic inputs changed during read',correlationId});
      }
      const duplicate = (rows: Array<Record<string, unknown>>, key: string, value: unknown) => rows.filter(r=>r[key]===value).length>1;
      const ambiguous = (service: string, selected: Pick<PricedLine, 'tariff_reference'>) => {
        if (duplicate(rulesResult.data || [],'service_key',service) || duplicate(catalogueResult.data || [],'service_code',service)) return true;
        if (pricingCtx.client_code && ['AIR','*'].some(mode=>clientOverrides.filter(r=>r.client_code===pricingCtx.client_code&&r.service_code===service&&(r.mode_scope??'*')===mode).length>1)) return true;
        if (selected.tariff_reference?.table === 'pricing_rate_cards') {
          const matched = allCards.find(c=>c.id===selected.tariff_reference!.id);
          if (!matched) return true;
          const candidates = ['TRUCKING','ON_CARRIAGE'].includes(service) && normalizeUnit(matched.unit)==='FORFAIT'
            ? allCards.filter(c=>partialAirDeliveryCardApplicable(c,pricingCtx,'XOF')) : allCards;
          const scores = candidates.flatMap(c=>{const match=findBestRateCard([c],service,pricingCtx,normalizeUnit(matched.unit),'XOF',isAirMode,isLCL);return match?[match.score]:[];});
          const best=Math.max(...scores);return scores.filter(score=>score===best).length>1;
        }
        return false;
      };
      const result = projectPartialInputRead({case_id,request_type:requestType,eligibility:diagnosticEligibility,
        checked_at:new Date().toISOString(),context_hash:await computeCanonicalHash(context),
        tariff_hash:await computeCanonicalHash(lookupInputs.map(r=>r.data)),facts:facts || [],
        lines:service_lines,selected:pricedLines,rules:rulesResult.data || [],quantity_prerequisites:quantityPrerequisites,ambiguous});
      const response=respondOk(result,correlationId);response.headers.set('Cache-Control','no-store');return response;
    }

    // ═══ Normalise source for CHECK constraint ═══
    function normalizeSourceForAudit(source: string): string {
      // Lot 1: TO_CONFIRM est un signal runtime uniquement (lu par cockpit/PDF/email
      // via line.source.type === "TO_CONFIRM"). La contrainte CHECK de
      // quote_service_pricing.source ne le connaît pas → mapping vers "no_match"
      // pour l'audit DB seulement. La valeur runtime renvoyée à run-pricing reste
      // intacte ("TO_CONFIRM") car elle transite par pricedLines, pas par cette fn.
      if (source === "TO_CONFIRM") return "no_match";
      if (source.startsWith("port_tariffs")) return "port_tariffs";
      if (source.startsWith("rate_card")) return "internal";
      if (source.startsWith("fee_rule")) return "internal"; // H2-c
      // Strip "+modifiers" suffix for CHECK constraint
      const base = source.replace(/\+modifiers$/, "");
      if (["client_override", "client_override_percentage", "catalogue_sodatra",
           "local_transport_rate", "customs_tier", "customs_weight_tier",
           "business_rule", "no_match", "missing_quantity",
           "internal", "official", "historical", "fallback"].includes(base)) {
        return base.replace("_percentage", ""); // client_override_percentage → client_override
      }
      return base;
    }

    // ═══ V4.1.7: Human-readable explanation for operator UI ═══
    function humanExplanation(pl: PricedLine): string {
      const fmt = (n: number) => n.toLocaleString("fr-FR");
      const src = pl.source.replace(/\+modifiers$/, "");
      const rate = pl.rate ?? 0;
      // Lot 2.2 bis (T3) : la phrase affiche la devise réelle de la ligne, jamais « FCFA » par défaut.
      const devise = isXofCurrency(pl.currency) ? "FCFA" : pl.currency;

      // Lot 1-A: préserver l'explication TO_CONFIRM (avant tout fallback technique)
      if (src === "TO_CONFIRM") {
        return pl.explanation || "Tarif export à confirmer";
      }
      if (src === "business_rule") {
        // Already human-readable (e.g. "EMPTY_RETURN: Obligation contractuelle...")
        return pl.explanation;
      }
      if (src.startsWith("fee_rule")) {
        // H2-c : message et détail FR produits par le résolveur d'honoraires.
        return pl.explanation;
      }
      if (src === "catalogue_sodatra") {
        // Parse base_price and qty from technical explanation
        const baseMatch = pl.explanation.match(/base=(\d+)/);
        const qtyMatch = pl.explanation.match(/qty=([\d.]+)/);
        const modeMatch = pl.explanation.match(/mode=(\w+)/);
        const base = baseMatch ? parseInt(baseMatch[1]) : rate;
        const qty = qtyMatch ? parseFloat(qtyMatch[1]) : pl.quantity_used;
        if (modeMatch?.[1] === "UNIT_RATE" && base > 0) {
          return `Catalogue SODATRA : ${fmt(base)} × ${qty} ${pl.unit_used || ""} = ${fmt(rate)} ${devise}`;
        }
        return `Catalogue SODATRA : forfait ${fmt(rate)} ${devise}`;
      }
      if (src === "local_transport_rate") {
        const destMatch = pl.explanation.match(/dest=([^,]+)/);
        const dest = destMatch?.[1] || "";
        const voyages = pl.explanation.match(/voyages=(\d+)/)?.[1];
        return `Transport local${dest ? ` (${dest})` : ""} : ${fmt(rate)} ${devise}${voyages ? ` pour ${voyages} voyages` : "/voyage"}`;
      }
      if (src === "customs_tier") {
        const pctMatch = pl.explanation.match(/percent=([\d.]+)/);
        const cafMatch = pl.explanation.match(/caf=([\d.]+)/);
        const pct = pctMatch ? parseFloat(pctMatch[1]) : null;
        const caf = cafMatch ? parseFloat(cafMatch[1]) : null;
        if (pct != null && caf != null) {
          return `Barème douane CAF : ${pct}% de ${fmt(caf)} = ${fmt(rate)} ${devise}`;
        }
        return `Barème douane CAF : ${fmt(rate)} ${devise}`;
      }
      if (src === "customs_weight_tier") {
        const tierMatch = pl.explanation.match(/tier=([\d∞.-]+)/);
        const weightMatch = pl.explanation.match(/weight=([\d.]+)/);
        const tierRange = tierMatch?.[1] || "?";
        const weight = weightMatch ? `${fmt(parseFloat(weightMatch[1]))} kg` : "";
        return `Barème douane poids${weight ? ` (${weight})` : ""} : tranche ${tierRange} kg, forfait ${fmt(rate)} ${devise}`;
      }
      if (src === "client_override" || src === "client_override_percentage") {
        const clientMatch = pl.explanation.match(/client=([^,]+)/);
        const client = clientMatch?.[1] || "";
        return `Tarif contractuel${client ? ` client ${client}` : ""} : ${fmt(rate)} ${devise}`;
      }
      if (src === "no_match") {
        return "Aucun tarif trouvé — à confirmer";
      }
      if (src === "missing_quantity") {
        return "Quantité manquante — tarification impossible";
      }
      // port_tariffs, rate_card, or other fallbacks
      if (pl.source.startsWith("port_tariffs")) {
        return `Grille portuaire : ${fmt(rate)} ${devise}`;
      }
      // V4.1.7b: Parse rate card match details from technical explanation
      const matchInfo = pl.explanation.match(/match:\s*([^,]+),\s*score=(\d+)/);
      if (matchInfo) {
        const cardName = matchInfo[1].replace(/\+/g, ' ');
        const score = matchInfo[2];
        return `Grille tarifaire ${cardName} : ${fmt(rate)} ${devise} (confiance ${score}%)`;
      }
      const confPct = Math.round(pl.confidence * 100);
      return `Grille tarifaire : ${fmt(rate)} ${devise} (confiance ${confPct}%)`;
    }

    // ═══ V4.1.7: Replace technical explanations with human-readable ones ═══
    for (const pl of pricedLines) {
      const debugExplanation = pl.explanation;
      pl.explanation = humanExplanation(pl);
      if (partialDestination && pl.conversion_used?.startsWith('partial_kg_basis:')) {
        const key = pl.conversion_used.split(':')[1];
        const basisLabel = key === 'cargo.weight_kg' ? 'poids brut' : key === 'cargo.weight_net_kg' ? 'poids net'
          : key === 'cargo.chargeable_weight_kg' ? 'poids taxable' : 'base du tarif au kg non documentée';
        pl.explanation += ` — Base du tarif : ${basisLabel}${key === 'unspecified' ? ' (à confirmer)' : ` (${key})`}`;
      }
      if (partialDestination && pl.conversion_used?.startsWith('partial_air_delivery_basis:')) {
        pl.explanation = 'Livraison locale AIR à confirmer : base applicable et tarif non documentés ; la règle maritime par conteneur est inapplicable. Aucun forfait ni voyage présumé.';
      }
      // Log the technical detail for debugging
      if (!readOnly) structuredLog({ level: "debug", service: FUNCTION_NAME, op: "human_explanation", correlationId,
        meta: { id: pl.id, source: pl.source, human: pl.explanation, debug: debugExplanation } });
    }

    // ═══ P0-4: Idempotent audit write via upsert ═══
    const auditRows = pricedLines.map((pl) => ({
      case_id,
      service_line_id: pl.id,
      service_key: service_lines.find((sl) => sl.id === pl.id)?.service || "UNKNOWN",
      suggested_rate: pl.rate,
      currency: pl.currency,
      source: normalizeSourceForAudit(pl.source),
      confidence: pl.confidence,
      explanation: pl.explanation,
      quantity_used: pl.quantity_used,
      unit_used: pl.unit_used,
    }));

    if (auditRows.length > 0) {
      const { error: auditError } = await serviceClient
        .from("quote_service_pricing")
        .upsert(auditRows, { onConflict: "case_id,service_line_id" });

      if (auditError) {
        if (!readOnly) structuredLog({ level: "warn", service: FUNCTION_NAME, op: "audit_write_failed", correlationId, meta: { error: String(auditError.message) } });
      }
    }

    const durationMs = Date.now() - t0;

    await logRuntimeEvent(serviceClient, {
      correlationId,
      functionName: FUNCTION_NAME,
      op: "price",
      userId: user.id,
      status: "ok",
      httpStatus: 200,
      durationMs,
      meta: { priced: pricedLines.filter((l) => l.rate !== null).length, missing: missing.length },
    });

    return respondOk(
      {
        priced_lines: pricedLines,
        missing,
        summary: {
          priced: pricedLines.filter((l) => l.rate !== null).length,
          missing: missing.length,
          total: pricedLines.length,
        },
      },
      correlationId
    );
  } catch (err) {
    const durationMs = Date.now() - t0;
    if (!readOnly) structuredLog({
      level: "error",
      service: FUNCTION_NAME,
      op: "unhandled",
      correlationId,
      errorCode: "UNKNOWN",
      durationMs,
      meta: { error: String(err) },
    });
    return respondError({ code: "UNKNOWN", message: "Internal error", correlationId });
  }
});


