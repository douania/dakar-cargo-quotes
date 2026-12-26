/**
 * Lot 2.2 bis (F11) — famille DPW d'une estimation par scénario.
 *
 * La famille enregistrée par l'opérateur au dossier est reprise tant qu'elle reste applicable. Une hypothèse
 * automatique ne la remplace jamais ; seule une hypothèse explicite du scénario le peut, et c'est tracé.
 * Si les hypothèses la rendent inapplicable, la manutention est réservée. Module pur, aucune écriture.
 */
import { normalizeDpwDthcFamily, resolveContainerProfile, type DpwDthcFamily } from "./dpw-dthc-tariff.ts";

export const DTHC_FAMILY_KEY = "pricing.dthc_family";
export type ScenarioDthcOrigin = "OPERATOR_DECISION" | "DOSSIER_FACT" | "SCENARIO_ASSUMPTION";
export interface ScenarioDthcFamily {
  family: DpwDthcFamily;
  origin: ScenarioDthcOrigin;
  /** Famille du dossier explicitement remplacée par l'hypothèse du scénario. */
  replaces?: DpwDthcFamily;
  /** Le scénario change la marchandise sans redire la famille : BASIC / STANDARD ne sont plus démontrées. */
  commodity_changed?: boolean;
}
type FactRow = { fact_key: string; value_text?: unknown; value_number?: unknown; value_json?: unknown; source_type?: unknown; is_validated?: unknown };
type AssumptionRow = { assumed_fact_key?: unknown; assumed_value?: unknown };
const HUMAN = new Set(["operator", "manual_input", "operator_correction"]);
const COMMODITY_KEYS = ["cargo.description", "cargo.hs_code"];
const factValue = (fact: FactRow | undefined): unknown => typeof fact?.value_json === "string" ? fact.value_json : fact?.value_text ?? fact?.value_number ?? null;
const same = (a: unknown, b: unknown) => String(a ?? "").trim().toUpperCase() === String(b ?? "").trim().toUpperCase();

export function resolveScenarioDthcFamily(facts: readonly FactRow[], assumptions: readonly AssumptionRow[]): { decision: ScenarioDthcFamily | null; invalid: boolean } {
  const fact = facts.find((f) => f.fact_key === DTHC_FAMILY_KEY), assumed = assumptions.find((a) => String(a.assumed_fact_key ?? "").trim() === DTHC_FAMILY_KEY);
  const human = fact !== undefined && (fact.is_validated === true || HUMAN.has(String(fact.source_type ?? "")));
  const recorded = normalizeDpwDthcFamily(factValue(fact));
  if (assumed) {
    const family = normalizeDpwDthcFamily(assumed.assumed_value);
    if (!family) return { decision: null, invalid: true };
    return { decision: { family, origin: "SCENARIO_ASSUMPTION", ...(recorded && recorded !== family ? { replaces: recorded } : {}) }, invalid: false };
  }
  if (!recorded) return { decision: null, invalid: human && String(factValue(fact) ?? "").trim() !== "" };
  const commodityChanged = COMMODITY_KEYS.some((key) => {
    const before = factValue(facts.find((f) => f.fact_key === key)), after = assumptions.find((a) => String(a.assumed_fact_key ?? "").trim() === key);
    return after !== undefined && String(before ?? "").trim() !== "" && !same(before, after.assumed_value);
  });
  return { decision: { family: recorded, origin: human ? "OPERATOR_DECISION" : "DOSSIER_FACT", ...(commodityChanged ? { commodity_changed: true } : {}) }, invalid: false };
}

/** Relecture à la frontière du moteur : une décision illisible est refusée, jamais ignorée. */
export function assertScenarioDthcFamily(value: unknown): ScenarioDthcFamily | null {
  if (value === undefined || value === null) return null;
  const v = value as ScenarioDthcFamily;
  if (typeof value !== "object" || normalizeDpwDthcFamily(v.family) !== v.family || !["OPERATOR_DECISION", "DOSSIER_FACT", "SCENARIO_ASSUMPTION"].includes(v.origin)) {
    throw new Error("SCENARIO_DTHC_FAMILY_INVALID");
  }
  return v;
}

/** Motif d'incompatibilité entre la famille décidée et un lot du scénario ; null si elle s'applique. */
export function scenarioDthcFamilyConflict(decision: ScenarioDthcFamily, containerType: unknown, dangerous: boolean | null): string | null {
  const equipment = resolveContainerProfile(containerType)?.equipment, { family } = decision;
  const ordinary = family === "BASIC" || family === "STANDARD";
  if (family === "DANGEROUS") return dangerous === true ? null : "le lot n'est pas déclaré dangereux dans le scénario";
  if (dangerous === true) return "le lot est déclaré dangereux dans le scénario";
  if (equipment !== (ordinary ? "DRY" : family)) return `le conteneur ${String(containerType ?? "")} ne relève pas de cette famille`;
  if (ordinary && decision.commodity_changed) return "la marchandise du scénario n'est plus celle du dossier";
  return null;
}

export function scenarioDthcFamilyNote(decision: ScenarioDthcFamily): string {
  if (decision.origin === "OPERATOR_DECISION") return `Famille ${decision.family} reprise de la décision de l'opérateur enregistrée au dossier.`;
  if (decision.origin === "DOSSIER_FACT") return `Famille ${decision.family} reprise du dossier, non confirmée par un opérateur.`;
  return `Famille ${decision.family} choisie explicitement pour ce scénario${decision.replaces ? `, à la place de ${decision.replaces} au dossier` : ""}.`;
}
