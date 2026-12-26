/**
 * P1 — Deterministic partner-resolvable gap policy (centralized)
 *
 * Minimal doctrine for the EXPORT_SENEGAL / SEA_FREIGHT partner-quote gap.
 * No AI logic, no DB access here — pure constants/descriptor.
 *
 * Behavior must remain identical to the values previously inlined in
 * build-case-puzzle/index.ts. Do not change keys or wording without GO CTO.
 */

import { quotesSeaFreight } from "./sea-freight-offer.ts";
import { readOverridesFromFacts, resolveExplicitlyRemovedServiceKeys } from "./service-scope.ts";

// Gap key raised when an export SEA_FREIGHT case needs a partner ocean-freight quote.
export const EXPORT_SEA_FREIGHT_PARTNER_GAP_KEY = "pricing.sea_freight_partner_quote_required";

// Validated partner fact keys that are considered to COVER the export SEA_FREIGHT gap.
export const EXPORT_SEA_FREIGHT_PARTNER_FACT_KEYS = new Set<string>([
  "cargo.freight_cost",
  "cargo.freight_rate_per_kg",
  "pricing.sea_freight",
  "pricing.sea_freight_rate",
  "sea_freight",
]);

// Lot 2.2 bis (F12) — the partner freight requirement follows the applicable commercial scope.
export const EXPORT_SEA_FREIGHT_REQUEST_PURPOSE = "freight_rate";

const isExportSenegal = (facts: Array<{ fact_key: string; value_text?: unknown }>): boolean =>
  String(facts.find((f) => f.fact_key === "service.package")?.value_text ?? "").trim().toUpperCase() === "EXPORT_SENEGAL";

/** V2 (B2) — freight is in the applicable export scope: a validated partner offer is required, gap or no gap. */
export function exportSeaFreightRequired(
  facts: Array<{ fact_key: string; value_text?: unknown; value_json?: unknown }> | null | undefined,
): boolean {
  return isExportSenegal(facts ?? []) && !exportSeaFreightExcluded(facts);
}

/**
 * A partner offer covers the export SEA freight of the whole case. Single definition shared by the analysis
 * (build-case-puzzle) and the pricing check (run-pricing). V3 (B2): the validated amount must
 *  - answer an identified `freight_rate` request; an air, haulage or general reply never counts, even alone;
 *  - be the SEA freight amount itself, not one quoted for another mode (V4, see `sea-freight-offer.ts`);
 *  - cover every lot: an offer attached to one lot does not cover the others.
 */
export function exportSeaFreightCovered(
  requests: ReadonlyArray<{ id?: unknown; purpose?: unknown; purpose_detail?: unknown; related_lot_index?: unknown }>,
  partnerFacts: ReadonlyArray<{ request_id?: unknown; fact_key?: unknown; validation_status?: unknown; source_excerpt?: unknown; proposed_value_number?: unknown; proposed_value_text?: unknown }>,
  lotIndexes: readonly unknown[] = [],
): boolean {
  const offers = requests.filter((request) => request.purpose === EXPORT_SEA_FREIGHT_REQUEST_PURPOSE && partnerFacts.some((f) => {
    const factKey = String(f.fact_key || "").trim();
    if (String(f.validation_status || "").trim() !== "validated" || !EXPORT_SEA_FREIGHT_PARTNER_FACT_KEYS.has(factKey)) return false;
    if (!request.id || String(f.request_id || "") !== String(request.id)) return false;
    return quotesSeaFreight(f, request.purpose_detail);
  }));
  if (offers.length === 0) return false;
  return lotIndexes.length < 2 || offers.some((o) => o.related_lot_index == null) ||
    lotIndexes.every((lot) => offers.some((o) => String(o.related_lot_index) === String(lot)));
}

/**
 * True only when an operator EXPLICITLY removed SEA_FREIGHT from an EXPORT_SENEGAL package.
 * Missing or unreadable facts/overrides → false: the requirement stays (fail-closed).
 */
export function exportSeaFreightExcluded(
  facts: Array<{ fact_key: string; value_text?: unknown; value_json?: unknown }> | null | undefined,
): boolean {
  const rows = facts ?? [];
  if (!isExportSenegal(rows)) return false;
  const overrides = rows.filter((f) => f.fact_key === "service.overrides")
    .map((f) => ({ fact_key: f.fact_key, value_json: f.value_json, value_text: typeof f.value_text === "string" ? f.value_text : undefined }));
  return resolveExplicitlyRemovedServiceKeys(readOverridesFromFacts(overrides)).has("SEA_FREIGHT");
}

/** A partner fact that only concerns the excluded freight; any other fact of the same reply still needs a review. */
export function isExcludedFreightFact(
  fact: { request_id?: string | null; fact_key?: string | null },
  excludedRequestIds: ReadonlySet<string>,
): boolean {
  const key = String(fact.fact_key ?? "").trim();
  return excludedRequestIds.has(String(fact.request_id ?? "")) &&
    (key === "cargo.freight_currency" || EXPORT_SEA_FREIGHT_PARTNER_FACT_KEYS.has(key));
}
