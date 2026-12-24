/**
 * Lot 2.2 bis — règle unique « quel montant peut entrer dans un total confirmé ».
 *
 * Un total est en francs CFA (XOF, alias FCFA / CFA). Une ligne y compte une seule fois si elle
 * est ferme et dans cette devise. Une ligne à confirmer, dans une autre devise ou sans montant
 * n'y entre jamais ; elle garde son montant, sa devise et sa source pour rester vérifiable.
 * Le signal de réserve est le type de source `TO_CONFIRM`, déjà respecté par les totaux, la
 * qualification du devis, les versions, le PDF, l'e-mail et les écrans. Module pur, sans I/O.
 */
import { isToConfirmLine } from "./quotation-line-status.ts";

type Row = Record<string, unknown>;
const row = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};

const XOF_ALIASES = new Set(["XOF", "FCFA", "CFA"]);

/**
 * Devise non renseignée (`null` / `undefined`) = franc CFA : contrat historique des lignes internes.
 * Une devise renseignée n'est en francs CFA que si elle est reconnue : symbole, code numérique,
 * texte vide ou inconnu ne deviennent jamais XOF. Seuls espaces et points sont ignorés (« F CFA »).
 */
export function isXofCurrency(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  return typeof value === "string" && XOF_ALIASES.has(value.toUpperCase().replace(/[\s.]/g, ""));
}

/** Montant de la ligne dans un total confirmé en francs CFA ; 0 si elle ne doit pas y entrer. */
export function confirmedXofAmount(line: unknown): number {
  const l = row(line);
  if (isToConfirmLine(line) || !isXofCurrency(l.currency) || l.amount === null || l.amount === undefined) return 0;
  const amount = Number(l.amount);
  return Number.isFinite(amount) ? amount : 0;
}

/** Marque une ligne « à confirmer » en conservant montant, devise, référence et type d'origine. */
export function reserveLine<T>(line: T, code: string, message: string): T {
  const l = row(line), source = typeof l.source === "string" ? { type: l.source } : row(l.source);
  return {
    ...l,
    source: { ...source, type: "TO_CONFIRM", confidence: 0, original_type: source.type ?? null, reserve_code: code, note: message },
    notes: [l.notes, message].filter((part) => typeof part === "string" && part.trim() !== "").join(" — "),
  } as T;
}

export const FOREIGN_CURRENCY_RESERVE = "FOREIGN_CURRENCY_NOT_CONVERTED";

/** Un montant connu dans une autre devise est conservé tel quel, jamais converti ni additionné. */
export function reserveForeignCurrencyLine<T>(line: T): T {
  const l = row(line);
  if (isXofCurrency(l.currency) || isToConfirmLine(line) || l.amount === null || l.amount === undefined) return line;
  return reserveLine(line, FOREIGN_CURRENCY_RESERVE,
    `Montant d'origine : ${l.amount} ${String(l.currency).trim() || "(devise vide)"}. Aucune conversion n'est appliquée : poste à confirmer, exclu du total en FCFA.`);
}

type Reason = { code: string; message: string };
const PARTIAL_RESERVES = new Set(["SERVICE_PRICING_UNAVAILABLE", "CUSTOMS_ARTICLES_MISSING"]);

/**
 * Qualification d'un calcul qui contient des postes réservés : jamais « ferme et complet ».
 * `partial` si un service ou un article demandé n'a pas pu être calculé, sinon `provisional`.
 * Une qualification déjà posée garde son niveau s'il est plus prudent, et tous ses motifs.
 */
export function qualifyReservedLines(previous: unknown, lines: readonly unknown[] | null | undefined): Row | null {
  const reserved = (Array.isArray(lines) ? lines : []).filter(isToConfirmLine);
  if (!reserved.length) return previous && typeof previous === "object" ? previous as Row : null;
  const before = row(previous), reasons: Reason[] = Array.isArray(before.reasons) ? [...before.reasons] : [];
  const add = (code: string, message: string) => {
    if (!reasons.some((r) => r.code === code && r.message === message)) reasons.push({ code, message });
  };
  let partial = before.level === "partial";
  for (const line of reserved) {
    const source = row(row(line).source), code = source.reserve_code;
    if (typeof code !== "string") continue;
    partial ||= PARTIAL_RESERVES.has(code);
    if (PARTIAL_RESERVES.has(code)) add(code, String(source.note ?? code));
  }
  if (!reasons.some((r) => r.code === "RATE_PENDING_CONFIRMATION")) {
    add("RATE_PENDING_CONFIRMATION", "Au moins un poste tarifaire est en attente de confirmation (TO_CONFIRM).");
  }
  return { ...before, level: partial ? "partial" : "provisional", reasons, firmTotalPolicy: "excludes_reserved_items" };
}

/** Tarif en vigueur à la date donnée (AAAA-MM-JJ). Une date d'effet absente ou invalide ne prouve rien. */
export function isTariffInForce(tariff: unknown, today: string): boolean {
  const t = row(tariff);
  const day = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
  const from = day(t.effective_date), to = day(t.expiry_date);
  if (from === null || from > today) return false;
  return t.expiry_date === null || t.expiry_date === undefined || (to !== null && to >= today);
}

/**
 * Tarif en vigueur parmi les lignes d'un même poste : la plus récente fait foi. Lignes présentes
 * mais périmées ou futures, ou montants divergents à la même date : aucun tarif, motif explicite.
 * `terms` donne ce qui doit être identique pour que deux lignes de même date soient équivalentes.
 */
export function selectCurrentTariff<T>(rows: readonly T[], today: string, terms: (tariff: T) => unknown = (t) => row(t).amount): { tariff: T | null; reason: string | null } {
  if (rows.length === 0) return { tariff: null, reason: null };
  const since = (tariff: T) => String(row(tariff).effective_date).slice(0, 10);
  const inForce = rows.filter((tariff) => isTariffInForce(tariff, today));
  if (inForce.length === 0) return { tariff: null, reason: "Tarif enregistré hors période de validité" };
  const newest = inForce.map(since).sort().pop();
  const latest = inForce.filter((tariff) => since(tariff) === newest);
  return new Set(latest.map((tariff) => JSON.stringify(terms(tariff) ?? null))).size === 1
    ? { tariff: latest[0], reason: null }
    : { tariff: null, reason: "Plusieurs tarifs différents en vigueur à la même date" };
}

/**
 * Frais armateur applicables : un par code et désignation. Une version remplacée ou un doublon
 * n'est jamais ajouté une seconde fois ; un frais sans version applicable garde son motif.
 */
export function selectCurrentCarrierCharges<T>(rows: readonly T[], today: string): Array<{ charge: T; reason: string | null }> {
  const key = (charge: T) => ["carrier", "charge_code", "operation_type"].map((k) => String(row(charge)[k] ?? "").toUpperCase()).join("|");
  const result: Array<{ charge: T; reason: string | null }> = [];
  for (const code of new Set(rows.map(key))) {
    const versions = rows.filter((charge) => key(charge) === code);
    const current = versions.filter((charge) => isTariffInForce(charge, today));
    const newest = current.map((charge) => String(row(charge).effective_date)).sort().pop();
    const kept = newest ? current.filter((charge) => row(charge).effective_date === newest) : versions.slice(0, 1);
    for (const name of new Set(kept.map((charge) => row(charge).charge_name))) {
      const same = kept.filter((charge) => row(charge).charge_name === name);
      const { tariff, reason } = selectCurrentTariff(same, today, (c) => ["default_amount", "calculation_method", "currency", "is_variable"].map((k) => row(c)[k]));
      result.push({ charge: tariff ?? same[0], reason });
    }
  }
  return result;
}
