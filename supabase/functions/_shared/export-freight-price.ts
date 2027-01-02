/**
 * Fret maritime export : le coût d'achat et le prix de vente sont deux choses distinctes.
 *
 * - L'achat est l'offre partenaire maritime validée du dossier. Il est repris tel quel (montant, devise, unité
 *   écrite), jamais multiplié, converti ni choisi au hasard. C'est une information interne.
 * - La vente est une décision commerciale explicite. Le catalogue et le tarif contractuel sont seulement signalés
 *   à l'opérateur : ni l'un ni l'autre ne devient un montant ferme.
 *
 * L'offre est relue et comparée à son empreinte à chaque étape (calcul, lecture, décision, version) : une offre
 * supprimée, remplacée ou modifiée invalide l'ancienne base. Règles pures ; seules `read…` et `assert…` lisent la base.
 */
import { isXofCurrency } from "./billable-amount.ts";
import { EXPORT_SEA_FREIGHT_PARTNER_FACT_KEYS, EXPORT_SEA_FREIGHT_REQUEST_PURPOSE } from "./partner-gap-policy.ts";
import { quotesSeaFreight, validatedAmounts } from "./sea-freight-offer.ts";

type Row = Record<string, unknown>;
const row = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const text = (value: unknown): string => typeof value === "string" ? value.trim() : "";

export const SEA_FREIGHT_SERVICE = "SEA_FREIGHT";
export const SEA_FREIGHT_SALE_RESERVE = "SEA_FREIGHT_SALE_PRICE_TO_CONFIRM";
export const EXPORT_FREIGHT_OFFER_CHANGED = "EXPORT_FREIGHT_OFFER_CHANGED";
/** Seul texte du fret qui peut être imprimé : il ne dit rien de l'achat, du catalogue ni du partenaire. */
export const SEA_FREIGHT_SALE_NOTE = "Fret maritime : prix à confirmer.";
const STALE_MESSAGE = "L'offre de fret maritime a changé depuis le calcul : relancez le calcul, puis créez une nouvelle version source avant toute décision.";
const AMBIGUOUS_NOTE = "L'offre contient plusieurs montants ou conditions de fret : demandez au partenaire une offre unique, validez-la et retenez-la.";
const LEGACY_MESSAGE = "Ce calcul reprend un prix de fret du catalogue, sans l'offre partenaire : relancez le calcul, puis créez une nouvelle version source.";

/** freight_ton : tonne ou m³, au plus élevé (W/M) ; unit : autre unité écrite (palette, colis, voyage…). */
export type FreightUnit = "total" | "container" | "teu" | "kg" | "tonne" | "m3" | "freight_ton" | "unit" | "unspecified";
/** Tarif négocié client relevé en base. Ni la route ni la validation n'y figurent : un humain doit les attester. */
export interface FreightContract {
  override_id: string; client_code: string; pricing_mode: "FIXED" | "UNIT_RATE"; base_price: number; min_price: number;
  currency: string | null; mode_scope: string | null; valid_from: string | null; valid_to: string | null;
}
/** Achat constaté au moment du calcul. Interne : ne doit figurer dans aucun document ni message destiné au client. */
export interface FreightPurchase {
  schema_version: 1;
  /** known : un montant ; ambiguous : plusieurs montants dans l'offre ; unselected : offres concurrentes ; missing : aucune offre. */
  status: "known" | "ambiguous" | "unselected" | "missing";
  lot_index: number | null;
  /** case : l'offre vaut pour tout le dossier, à ne compter qu'une fois ; lot : pour ce lot seulement. */
  coverage: "case" | "lot" | null;
  request_id: string | null; fact_id: string | null;
  amount: number | null; currency: string | null; unit: FreightUnit;
  validated_at: string | null;
  note: string | null;
  fingerprint: string;
  /** Écart seulement entre deux totaux en francs CFA de même portée ; sinon `gap_reason` dit pourquoi il manque. */
  catalogue: { amount: number; currency: string | null; unit?: string | null; quantity?: number | null; gap_xof: number | null; gap_reason?: string | null } | null;
  contract: FreightContract | null;
}
export interface FreightOffers { requests: Row[]; facts: Row[] }

// ───────────────────────────── Lecture de l'offre ─────────────────────────────
const plain = (value: unknown): string => text(value).normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().replace(/[\s\u00a0\u202f]+/g, " ");
/**
 * « Forfait » dit que le prix est ferme, pas ce qu'il couvre : « forfait par 40' » reste un prix unitaire. Seuls « global »
 * et « total » affirment une portée ; affirmée en même temps qu'une unité, elle n'est pas établie.
 */
const LUMP = /\b(?:FORFAIT(?:AIRE)?S?|LUMP ?-?SUM)\b/, WHOLE = /\b(?:GLOBALE?|TOTALE?|FORFAIT (?:DU |POUR LE )?DOSSIER)\b/;
const PER = "(?:\\/|\\b(?:PAR|PER|EACH|CHAQUE|LE|LA|LES|THE|A|AU|BY|OU|OR)\\s|\\b(?:PRIX|TARIF|TAUX|PRICE|RATE) (?:DU |DE |OF |D'(?=UN))|\\bL'|\\b(?:UNITE|BASE) ?[:=]? ?)\\s?";
/** Mots qui ne disent rien d'autre qu'une base de prix. « Le », « à » ou « les » peuvent aussi introduire la cargaison. */
const STRICTLY_PER = "(?:\\/|@|\\b(?:PAR|PER|EACH|CHAQUE)\\s|\\bBASE ?[:=]? ?)\\s?";
const KIND = "(?:DV|DC|DRY|GP|HC|HQ|OT|FR|RF|RH|TK|TANK)(?![A-Z])";
/** Taille d'un conteneur : 20', 40 ft, 45 pieds, 40HC… Une apostrophe suivie de trois chiffres sépare des milliers (« 45'000 »). */
const SIZE = `(?<![\\d.,'])(?:(?:20|40|45) ?-?(?:(?:'(?!\\d{3})|(?:FT|FEET|FOOT|PIEDS?)(?![A-Z]))(?: ?-?${KIND})?|${KIND})|(?:VINGT|QUARANTE) PIEDS?\\b)`;
const BOX = "(?:CONTAINERS?|CONTENEURS?|CONTS?(?:\\.|(?![A-Z]))|CTRS?\\.?|CNTRS?\\.?|BOX(?:ES)?|BOITES?|FEUS?|TCS?(?: ?(?:20|40|45)(?!\\d))?)(?![A-Z0-9])";
/** Un conteneur nommé, par son type, sa taille ou les deux : « TC 40' », « conteneur de 40 pieds HC », « 40HC container ». */
const CONTAINER = `(?:(?<![A-Z0-9])${BOX}(?:(?: DE| OF)? ?${SIZE})?|${SIZE}(?: ?${BOX})?)`;
const COUNT = "(?<![\\d.,'])(?:\\d{1,3}|DEUX|TROIS|QUATRE|CINQ|SIX|TWO|THREE|FOUR|FIVE)(?: ?\\([A-Z0-9]+\\))?";
const TIMES_COUNT = "(?: ?\\(? ?(?:X|\\bFOIS\\b) ?\\d{1,3}(?!\\d)(?! ?\\d{3}(?!\\d))\\)?)";
const ONE = "(?:(?:0?1|UNE?|ONE) ?X? ?)?";
/**
 * La base du prix se lit AVANT la cargaison : « par 40' x 2 » est un prix par conteneur, pour deux conteneurs, et la
 * quantité n'en fait pas un total. Une base qui compte plusieurs conteneurs (« par 2 x 40' ») ne dit pas ce que paie un seul.
 */
const PER_SEVERAL = new RegExp(`${STRICTLY_PER}(?!${ONE}${CONTAINER})${COUNT} ?X? ?${CONTAINER}${TIMES_COUNT}?`, "g");
const PER_CONTAINER = new RegExp(`${PER}${ONE}${CONTAINER}${TIMES_COUNT}?`, "g");
/**
 * « Forfait pour 1 x 40HC », « un seul conteneur de 40 pieds » : le montant ne vaut que pour ce conteneur, pas pour un dossier
 * qui en compte plusieurs. Un conteneur ajouté à un autre (« 1 x 40' + 1 x 20' ») fait au contraire partie de la cargaison.
 */
const SINGLE = "(?<![\\d.,]|\\d')(?:0?1|\\bUNE?|\\bONE|\\bSINGLE)(?: ?\\((?:0?1|UNE?|ONE)\\))?(?: (?:SEULE?|SINGLE|UNIQUE))?(?: ?X)? ?(?:UNITES? (?:DE )?|UNITS? (?:OF )?)?";
const SINGLE_TEU = new RegExp(`${SINGLE}(?:TEU|EVP)\\b`, "g");
const SINGLE_BOX = new RegExp(`${SINGLE}(?:(?:STANDARD|DRY|REEFER|FRIGORIFIQUE|HIGH[ -]?CUBE|OPEN[ -]?TOP|FLAT[ -]?RACK) )?${CONTAINER}(?!${TIMES_COUNT})|${CONTAINER} ?\\(? ?X ?0?1(?![\\d.,]| ?\\d)\\)?`, "g");
/** « 1 x HC », « un high cube », « un FCL » : un conteneur, sans sa taille. */
const SINGLE_KIND = new RegExp(`${SINGLE}(?:${KIND}|FCL(?![A-Z]))(?: ?${BOX})?`, "g");
const ADDED = "(?:\\+|&|,|;|\\bET\\b|\\bAND\\b|\\bPLUS\\b)", SEVERAL = new RegExp(`CARGAISON(?:_UNE)?(?: ?${ADDED} ?(?:CARGAISON(?:_UNE)?))+`, "g");
/** Cargaison décrite, et non base du prix : « 2 x 40HC », « 3 TC 20' », « deux conteneurs de 40 pieds », « 40' x 2 ». */
const CARGO = new RegExp(`${CONTAINER}${TIMES_COUNT}|(?:${COUNT} ?X?|\\bX ?\\d{1,3}) ?${CONTAINER}|(?!(?:20|40|45)(?!\\d))${COUNT} ?X? ?(?:${KIND}|FCL(?![A-Z]))`, "g");
/** « Forfait conteneur » : ni un total affirmé, ni une unité écrite. « Le transport du conteneur » décrit seulement la cargaison. */
const BARE_BOX = new RegExp(`(?<!\\b(?:DE|DU|DES|EN|OF|IN) )(?<![A-Z0-9])${BOX}`);
const CUBIC = "(?:M ?[3³]|CBM|METRES? CUBES?|CUBIC MET(?:ER|RE)S?)(?![A-Z0-9])";
const PER_UNIT: Array<[FreightUnit, RegExp]> = [
  // « W/M » et « revenue ton » : la tonne ou le m³, au plus élevé des deux. Ce n'est ni l'un ni l'autre.
  ["freight_ton", /\bW ?\/ ?M\b|(?:\/ ?|\bPER )WM\b|\bR\/?T\b|\b(?:REVENUE|FREIGHT) TON(?:NE)?S?\b|\bUNITE PAYANTE\b/],
  ["teu", new RegExp(`${PER}(?:TEUS?|EVP)\\b`)],
  ["container", new RegExp(`\\bBASE_CONTENEUR\\b|${SIZE}`)],
  ["kg", new RegExp(`${PER}(?:KGS?|KILOS?|KILOGRAMMES?)\\b`)],
  ["m3", new RegExp(`${PER}${CUBIC}`)],
  ["tonne", new RegExp(`${PER}(?:TONNES?|TONS?|MT|T)\\b`)],
  ["unit", /(?:\/|\b(?:PAR|PER|EACH)\s|\b(?:LA|LE)\s|\bL')\s?(?:UNITES?|UNITS?|PIECES?|PCS?|COLIS|PALETTES?|PALLETS?|PACKAGES?|VEHICULES?|VEHICLES?|CARS?|BLS?|B\/L|LOTS?|SHIPMENTS?|EXPEDITIONS?|VOYAGES?|TRIPS?|JOURS?|DAYS?|SEMAINES?|WEEKS?|MOIS|MONTHS?)\b/],
];
/** Unité ÉCRITE par le partenaire. Rien d'écrit, ou plusieurs lectures possibles : « unspecified », jamais une supposition. */
export const freightUnit = (factKey: unknown, ...wording: unknown[]): FreightUnit => readUnit(factKey, wording).unit;
/** `silent` : le texte ne dit rien de la base du prix. Une base contradictoire est indéterminée, mais pas silencieuse. */
function readUnit(factKey: unknown, wording: unknown[]): { unit: FreightUnit; silent: boolean } {
  const content = wording.map((value) => plain(value).replace(/[’‘‛′‵ʹʼ´`＇]/g, "'").replace(/''/g, "'").replace(/(?<![\d.,])([24]0|45) ?["”″“]/g, "$1'").replace(/[×✕✖⨯*]/g, "X")).map(sameWriting).join(" | ")
    .replace(PER_SEVERAL, " BASE_MULTIPLE ").replace(PER_CONTAINER, " BASE_CONTENEUR ")
    .replace(PRICE_TIMES, "$1 PRIX_MULTIPLE ").replace(SINGLE_TEU, " / TEU ").replace(SINGLE_BOX, " CARGAISON_UNE ").replace(SINGLE_KIND, " CARGAISON_UNE ").replace(CARGO, " CARGAISON ").replace(/ +/g, " ").replace(SEVERAL, "CARGAISON");
  const units = new Set(PER_UNIT.filter(([, pattern]) => pattern.test(content)).map(([unit]) => unit));
  if (text(factKey) === "cargo.freight_rate_per_kg") units.add("kg");
  if (units.has("teu")) units.delete("container"); // « 1200/TEU, 20DV »
  // « 300 000 FCFA x 2 conteneurs » : un prix multiplié est celui d'un seul conteneur.
  const multiplied = TIMES_PRICE.test(content);
  if (units.size === 0 && multiplied && content.includes("PRIX_MULTIPLE CARGAISON")) units.add("container");
  if (units.size === 0 && PRICE_EACH.test(content)) units.add("unit");
  // Offre limitée à un conteneur : prix de ce conteneur, sauf si le texte parle aussi de plusieurs.
  const single = content.includes("CARGAISON_UNE"), several = /CARGAISON(?!_UNE)/.test(content);
  if (units.size === 0 && single && !several) units.add("container");
  const [unit] = units, lump = LUMP.test(content), whole = WHOLE.test(content);
  const read = (known: FreightUnit, silent = false) => ({ unit: known, silent });
  if (units.size > 1 || content.includes("BASE_MULTIPLE") || (units.size === 0 && single && several)) return read("unspecified");
  if (unit) return read(whole || (lump && unit !== "container") ? "unspecified" : unit);
  // « 1200 USD / xyz », « forfait par rotation » : le montant est bien unitaire, mais son unité n'est pas reconnue.
  // « 2 conteneurs à 300 000 FCFA » : chacun ou ensemble, le texte ne le dit que s'il affirme un total.
  if (multiplied || PRICE_PER_UNKNOWN.test(content) || (lump && !whole && (BARE_BOX.test(content) || CARGO_AT_PRICE.test(content)))) return read("unspecified");
  if (!several && MAYBE_SINGLE.test(content)) return read("unspecified");
  return lump || whole ? read("total") : read("unspecified", true);
}
/** Écritures d'une devise. Un « $ » ou un « franc » n'est attribué que s'il n'est pas qualifié autrement (C$, francs suisses). */
const CURRENCIES: ReadonlyArray<readonly [string, string]> = [
  ["XOF", "XOF|[KM]?F ?CFA|CFA|FRANCS? CFA"], ["USD", "K?USD|US DOLLARS?|DOLLARS? US|DOLLARS?(?! (?:CANAD|AUSTR|SINGAP|DE ))|US ?\\$|\\$"], ["EUR", "K?EUR(?:OS?)?|€"], ["GBP", "GBP|£|LIVRES? STERLING"], ["CNY", "CNY|RMB|YUANS?"],
  ["CAD", "CAD|CA?\\$|DOLLARS? CANADIENS?"], ["AUD", "AUD|AU?\\$|DOLLARS? AUSTRALIENS?"], ["HKD", "HKD|HK\\$"], ["SGD", "SGD|SG?\\$"], ["CHF", "CHF|FRANCS? SUISSES?|SWISS FRANCS?"], ["INR", "INR|ROUPIES?|RUPEES?"], ["JPY", "JPY|YENS?"],
  // « Dirham » désigne deux monnaies : les deux sont retenues, donc aucune n'est certaine.
  ["AED", "AED|DIRHAMS?"], ["MAD", "MAD|DIRHAMS?"], ["XAF", "XAF"],
];
/** Codes moins courants, dont certains sont aussi des mots : reconnus seulement à côté d'un nombre. */
const RARE_CURRENCIES = "AOA|ARS|BDT|BHD|BIF|BRL|BWP|CDF|CLP|COP|CVE|CZK|DJF|DKK|DZD|EGP|ETB|GHS|GMD|GNF|HUF|IDR|ILS|JOD|KES|KRW|KWD|LKR|LRD|MGA|MRU|MUR|MXN|MYR|MZN|NAD|NGN|NOK|NZD|OMR|PEN|PHP|PKR|PLN|QAR|RON|RUB|RWF|SAR|SEK|SLL|THB|TND|TRY|TWD|TZS|UAH|UGX|VND|ZAR|ZMW";
const ANY_CURRENCY = `(?<![A-Z])(?:${CURRENCIES.map(([, forms]) => forms).join("|")}|${RARE_CURRENCIES})(?![A-Z])`;
/** Un prix ou un forfait suivi de « par… » ou d'une barre : unitaire, sauf si « par » dit seulement la voie (« par mer »). */
const PRICE_PER_UNKNOWN = new RegExp(`(?:${ANY_CURRENCY}|\\bFORFAIT(?:AIRE)?|\\bLUMP ?-?SUM)(?: MARITIME)? ?(?:/ ?[A-Z0-9]|(?:PAR|PER) (?!(?:LA |LE )?(?:VOIE|MER|SEA|NAVIRE|VESSEL|BATEAU|OCEAN|VIREMENT|CHEQUE)\\b)[A-Z0-9])`);
/**
 * Prix multiplié par une quantité : « 300 000 FCFA x 2 », « 2 x 300 000 FCFA », ou un « x 2 » qui ne décrit ni cargaison ni
 * dimension. Devant une taille, le nombre compte des conteneurs : « USD 2000, 2 x 40' » n'est pas un prix multiplié.
 */
const PRICE_TIMES = new RegExp(`(${ANY_CURRENCY}(?: ?\\d[\\d .,']*)?(?: (?:HT|TTC))?\\)?) ?(?:X|FOIS|TIMES) ?(?!${SIZE})(?=\\d{1,3}(?!\\d)|DEUX|TROIS|TWO|THREE)`, "g");
/**
 * Types et tailles écrits autrement, ramenés à une seule écriture AVANT toute lecture : « 40 high cube », « 1X40 H.C. », « un 40 »,
 * « quarante pieds ». Un nombre nu n'est une taille qu'après une quantité, et jamais devant une mesure, une date ou une devise.
 */
const KINDS: Array<[string, string]> = [["HC", "H ?[.\\/-]? ?(?:C|Q)\\b\\.?|(?:HIGH|HI|HAUT|GRAND) ?-? ?(?:CUBES?|VOLUME)|PALLET ?-?WIDE"], ["DV", "D ?[.\\/-] ?[VC]\\b\\.?|STANDARDS?|STD\\b\\.?|DRY ?-?VAN"], ["GP", "G ?[.\\/-] ?P\\b\\.?|GENERAL PURPOSE"],
  ["RF", "R ?[.\\/-] ?[FH]\\b\\.?|REEFERS?|REFRIGERE|FRIGO(?:RIFIQUE)?S?|REFRIGERATED"], ["OT", "O ?[.\\/-] ?T\\b\\.?|OPEN ?-?TOPS?"], ["FR", "F ?[.\\/-] ?R\\b\\.?|FLAT(?: ?-?RACKS?)?"], ["TK", "T ?[.\\/-] ?K\\b\\.?|TANKS?|CITERNES?|ISO ?-?TANKS?"]];
const FEET = "(?: ?-?(?:'(?!\\d{3})|(?:FT|FEET|FOOT|PIEDS?)(?![A-Z])\\.?))";
const WRITTEN_KINDS = KINDS.map(([kind, forms]) => [kind, new RegExp(`((?<![\\d.,'])(?:20|40|45)${FEET}?(?: ?${BOX})?|\\bX|${COUNT}|(?<![\\d.,])\\b0?1|\\bUNE?|\\bONE|\\bSINGLE|\\bSEUL) ?-?(?:${forms})(?![A-Z0-9])`, "g")] as const);
const TENS: Array<[string, RegExp]> = [["45", /\b(?:QUARANTE[ -]CINQ|FORTY[ -]FIVE)\b/g], ["40", /\b(?:QUARANTE|FORTY)\b(?![ -](?:ET|UN|DEUX|TROIS|QUATRE|SIX|SEPT|HUIT|NEUF|ONE|TWO|THREE|FOUR|SEVEN|EIGHT|NINE|MILLE|THOUSAND)\b)/g], ["20", /(?<!QUATRE[ -])\b(?:VINGT|TWENTY)\b(?![ -](?:ET|UN|DEUX|TROIS|QUATRE|CINQ|SIX|SEPT|HUIT|NEUF|ONE|TWO|THREE|FOUR|FIVE|SEVEN|EIGHT|NINE|MILLE|THOUSAND)\b)/g]];
const NOT_A_SIZE = `(?!\\d|[.,/:-]\\d| \\d{3}(?!\\d)| ?(?:'|X ?\\d|%|${ANY_CURRENCY}|(?:${KIND}|FT|FEET|FOOT|PIEDS?|MILLE|MILLIONS?|KGS?|KILOS?|G|T|MT|TONNES?|TONS?|M|M ?[23]|CBM|CM|MM|METRES?|METERS?|CUBIC|LITRES?|L|PALETTES?|PALLETS?|COLIS|CARTONS?|CAISSES?|SACS?|BAGS?|PIECES?|PCS?|UNITES?|UNITS?|FUTS?|DRUMS?|BALLES?|ROULEAUX|VEHICULES?|VEHICLES?|CARS?|JOURS?|JRS?|DAYS?|HEURES?|HOURS?|H|SEMAINES?|WEEKS?|MOIS|MONTHS?|ANS?|JANV(?:IER)?|FEVR(?:IER)?|MARS|AVR(?:IL)?|MAI|JUIN|JUIL(?:LET)?|AOUT|SEPT(?:EMBRE)?|OCT(?:OBRE)?|NOV(?:EMBRE)?|DEC(?:EMBRE)?|JAN(?:UARY)?|FEB(?:RUARY)?|MARCH|APR(?:IL)?|MAY|JUNE?|JULY?|AUG(?:UST)?|OCTOBER|DECEMBER)(?![A-Z0-9])))`;
const BARE_SIZE = new RegExp(`(${SINGLE}|${COUNT} ?X ?|(?:DEUX|TROIS|QUATRE|CINQ|SIX|TWO|THREE|FOUR|FIVE) |(?<![A-Z0-9])${BOX} (?:DE |OF )?)(20|40|45)${NOT_A_SIZE}`, "g");
const sameWriting = (content: string): string => {
  let written = TENS.reduce((read, [size, words]) => read.replace(words, size), content.replace(/(?<![A-Z0-9])(\d{1,3}) ?X(?!OF|AF)(?=[A-Z])/g, "$1 X "));
  for (const [kind, forms] of WRITTEN_KINDS) written = written.replace(forms, `$1 ${kind} `);
  return written.replace(BARE_SIZE, "$1$2'");
};
/** Un seul conteneur semble visé, sous une écriture non reconnue : ni total, ni prix unitaire affirmé, la base est à confirmer. */
const MAYBE_SINGLE = new RegExp(`(?:\\b0?1|\\bUNE?|\\bONE|\\bSINGLE|\\bSEULE?|\\bUNIQUE|\\bFORFAIT(?:AIRE)?|\\bPOUR|\\bFOR|\\bX) ?(?:[A-Z'()-]+ ){0,2}[('-]?(?:20|40|45)${NOT_A_SIZE}|(?<![A-Z0-9])(?:H\\.? ?[CQ]|HIGH ?-? ?CUBE|REEFER|FLAT ?-?RACK|OPEN ?-?TOP|CAISSE MARITIME)(?![A-Z0-9])`);
const TIMES_PRICE = new RegExp(`\\bPRIX_MULTIPLE\\b|(?:(?<![\\d.,'])\\d{1,3}|\\bCARGAISON) ?X ?(?:${ANY_CURRENCY} ?\\d|\\d[\\d .,']*${ANY_CURRENCY})|(?<!\\bX ?\\d{1,4} ?)\\bX ?\\d{1,2}(?![\\d.,]| ?(?:\\d|X|CM|MM|M\\b|M3|METRES?|KGS?|T\\b|TONNES?|TONS?|PALETTES?|PALLETS?|COLIS|CARTONS?|SACS?))`);
/** « 300 000 FCFA chaque », « pièce », « l'un » : prix d'un seul, sans dire de quoi. */
const PRICE_EACH = new RegExp(`${ANY_CURRENCY}(?: (?:HT|TTC))? ?(?:PIECE|CHAQUE|L'UNE?)\\b|\\b(?:UNITAIRES?|UNIT (?:PRICE|RATE|COST)|CHACUNE?|EACH|APIECE)\\b`);
const CARGO_AT_PRICE = new RegExp(`\\bCARGAISON (?:A|AT|@) ?(?:${ANY_CURRENCY} ?\\d|\\d[\\d .,']*${ANY_CURRENCY})`);
const writtenCurrencies = (content: string): string[] => [
  ...CURRENCIES.filter(([, forms]) => new RegExp(`(?<![A-Z])(?:${forms})(?![A-Z])`).test(content)).map(([code]) => code),
  ...[...content.matchAll(new RegExp(`\\d ?(${RARE_CURRENCIES})(?![A-Z])|(?<![A-Z])(${RARE_CURRENCIES}) ?\\d`, "g"))].map((found) => found[1] ?? found[2]),
];
const tokenCurrencies = (token: string): string[] => writtenCurrencies(`${token} 1`);
const currencyCode = (value: unknown): string | null => {
  if (!text(value)) return null;
  if (isXofCurrency(value)) return "XOF";
  const written = tokenCurrencies(plain(value));
  return written.length === 1 ? written[0] : plain(value);
};
/** Devises qu'un texte donne au montant retenu : celles écrites à côté de lui, sinon toutes celles du texte. */
function currenciesOf(wording: unknown, amount: number | undefined): string[] {
  const content = plain(wording), choice = `${ANY_CURRENCY}(?: ?(?:/|\\bOU\\b|\\bOR\\b) ?${ANY_CURRENCY})*`;
  const beside = amount === undefined ? [] : [...content.matchAll(new RegExp(`(${choice})? ?(\\d[\\d .,'’]*\\d|\\d) ?(${choice})?`, "g"))]
    .filter(([, before, written, after]) => (before || after) && (validatedAmounts(null, `${written.trim().replace(/[.,]$/, "")} USD`) ?? []).some((n) => Math.abs(n - amount) < 0.005))
    .flatMap(([, before, , after]) => [before, after].flatMap((token) => token ? tokenCurrencies(token) : []));
  return beside.length ? beside : writtenCurrencies(content);
}
/**
 * Devise d'origine. Donnée enregistrée, valeur écrite et extrait doivent dire la même chose : la moindre
 * contradiction la rend inconnue, et rien n'est converti. `conflict` distingue la contradiction de l'absence.
 */
function offerCurrency(fact: Row, siblings: readonly Row[], amount: number | undefined): { currency: string | null; conflict: boolean } {
  const recorded = [fact.currency, ...siblings.filter((f) => text(f.fact_key) === "cargo.freight_currency" && text(f.validation_status) === "validated").map((f) => f.proposed_value_text)]
    .map(currencyCode).filter((code): code is string => code !== null);
  const known = new Set([...recorded, ...currenciesOf(fact.proposed_value_text, amount), ...currenciesOf(fact.source_excerpt, amount)]);
  return { currency: known.size === 1 ? [...known][0] : null, conflict: known.size > 1 };
}

interface Candidate { request: Row; facts: Row[] }
/** Demandes de fret dont une réponse validée chiffre bien le maritime, pour ce lot ou pour tout le dossier. */
function candidates(offers: FreightOffers, lotIndex: number | null): Candidate[] {
  return offers.requests.filter((request) => request.purpose === EXPORT_SEA_FREIGHT_REQUEST_PURPOSE && text(String(request.id ?? "")) !== "" &&
    (lotIndex === null || request.related_lot_index === null || request.related_lot_index === undefined || String(request.related_lot_index) === String(lotIndex)))
    .map((request) => ({ request, facts: offers.facts.filter((f) => String(f.request_id ?? "") === String(request.id) && text(f.validation_status) === "validated" &&
      EXPORT_SEA_FREIGHT_PARTNER_FACT_KEYS.has(text(f.fact_key)) && quotesSeaFreight(f, request.purpose_detail)) }))
    .filter((candidate) => candidate.facts.length > 0);
}

async function fingerprintOf(offers: FreightOffers, found: readonly Candidate[], lotIndex: number | null): Promise<string> {
  const order = (a: Row, b: Row) => String(a.id).localeCompare(String(b.id));
  const basis = [lotIndex, [...found].sort((a, b) => order(a.request, b.request)).map(({ request, facts }) => [
    String(request.id), request.is_selected === true, request.related_lot_index ?? null, request.purpose_detail ?? null,
    [...facts, ...offers.facts.filter((f) => String(f.request_id ?? "") === String(request.id) && text(f.fact_key) === "cargo.freight_currency" && text(f.validation_status) === "validated")]
      .sort(order).map((f) => [String(f.id), f.fact_key, f.proposed_value_number ?? null, f.proposed_value_text ?? null, f.currency ?? null, f.source_excerpt ?? null, f.validated_at ?? null]),
  ])];
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(basis)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Achat applicable au lot (ou au dossier, `lotIndex` null). Une seule offre, sinon celle que l'opérateur a retenue. */
export async function resolveFreightPurchase(offers: FreightOffers, lotIndex: number | null): Promise<FreightPurchase> {
  const found = candidates(offers, lotIndex), selected = found.filter((c) => c.request.is_selected === true);
  const base: FreightPurchase = { schema_version: 1, status: "missing", lot_index: lotIndex, coverage: null, request_id: null, fact_id: null, amount: null, currency: null, unit: "unspecified",
    validated_at: null, note: "Aucune offre de fret maritime validée.", fingerprint: await fingerprintOf(offers, found, lotIndex), catalogue: null, contract: null };
  if (found.length === 0) return base;
  const chosen = found.length === 1 ? found[0] : selected.length === 1 ? selected[0] : null;
  if (!chosen) return { ...base, status: "unselected", note: "Plusieurs offres de fret maritime validées : retenez-en une." };
  const lot = chosen.request.related_lot_index;
  const offer = { ...base, coverage: lot === null || lot === undefined ? "case" as const : "lot" as const, request_id: String(chosen.request.id) };
  const siblings = offers.facts.filter((f) => String(f.request_id ?? "") === offer.request_id);
  const readings = chosen.facts.map((fact) => {
    const amounts = [...new Set(validatedAmounts(fact.proposed_value_number, fact.proposed_value_text) ?? [])];
    return { fact, amounts, ...offerCurrency(fact, siblings, amounts[0]), ...readUnit(fact.fact_key, [fact.proposed_value_text, fact.source_excerpt]) };
  });
  // Le même montant peut être relevé deux fois : une précision absente n'est pas une contradiction, deux précisions différentes en sont une.
  const amounts = new Set(readings.map((r) => JSON.stringify(r.amounts))), currencies = new Set(readings.flatMap((r) => r.currency ?? [])), units = new Set(readings.flatMap((r) => r.unit === "unspecified" ? [] : [r.unit]));
  if (amounts.size !== 1 || readings[0].amounts.length !== 1 || currencies.size > 1 || units.size > 1 || (readings.length > 1 && readings.some((r) => r.conflict))) {
    return { ...offer, status: "ambiguous", note: AMBIGUOUS_NOTE };
  }
  // Un relevé contradictoire n'est pas levé par un autre relevé plus affirmatif de la même offre.
  const unclear = readings.some((r) => r.unit === "unspecified" && !r.silent);
  const { fact } = readings.find((r) => r.unit !== "unspecified" && r.currency !== null) ?? readings[0], currency = [...currencies][0] ?? null;
  return { ...offer, status: "known", fact_id: String(fact.id ?? ""), amount: readings[0].amounts[0], currency, unit: unclear ? "unspecified" : [...units][0] ?? "unspecified", validated_at: text(fact.validated_at) || null,
    note: readings[0].conflict ? "Devise de l'achat non établie : la donnée enregistrée et le texte de l'offre se contredisent. À vérifier avec le partenaire." : null };
}

/** L'achat est-il un total en francs CFA, seule base qui permette de calculer une marge sans rien supposer ? */
export const isComparableCost = (purchase: FreightPurchase): boolean => purchase.status === "known" && incomparableCost(purchase) === null;
const FRACTIONAL: ReadonlySet<FreightUnit> = new Set(["tonne", "m3", "freight_ton"]);
/** Pourquoi l'achat ne peut servir à aucun calcul d'écart ou de marge ; null s'il est un total en francs CFA. */
function incomparableCost(purchase: FreightPurchase): string | null {
  if (purchase.amount === null) return "le coût d'achat n'est pas établi";
  if (purchase.currency !== "XOF") return purchase.currency ? `l'achat est en ${purchase.currency}, sans taux de change approuvé` : "la devise de l'achat n'est pas établie";
  if (purchase.unit !== "total") return purchase.unit === "unspecified" ? "l'offre ne dit pas si le montant est un total" : "l'offre est un prix unitaire";
  return null;
}
const LUMP_SUM = /^(?:FORFAIT(?:AIRE)?|TOTAL|GLOBAL|FLAT|LUMP ?SUM)$/;
function catalogueGapReason(purchase: FreightPurchase, currency: string | null, unit: string | null): string | null {
  const reason = incomparableCost(purchase);
  if (reason !== null) return reason;
  if (!isXofCurrency(currency)) return "la devise du catalogue n'est pas le franc CFA";
  if (!LUMP_SUM.test(plain(unit))) return unit ? `le catalogue est chiffré à l'unité (${unit})` : "l'unité du catalogue n'est pas établie";
  // Offre globale au dossier, catalogue calculé lot par lot : les deux montants n'ont pas la même portée.
  return purchase.coverage === "case" && purchase.lot_index !== null ? "l'offre vaut pour tout le dossier, le catalogue pour un seul lot" : null;
}

// ───────────────────────────── Ligne du calcul ─────────────────────────────
/** Ligne de fret d'un calcul export : prix de vente à confirmer, achat et comparaisons conservés pour l'opérateur. */
export function exportFreightLine<T>(line: T, purchase: FreightPurchase, contract: FreightContract | null): T {
  const l = row(line), source = row(l.source), unavailable = source.reserve_code === "SERVICE_PRICING_UNAVAILABLE";
  const listed = String(source.type ?? "").split("+")[0] === "catalogue_sodatra" || String(source.original_type ?? "").split("+")[0] === "catalogue_sodatra";
  const amount = listed && typeof l.amount === "number" ? l.amount : null, unit = text(l.unit) || null, quantity = typeof l.quantity === "number" ? l.quantity : null;
  const currency = typeof l.currency === "string" ? l.currency : null;
  const reason = amount === null ? null : catalogueGapReason(purchase, currency, unit);
  const evidence: FreightPurchase = { ...purchase, contract,
    catalogue: amount === null ? null : { amount, currency, unit, quantity, gap_xof: reason === null ? purchase.amount! - amount : null, gap_reason: reason } };
  // T5 : l'échec technique du chiffrage garde son motif et sa portée ; seul l'achat y est ajouté.
  if (unavailable) return { ...l, source: { ...source, sea_freight: evidence } } as T;
  return { ...l, amount: null, currency: "XOF", quantity: null, unit: null, notes: SEA_FREIGHT_SALE_NOTE, explanation: SEA_FREIGHT_SALE_NOTE,
    source: { type: "TO_CONFIRM", reference: SEA_FREIGHT_SALE_RESERVE, confidence: 0, reserve_code: SEA_FREIGHT_SALE_RESERVE, note: SEA_FREIGHT_SALE_NOTE, sea_freight: evidence },
    ...(l.canonical ? { canonical: { ...row(l.canonical), source_table: null, pricing_method: null } } : {}) } as T;
}
/** Le montant d'une offre globale n'apparaît que sur le premier lot : il n'est ni dupliqué, ni réparti. */
export function shareCaseOffer(purchase: FreightPurchase, usedRequestIds: Set<string>): FreightPurchase {
  if (purchase.coverage !== "case" || !purchase.request_id) return purchase;
  if (!usedRequestIds.has(purchase.request_id)) { usedRequestIds.add(purchase.request_id); return purchase; }
  return { ...purchase, amount: null, note: "Offre globale au dossier, déjà indiquée sur un autre lot : à ne compter qu'une fois." };
}
export const freightPurchaseOf = (line: unknown): FreightPurchase | null => {
  const evidence = row(row(line).source).sea_freight;
  return row(evidence).schema_version === 1 ? evidence as FreightPurchase : null;
};
/** Lignes d'une version, sans la preuve d'achat. Elle reste dans `raw_lines`, lues par l'équipe seulement. */
export function withoutFreightPurchase<T>(source: T): T {
  if (!row(source).sea_freight) return source;
  const { sea_freight: _internal, ...visible } = row(source);
  return visible as T;
}

// ───────────────────────────── Décision de vente ─────────────────────────────
export interface FreightSaleDecision {
  origin: "sale_price" | "cost_price" | "contract";
  /** Confirmation volontaire : la marge et le contrôle « sous le coût » sont impossibles. */
  comparison_unavailable?: boolean;
  /** Document qui établit le traitement fiscal du fret. Sans lui, la base reste à préciser. */
  fiscal_reference?: string;
  contract?: { override_id: string; quantity: number | null; unit: string | null; reference: string; validated: boolean; applicable: boolean };
}
export interface FreightSale {
  origin: FreightSaleDecision["origin"];
  comparison: "above" | "equal" | "unavailable";
  margin_xof: number | null; margin_rate: number | null;
  cost: Pick<FreightPurchase, "request_id" | "fact_id" | "amount" | "currency" | "unit" | "fingerprint">;
  fiscal_reference: string | null;
  contract: (FreightContract & { quantity: number | null; unit: string | null; reference: string }) | null;
}
export function compareToCost(purchase: FreightPurchase, sale: number): { comparison: "above" | "equal" | "below" | "unavailable"; margin_xof: number | null; margin_rate: number | null; reason: string | null } {
  const unknown = (reason: string) => ({ comparison: "unavailable" as const, margin_xof: null, margin_rate: null, reason });
  const cost = purchase.amount, reason = incomparableCost(purchase);
  if (cost === null) return unknown(reason!);
  // Un prix de vente inférieur au prix d'une seule unité est sous le coût, quelle que soit la quantité (sauf unité fractionnable).
  if (purchase.currency === "XOF" && !FRACTIONAL.has(purchase.unit) && sale < cost) {
    return { comparison: "below", margin_xof: reason === null ? sale - cost : null, margin_rate: null, reason: null };
  }
  if (reason !== null) return unknown(reason);
  return { comparison: sale === cost ? "equal" : "above", margin_xof: sale - cost, margin_rate: Math.round((sale - cost) / cost * 10000) / 10000, reason: null };
}
const contractAmount = (contract: FreightContract, quantity: number | null): number | null => {
  if (!isXofCurrency(contract.currency)) return null;
  if (contract.pricing_mode === "FIXED") return Math.round(Math.max(contract.base_price, contract.min_price));
  return quantity !== null ? Math.round(Math.max(contract.base_price * quantity, contract.min_price)) : null;
};

/** Contrôle d'un prix de vente du fret. Rejette toute décision implicite ; ne fixe jamais un prix à la place de l'opérateur. */
export function decideFreightSale(purchase: FreightPurchase, amount: number, basis: string, value: unknown): FreightSale {
  const decision = row(value) as Partial<FreightSaleDecision>;
  if (!["sale_price", "cost_price", "contract"].includes(String(decision.origin))) throw new Error("Origine du prix de vente du fret à choisir : prix décidé, prix coûtant ou tarif contractuel");
  // Une offre manquante, concurrente ou ambiguë n'est pas une comparaison impossible : elle se résout avant tout prix, sans confirmation possible.
  if (purchase.status !== "known") throw new Error(`${purchase.note} Relancez ensuite le calcul avant de fixer un prix.`);
  const fiscal = text(decision.fiscal_reference);
  if (basis !== "unknown" && (fiscal.length < 3 || fiscal.length > 500)) {
    throw new Error("Traitement fiscal du fret non établi : gardez « Base à préciser », ou indiquez le document fiscal qui l'établit (3 à 500 caractères)");
  }
  const { reason, comparison, ...margin } = compareToCost(purchase, amount);
  if (decision.origin === "cost_price" && comparison !== "equal") throw new Error("Vente au prix coûtant : le montant doit être égal à un coût d'achat établi, total et en francs CFA");
  if (comparison === "below") {
    throw new Error("Vente sous le coût d'achat bloquée : elle exige l'autorisation d'un responsable commercial, et aucune habilitation existante ne le désigne. Arbitrage de l'utilisateur requis");
  }
  if (decision.origin === "sale_price" && comparison === "equal") throw new Error("Ce montant est égal au coût d'achat : choisissez explicitement « Vente au prix coûtant »");
  if (comparison === "unavailable" && decision.comparison_unavailable !== true) {
    throw new Error(`Marge non calculable : ${reason}. Confirmez explicitement que ce prix est retenu sans contrôle du coût`);
  }
  let contract: FreightSale["contract"] = null;
  if (decision.origin === "contract") {
    const claim = row(decision.contract), found = purchase.contract, unit = text(claim.unit), reference = text(claim.reference);
    const quantity = typeof claim.quantity === "number" && Number.isFinite(claim.quantity) && claim.quantity > 0 ? claim.quantity : null;
    if (!found || claim.override_id !== found.override_id) throw new Error("Aucun tarif contractuel en vigueur de ce client ne correspond : contrat refusé");
    if (reference.length < 3 || reference.length > 500) throw new Error("Référence du contrat de 3 à 500 caractères requise");
    if (claim.validated !== true || claim.applicable !== true) throw new Error("Contrat à attester : validé, et applicable à ce client, ce service, cette route, ce mode, cette unité, cette quantité et cette devise");
    if (quantity === null || !unit || unit.length > 50) throw new Error("Quantité et unité du contrat requises : aucun calcul automatique sans elles");
    if (contractAmount(found, quantity) !== amount) throw new Error("Le montant ne correspond pas au tarif du contrat pour cette quantité");
    contract = { ...found, quantity, unit, reference };
  }
  const { request_id, fact_id, amount: cost, currency, unit, fingerprint } = purchase;
  return { origin: decision.origin!, comparison, ...margin, cost: { request_id, fact_id, amount: cost, currency, unit, fingerprint }, fiscal_reference: basis === "unknown" ? null : fiscal, contract };
}

// ───────────────────────────── Accès à la base et fraîcheur ─────────────────────────────
interface Query extends PromiseLike<{ data: unknown; error: { message?: string } | null }> { eq(column: string, value: string): Query }
/** Sous-ensemble du client Supabase utilisé ici : lecture seule. */
export interface FreightReader { from(table: string): { select(columns: string): Query } }
const failed = (what: string, error: { message?: string } | null): Error => new Error(`${what} : ${error?.message || "lecture impossible"}`);

export async function readFreightOffers(client: FreightReader, caseId: string): Promise<FreightOffers> {
  const [requests, facts] = await Promise.all([
    client.from("external_quote_requests").select("id, purpose, purpose_detail, related_lot_index, is_selected").eq("case_id", caseId).eq("purpose", EXPORT_SEA_FREIGHT_REQUEST_PURPOSE),
    client.from("external_quote_response_facts").select("id, request_id, fact_key, validation_status, validated_at, source_excerpt, proposed_value_number, proposed_value_text, currency").eq("case_id", caseId),
  ]);
  const error = requests.error || facts.error;
  if (error) throw failed("Offre de fret export illisible", error);
  return { requests: (requests.data ?? []) as Row[], facts: (facts.data ?? []) as Row[] };
}

const today = () => new Date().toISOString().slice(0, 10);
/** Tarif négocié du fret, actif et en vigueur. Un pourcentage du catalogue n'est pas un prix de vente du fret ; plusieurs tarifs : aucun. */
function applicableContract(rows: readonly Row[], clientCode: string): FreightContract | null {
  const day = today(), inForce = rows.filter((r) => r.active === true && r.client_code === clientCode && r.service_code === SEA_FREIGHT_SERVICE &&
    ["FIXED", "UNIT_RATE"].includes(String(r.pricing_mode)) && (r.mode_scope === null || r.mode_scope === undefined || r.mode_scope === "SEA") &&
    (!r.valid_from || String(r.valid_from).slice(0, 10) <= day) && (!r.valid_to || String(r.valid_to).slice(0, 10) >= day) && Number(r.base_price) > 0);
  const scoped = inForce.filter((r) => r.mode_scope === "SEA"), kept = scoped.length ? scoped : inForce;
  if (kept.length !== 1) return null;
  const [r] = kept;
  return { override_id: String(r.id), client_code: clientCode, pricing_mode: r.pricing_mode as FreightContract["pricing_mode"], base_price: Number(r.base_price), min_price: Number(r.min_price ?? 0),
    currency: typeof r.currency === "string" ? r.currency : null, mode_scope: typeof r.mode_scope === "string" ? r.mode_scope : null,
    valid_from: typeof r.valid_from === "string" ? r.valid_from : null, valid_to: typeof r.valid_to === "string" ? r.valid_to : null };
}
export async function readFreightContract(client: FreightReader, clientCode: string | null): Promise<FreightContract | null> {
  if (!clientCode) return null;
  const result = await client.from("pricing_client_overrides").select("id, client_code, service_code, pricing_mode, base_price, min_price, currency, mode_scope, valid_from, valid_to, active")
    .eq("client_code", clientCode).eq("service_code", SEA_FREIGHT_SERVICE);
  if (result.error) throw failed("Tarif contractuel du fret illisible", result.error);
  return applicableContract((result.data ?? []) as Row[], clientCode);
}

const conflict = (message: string): Error => Object.assign(new Error(message), { status: 409, code: EXPORT_FREIGHT_OFFER_CHANGED });
/** Ligne de fret export d'un calcul antérieur à la séparation : prix du catalogue, sans preuve d'achat. */
export const isLegacyExportFreight = (line: unknown, exportLots: ReadonlySet<string> = new Set()): boolean => {
  const l = row(line);
  return l.category === SEA_FREIGHT_SERVICE && freightPurchaseOf(l) === null &&
    (String(row(l.source).reference ?? "").startsWith("P5-export") || (l.lot_index !== null && l.lot_index !== undefined && exportLots.has(String(l.lot_index))));
};
/** Lots export d'un calcul multi-lot, d'après les paramètres enregistrés avec lui. */
export function exportLotsOf(inputsJson: unknown): Set<string> {
  const lots = row(inputsJson).lots;
  return new Set((Array.isArray(lots) ? lots : []).filter((lot) => text(row(lot).service_package).toUpperCase().startsWith("EXPORT_")).map((lot) => String(row(lot).lot_index)));
}
export const hasExportFreight = (lines: unknown, exportLots?: ReadonlySet<string>): boolean =>
  (Array.isArray(lines) ? lines : []).some((line) => freightPurchaseOf(line) !== null || isLegacyExportFreight(line, exportLots));

// ───────────────────────────── Compteurs de révision (B1) ─────────────────────────────
/** Compteurs lus AVANT les offres et le contrat, gardés avec le calcul. La base les compare dans la transaction de décision et de version. */
export interface FreightBasis { case_id: string; offer_revision: number; client_code: string | null; tariff_revision: number | null; day: string }
export interface FreightCounters { rpc(name: string, args: Row): PromiseLike<{ data: unknown; error: { message?: string } | null }> }
export async function readFreightRevisions(client: FreightCounters, caseId: string, clientCode: string | null): Promise<FreightBasis> {
  const { data, error } = await client.rpc("freight_revisions_read", { p_case: caseId, p_client: clientCode || null });
  if (error || typeof row(data).offer_revision !== "number") throw failed("Suivi des offres de fret illisible", error);
  return data as FreightBasis;
}
/** Motifs de refus rendus par la base, sans montant ni donnée du partenaire. */
export const FREIGHT_REFUSALS: Record<string, string> = {
  OFFER_CHANGED: STALE_MESSAGE,
  CONTRACT_CHANGED: "Le tarif du contrat a expiré ou changé : contrat refusé, reprenez la décision après un nouveau calcul.",
  BASIS_MISSING: "Ce calcul ne garde pas la trace de l'offre de fret utilisée : relancez le calcul, puis créez une nouvelle version source.",
  SOURCE_CHANGED: "Source ou révision modifiée ; actualisez après avoir conservé votre saisie.",
  HEAD_CHANGED: "Source ou révision modifiée ; actualisez après avoir conservé votre saisie.",
};
/** Une offre modifiée puis rétablie a la même empreinte, mais pas le même compteur. */
export async function assertFreightRevisionsCurrent(client: FreightCounters, caseId: string, basis: unknown): Promise<void> {
  const saved = row(basis);
  if (typeof saved.offer_revision !== "number") throw conflict(FREIGHT_REFUSALS.BASIS_MISSING);
  const current = await readFreightRevisions(client, caseId, text(saved.client_code) || null);
  if (current.offer_revision !== saved.offer_revision) throw conflict(FREIGHT_REFUSALS.OFFER_CHANGED);
  if (saved.client_code && current.tariff_revision !== saved.tariff_revision) throw conflict(FREIGHT_REFUSALS.CONTRACT_CHANGED);
}

/**
 * Relit les offres et refuse (409) une base dont l'offre a été supprimée, remplacée, modifiée ou désélectionnée depuis
 * le calcul. Contrôle de lecture, pour un message précis ; la garantie est dans la base (compteurs et gardes SQL).
 */
export async function assertFreightOfferCurrent(client: FreightReader, caseId: string, lines: unknown, exportLots?: ReadonlySet<string>): Promise<void> {
  const all = Array.isArray(lines) ? lines : [];
  if (all.some((line) => isLegacyExportFreight(line, exportLots))) throw conflict(LEGACY_MESSAGE);
  const purchases = all.map(freightPurchaseOf).filter((p): p is FreightPurchase => p !== null);
  if (purchases.length === 0) return;
  const offers = await readFreightOffers(client, caseId);
  for (const purchase of purchases) {
    if ((await resolveFreightPurchase(offers, purchase.lot_index)).fingerprint !== purchase.fingerprint) throw conflict(STALE_MESSAGE);
  }
}
/** Un contrat retenu doit être encore le même et en vigueur au moment d'enregistrer la décision, puis la version. */
export async function assertFreightContractsCurrent(client: FreightReader, sales: ReadonlyArray<FreightSale | null | undefined>): Promise<void> {
  for (const sale of sales) {
    if (!sale?.contract) continue;
    const { quantity: _quantity, unit: _unit, reference: _reference, ...used } = sale.contract, current = await readFreightContract(client, used.client_code);
    if (!current || (Object.keys(current) as Array<keyof FreightContract>).some((key) => current[key] !== used[key])) {
      throw conflict(FREIGHT_REFUSALS.CONTRACT_CHANGED);
    }
  }
}
