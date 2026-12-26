/**
 * Lot 2.2 bis V2 (B1/F10) — le client a-t-il dit qu'une destination vaut pour TOUS les lots ?
 *
 * Preuve positive exigée, lue dans la phrase complète du message et jamais dans le seul extrait retenu :
 *  1. la phrase nomme tous les lots (« les deux lots », « lots 1 et 2 », « destination commune ») ;
 *  2. ou une phrase voisine le dit (« Les deux lots sont à livrer au même endroit. ») ;
 *  3. ou la destination figure seule en tête du message, détachée de l'énumération des lots qui suit.
 * Tous les autres mots doivent appartenir au vocabulaire neutre ci-dessous. Un mot inconnu, une restriction,
 * une négation, une alternative ou une question suffit donc à refuser : la destination reste à confirmer.
 */
export interface ClientSource { id: string; text: string }

const words = (list: string) => new Set(list.trim().split(/\s+/));
const NEUTRAL = words(`
  LIVRAISON LIVRER LIVRE LIVRES LIVREE LIVREES LIEU DESTINATION FINALE FINAL ADRESSE VILLE ENDROIT SITE MEME COMMUNE COMMUN
  DELIVERY DELIVER DELIVERED PLACE ADDRESS CITY LOCATION SAME COMMON
  LE LA LES L CES CE CET DE DES DU D A AU AUX EN POUR VERS SUR DANS EST SONT SERA SERONT DOIT DOIVENT DEVRONT DEVRA ETRE
  THE THIS THESE OF FOR TO IN AT IS ARE WILL BE MUST SHALL SHOULD
  MERCI VEUILLEZ SVP BIEN VOULOIR NOUS VOTRE VOS NOTRE MEILLEURE COTER COTATION DEVIS OFFRE TRANSPORT
  PLEASE KINDLY US YOUR OUR BEST QUOTE QUOTATION OFFER SENEGAL SN`);
const GREETING = words("BONJOUR BONSOIR SALUT HELLO HI DEAR CHER CHERS CHERE CHERES MADAME MONSIEUR MESDAMES MESSIEURS SIR SIRS MADAM ALL TEAM EQUIPE");
const RESTRICTION = /\b(?:UNIQUEMENT|SEULEMENT|EXCLUSIVEMENT|SEULE?S?|SAUF|EXCEPTE|EXCEPTION|HORMIS|ONLY|SOLELY|EXCEPT|EXCEPTING|EXCLUDING|NOT|PAS|AUTRES?|OTHERS?)\b/;
const DELIVERY = /\b(?:LIVR|DELIVER|DESTINATION)/;
const LOT = "(?:LOTS?|EXPEDITIONS?|ENVOIS?|SHIPMENTS?|CONSIGNMENTS?)";
const ANY_LOT = new RegExp(`\\b${LOT}\\b`);
const NUMBERS: Record<number, string> = { 2: "DEUX|TWO", 3: "TROIS|THREE", 4: "QUATRE|FOUR", 5: "CINQ|FIVE", 6: "SIX", 7: "SEPT|SEVEN", 8: "HUIT|EIGHT" };

export const placeKey = (value: string): string => value.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
export const mentionsPlace = (content: string, place: string): boolean => place !== "" && ` ${content} `.includes(` ${place} `);
/** Phrases d'un message : fin de ligne, point, point-virgule, exclamation ; le point d'interrogation reste visible. */
const sentences = (text: string) => text.split(/[\r\n]+|(?<=[.;!?])\s+/).map((raw) => ({ key: placeKey(raw), question: raw.includes("?") })).filter((s) => s.key);
/** Texte sans `part` : mot ou groupe entier, ou toutes les occurrences d'une expression globale. */
const without = (content: string, part: RegExp | string) => (typeof part === "string" ? ` ${content} `.split(` ${part} `).join(" ") : content.replace(part, " ")).replace(/\s+/g, " ").trim();
const onlyWords = (content: string, ...allowed: Array<Set<string>>) => content.split(" ").every((word) => word === "" || allowed.some((set) => set.has(word)));

/** Expression désignant exactement tous les lots du dossier ; « deux lots » ne couvre pas un dossier de trois lots. */
function allLots(count: number): RegExp {
  const n = `(?:${[count, NUMBERS[count]].filter(Boolean).join("|")})`;
  const list = Array.from({ length: count }, (_, i) => i + 1).join(`(?: (?:ET|AND))?(?: ${LOT})?(?: N)? `);
  return new RegExp(`\\b(?:(?:TOUS|TOUTES) (?:(?:LES|NOS|CES|VOS) )?(?:${n} )?${LOT}|ALL (?:(?:THE|OUR|THESE) )?(?:${n} )?${LOT}|(?:CHAQUE|EACH|EVERY) ${LOT}|` +
    `(?:L ENSEMBLE|LA TOTALITE) DES (?:${n} )?${LOT}|${count === 2 ? `BOTH (?:THE )?${LOT}|` : ""}${LOT} (?:N )?${list}|${LOT} 1 (?:A|TO) ${count}|` +
    `(?:(?:LES|DES|CES|NOS|THE|THESE|OUR) )?${n} ${LOT}|DESTINATION (?:FINALE )?COMMUNE|COMMON (?:FINAL )?DESTINATION)\\b`, "g");
}

type Sentence = { key: string; question: boolean };
/** Phrase affirmative sur la livraison, entièrement comprise : rien d'autre que le lieu, les lots et des mots neutres. */
function understood(sentence: Sentence, place: string | null, scope: RegExp | null): boolean {
  if (sentence.question || !DELIVERY.test(sentence.key) || /\bAU LIEU D/.test(without(sentence.key, "AU LIEU DE LIVRAISON"))) return false;
  if (place !== null && (!mentionsPlace(sentence.key, place) || new RegExp(`\\b(?:DE|DU|D|OF|FROM|DEPUIS) ${place}\\b`).test(sentence.key))) return false;
  const rest = place === null ? sentence.key : without(sentence.key, place);
  if (scope !== null && without(rest, scope) === rest) return false;
  return onlyWords(scope === null ? rest : without(rest, scope), NEUTRAL);
}

const DECLARED = /^\s*[-•]?\s*(?:lieu de livraison|adresse de livraison|destination finale|place of delivery|final destination|delivery (?:destination|address))\s*:\s*\S/i;
/** Lignes annonçant une livraison sous un libellé explicite, sans citer `place`. */
const otherDeliveries = (content: string, place: string): string[] =>
  content.split(/[\r\n;]+/).filter((line) => DECLARED.test(line) && !mentionsPlace(placeKey(line), place)).map(placeKey);
/** Le texte du lot annonce-t-il une livraison ailleurs qu'à `place` ? */
export const statesAnotherDelivery = (segment: string, place: string): boolean => otherDeliveries(segment, place).length > 0;

/**
 * Vrai seulement si le client a dit que `place` vaut pour tous les lots. `excerpt` doit être retrouvé dans un message ;
 * `lots` porte les textes de chaque lot, utiles pour situer une destination placée en tête.
 */
export function commonDestinationStated(args: { place: string; excerpt: string; sources: readonly ClientSource[]; lots: readonly string[][] }): boolean {
  const { place, lots } = args, excerpt = placeKey(args.excerpt), scope = allLots(lots.length);
  if (!mentionsPlace(excerpt, place)) return false;
  const read = args.sources.map((source) => ({ text: source.text, key: placeKey(source.text), list: sentences(source.text) }));
  // Une restriction sur un lot ou sur ce lieu, où qu'elle soit dans les messages, interdit toute extension.
  if (read.some(({ list }) => list.some((s) => RESTRICTION.test(s.key) && (ANY_LOT.test(s.key) || mentionsPlace(s.key, place))))) return false;
  // Une autre livraison annoncée hors du texte des lots contredit le caractère commun.
  const own = lots.flat().map(placeKey);
  if (args.sources.some((source) => otherDeliveries(source.text, place).some((line) => !own.some((lot) => mentionsPlace(lot, line))))) return false;

  return read.some(({ key: whole, list, text }) => {
    if (!mentionsPlace(whole, excerpt)) return false;
    const stated = list.map((s, i) => ({ s, before: list[i - 1], after: list[i + 1] })).filter(({ s }) => mentionsPlace(s.key, place));
    return stated.some(({ s, before, after }) => {
      if (after && RESTRICTION.test(after.key)) return false;
      if (understood(s, place, scope)) return true;
      if (!understood(s, place, null)) return false;
      if ([before, after].some((next) => next && understood(next, null, scope))) return true;
      // En tête : citée une seule fois, avant tous les lots, sans autre texte qu'une formule de politesse.
      const starts = lots.map((texts) => Math.min(...texts.map(placeKey).filter(Boolean).map((t) => whole.indexOf(t)).filter((at) => at >= 0)));
      const heading = whole.slice(0, Math.min(...starts)).trim();
      // Collée au premier lot sans ligne vide ni « Lot 1 », elle pourrait n'introduire que lui.
      const detached = new RegExp(`^${LOT}\\b`).test(whole.slice(Math.min(...starts))) || text.split(/\r?\n[ \t]*\r?\n/).some((block) => placeKey(block).endsWith(s.key));
      return detached && stated.length === 1 && starts.every(Number.isFinite) && mentionsPlace(heading, s.key) && onlyWords(without(heading, s.key), GREETING);
    });
  });
}

/** Extrait à portée réservée : il désigne un ou plusieurs lots sans les nommer tous, ou porte une restriction. */
export function reservedToSomeLots(excerpt: string, count: number): boolean {
  const content = placeKey(excerpt);
  return RESTRICTION.test(content) || ANY_LOT.test(without(content, allLots(count)));
}

// ── V3 : portée d'une destination citée dans le texte d'un lot ──
// Ce qui l'entoure, avant ou après, peut la réserver à un autre lot. Dans le doute, elle n'est pas retenue pour ce lot.
const LIMIT = /\b(?:UNIQUEMENT|SEULEMENT|EXCLUSIVEMENT|SEULE?S?|RESERVEE?S?|ONLY|SOLELY|EXCLUSIVELY)\b/;
const EXCLUSION = /\b(?:SAUF|EXCEPTE|EXCEPTION|HORMIS|HORS|EXCLU(?:E?S?)|RESTE(?:NT)?|RESTERA|EXCEPT|EXCEPTING|EXCLUDED|EXCLUDING|REMAINS?)\b/;
const NEGATION = /\b(?:PAS|NON|NOT)\b/;
const OTHER = /\bAUTRES?\b|\bOTHERS?\b/;
/** Mots qui rattachent une phrase à une livraison ou à un destinataire. */
const APPLIES = /\b(?:POUR|FOR|CONCERN\w*|VAUT|VALENT|VALABLES?|VALID|APPLI\w*|LIVR\w*|DELIVER\w*|DESTINATION|ADRESSE|ADDRESS|LIEU|PLACE)\b/;
const ADDRESS = /\b(?:LIVR\w*|DELIVER\w*|DESTINATION|ADRESSE|ADDRESS|LIEU|PLACE)\b/;
/** Consignes d'horaire, de moyen ou de diffusion : elles limitent autre chose que la portée de la destination. */
const PRACTICAL = /\b(?:SEMAINE|WEEK\w*|JOURS?|DAYS?|LUNDI|MARDI|MERCREDI|JEUDI|VENDREDI|SAMEDI|DIMANCHE|MATIN|APRES MIDI|HEURES?|HOURS?|RENDEZ VOUS|RDV|APPOINTMENT|GERB\w*|STACK\w*|CAMIONS?|TRUCKS?|HAYON|MAIL|EMAIL|MESSAGE|DESTINATAIRES?|ADDRESSEE|RECIPIENT)\b/;
const LIMIT_WORDS = words("UNIQUEMENT SEULEMENT EXCLUSIVEMENT SEUL SEULE SEULS SEULES ONLY SOLELY EXCLUSIVELY");
const RANKS: Array<[string, string]> = [["PREMIER|1ER|FIRST|1ST", "1"], ["DEUXIEME|SECOND|2E|2EME|2ND", "2"], ["TROISIEME|THIRD|3E|3EME|3RD", "3"]];
const AT_END = "(?= (?:UNIQUEMENT|SEULEMENT|EXCLUSIVEMENT|ONLY)|$)";

/** Lots nommés : numéro, rang, « dernier lot », ou lettre en fin de groupe (« lot B uniquement »). */
const namedLots = (content: string, count: number): string[] => [...new Set([
  ...[...content.matchAll(new RegExp(`\\b${LOT} (?:N |NO |NUMERO )?(\\d{1,2}(?: (?:ET|AND) \\d{1,2})*)\\b`, "g"))].flatMap((m) => m[1].split(/ (?:ET|AND) /).map((n) => String(Number(n)))),
  ...[...content.matchAll(new RegExp(`\\b${LOT} ([A-H])${AT_END}`, "g"))].map((m) => m[1]),
  ...RANKS.filter(([rank]) => new RegExp(`\\b(?:${rank})(?: ${LOT}\\b|${AT_END})`).test(content)).map(([, n]) => n),
  ...(new RegExp(`\\b(?:DERNIER|LAST) ${LOT}\\b`).test(content) ? [String(count)] : []),
])];

type Clause = { raw: string; key: string };
/** Phrases, coupées aussi devant « , pour le lot 2 » ou « et lot 2 » : chaque partie garde sa propre portée. */
const clauses = (content: string): Clause[] => content
  .split(/[\r\n]+|(?<=[.;!?])\s+|,\s*(?=(?:pour|for|sauf|except\w*|hormis|uniquement|seulement|only)\b|(?:(?:le|du|the)\s+)?(?:\S+\s+)?lots?\b)|\s(?=(?:et|and|mais|but)\s+(?:(?:le|du|the)\s+)?lot\b)/i)
  .map((raw) => ({ raw: raw.trim(), key: placeKey(raw) })).filter((c) => c.key);
/** Début de la partie consacrée à un lot : « Lot 2 : 800 kg », « Pour le lot 2 : », « Deuxième lot - … ». */
function opensLot(clause: Clause, count: number): boolean {
  const head = /^\W*(?:(?:pour|concernant|for)\s+)?(?:(?:le|the)\s+)?(?:(?:premier|1er|first|1st|deuxi[èe]me|second|2e|2[èe]me|2nd|troisi[èe]me|third|3e|3[èe]me|3rd|dernier|last)\s+lot|lot\s*(?:n\s*[°ºo]?\s*)?\w{1,2})\s*(?:[:\-–—]\s*(.*)|(\d.*))$/i.exec(clause.raw);
  const bare = !clause.raw.startsWith("(") && new RegExp(`^${LOT} (?:N )?\\w{1,2}$`).test(clause.key);
  if (!head && !(bare && namedLots(clause.key, count).length)) return false;
  const rest = placeKey(head?.[1] ?? head?.[2] ?? "");
  return !LIMIT.test(clause.key) && !EXCLUSION.test(clause.key) || /\d/.test(rest) || ADDRESS.test(rest);
}

interface LotScope { own: string; count: number; place: string; others: readonly string[] }
/** Une phrase attribue-t-elle la destination à ce lot (« own »), à autre chose (« other »), ou n'en dit-elle rien ? */
function scopeOf(clause: Clause, at: "same" | "near" | "far", { own, count, place, others }: LotScope): "own" | "other" | null {
  const cited = mentionsPlace(clause.key, place);
  if (!cited && others.some((other) => mentionsPlace(clause.key, other))) return null; // elle parle d'une autre destination
  const content = cited ? without(clause.key, place) : clause.key, close = at !== "far";
  const excluded = EXCLUSION.test(content) || (NEGATION.test(content) && APPLIES.test(content)), limited = LIMIT.test(content);
  if (without(content, allLots(count)) !== content) return excluded ? "other" : "own";
  const named = namedLots(content, count), mine = named.includes(own);
  if (named.length) {
    if (excluded) return mine ? "other" : "own";
    if (mine) return "own";
    return at === "same" || limited || APPLIES.test(content) || /^(?:IDEM|DITTO)\b/.test(content) || ANY_LOT.test(content) && content.split(" ").length <= 3 ? "other" : null;
  }
  if (ANY_LOT.test(content)) {
    if (/\b(?:CE|PRESENT|THIS) /.test(content)) return excluded ? "other" : limited ? "own" : null;
    return (excluded || limited || OTHER.test(content)) && (close || APPLIES.test(content)) ? "other" : null;
  }
  if (PRACTICAL.test(content) || onlyWords(content, NEUTRAL, LIMIT_WORDS)) return null;
  if (close && (limited || EXCLUSION.test(content))) return "other";
  return limited && ADDRESS.test(content) && /\b(?:POUR|FOR|CONCERN\w*|RESERVEE?S?)\b/.test(content) ? "other" : null;
}

/**
 * Le client réserve-t-il à autre chose que ce lot la destination `place`, citée dans son texte `segment` ?
 * Le texte retenu pour le lot peut avoir perdu la fin de la phrase : le message complet est relu à sa suite,
 * jusqu'à la partie suivante consacrée à un lot. `otherLots` : textes des autres lots ; `others` : autres destinations.
 */
export function reservedToAnotherLot(args: { place: string; segment: string; label: string; position: number; count: number;
  otherLots: readonly string[]; others: readonly string[]; sources: readonly ClientSource[] }): boolean {
  const { place, count, position } = args, text = clauses(args.segment);
  if (!text.length) return false;
  const titled = [placeKey(args.label), text[0].key].map((content) => namedLots(content, count)).find((ids) => ids.length === 1);
  const scope: LotScope = { own: titled?.[0] ?? String(position), count, place, others: args.others };
  const starts = new Set(args.otherLots.map((other) => clauses(other)[0]?.key).filter((k): k is string => !!k && k !== text[0].key));
  const following = args.sources.map((source) => {
    const all = clauses(source.text), at = all.findIndex((_, i) => text.every((c, j) => all[i + j]?.key === c.key));
    if (at < 0) return [];
    const rest = all.slice(at + text.length), end = rest.findIndex((c) => starts.has(c.key));
    return end < 0 ? rest : rest.slice(0, end);
  });

  return [[], ...following].some((rest) => {
    const all = [...text, ...rest];
    return text.some((clause, at) => {
      if (!mentionsPlace(clause.key, place)) return false;
      const here = scopeOf(clause, "same", scope);
      if (here === "other") return true;
      // Avant : la dernière phrase qui désigne un lot gouverne la suite.
      for (let i = at - 1; here === null && i >= 0; i--) {
        const verdict = scopeOf(all[i], at - i === 1 ? "near" : "far", scope), named = namedLots(all[i].key, count);
        if (verdict === "other" || (verdict === null && named.length > 0 && !named.includes(scope.own))) return true;
        if (verdict === "own") break;
      }
      // Après : jusqu'à la partie consacrée à un autre lot, ou une phrase qui réserve la destination à celui-ci.
      for (let i = at + 1; i < all.length; i++) {
        const last = i === all.length - 1, next = all[i + 1];
        if (opensLot(all[i], count) && !(next ? onlyWords(next.key, LIMIT_WORDS) : last && placeKey(all[i].raw).split(" ").length <= 3)) break;
        const verdict = scopeOf(all[i], i - at === 1 ? "near" : "far", scope);
        if (verdict === "other") return true;
        if (verdict === "own" && LIMIT.test(all[i].key)) break;
      }
      return false;
    });
  });
}
