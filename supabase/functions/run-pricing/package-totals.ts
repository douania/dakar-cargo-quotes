/**
 * Lot 2.2 bis (T7) — report des prestations de la couche package dans les totaux.
 *
 * Règle métier (décision utilisateur du 24/12/2026) : une prestation ferme, facturable, comprise
 * dans le périmètre et affichée compte une seule fois dans son total. Une ligne à confirmer,
 * estimative, exclue ou dans une autre devise n'est jamais additionnée. Les doublons entre moteur
 * et package sont exclus en amont : seuls les services non couverts par le moteur sont demandés.
 */
import { confirmedXofAmount } from "../_shared/billable-amount.ts";
import { isInternalFeeServiceKey } from "../_shared/internal-fees.ts";
import { SERVICE_PRICING_UNAVAILABLE } from "../_shared/package-pricing-response.ts";
import { isLocalTransportDebours } from "../_shared/local-transport-debours.ts";

type Row = Record<string, unknown>;
const row = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};

/**
 * Montant ferme des prestations de la couche package hors honoraires internes (déjà comptés dans
 * `honoraires`) et hors transport local (déjà compté dans son propre poste de débours).
 */
export function sumFirmPackageServiceLines(lines: readonly unknown[] | null | undefined, feeLineCodes?: ReadonlySet<string> | null): number {
  let total = 0;
  for (const line of Array.isArray(lines) ? lines : []) {
    const canonical = row(row(line).canonical);
    if (canonical.origin_layer !== "package_enrichment" || isLocalTransportDebours(line)) continue;
    if (isInternalFeeServiceKey(canonical.service_key, feeLineCodes)) continue;
    const amount = confirmedXofAmount(line);
    if (amount > 0) total += amount;
  }
  return total;
}

/**
 * Ajoute une fois un montant de la couche package à son poste (`honoraires` ou `operationnel`)
 * et, s'ils sont présents, aux totaux de clôture `dap` / `ddp`.
 */
export function addPackageAmount(totals: Row, bucket: "honoraires" | "operationnel", amount: number): void {
  if (!(amount > 0)) return;
  const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
  totals[bucket] = (finite(totals[bucket]) ? totals[bucket] as number : 0) + amount;
  for (const field of ["dap", "ddp"]) if (finite(totals[field])) totals[field] = (totals[field] as number) + amount;
}

/**
 * T5 : quand le chiffrage des services échoue et qu'aucun montant n'est établi, il n'y a pas de
 * résultat partiel à conserver. Le calcul échoue (statut restauré, relance possible) au lieu
 * d'être enregistré comme réussi avec un total à zéro.
 */
export function assertSomethingPriced(lines: readonly unknown[] | null | undefined): void {
  const all = Array.isArray(lines) ? lines : [];
  if (all.some((line) => row(row(line).source).reserve_code === SERVICE_PRICING_UNAVAILABLE) &&
    !all.some((line) => confirmedXofAmount(line) !== 0)) {
    throw new Error(`${SERVICE_PRICING_UNAVAILABLE}: aucun service chiffré, calcul à relancer`);
  }
}
