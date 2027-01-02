/**
 * Lot 2.2 bis V4 (B2/F12) — le montant validé d'une réponse partenaire est-il celui du fret MARITIME ?
 *
 * Nommer le maritime ne suffit pas : le partenaire peut chiffrer l'aérien et laisser le maritime sur demande.
 * La réponse est découpée par mode de transport ; le montant validé doit se trouver dans une partie maritime
 * qui n'est pas annoncée indisponible, et dans aucune autre. Dans le doute, l'offre ne couvre pas le fret.
 * Si la réponse ne nomme aucun mode, la demande envoyée au partenaire décide. Module pur.
 */
type Mode = "SEA" | "AIR" | "LAND";
const WORDS: Record<Mode, string> = {
  SEA: "SEA|OCEAN|MARITIMES?|MER|VESSEL|NAVIRE",
  AIR: "AIR|AIRFREIGHT|AERIEN(?:NE)?S?|AVION|AWB|PLANE|FLIGHT|COURIER|DHL|FEDEX",
  LAND: "ROAD|ROUTIERE?S?|PAR (?:LA )?ROUTE|TRUCK\\w*|CAMIONS?|RAIL|FERROVIAIRES?",
};
const MODE = new RegExp(`\\b(?:(${WORDS.SEA})|(${WORDS.AIR})|(${WORDS.LAND}))\\b`, "g");
/** Tarif non donné : sur demande, indisponible, à confirmer… */
const STATUS = "(?:UP)?ON REQUEST|SUR DEMANDE|INDISPONIBLES?|UNAVAILABLE|(?:NOT|NON|PAS) (?:AVAILABLE|DISPONIBLES?|QUOTED|OFFERED|POSSIBLE|INCLUDED|COTEE?S?|PROPOSEE?S?|INCLUSE?S?|COMPRISE?S?)|N\\/A|TB[ACD]|TO BE (?:CONFIRMED|ADVISED|QUOTED)|" +
  "A (?:CONFIRMER|COTER|PRECISER|VENIR|SUIVRE|DEFINIR)|EN ATTENTE|PENDING|TO FOLLOW|PLEASE ASK|CANNOT|CAN NOT|UNABLE|DO(?:ES)? NOT|DON.T|IMPOSSIBLE|SUSPEND\\w*|REFUS\\w*|DECLINED?|NE \\w+ (?:\\w+ )?PAS|N.\\w+ PAS|AUCUNE?|PLUS TARD|ULTERIEUREMENT|LATER|" +
  "(?:NO|PAS DE|AUCUN) (?:SPACE|PLACE|SERVICE|VESSEL|NAVIRE|DEPARTS?|SAILINGS?|OFFER|OFFRE|RATES?|TARIFS?)|(?:IS|ARE|EST|SONT) (?:FULL|COMPLETS?)|FULLY BOOKED|A?WAITING|EN COURS|ON HOLD";
/** Service évoqué sans prix : « maritime possible », « option maritime ». */
const EVOKED = /\b(?:POSSIBLES?|POSSIBILITY|POSSIBILITE|OPTION|CAN BE|PEUT ETRE)\b/;
const UNQUOTED = new RegExp(`(?:^|[^A-Z])(?:${STATUS})(?![A-Z])`);
const ONLY_STATUS = new RegExp(`^[^A-Z0-9]*(?:(?:RATE|TARIF|PRICE|PRIX|IS|EST) )?(?:${STATUS})[^A-Z0-9]*$`);
const EXCLUDED = /^[^A-Z0-9]*(?:HORS|SANS|EXCL\w*|WITHOUT|INSTEAD|AU LIEU|NOT INCLUDING|NON INCLUS|PAS DE|PAS D.|NO(?![.°º]| ?\d))(?![A-Z])/;
const CURRENCY = "(?:USD|EUR|XOF|FCFA|F ?CFA|CFA|GBP|CNY|€|\\$)";
const PRICED = new RegExp(`${CURRENCY} ?\\d|\\d ?${CURRENCY}`);
const NUMBER = /\d{1,3}(?:[ '’.,]\d{3})+(?:[.,]\d{1,2})?(?!\d)|\d+(?:[.,]\d+)?/g;

const plain = (value: unknown): string => (typeof value === "string" ? value : "").normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().replace(/[_\t\u00a0\u202f ]+/g, " ");
const modes = (content: string): Set<Mode> => new Set([...content.matchAll(MODE)].map((m): Mode => (m[1] ? "SEA" : m[2] ? "AIR" : "LAND")));
/** Nombres écrits dans un texte ; « 1.200 » peut valoir 1 200 ou 1,2 : les deux lectures sont gardées. */
const numbers = (content: string): number[] => [...content.matchAll(NUMBER)].flatMap(([raw]) => {
  const decimal = Number(raw.replace(/[ '’]/g, "").replace(",", ".")), grouped = /^(.*?)(?:[.,](\d{1,2}))?$/.exec(raw)!;
  return [decimal, Number(`${grouped[1].replace(/\D/g, "")}.${grouped[2] ?? 0}`)].filter(Number.isFinite);
});
const cites = (content: string, amounts: readonly number[]): boolean => numbers(content).some((n) => amounts.some((a) => Math.abs(n - a) < 0.005));

const SEPARATOR = /[\r\n]+|(?<=[.!?])\s+|[;|()]|,\s|\s[-–—/]\s|\s(?=(?:AND|ET|OR|OU|BUT|MAIS|HORS|SANS|EXCL\w*|WITHOUT|INSTEAD|AU LIEU|NOT INCLUDING|NON INCLUS)\b)/;
interface Part { mode: Mode | null; clauses: string[]; unquoted: boolean; glued: boolean }
/** Réponse découpée par mode : chaque partie va d'un mode de transport au suivant. */
function parts(excerpt: string): Part[] {
  const result: Part[] = [{ mode: null, clauses: [], unquoted: false, glued: false }];
  for (const clause of plain(excerpt).split(SEPARATOR).map((c) => c.trim()).filter(Boolean)) {
    const found = [...clause.matchAll(MODE)].map((m) => ({ at: m.index!, mode: (m[1] ? "SEA" : m[2] ? "AIR" : "LAND") as Mode }));
    const turns = found.filter((m, i) => i === 0 || m.mode !== found[i - 1].mode);
    if (turns.length === 0) {
      const current = result[result.length - 1], title = current.clauses[0];
      // Juste après un mode cité sans prix, un statut porte sur ce mode ; plus loin, seulement s'il est seul (« sur demande »).
      if (ONLY_STATUS.test(clause) || (current.mode && current.clauses.length === 1 && !/\d/.test(title + clause) && UNQUOTED.test(clause))) current.unquoted = true;
      else if (EXCLUDED.test(clause)) continue; // « hors THC » ne dit rien du fret
      current.clauses.push(clause);
    }
    turns.forEach(({ at, mode }, i) => {
      const own = clause.slice(i === 0 ? 0 : at, turns[i + 1]?.at);
      result.push({ mode, clauses: [own], unquoted: UNQUOTED.test(own) || (i === 0 && EXCLUDED.test(own)) || (EVOKED.test(own) && !/\d/.test(own)), glued: turns.length > 1 });
    });
  }
  return result;
}

/** Montants écrits à côté d'une devise ; un signe moins collé au nombre ou à la devise est conservé. */
const MONEY = new RegExp(`(-? ?)${CURRENCY} ?(-?)(${NUMBER.source})|(^-? ?|(?<![A-Z0-9])-)?(${NUMBER.source}) ?${CURRENCY}(?![A-Z])`, "g");
function money(content: string): number[] {
  return [...content.matchAll(MONEY)].flatMap((m) => {
    const sign = `${m[1] ?? ""}${m[2] ?? ""}${m[4] ?? ""}`.includes("-") ? -1 : 1;
    return numbers(m[3] ?? m[5]).map((n) => sign * n);
  });
}
/**
 * Montant validé par l'opérateur, nombre ou texte : fini, strictement positif et reconnaissable comme un montant.
 * Null sinon. L'extrait source ne remplace jamais un montant validé absent, nul ou contredit par son propre texte.
 */
export function validatedAmounts(value: unknown, wording: unknown): number[] | null {
  const content = plain(wording).trim(), written = /^[\d .,'’]+$/.test(content) ? numbers(content) : money(content);
  if (written.some((n) => n <= 0)) return null;
  if (value === null || value === undefined) return written.length ? written : null;
  const amount = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return !written.length || written.some((n) => Math.abs(n - amount) < 0.005) ? [amount] : null;
}

/** À quel mode un texte attribue-t-il le montant ? « refused » : autre mode, indisponible, contradictoire ou ambigu. */
function attribution(wording: unknown, amounts: readonly number[]): "sea" | "neutral" | "refused" {
  const content = typeof wording === "string" ? wording : "", all = parts(content), stated = money(plain(content));
  const found = (part: Part) => part.clauses.some((clause) => !UNQUOTED.test(clause) && cites(clause, amounts));
  const sea = all.filter((part) => part.mode === "SEA"), other = all.filter((part) => part.mode !== null && part.mode !== "SEA"), before = all[0];
  if (stated.length && stated.every((n) => n <= 0)) return "refused";
  if (!sea.length && !other.length) {
    return (before.unquoted || before.clauses.some((c) => UNQUOTED.test(c))) && !found(before) ? "refused" : "neutral";
  }
  const quoted = sea.filter((part) => !part.unquoted);
  if (!quoted.length) return "refused";
  // Un autre mode cité sans tarif, avant le maritime ou dans la même phrase : le montant pourrait être le sien.
  const firstSea = all.indexOf(sea[0]);
  if (other.some((part) => !part.unquoted && !part.clauses.some((c) => /\d/.test(c)) && (part.glued || all.indexOf(part) < firstSea))) return "refused";
  if (other.some((part) => part.clauses.some((clause) => cites(clause, amounts)))) return "refused";
  if (quoted.some(found)) return "sea";
  // Montant absent du texte cité, ou placé avant tout mode : admis seulement si le maritime est seul en cause.
  return sea.length === quoted.length && other.every((part) => part.unquoted && !part.clauses.some((c) => PRICED.test(c))) && (!found(before) || !other.length) ? "sea" : "refused";
}

/** Règle unique : un montant validé, dont ni la valeur ni l'extrait ne disent qu'il s'agit d'autre chose que du maritime. */
export function quotesSeaFreight(
  fact: { fact_key?: unknown; source_excerpt?: unknown; proposed_value_number?: unknown; proposed_value_text?: unknown },
  requestDetail: unknown,
): boolean {
  const amounts = validatedAmounts(fact.proposed_value_number, fact.proposed_value_text);
  if (amounts === null) return false;
  const read = [fact.proposed_value_text, fact.source_excerpt].map((wording) => attribution(wording, amounts));
  if (read.includes("refused")) return false;
  if (read.includes("sea")) return true;
  // Aucun mode écrit par le partenaire : la demande qui lui a été envoyée décide.
  const asked = modes(plain(requestDetail)), key = String(fact.fact_key ?? "").trim();
  if (asked.has("SEA")) return !asked.has("AIR") || key.includes("sea_freight");
  return asked.size === 0 && key !== "cargo.freight_rate_per_kg";
}
