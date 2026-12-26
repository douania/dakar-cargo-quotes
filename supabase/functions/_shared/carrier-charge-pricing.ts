/**
 * Lot 2.2 bis (F13) — frais armateur : quantité, prix unitaire et total d'un tarif.
 *
 * La quantité vient de la méthode déclarée par le tarif et des conteneurs du dossier, jamais de la
 * devise. Un montant en devise étrangère garde son prix unitaire, son unité, sa quantité et son total
 * d'origine, mais reste « à confirmer » : aucune conversion, aucune entrée dans le total en francs CFA.
 * Une quantité inconnue n'est jamais supposée égale à 1 : seul le prix unitaire est alors présenté.
 * `reason` est lisible par un client ; `technicalReason` reste dans la provenance interne. Module pur.
 */
import { FOREIGN_CURRENCY_RESERVE, isXofCurrency } from "./billable-amount.ts";
import { resolveContainerProfile } from "./dpw-dthc-tariff.ts";

type Box = { type?: unknown; quantity?: unknown };
export interface CarrierChargeQuantity { unit: "EVP" | "conteneur" | "BL"; quantity: number | null; issue: string | null }
export interface CarrierChargePrice {
  status: "FIRM" | "TO_CONFIRM";
  amount: number | null;
  quantity: number | null;
  unit: string | null;
  unitPrice: number | null;
  currency: string;
  reason: string | null;
  technicalReason: string | null;
  reserveCode: string | null;
}

/** L'EVP est une unité de longueur : la taille suffit, même si l'équipement n'est pas au barème. */
function evpFactor(type: unknown): number | null {
  const profile = resolveContainerProfile(type);
  if (profile) return profile.evp;
  const size = /^\s*(20|40|45)(?!\d)/.exec(String(type ?? ""))?.[1];
  return size === "20" ? 1 : size === "40" ? 2 : size === "45" ? 2.25 : null;
}

/** Nombre d'unités facturées par la méthode du tarif ; null si la méthode ne multiplie aucune quantité connue. */
export function carrierChargeQuantity(method: unknown, containers: readonly Box[] | null | undefined): CarrierChargeQuantity | null {
  const key = String(method ?? "").trim().toUpperCase();
  if (key === "PER_BL") return { unit: "BL", quantity: 1, issue: null }; // convention du calcul mono-lot : un connaissement
  if (key !== "PER_TEU" && key !== "PER_CNT" && key !== "PER_CONTAINER") return null;
  const unit = key === "PER_TEU" ? "EVP" as const : "conteneur" as const;
  if (!containers?.length) return { unit, quantity: null, issue: "aucun conteneur connu" };
  let total = 0;
  for (const box of containers) {
    const count = Number(box?.quantity), factor = unit === "EVP" ? evpFactor(box?.type) : 1;
    if (box?.quantity === null || box?.quantity === undefined || !Number.isFinite(count) || count <= 0) {
      return { unit, quantity: null, issue: "nombre de conteneurs inconnu" };
    }
    if (factor === null) return { unit, quantity: null, issue: `conteneur « ${String(box?.type ?? "") || "sans type"} » non pris en charge` };
    total += factor * count;
  }
  return { unit, quantity: total, issue: null };
}

const fr = (n: number) => new Intl.NumberFormat("fr-FR", Number.isInteger(n) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  .format(n).replace(/[\u202F\u00A0]/g, " ");
const plural = (unit: string, quantity: number) => unit === "conteneur" && quantity > 1 ? "conteneurs" : unit;

/** `hold` : réserve décidée par l'appelant (portée IMO, version en vigueur), avec son motif lisible et son motif interne. */
export function priceCarrierCharge(
  charge: Record<string, unknown>,
  containers: readonly Box[] | null | undefined,
  options: { firmEvidence: ReadonlySet<string>; scopeHold?: string | null; periodHold?: string | null },
): CarrierChargePrice {
  const method = String(charge.calculation_method ?? "").trim().toUpperCase();
  const evidence = String(charge.evidence_level ?? "").trim().toLowerCase();
  const raw = String(charge.currency ?? "XOF").trim().toUpperCase();
  const xof = isXofCurrency(charge.currency ?? null), currency = xof ? "XOF" : raw || "INCONNUE";
  const rate = charge.default_amount === null || charge.default_amount === undefined ? NaN : Number(charge.default_amount);
  const basis = carrierChargeQuantity(method, containers);
  const base = { quantity: basis?.quantity ?? null, unit: basis?.unit ?? null, currency };
  const hold = (reason: string, technicalReason: string): CarrierChargePrice =>
    ({ ...base, status: "TO_CONFIRM", amount: null, unitPrice: null, reason, technicalReason, reserveCode: null });

  if (options.scopeHold) return hold(options.scopeHold, "imo_goods_scope_unresolved");
  if (charge.is_variable === true) return hold("tarif variable, montant à demander à la compagnie", "is_variable=true");
  if (!Number.isFinite(rate) || rate <= 0) return hold("montant non renseigné au barème", "default_amount null ou invalide");
  if (!options.firmEvidence.has(evidence)) return hold("tarif non vérifié auprès de la compagnie", `evidence_level="${evidence}" (hors official/validated_internal)`);
  if (options.periodHold) return hold(options.periodHold, `effective_date=${String(charge.effective_date ?? "absente")}`);
  if (method === "PERCENTAGE") return hold("tarif en pourcentage, base de calcul à confirmer", `PERCENTAGE, base_reference="${String(charge.base_reference ?? "non défini")}"`);
  if (method === "PER_TONNE") return hold("tarif à la tonne, non contractualisé", "PER_TONNE non contractualisé");
  if (!basis) return hold("mode de calcul du tarif non reconnu", `méthode de calcul non gérée: ${method || "(vide)"}`);

  const readable = xof || /^[A-Z]{3}$/.test(currency);
  const unitText = `${fr(rate)} ${readable ? currency : "(devise non reconnue)"} par ${basis.unit}`;
  const technical = `currency="${raw}" ; méthode ${method} ; quantité ${basis.quantity ?? "inconnue"}${xof ? "" : " ; conversion non disponible dans run-pricing"}`;
  if (basis.quantity === null) {
    return { ...base, status: "TO_CONFIRM", amount: null, unitPrice: rate, reason: `${unitText}, total non établi : ${basis.issue}`, technicalReason: technical, reserveCode: xof ? null : FOREIGN_CURRENCY_RESERVE };
  }
  if (!readable) {
    return { ...base, status: "TO_CONFIRM", amount: null, unitPrice: rate, reason: `${unitText}, total non établi : devise du tarif à vérifier`, technicalReason: technical, reserveCode: FOREIGN_CURRENCY_RESERVE };
  }
  if (xof) return { ...base, status: "FIRM", amount: Math.round(rate * basis.quantity), unitPrice: rate, reason: null, technicalReason: null, reserveCode: null };
  const amount = Math.round(rate * basis.quantity * 100) / 100;
  return { ...base, status: "TO_CONFIRM", amount, unitPrice: rate, technicalReason: technical, reserveCode: FOREIGN_CURRENCY_RESERVE,
    reason: `${unitText} × ${fr(basis.quantity)} ${plural(basis.unit, basis.quantity)} = ${fr(amount)} ${currency}, sans conversion, hors total en francs CFA` };
}
