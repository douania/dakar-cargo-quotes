/**
 * Lot 2.2 bis (T2) — compatibilité entre l'unité d'un prix unitaire et la quantité qu'il multiplie.
 *
 * Un prix « par voyage » ne multiplie ni des tonnes ni des conteneurs. La compatibilité doit être
 * démontrée : unités identiques, ou forfait pour un seul dossier. Toute autre association, ou une
 * unité absente, laisse le tarif sans montant. Les seules conversions admises sont celles déjà
 * appliquées par la règle de quantité (kilogrammes en tonnes, conteneurs en EVP). Module pur.
 */
const UNIT_FAMILIES: Record<string, string> = {
  tonne: "TON", tonnes: "TON", ton: "TON", tons: "TON", t: "TON",
  kg: "KG", kgs: "KG", kilogramme: "KG", kilogrammes: "KG",
  evp: "EVP", teu: "EVP", teus: "EVP",
  conteneur: "CONTAINER", conteneurs: "CONTAINER", container: "CONTAINER", containers: "CONTAINER", cnt: "CONTAINER",
  voyage: "VOYAGE", voyages: "VOYAGE", trip: "VOYAGE", trips: "VOYAGE",
  forfait: "FILE", flat: "FILE", dossier: "FILE", file: "FILE",
};

/** Unité normalisée (« per_tonne », « FCFA/TONNE » → TON) ; unité inconnue conservée telle quelle ; absente → null. */
export function unitFamily(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const unit = raw.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase()
    .replace(/^(?:xof|f\s?cfa|cfa)\s*\/\s*/, "").replace(/^(?:per|par)[\s_-]+/, "").trim();
  return unit === "" ? null : UNIT_FAMILIES[unit] ?? unit;
}

const MEASURED = new Set(["TON", "KG", "EVP", "CONTAINER"]);
const BASIS_FAMILY: Record<string, string> = { TONNE: "TON", KG: "KG", EVP: "EVP" };

export interface RuleQuantity {
  quantity_used: number | null; unit_used: string;
  /** Base de la règle appliquée ; absente quand aucune règle ne définit la quantité. */
  basis?: string;
  quantity_unknown?: true;
}

/** Quantité connue de la règle, sans tarif en regard ; null si elle est inconnue. */
export function knownQuantity(computed: RuleQuantity): number | null {
  const quantity = Number(computed.quantity_used);
  return computed.quantity_unknown || !(quantity > 0) || !Number.isFinite(quantity) ? null : quantity;
}

/** Quantité qui peut multiplier un prix unitaire exprimé dans `tariffUnit`, sinon null. */
export function multiplierFor(computed: RuleQuantity, tariffUnit: unknown): number | null {
  const quantity = knownQuantity(computed), tariff = unitFamily(tariffUnit), used = unitFamily(computed.unit_used);
  if (quantity === null || tariff === null) return null;
  const measured = BASIS_FAMILY[computed.basis ?? ""];
  // Tonnes, kilogrammes, EVP : la règle doit annoncer l'unité qu'elle calcule réellement.
  if (measured) return used === measured && tariff === measured ? quantity : null;
  if (computed.basis === "COUNT") {
    return used !== null && used === tariff && !["TON", "KG", "EVP", "FILE"].includes(used) ? quantity : null;
  }
  // Sans règle, ou au forfait : un seul dossier. Aucune mesure n'est supposée égale à 1.
  if (tariff === "FILE") return quantity;
  return computed.basis === "FLAT" && used === tariff && !MEASURED.has(tariff) ? quantity : null;
}
