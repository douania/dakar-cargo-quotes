/**
 * Lot 2.2 bis (T5) — lecture de la réponse de `price-service-lines` par run-pricing.
 *
 * Un service demandé reçoit soit sa réponse, soit une ligne « à confirmer » : une panne, une
 * réponse illisible, incomplète ou contradictoire ne fait jamais disparaître un service et ne
 * devient jamais un zéro. Les réponses valides sont conservées. Un nouveau calcul repart de
 * zéro : rien n'est cumulé d'un passage à l'autre.
 *
 * Une ligne n'est exploitable que si elle respecte le contrat de `price-service-lines` : montant,
 * devise, quantité, unité, explication et provenance connue, cohérents entre eux. Un montant sans
 * provenance n'est pas un tarif. Une réserve se reconnaît par la même règle que les totaux, le PDF
 * et l'e-mail (`isToConfirmLine`) : un statut qui y ressemble sans l'être est une provenance inconnue.
 */
import { isToConfirmLine } from "./quotation-line-status.ts";

type Row = Record<string, unknown>;
export interface RequestedService { id: string; service: string }
// deno-lint-ignore no-explicit-any
export type PricedServiceLine = any;

export const SERVICE_PRICING_UNAVAILABLE = "SERVICE_PRICING_UNAVAILABLE";

export interface PackagePricing {
  /** Corps JSON reçu, pour les contrôles stricts propres aux chiffrages partiels. */
  data: unknown;
  priced: PricedServiceLine[];
  /** Services demandés sans réponse exploitable. */
  unanswered: RequestedService[];
  /** Cause lisible de l'échec, ou null si chaque service a reçu une réponse. */
  failure: string | null;
  status: number | null;
  error: unknown;
}

/** Provenances émises avec un montant ; le suffixe `+modifiers` signale une majoration tarifaire. */
const PRICED_SOURCES = new Set([
  "client_override", "client_override_percentage", "catalogue_sodatra", "customs_tier", "customs_weight_tier",
  "fee_rule", "fee_rule_client", "local_transport_rate", "business_rule",
  "internal", "official", "historical", "fallback", // provenances admises par pricing_rate_cards
]);
/** Statuts émis sans montant : le service a répondu qu'il ne peut pas chiffrer. */
const UNPRICED_SOURCES = new Set(["no_match", "missing_quantity", "unknown_service", "invalid_currency", "invalid_quantity"]);
/** Ligne d'honoraires explicitement non applicable au dossier : ni montant, ni réserve. */
const SKIPPED_SOURCE = "fee_rule_skipped";

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

function hasConsistentProvenance(source: string, rate: number | null): boolean {
  if (source === SKIPPED_SOURCE) return rate === 0;
  // Une réserve peut porter un montant indicatif : son statut l'exclut déjà des totaux.
  if (isToConfirmLine({ source })) return true;
  if (UNPRICED_SOURCES.has(source)) return rate === null;
  return rate !== null && (PRICED_SOURCES.has(source.replace(/\+modifiers$/, "")) || /^port_tariffs:[^:]+:/.test(source));
}

/** La ligne respecte-t-elle le contrat de `price-service-lines` ? */
export function isUsablePricedLine(line: unknown): boolean {
  if (!line || typeof line !== "object" || Array.isArray(line)) return false;
  const l = line as Row;
  return typeof l.source === "string" && (l.rate === null || (finite(l.rate) && l.rate >= 0)) &&
    hasConsistentProvenance(l.source, l.rate as number | null) &&
    // Une devise vide ou inconnue reste lisible : elle sera réservée avec son montant d'origine.
    typeof l.currency === "string" && typeof l.explanation === "string" && typeof l.unit_used === "string" &&
    finite(l.confidence) && (l.quantity_used === null || (finite(l.quantity_used) && l.quantity_used >= 0)) &&
    // Un montant positif suppose une quantité réelle (1 pour un forfait). Seuls une réserve ou un vrai zéro s'en passent.
    (!(Number(l.rate) > 0) || Number(l.quantity_used) > 0 || isToConfirmLine({ source: l.source }));
}

/** L'enveloppe annonce-t-elle un chiffrage réussi, sans contradiction ? */
function isSuccessfulEnvelope(data: unknown): boolean {
  const body = data as Row | null;
  return !!body && typeof body === "object" && body.ok === true && body.success !== false && (body.error === undefined || body.error === null);
}

export function readPackagePricing(data: unknown, requested: readonly RequestedService[]): Pick<PackagePricing, "priced" | "unanswered" | "failure"> {
  const lines = (data as { data?: { priced_lines?: unknown } } | null)?.data?.priced_lines;
  if (!isSuccessfulEnvelope(data)) return { priced: [], unanswered: [...requested], failure: requested.length ? "réponse en échec" : null };
  if (!Array.isArray(lines)) return { priced: [], unanswered: [...requested], failure: requested.length ? "réponse illisible" : null };
  const priced: PricedServiceLine[] = [], unanswered: RequestedService[] = [];
  for (const service of requested) {
    const matches = lines.filter((line) => (line as Row | null)?.id === service.id);
    // Deux réponses pour un même service : aucune n'est choisie au hasard, aucune n'est cumulée.
    if (matches.length === 1 && isUsablePricedLine(matches[0])) priced.push(matches[0]); else unanswered.push(service);
  }
  return { priced, unanswered, failure: unanswered.length ? "réponse incomplète, invalide ou contradictoire" : null };
}

export async function requestPackagePricing(url: string, authHeader: string, body: Row, requested: readonly RequestedService[]): Promise<PackagePricing> {
  let status: number | null = null;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { Authorization: authHeader, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    status = response.status;
    if (!response.ok) {
      await response.body?.cancel();
      return { data: null, priced: [], unanswered: [...requested], failure: `service indisponible (${status})`, status, error: null };
    }
    const data = await response.json();
    return { data, ...readPackagePricing(data, requested), status, error: null };
  } catch (error) {
    return { data: null, priced: [], unanswered: [...requested], failure: "service injoignable ou réponse illisible", status, error };
  }
}

/** Ligne visible, sans montant, pour un service demandé dont le chiffrage a échoué. */
export function unavailableServiceLine(serviceKey: string, label: string, failure: string, bloc?: string): Row {
  const message = `${label} : chiffrage technique en échec (${failure}). Montant à confirmer, relancer le calcul.`;
  return {
    category: serviceKey, label, amount: null, currency: "XOF", type: "service_package", bloc,
    source: { type: "TO_CONFIRM", reference: SERVICE_PRICING_UNAVAILABLE, confidence: 0,
      reserve_code: SERVICE_PRICING_UNAVAILABLE, note: message },
    notes: message, quantity: null, unit: null, explanation: message,
  };
}
