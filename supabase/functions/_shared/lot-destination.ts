/**
 * Lot 2.2 bis (F10) — destination propre à chaque lot d'un même dossier.
 *
 * Un lot utilise la destination démontrée pour lui. Une destination du dossier ne vaut pour un lot que si
 * son caractère commun est établi : décision de l'opérateur, ou phrase du client visant tous les lots.
 * L'absence de mention dans les lots ne prouve rien (V2, B1) : voir `common-destination-evidence.ts`.
 * La destination d'un autre lot n'est jamais reprise ; sans preuve, ou en cas de contradiction avec une
 * décision humaine, elle reste inconnue et les prestations qui en dépendent sont réservées. Module pur.
 */
import { type ClientSource, commonDestinationStated, mentionsPlace as mentions, placeKey as key, reservedToAnotherLot, reservedToSomeLots, statesAnotherDelivery } from "./common-destination-evidence.ts";
import { resolveDocumentedCountry } from "./request-country.ts";

type Row = Record<string, unknown>;
export const LOT_DESTINATION_RESERVE = "LOT_DESTINATION_UNPROVEN";
export const LOT_DESTINATION_REQUIRED = "LOT_DESTINATION_REQUIRED";
/** Libellé transmis au moteur : reconnu comme aucune destination du barème, donc jamais tarifé. */
export const LOT_DESTINATION_UNKNOWN_LABEL = "Destination à confirmer";
/** Services de `price-service-lines` dont le prix dépend du lieu de livraison. */
export const DESTINATION_DEPENDENT_SERVICES: ReadonlySet<string> = new Set(["TRUCKING", "ON_CARRIAGE"]);
const CITY_KEYS = ["routing.destination_city", "routing.final_destination"] as const;
const HUMAN = new Set(["operator", "manual_input", "operator_correction"]);

const row = (value: unknown): Row => (typeof value === "object" && value !== null && !Array.isArray(value) ? value as Row : {});
const list = (value: unknown): Row[] => (Array.isArray(value) ? value.map(row) : []);
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** « Thiès, Sénégal » → ville et pays documenté ; null si le second élément n'est pas un pays connu. */
export function cityWithCountry(value: unknown): { city: string; country: string } | null {
  const parts = text(value).split(",").map((part) => part.trim());
  if (parts.length !== 2 || !parts[0] || /[;/\n]|\b(?:or|ou|via)\b/i.test(parts[0])) return null;
  const country = resolveDocumentedCountry(parts[1]);
  return country ? { city: parts[0], country: country.code } : null;
}
/** Une ville du Sénégal est désignée par son seul nom, comme au barème ; ailleurs le pays est conservé. */
export function deliveryCityName(value: unknown): string {
  const known = cityWithCountry(value);
  return known?.country === "SN" ? known.city : text(value);
}

export type LotDestinationStatus = "lot" | "common" | "unstated" | "unknown";
export interface LotDestination { destination: string | null; status: LotDestinationStatus; note: string | null }

/** Destination du dossier issue d'une décision humaine : saisie, ou extraction validée. */
const isHumanDecision = (f: Row): boolean => f.is_validated === true || HUMAN.has(text(f.source_type));
/** Destinations du dossier extraites automatiquement : elles seules demandent de relire le message du client. */
export const extractedDestinationFacts = (globalFacts: readonly unknown[]): Row[] =>
  globalFacts.map(row).filter((f) => CITY_KEYS.some((k) => k === f.fact_key) && !isHumanDecision(f));

/**
 * Destinations retenues, dans l'ordre des lignes. `unstated` : aucune ville citée nulle part dans le dossier.
 * `sources` : textes propres du client. Sans eux, aucune destination extraite n'est tenue pour commune.
 */
export function resolveLotDestinations(lines: readonly unknown[], globalFacts: readonly unknown[], sources: readonly ClientSource[] = []): LotDestination[] {
  const lotTexts = lines.map((value) => [text(row(value).segment_text), text(row(value).source_excerpt)]);
  const cited = new Set(statedDestinations(lines, globalFacts).map((name) => key(deliveryCityName(name))).filter(Boolean));
  const lots = lines.map((value, index) => {
    const line = row(value), meta = row(line.meta_json);
    const proven = new Map<string, string>(), unproven = new Map<string, string>();
    for (const fact of list(line.extracted_facts_json)) {
      if (!CITY_KEYS.some((k) => k === fact.key)) continue;
      const name = deliveryCityName(fact.value);
      if (name) (row(fact.location_evidence).status === "accepted" ? proven : unproven).set(key(name), name);
    }
    for (const proof of list(meta.routing_validation)) {
      const name = deliveryCityName(proof.rawValue);
      if (name && proof.status !== "accepted" && CITY_KEYS.some((k) => k === proof.key)) unproven.set(key(name), name);
    }
    // Destination que le client réserve à un autre lot, avant ou après l'avoir citée (V3) : elle ne prouve rien pour celui-ci.
    const texts = lotTexts[index], excluded = new Set<string>();
    for (const [place, name] of [...proven]) if (texts.some((segment) => reservedToAnotherLot({ place, segment, label: text(line.line_label), position: index + 1, count: lines.length,
      otherLots: lotTexts.filter((_, i) => i !== index).flat(), others: [...cited].filter((other) => other !== place), sources }))) {
      proven.delete(place); unproven.set(place, name); excluded.add(place);
    }
    for (const place of proven.keys()) unproven.delete(place);
    return { proven, unproven, texts, excluded };
  });

  const globals = CITY_KEYS.flatMap((factKey) => globalFacts.map(row).filter((f) => f.fact_key === factKey && deliveryCityName(f.value_text)))
    .map((f) => ({ name: deliveryCityName(f.value_text), human: isHumanDecision(f), typed: HUMAN.has(text(f.source_type)), excerpt: text(f.source_excerpt) }));
  const decided = globals.filter((g) => g.human), stated = decided.length ? decided : globals;
  const names = new Map(stated.map((g) => [key(g.name), g.name]));
  const candidate = names.size === 1 ? { place: [...names.keys()][0], name: [...names.values()][0], human: decided.length > 0, typed: stated.some((g) => g.typed) } : null;
  const ownPlaces = new Set(lots.flatMap((lot) => [...lot.proven.keys()]));

  let common = false;
  // Valider un extrait réservé à un lot n'en étend pas la portée ; une saisie de l'opérateur vaut pour le dossier.
  const reserved = stated.some((g) => !g.typed && mentions(key(g.excerpt), key(g.name)) && reservedToSomeLots(g.excerpt, lines.length));
  if (candidate?.human) common = !reserved && [...ownPlaces].every((place) => place === candidate.place);
  else if (candidate) common = stated.some((g) => commonDestinationStated({ place: candidate.place, excerpt: g.excerpt, sources, lots: lots.map((lot) => lot.texts) }));
  const nothingStated = !globals.length && lots.every((lot) => !lot.proven.size && !lot.unproven.size);
  const unknown = (note: string): LotDestination => ({ destination: null, status: "unknown", note });

  return lots.map((lot) => {
    if (nothingStated) return { destination: null, status: "unstated", note: null };
    if (lot.proven.size > 1) return unknown(`Le lot cite plusieurs destinations (${[...lot.proven.values()].join(", ")}) : destination à confirmer.`);
    if (lot.proven.size === 1) {
      const [place, name] = [...lot.proven][0];
      if (candidate?.human && !reserved && candidate.place !== place) {
        return unknown(`La destination du lot (${name}) contredit celle retenue par l'opérateur pour le dossier (${candidate.name}) : destination à confirmer.`);
      }
      return { destination: name, status: "lot", note: null };
    }
    // Seule une saisie de l'opérateur peut rendre au lot une destination que le client réserve ailleurs.
    if (candidate && !candidate.typed && lot.excluded.has(candidate.place)) return unknown(`Le client semble réserver ${candidate.name} à un autre lot : destination à confirmer.`);
    const proposal = [...lot.unproven].find(([place]) => place !== candidate?.place);
    const elsewhere = candidate !== null && lot.texts.some((t) => statesAnotherDelivery(t, candidate.place));
    if (candidate && common && (candidate.human || (!proposal && !elsewhere))) return { destination: candidate.name, status: "common", note: null };
    if (proposal) return unknown(`Destination proposée pour le lot (${proposal[1]}) insuffisamment prouvée : destination à confirmer.`);
    if (candidate && !common && (!candidate.human || reserved)) return unknown(`Le dossier cite ${candidate.name}, sans preuve que cette destination vaut pour ce lot : destination à confirmer. Si elle vaut pour tous les lots, la saisir comme destination du dossier.`);
    return unknown("Aucune destination démontrée pour ce lot : destination à confirmer.");
  });
}

/** Toutes les destinations citées dans le dossier, prouvées ou non : sert à détecter un transit possible. */
export function statedDestinations(lines: readonly unknown[], globalFacts: readonly unknown[]): string[] {
  const isCity = (value: unknown) => CITY_KEYS.some((k) => k === value);
  return [
    ...globalFacts.map(row).filter((f) => isCity(f.fact_key)).map((f) => text(f.value_text)),
    ...lines.map(row).flatMap((line) => [
      ...list(line.extracted_facts_json).filter((f) => isCity(f.key)).map((f) => text(f.value)),
      ...list(row(line.meta_json).routing_validation).filter((p) => isCity(p.key)).map((p) => text(p.rawValue)),
    ]),
  ].filter(Boolean);
}

/** Trajet affiché pour l'ensemble : la destination commune, sinon chaque lot est nommé. */
export function describeLotDestinations(lots: ReadonlyArray<{ lot_index: unknown; destination: string | null }>): string {
  const shown = lots.map((lot) => lot.destination ?? "destination à confirmer");
  if (new Set(shown.map(key)).size === 1) return shown[0];
  return lots.map((lot, i) => `Lot ${lot.lot_index} : ${shown[i]}`).join(" ; ");
}

/** Trajets par lot d'une version, seulement s'ils diffèrent. Les versions antérieures n'en portent pas. */
export function distinctLotRoutes(lotsValue: unknown): Array<{ label: string; origin: string; destination: string }> {
  const lots = list(lotsValue), routes = lots.map((lot) => row(lot.routing));
  if (lots.length < 2 || routes.some((route) => !("destination" in route))) return [];
  const result = routes.map((route, i) => ({ label: `Lot ${lots[i].lot_index}`, origin: text(route.origin), destination: text(route.destination) || "destination à confirmer" }));
  return new Set(result.map((r) => `${key(r.origin)}|${key(r.destination)}`)).size > 1 ? result : [];
}
