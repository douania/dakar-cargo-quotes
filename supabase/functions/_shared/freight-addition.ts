/**
 * Rubriques ajoutées à la main dans un devis qui contient déjà une ligne de fret maritime export.
 * Un second fret échapperait à l'achat, au contrôle du coût et à la réserve fiscale. Chaque rubrique porte donc un lien
 * explicite avec le fret, établi à partir de quatre éléments : nature déclarée, lien déclaré, libellé et périmètre.
 * Le plus sévère l'emporte toujours : une déclaration ne rend jamais acceptable un texte qui nomme du fret.
 *
 * Le texte est découpé en prestations avant d'être lu : « assurance du fret » est une seule prestation, qui porte sur le
 * fret ; « assurance + fret » en est deux, dont le fret lui-même.
 */
export const ADDITION_SERVICES = {
  INSURANCE: "Assurance", DOCUMENTATION: "Documents et certificats", LOCAL_TRANSPORT: "Transport local ou terrestre", HANDLING: "Manutention et terminal",
  PACKING: "Emballage, empotage, arrimage", STORAGE: "Magasinage et surestaries", INSPECTION: "Inspection et pesée", CUSTOMS: "Douane", FEES: "Honoraires et agence",
  OTHER: "Autre prestation, distincte du fret", SEA_FREIGHT: "Fret maritime",
} as const;
export type AdditionService = keyof typeof ADDITION_SERVICES;
export const isAdditionService = (value: unknown): value is AdditionService => typeof value === "string" && Object.keys(ADDITION_SERVICES).includes(value);
/** Lien d'une rubrique avec le fret maritime. Seuls les deux premiers admettent un montant. */
export const FREIGHT_RELATIONS = {
  unrelated: "Sans lien avec le prix du fret", about_freight: "Porte sur le fret (assurance, documents…), sans son prix",
  includes_freight: "Comprend aussi le prix du fret", unclear: "Je ne sais pas",
} as const;
export type FreightRelation = keyof typeof FREIGHT_RELATIONS;
export const isFreightRelation = (value: unknown): value is FreightRelation => typeof value === "string" && Object.keys(FREIGHT_RELATIONS).includes(value);
const SEVERITY: FreightRelation[] = ["unrelated", "about_freight", "unclear", "includes_freight"];
const strictest = (...found: FreightRelation[]): FreightRelation => found.reduce((a, b) => SEVERITY.indexOf(b) > SEVERITY.indexOf(a) ? b : a);

// ───────────────────────────── Vocabulaire ─────────────────────────────
const SEA = "MARITIMES?|MER|SEA|OCEAN|OCEANIQUE|NAVIRES?|VESSELS?|BATEAUX?|SHIP|CARGO SHIP|PORT A PORT|PORT TO PORT|INTERNATIONAL|INTERNATIONALE|INTERNATIONAUX";
const OTHER_MODE = "AERIENS?|AERIENNES?|AIR|AVION|ROUTIERS?|ROUTIERES?|ROUTE|ROAD|CAMIONS?|CAMIONNAGE|TRUCK|TRUCKS|TRUCKING|FERROVIAIRES?|RAIL|TRAIN|TERRESTRES?|LOCAL|LOCALE|LOCAUX|URBAIN|INLAND|INTERIEUR|PRE ACHEMINEMENT|POST ACHEMINEMENT|LIVRAISON|ENLEVEMENT|HAULAGE";
const FREIGHT = "FRETS?|FREIGHTS?|SEAFREIGHT|OCEANFREIGHT|AFFRETEMENTS?|NOLIS|TRAVERSEES?|SLOTS?";
const CARRIAGE = "TRANSPORTS?|TRANSPORTATION|CARRIAGE|SHIPPING|SHIPMENTS?|ACHEMINEMENTS?|EXPEDITIONS?|VOYAGES?";
const QUALIFIED = `(?: (?:PAR (?:VOIE )?|BY )?(?:${SEA}))?`;
/** Un fret ou un transport, avec ses qualificatifs de mode : « fret maritime », « sea freight », « transport par mer ». */
const NAMED = `(?:(?:SEA|OCEAN|INTERNATIONAL) )?(?:${FREIGHT}|${CARRIAGE})${QUALIFIED}`;
/** Prestations qui portent SUR le transport sans être le transport : « assurance du fret », « inspection avant expédition ». */
const COMPLEMENT = "ASSURANCES?|INSURANCE|DOCUMENTATION|DOCUMENTS?|CERTIFICATS?|CERTIFICATE|CERTIFICATION|INSPECTIONS?|CONTROLES?|PESEE|WEIGHING|SURVEY|EXPERTISE|EMBALLAGE|PACKING|EMPOTAGE|STUFFING|DEPOTAGE|ARRIMAGE|LASHING|MANUTENTION|HANDLING|MAGASINAGE|STORAGE|FUMIGATION|ETIQUETAGE|PREPARATION|SUIVI|TRACKING";
/** Services à terre dont le nom peut porter « maritime » sans désigner la traversée. */
const ASHORE = "HONORAIRES|FORMALITES?|DOSSIER|DEDOUANEMENT|DOUANES?|CUSTOMS|TRANSIT|SURESTARIES|DEMURRAGE|DETENTION|THC|REDEVANCES?|TAXES?|SCELLES?|SEAL|BL|BILL OF LADING";
const AT_SEA = "MARITIMES?|PAR MER|SEA|OCEAN|NAVIRES?|VESSELS?|BATEAUX?";
/** Offres tout compris, conditions de vente et surcharges d'armateur : elles peuvent contenir le fret sans le nommer. */
const ALL_IN = "PORTE A PORTE|DOOR TO DOOR|TOUT COMPRIS|TOUT INCLUS|TOUTES? (?:TAXES ET )?PRESTATIONS|ALL IN|ALL INCLUSIVE|PACKAGE|PACK|CLE EN MAIN|CLES EN MAIN|CFR|CIF|CAF|CIP|CPT|BAF|BUNKER|GRI|PSS|EBS|LSS";
const GOVERNED = "(?:(?:RELATIVE?S?|LIEE?S?) AU|DU|DE|DE L|DE LA|DES|D|D UN|POUR|POUR LE|POUR L|SUR|SUR LE|AVANT|AVANT LE|AVANT L|OF|FOR|BEFORE)(?: THE)?";
const EXCEPT = "HORS|SAUF|SANS|EXCEPTE|WITHOUT|EXCLUDING|EXCLUDES|EXCL|EN COMPLEMENT DU?|EN COMPLEMENT DE L|EN PLUS DU?|EN SUS DU?|DISTINCTE?S? DU?|SELON L OFFRE DE|VOIR LA LIGNE DE";

// ───────────────────────────── Découpage en prestations ─────────────────────────────
/** Tout signe sépare deux prestations, sauf ceux qui vivent dans un mot : « pré-acheminement », « l'expédition », « n° 2 ». */
const SIGN = /[^A-Z0-9\s'’\-_.%°]|[\r\n]|\.(?=\s|$)|(?<=\w{3})\.|(?<=\w{3})(?<!QU)['’]|\s-+\s|-{2,}/g;
const JOIN = "ET|AND|AVEC|WITH|PLUS|AINSI QUE|INCLUANT|INCLUDING|Y COMPRIS|COMPRENANT|COMPREND|INCLUT|INCLUDES|INCLUS|INCLUE?S?|INCLUDED|INCL|COMPRIS|(?:COMBINE|COUPLE|JOINT)E?S? AU?";
const flat = (value: string): string => ` ${value.replace(/[^A-Z0-9|]+/g, " ").replace(/ ?\| ?/g, " | ").trim()} `;
/** Lettres ordinaires en capitales, « | » entre deux prestations. */
function prepared(value: string): string {
  const upper = value.normalize("NFKD").replace(/\p{M}/gu, "").toUpperCase().replace(/\bO\s?\/\s?F\b/g, " FRET MARITIME ").replace(/\bB\s?\/\s?L\b/g, " BL ").replace(/\bC\s?[&+]\s?F\b/g, " CFR ").replace(/\bN\s?\/\s?A\b/g, " ");
  // « F R E T » : des lettres espacées forment un mot.
  return flat(upper.replace(SIGN, " | ")).replace(/(?<= )[A-Z](?: [A-Z]){3,}(?= )/g, (letters) => letters.replace(/ /g, ""));
}
const NEUTRAL: Array<[RegExp, string]> = [
  // Exclusions et renvois : « hors fret maritime », « sans assurance ni fret », « fret maritime non compris », « distinct du fret ».
  [new RegExp(` (?:${EXCEPT})(?: (?:LE|DU|THE))?(?: (?:${COMPLEMENT}|${ASHORE}) (?:ET|OU|NI|AND|OR|NOR)(?: (?:LE|DU|THE))?)? ${NAMED}(?!${QUALIFIED} (?:INCLUS|COMPRIS|INCLUDED) )(?= )`, "g"), " "],
  [new RegExp(` ${NAMED}(?: DEJA)? (?:EXCLUS?|EXCLUDED|(?:NON|PAS|NOT) (?:COMPRIS|INCLUS|INCLUDED)|EN SUS|A PART|FACTURE A PART)(?= )`, "g"), " "],
  [/ (?:PORTS?|TERMINAL|TERMINAUX|GARES?|QUAIS?|AGENCES?|AGENTS?|COMPAGNIES?|CONSIGNATAIRES?|CONNAISSEMENTS?|LETTRES? DE TRANSPORT|DROITS?) MARITIMES?(?= )/g, " "],
  [/ SHIPPING (?:DOCUMENTS?|LINES?|INSTRUCTIONS?|MARKS?|AGENTS?)(?= )/g, " "],
  [/ (?:VALEURS?|BASE|ASSIETTE|INCOTERM) (?:ASSUREE |EN DOUANE )?(?:CIF|CAF|CIP|CFR)(?= )/g, " "],
];
/** Mots qui font passer de la prestation au prix du fret lui-même : « assurance du prix du fret », « prestation de fret ». */
const PRICE_OF = "PRIX|COUTS?|TARIFS?|MONTANTS?|COTATION|REGLEMENT|PAIEMENT|ACHAT|VENTE|RESERVATION|BOOKING|PRESTATIONS?|SERVICES?|FRAIS|COST|PRICE|RATE";
/** « Assurance du fret » : le fret est l'objet de la prestation, pas la prestation. */
const ABOUT = [
  new RegExp(`(?<= (?:${COMPLEMENT})(?: (?!(?:${JOIN}|${FREIGHT}|${CARRIAGE}|${PRICE_OF}) )\\w+){0,3}) ${GOVERNED} ${NAMED}(?= )`, "g"),
  // Sans préposition, seule la forme consacrée est admise, en fin de prestation : « assurance transport », « assurance fret maritime ».
  new RegExp(`(?<= (?:ASSURANCES?|INSURANCE)) ${NAMED}(?= $)`, "g"),
  new RegExp(`(?<= (?:${COMPLEMENT})) (?:${CARRIAGE})(?= $)`, "g"),
  new RegExp(` (?:(?:SEA|OCEAN|INTERNATIONAL) )?(?:FREIGHTS?|SEAFREIGHT|OCEANFREIGHT|TRANSPORT|SHIPPING|SHIPMENTS?) (?:INSURANCE|DOCUMENTATION|DOCUMENTS?|INSPECTION|CERTIFICATE)(?= )`, "g"),
];
/** Adjectif qui prolonge la prestation précédente : « transport routier ET maritime », « formalités douanières ET maritimes ». */
const ADJECTIVE = "MARITIMES?|AERIENS?|AERIENNES?|ROUTIERS?|ROUTIERES?|FERROVIAIRES?|TERRESTRES?|DOUANIERS?|DOUANIERES?|PORTUAIRES?";
const TAIL = new RegExp(`^ (?:(?:${ADJECTIVE}) )+$`);
/** Vocabulaire reconnu comme distinct du fret : il dispense une « autre prestation » de déclarer son lien. */
const KNOWN = `${COMPLEMENT}|${ASHORE}|${OTHER_MODE}|AGENCE|AGENCY|LOCATION|PORTUAIRES?|TERMINAL`;
const has = (content: string, words: string): boolean => new RegExp(` (?:${words}) `).test(content);

/** `bundled` : le texte nomme aussi une prestation distincte du fret. */
interface Reading { relation: FreightRelation; bundled: boolean }
/** Un périmètre décrit souvent la marchandise ou le trajet : un transport sans mode n'y désigne pas une prestation. */
function read(value: string, isScope = false): Reading {
  let content = prepared(value);
  // Une exclusion peut réunir deux termes : elle est retirée avant le découpage.
  for (const [phrase, by] of NEUTRAL) content = content.replace(phrase, by).replace(/ +/g, " ");
  // « Assurance fret maritime inclus » : ce participe s'accorde avec le fret, il l'ajoute donc à la prestation.
  content = content.replace(new RegExp(` ${NAMED}(?: (?!(?:${JOIN}) )\\w+){0,4} (?:INCLUS|COMPRIS|INCLUDED|INCL)(?= )`, "g"), (found) => ` |${found} `);
  const pieces: string[] = []; let governor = "";
  for (const group of content.split("|")) for (const [rank, raw] of flat(group).split(new RegExp(` (?:${JOIN})(?= )`)).entries()) {
    const piece = flat(raw); if (!piece.trim()) continue;
    if (pieces.length && TAIL.test(piece) && has(pieces[pieces.length - 1], ADJECTIVE) && (rank > 0 || !has(piece, SEA))) { pieces[pieces.length - 1] = `${pieces[pieces.length - 1].trimEnd()}${piece}`; continue; }
    const inherits = rank > 0 && governor && new RegExp(`^ ${GOVERNED} `).test(piece);
    pieces.push(inherits ? ` ${governor}${piece}` : piece);
    governor = new RegExp(` (${COMPLEMENT}) `).exec(pieces[pieces.length - 1])?.[1] ?? "";
  }
  const relations = pieces.map((piece): FreightRelation => {
    let about = false, rest = piece;
    for (const phrase of ABOUT) rest = rest.replace(phrase, () => { about = true; return " "; }).replace(/ +/g, " ");
    // Lettres espacées ou mots collés : même lecture.
    if (/FRETMARITIME|FREIGHTMARITIME|SEAFREIGHT|OCEANFREIGHT|TRANSPORTMARITIME/.test(rest.replace(/ /g, ""))) return "includes_freight";
    const sea = has(rest, SEA), otherMode = has(rest, OTHER_MODE);
    if (has(rest, FREIGHT) && (sea || !otherMode)) return "includes_freight";
    if (has(rest, CARRIAGE) && (sea || !otherMode)) return sea ? "includes_freight" : isScope ? "unrelated" : "unclear";
    // « Liaison maritime », « Navire Dakar Abidjan » : la mer est nommée sans aucun service à terre.
    if (has(rest, AT_SEA) && !has(rest, `${COMPLEMENT}|${ASHORE}`)) return "includes_freight";
    if (has(rest, ALL_IN) && !otherMode) return "unclear";
    return about ? "about_freight" : "unrelated";
  });
  return { relation: strictest("unrelated", ...relations), bundled: pieces.some((piece, i) => relations[i] !== "includes_freight" && has(piece, KNOWN)) };
}

// ───────────────────────────── Décision ─────────────────────────────
export interface Addition { label: string; service_key?: unknown; kind: string; scope?: string; freight_relation?: unknown }
export interface AdditionReading { relation: FreightRelation; refusal: string | null }
const SECOND_FREIGHT = "Cette rubrique désigne du fret maritime, qui a déjà sa ligne : décidez son prix de vente sur cette ligne, sans en ajouter une seconde.";
const BUNDLE = "Cette rubrique réunit du fret maritime et une autre prestation : demandez la ventilation des montants, ou gardez-la sans montant (à confirmer). Le fret se décide sur sa propre ligne.";
const UNCLEAR = "On ne sait pas si cette rubrique comprend du fret maritime. Précisez son libellé ou son périmètre (mode de transport, prestations comprises), indiquez son lien avec le fret, ou gardez-la sans montant.";
/**
 * Lien d'une rubrique avec le fret, et motif de refus de son montant. Toujours recalculé : à l'ajout, à chaque
 * modification, au rétablissement et avant toute version, y compris pour une rubrique déjà enregistrée.
 */
export function readAddition(addition: Addition): AdditionReading {
  if (addition.service_key === "SEA_FREIGHT") return { relation: "includes_freight", refusal: SECOND_FREIGHT };
  // Une provision douanière ou de magasinage dit déjà sa nature ; toute autre rubrique doit la déclarer.
  if (addition.service_key === undefined && addition.kind === "additional") return { relation: "unclear", refusal: "Choisissez la prestation concernée : ce devis contient déjà une ligne de fret maritime." };
  const declared = isFreightRelation(addition.freight_relation) ? addition.freight_relation : undefined;
  if (addition.freight_relation !== undefined && !declared) return { relation: "unclear", refusal: "Indiquez dans la liste le lien de cette rubrique avec le fret maritime." };
  const label = read(addition.label), scope = addition.scope ? read(addition.scope, true) : null;
  // « Autre prestation » dont le libellé ne dit rien de reconnu : l'opérateur doit déclarer son lien avec le fret.
  const unnamed = addition.service_key === "OTHER" && declared === undefined && label.relation === "unrelated" && !has(prepared(addition.label), `${KNOWN}|HORS|SANS`);
  const relation = strictest(label.relation, scope?.relation ?? "unrelated", unnamed ? "unclear" : "unrelated", declared ?? "unrelated");
  if (relation === "unclear") return { relation, refusal: UNCLEAR };
  if (relation !== "includes_freight") return { relation, refusal: null };
  return { relation, refusal: label.relation === "includes_freight" && !label.bundled ? SECOND_FREIGHT : BUNDLE };
}
/** Une offre groupée ou au lien inconnu peut rester en réserve, sans montant. Une seconde ligne de fret pur, jamais. */
export function additionRefusal(addition: Addition, amount: number | null): string | null {
  const { refusal } = readAddition(addition);
  return amount === null && (refusal === BUNDLE || refusal === UNCLEAR) ? null : refusal;
}
