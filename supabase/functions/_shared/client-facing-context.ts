/**
 * Ce qu'une IA qui s'adresse au CLIENT a le droit de lire dans un dossier.
 * Chaque message est découpé par auteur, citations et transferts compris. Sont gardés : les propos du client et ceux
 * que nous lui avons adressés. Sont écartés : les propos d'un partenaire, nos échanges internes ou avec un partenaire,
 * et tout texte dont la provenance n'est pas établie — cette dernière limite est signalée. Une citation n'est pas
 * communicable parce qu'elle figure dans un message du client : elle l'est si ses destinataires le montrent, ou si son
 * texte est celui d'un message du fil réellement adressé au client. Les identités de partenaires et les montants
 * d'achat sont ensuite retirés de ce qui reste. Rien n'est modifié ni supprimé dans les sources.
 */
import { decodeEmailQuoteView, renderEmailHtmlWithQuotes } from "./email-quote-context.ts";
import { isOperatorEmail } from "./operator-identity.ts";
import { EXPORT_SEA_FREIGHT_PARTNER_FACT_KEYS } from "./partner-gap-policy.ts";

type Row = Record<string, unknown>;
export interface FacingEmail { id: string; subject: string | null; body_text: string | null; from_address: string; to_addresses?: string[] | null; cc_addresses?: string[] | null; sent_at?: string | null; received_at?: string | null }
export const FACING_EMAIL_COLUMNS = "id, subject, body_text, from_address, to_addresses, cc_addresses, sent_at, received_at";
export interface Disclosure {
  partners: Array<{ name: string; email: string }>;
  /** Messages rattachés à une réponse de partenaire, quelle que soit l'adresse d'envoi. */
  partnerEmailIds: ReadonlySet<string>;
  purchaseAmounts: readonly number[];
  clientEmails: readonly string[];
  supplierContacts: ReadonlySet<string>;
}
/** Lecture minimale, compatible avec tout client Supabase typé. */
interface Query extends PromiseLike<{ data: unknown; error: { message: string } | null }> { select(columns: string): Query; eq(column: string, value: unknown): Query; in(column: string, values: readonly unknown[]): Query }
export interface DisclosureReader { from(table: string): Query }

const text = (value: unknown): string => typeof value === "string" ? value.trim() : "";
const WITHHELD = "[information interne]";
const ADDRESS = /[\p{L}\p{N}._%+'-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/u;
export const addressOf = (value: unknown): string => (text(value).match(ADDRESS)?.[0] ?? "").toLowerCase();
const domainOf = (address: string): string => address.split("@")[1] ?? "";
const PUBLIC_MAIL = /^(?:gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|aol|gmx|proton|protonmail|orange|wanadoo|free|laposte|sfr|sentoo|qq|163|126|foxmail)\./;
const sameParty = (address: string, reference: string): boolean => !!address && !!reference &&
  (address === reference || (domainOf(address) === domainOf(reference) && !PUBLIC_MAIL.test(domainOf(address)) && !isOperatorEmail(address)));
const escape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const COST_KEY = /(?:^|[._])(?:buying|purchase|cost|margin|markup|supplier|vendor|partner|achat|cout|marge|fournisseur|partenaire)(?:$|[._])/i;
const PRICE_KEY = /freight|cost|rate|price|amount|tariff|surcharge|pricing|fee/i;
/** Lit le strict nécessaire pour reconnaître partenaires et achats. Une lecture en échec interdit l'appel à l'IA. */
export async function loadDisclosure(reader: DisclosureReader, caseId: string | null, emails: readonly FacingEmail[]): Promise<Disclosure> {
  const rows = async (query: Query): Promise<Row[]> => {
    const { data, error } = await query;
    if (error) throw new Error("Confidentialité non vérifiable : informations des partenaires illisibles.");
    return Array.isArray(data) ? data as Row[] : [];
  };
  const ids = emails.map((email) => email.id), addresses = [...new Set(emails.flatMap((email) => [addressOf(email.from_address), ...authorsOf(email)]).filter(Boolean))];
  const [requests, answers, linked, offers, contacts, clients] = await Promise.all([
    caseId ? rows(reader.from("external_quote_requests").select("id, partner_name, partner_email").eq("case_id", caseId)) : [],
    caseId ? rows(reader.from("external_quote_responses").select("source_email_id").eq("case_id", caseId)) : [],
    ids.length ? rows(reader.from("external_quote_responses").select("source_email_id").in("source_email_id", ids)) : [],
    caseId ? rows(reader.from("external_quote_response_facts").select("fact_key, proposed_value_number, proposed_value_text, currency").eq("case_id", caseId)) : [],
    addresses.length ? rows(reader.from("contacts").select("email, role").in("email", addresses)) : [],
    caseId ? rows(reader.from("quote_facts").select("value_text").eq("case_id", caseId).eq("fact_key", "contacts.client_email").eq("is_current", true)) : [],
  ]);
  const partners = requests.map((r) => ({ name: text(r.partner_name), email: addressOf(r.partner_email) })).filter((p) => p.name || p.email);
  const confirmed = clients.map((f) => addressOf(f.value_text)).filter((a) => a && !isOperatorEmail(a) && !partners.some((p) => p.email === a));
  // Un partenaire répond souvent d'une autre adresse : celle de chaque réponse rattachée est aussi la sienne, y compris
  // quand un collègue nous l'a transférée. Le message peut être hors du fil ; une adresse du client confirmé n'est jamais reprise.
  const partnerEmailIds = new Set([...answers, ...linked].map((r) => text(r.source_email_id)).filter(Boolean));
  const replies = partnerEmailIds.size ? await rows(reader.from("emails").select("id, from_address, body_text").in("id", [...partnerEmailIds])) as Array<Pick<FacingEmail, "from_address" | "body_text">> : [];
  for (const reply of replies) {
    const from = addressOf(reply.from_address), author = from && !isOperatorEmail(from) ? from : authorsOf(reply).find((a) => !isOperatorEmail(a)) ?? "";
    if (author && !partners.some((p) => p.email === author) && !confirmed.some((client) => sameParty(author, client))) partners.push({ name: "", email: author });
  }
  return {
    partners, partnerEmailIds,
    purchaseAmounts: [...new Set(offers.filter((f) => f.currency || PRICE_KEY.test(text(f.fact_key))).flatMap((f) => [f.proposed_value_number, ...numbersIn(text(f.proposed_value_text))])
      .filter((n): n is number => typeof n === "number" && Number.isFinite(n) && n > 0))],
    supplierContacts: new Set(contacts.filter((c) => text(c.role).toLowerCase() === "supplier").map((c) => addressOf(c.email))),
    clientEmails: confirmed,
  };
}
const numbersIn = (value: string): number[] => (value.match(/\d[\d\s\u00a0\u202f.,'’]*\d|\d/g) ?? []).map((n) => Number(n.replace(/[.,]\d{1,2}$/, "").replace(/\D/g, "")));

// ───────────────────────────── Découpage par auteur ─────────────────────────────
/** `attributed` : un auteur est annoncé, même sans adresse. */
interface Segment { attributed?: boolean; address: string; to: string[]; quoted: boolean; lines: string[]; subject: string }
const ATTRIBUTION = /^\s*(?:On|Le|Am|El|Il|Op|Em)\s.{1,500}(?:wrote|(?:a\s+)?[ée]crit|schrieb|escribi[óo]|ha scritto|schreef|escreveu)\s*:\s*$/i;
/** « Moussa Diop a écrit : » sans date ni adresse : une citation d'auteur inconnu. */
const NAMED_ATTRIBUTION = /^\s*[\p{Lu}<"'].{0,200}\s(?:wrote|a\s+[ée]crit|schrieb|escribi[óo]|ha scritto|schreef|escreveu)\s*:\s*$/u;
/** « Message de X <adresse> : », « X <adresse>, 1 déc. à 10:00 : » : une adresse entre chevrons, puis deux-points en fin de ligne. */
const MAIL_ATTRIBUTION = /^\s*[^<>:]{1,120}[<[](?:mailto:)?[^\s<>]+@[^\s<>]+[>\]][^<>]{0,60}[:：]\s*$/;
const BARE_ATTRIBUTION = /^\s*\S.{0,300}\d.{0,300}@[^\s<>]+>?\s*:\s*$/;
const BANNER_WORDS = "(?:Original Message|Original Appointment|Forwarded message|Message d['’]origine|Message transf[ée]r[ée]|Weitergeleitete Nachricht|Mensaje reenviado|Begin forwarded message|D[ée]but du message (?:transf[ée]r[ée]|r[ée]exp[ée]di[ée]))";
const BANNER = new RegExp(`^[\\s>_*-]*${BANNER_WORDS}[\\s:_*-]*$`, "i");
/** Libellés d'en-tête. « sent » ne se dit que d'un message ; un trajet peut aussi avoir une date, une origine et une destination. */
const LABELS = { from: "From|De|Von|Da|Van|Exp[ée]diteur|发件人|(?:Envoy[ée]|[ÉE]crit|Transf[ée]r[ée]|R[ée]dig[ée]) par|(?:Sent|Written|Forwarded) by|Message (?:de|from)", to: "To|À|A|An|Para|Aan|Destinataires?|收件人", cc: "Cc|Cci|Bcc|抄送", sent: "Sent|Envoy[ée](?: le)?|Gesendet|Inviato|Enviado(?: el)?|Verzonden|Reply-To|R[ée]pondre à|发送时间", date: "Date",
  subject: "Subject|Objet|Sujet|Betreff|Oggetto|Asunto|Onderwerp|主题", other: "Importance|Pi[èe]ces? jointes?|Attachments?" } as const;
type Label = keyof typeof LABELS | "banner" | "cited";
const ANY_LABEL = Object.values(LABELS).join("|");
const labelled = (words: string) => new RegExp(`^[\\s*_|;,>]*(?:${words})[\\s*_]*[:：][\\s*_]*`, "i");
const LABEL_PATTERNS = (Object.keys(LABELS) as Array<keyof typeof LABELS>).map((kind) => [kind, labelled(LABELS[kind])] as const);
/** Début possible d'un libellé au milieu d'une ligne : après un blanc ou un signe (« de : » en minuscules y est un mot), ou collé au mot précédent (« 2026À : »). */
const INLINE_LABEL = new RegExp(`(?<=[\\s>*_|;,.)\\]–—-])(?=(?:${ANY_LABEL})[\\s*_]*[:：])`, "giu"), GLUED_LABEL = new RegExp(`(?<=[\\p{Ll}\\p{N}])(?=(?:${ANY_LABEL})[\\s*_]*[:：])`, "gu");
const LOWERCASE_WORD = /^(?:de|da|von|van|a|an)[\s*_]*[:：]/;
const ROW_PATTERNS = (Object.keys(LABELS) as Array<keyof typeof LABELS>).map((kind) => [kind, new RegExp(`^([\\s>*_|]*(?:${LABELS[kind]}))(?![\\s*_]*[:：])[\\s*_|]*(.*)$`, "u")] as const);
const INLINE_BANNER = new RegExp(`[-_]{2,}\\s*${BANNER_WORDS}\\s*[-_:]{1,}`, "gi");
const SAID = "(?:wrote|(?:a\\s+)?[ée]crit|schrieb|escribi[óo]|ha scritto|schreef|escreveu)\\s*:";
/** « Le mar. 1 déc. 2026 à 10:00, X a écrit : » suivi du texte : une date ou une adresse distingue la citation d'un récit. */
const OPENING = "(?<![\\p{L}\\p{N}])(?:On|Le|Am|El|Il|Op|Em)\\s+(?:\\p{L}+[.,]*\\s+){0,2}\\d";
const INLINE_CITED = new RegExp(`${OPENING}(?:(?!${OPENING}).){0,300}?${SAID}`, "giu");
/** En-tête sans deux-points : « De Moussa <adresse> Envoyé mardi À … ». L'adresse entre chevrons lève le doute. */
const INLINE_BARE = new RegExp(`(?<![\\p{L}\\p{N}])(?:De|From)\\s+(?:[-–]\\s*)?[^<>@:\\n]{0,80}[<\\[](?:mailto:)?${ADDRESS.source}[>\\]]\\s*(?=(?:Envoy[ée]|Sent|Date|À|To|Objet|Subject)(?!\\p{L}))`, "gu");
const INLINE_NAMED = new RegExp(`(?:^|(?<=[.!?;:]\\s))(?!(?:I|We|Je|On) (?:wrote|a )|J['’]ai )(?:\\p{Lu}[\\p{L}.'’-]*\\s+){1,4}(?:[<(\\[][^\\s<>]+@[^\\s<>]+[>)\\]]\\s*)?${SAID}`, "gu");
/** « [01/12/2026 10:00] Moussa : … », ou une date suivie de « Nom <adresse> : » : l'écriture d'une conversation recopiée. */
const INLINE_DATED = new RegExp(`(?:^|(?<=\\s))(?:\\[\\d{1,4}[/.-]\\d{1,2}[/.-]\\d{1,4}[^\\]\\n]{0,20}\\]\\s*[^<>@:\\n\\d]{1,60}(?:<${ADDRESS.source}>\\s*)?|\\d{1,4}[/.-]\\d{1,2}[/.-]\\d{1,4}[^<>@\\n]{0,80}<${ADDRESS.source}>\\s*)[:：]`, "gu");

/** Propos qu'un client n'écrit pas sous « De : X À : Y » : à défaut d'autre indice, ils font de ce « trajet » un message cité. */
const INSIDE_TALK = /(?<!\p{L})(?:marges?|margin|(?:prix|co[uû]t|taux) d['’]achat|buying|confidentiel(?:le)?s?|confidential|usage interne|internal use)(?!\p{L})/iu;
const MONEY = "(?:F ?CFA|FCFA|CFA|XOF|USD|US\\$|\\$|EUR|€|EUROS?|DOLLARS?|GBP|£|CNY|RMB)";
const OFFER_WORDS = /\b(?:our (?:ocean |sea |best |buying )?(?:freight|rate|offer|quotation|price)s?|(?<!(?:pr[ée]parer|[ée]tablir|faire|envoyer|transmettre|adresser|attendons|pour) )notre (?:fret|offre|cotation|tarif|taux|prix)|nos (?:tarifs|taux|prix)|we (?:can )?(?:offer|quote)|nous (?:vous )?(?:proposons|offrons|cotons)|buying rate|taux d'achat|prix d'achat|co[uû]t d'achat|marge)\b/i;
const PRICED = new RegExp(`\\d[\\d\\s.,'’]*[km]?\\s?(?:${MONEY}|francs?(?!\\p{L})|f(?!\\p{L}))|${MONEY}\\s?\\d`, "iu"), ENDS_WITH_MONEY = new RegExp(`${MONEY}\\s*$`, "i");
const PRICE_TALK = /(?<!\p{L})(?:prix|tarifs?|taux|fret|offres?|cotation|montant|co[uû]ts?|prices?|rates?|freight|offer|quote|quotation|amount|cost)(?!\p{L})/iu;
const LARGE_NUMBER = /(?<![\d.,])(?!(?:19|20)\d\d(?!\d))(?:\d{1,3}(?:[\s.,'’]\d{3})+|\d{4,})(?![\d%])(?!\s?(?:kgs?|t|tonnes?|tons?|m3|m³|cbm|cartons?|palettes?|pallets?|colis|sacs?|bags?|pi[èe]ces?|pcs|unit[ée]?s?|litres?)(?!\p{L}))/iu;
/** Prix, marge ou vocabulaire d'une offre. `before` : fin de la phrase précédente, quand le montant ou le taux est écrit à la ligne. */
const sensitive = (line: string, before = ""): boolean => PRICED.test(line) || INSIDE_TALK.test(line) || OFFER_WORDS.test(line) ||
  (LARGE_NUMBER.test(line) && (ENDS_WITH_MONEY.test(before) || PRICE_TALK.test(before))) || (/\d\s?%/.test(line) && INSIDE_TALK.test(before));
/** Ce que nous gagnons ou payons : jamais la réponse d'un client à « Quel prix ? ». Une marge de temps ou de manœuvre n'en est pas une. */
const OUR_GAIN = /(?<!\p{L})(?:marges?(?! (?:de |d['’])?(?:man(?:œ|oe)uvre|s[ée]curit[ée]|temps|\d+ ?(?:h|heures?|jours?|semaines?)(?!\p{L})))|margins?|mark ?-?ups?|(?<!au )b[ée]n[ée]fices?|profits?|(?:notre|our) commission|commission interne|(?:on|nous) (?:gagne|gagnons)|we (?:make|earn)|r[ée]trocessions?|usage interne|internal use|internal only|buying|buy (?:rate|price)s?)(?!\p{L})/iu;
const OUR_COST = /(?<!\p{L})(?:(?:prix|co[uû]ts?|taux|tarifs?|montant|fret) (?:d['’]achat|(?:du |de notre |de l['’]|des )?(?:fournisseurs?|partenaires?|transporteurs?|armateurs?)|internes?|de revient|co[uû]tants?)|achat (?:du )?fret|co[uû]ts? (?:nets? )?(?:du |de )?fret|(?:notre|nos) co[uû]ts?|cost to us|(?:freight|internal|net|our|supplier|partner|carrier) costs?|cost price|purchase (?:price|cost|rate))(?!\p{L})/iu;
/** Seul « prix d'achat » peut aussi être le sien : le prix d'achat de SA marchandise est une réponse du client : question sur la valeur, ou ligne qui parle de marchandise ou de facture, sans fret. */
const PURCHASED = /(?<!\p{L})(?:(?:prix|co[uû]ts?|montant) d['’]achat|purchase (?:price|cost))(?!\p{L})/iu, GOODS = /(?<!\p{L})(?:valeur|value|marchandises?|factur\p{L}*|invoice|goods|produits?)(?!\p{L})/iu, CARRIAGE = /(?<!\p{L})(?:frets?|freight|transport\p{L}*|armateurs?|partenaires?|carrier|partner)(?!\p{L})/iu;
/** Celui que nous payons, ou « interne », à côté d'un montant : notre coût, même sous une question sur la valeur. Une facture ou un budget nommé reste au client. */
const PAID = /(?<!\p{L})(?:fournisseurs?|armateurs?|partenaires?|transporteurs?|compagnies?|sous-traitants?|correspondants?|agents?|confr[èe]res?|internes?|internal(?:ly)?|suppliers?|vendors?|carriers?|partners?|shipping lines?|maersk|msc|cma(?:[ -]cgm)?|hapag|cosco|evergreen|grimaldi|zim)(?!\p{L})/iu;
const BOUGHT = /(?<!\p{L})(?<!(?:service|responsable|direct\p{L}*|d[ée]partement|bon)\s?(?:des |d['’]|aux )?)(?:achats?|achet\p{L}*|purchas\p{L}*|bought)(?!\p{L})/iu, CLIENT_SUM = /(?<!\p{L})(?:budget|valeur|value|factur\p{L}*|invoice)(?!\p{L})/iu, OURS = /(?<!\p{L})(?:achats?|co[uû]ts?|costs?|internes?|internal)(?!\p{L})/iu;
/** Prix que le client vise : « prix cible du fret ». */
const TARGET = /(?<!\p{L})(?:cible|target|objectif|souhait\p{L}*|maxi(?:mum)?|max|plafond)(?!\p{L})/iu;
/** Payer, régler, verser, devoir… sous toutes leurs formes : le verbe choisi ne décide pas de la confidentialité. */
const PAYING = /(?<!\p{L})(?:pa(?:y|ie)\p{L}*|paid|r[ée]gl(?:er?|[ée]e?s?|ons|ez)|r[èe]glements?|(?:re)?vers(?:er?|[ée]e?s?|ons|ez|ements?)|d[ûu]e?s?|doit|devons|owed?|settl\p{L}*|remit\p{L}*|acquitt\p{L}*|d[ée]bours\p{L}*|rembours\p{L}*|soldes?|nets?|commissions?|r[ée]mun[ée]r\p{L}*|remuneration|honoraires|fees?)(?!\p{L})/iu;
/** « Payé par le fournisseur » : c'est lui qui paie, pas nous. */
const PAID_BY = /(?<!\p{L})(?:pay|paid|r[ée]gl|vers|acquitt|settl)\p{L}*\s+(?:\p{L}+\s+)?(?:par|by)(?!\p{L})/iu;
/** Facture du transport, et non de la marchandise : « facturé par l'armateur », « facture transporteur ». */
const FREIGHT_BILL = /(?<!\p{L})(?:factur\p{L}*|invoiced?|billed)\s+(?:(?:par|by|de|from)\s+)?(?:l['’]|la |le |du |the )?\s*(?:armateurs?|transporteurs?|compagnies?|sous-traitants?|carriers?|shipping lines?|maersk|msc|cma|hapag|cosco|evergreen|grimaldi|zim)(?!\p{L})/iu;
const INTERNAL = /(?<!\p{L})(?:internes?|internal(?:ly)?)(?!\p{L})/iu;
/** « Transport interne », « service interne » : une organisation, pas une mention de confidentialité. */
const INTERNAL_WORK = /(?<!\p{L})(?:transports?|services?|d[ée]partements?|[ée]quipes?|livraisons?|manutentions?|transferts?|contr[ôo]les?|proc[ée]dures?|r[ée]f[ée]rences?|contacts?|team|department|transfers?|handling)\s+internes?(?!\p{L})|(?<!\p{L})internal (?:transport|service|department|team|handling|transfer|reference|procedure|contact)s?(?!\p{L})/giu;
const NOT_FOR_CLIENT = /(?<!\p{L})(?:ne (?:pas|jamais)|do not|don['’]t|never|not to be)(?!\p{L}).*(?<!\p{L})(?:clients?|customers?)(?!\p{L})/iu, CONFIDENTIAL = /(?<!\p{L})(?:confidentiel(?:le)?s?|confidential)(?!\p{L})/iu;
/** Mention interne explicite, avec ou sans parenthèses : « Interne uniquement », « Ne pas communiquer au client ». Un client peut dire son budget confidentiel. */
const privateNote = (line: string, question = ""): boolean => INTERNAL.test(line.replace(INTERNAL_WORK, " ")) || NOT_FOR_CLIENT.test(line) || (CONFIDENTIAL.test(line) && !clientSum(`${question} ${line}`) && !/budget/i.test(question));
const pricedTalk = (line: string): boolean => PRICE_TALK.test(line) || BOUGHT.test(line) || PAYING.test(line) || INTERNAL.test(line) || FREIGHT_BILL.test(line);
/** Un coût est nommé, quel que soit le reste de la ligne. « Prix d'achat » seul peut être celui de la marchandise du client. */
const costNamed = (line: string, question = ""): boolean => OUR_GAIN.test(line) || (OUR_COST.test(line) && !(TARGET.test(line) && !PAID.test(line) && !BOUGHT.test(line)) &&
  (!PURCHASED.test(line) || PAID.test(line) || CARRIAGE.test(line) || !(GOODS.test(line) || GOODS.test(question))));
/** Indice d'achat, de coût interne, de marge ou de rémunération d'un partenaire : il suffit à écarter le montant auquel il est associé. */
const insideCue = (line: string, question = ""): boolean => costNamed(line, question) || NOT_FOR_CLIENT.test(line) || FREIGHT_BILL.test(line) || (!PAID.test(line) && privateNote(line, question)) || (PAID.test(line) ? !CLIENT_SUM.test(line) || OURS.test(line) : BOUGHT.test(line) && (CARRIAGE.test(line) || !(GOODS.test(line) || GOODS.test(question))));
/** Téléphones et références : des chiffres, pas des montants. */
const NOT_A_SUM = /(?<!\p{L})(?:t[ée]l\p{L}*|phone|mobile|portable|gsm|whats ?app|fax)(?!\p{L})[\s.:()+]*\d[\d\s.()+/-]{5,}|(?:\+|(?<!\d)00)\d[\d\s.()-]{7,}|(?<!\d)\d{2}[\s.-]\d{3}[\s.-]\d{2}[\s.-]\d{2}(?!\d)|(?<!\p{L})(?:n[°º]|r[ée]f\p{L}*|booking|ninea|b\/?l)\s*[:.#°]?\s*[A-Z]*\d[\w/-]*(?![\w/-]|[\s.,]\d{3})/giu;
/** Chiffre écrit seul, ou après deux-points : « 648 321 », « Interne : 950 ». */
const BARE_FIGURE = /^[^\p{L}\d]*(?:de |soit |à |of )?\d[\d\s.,'’]*[^\p{L}\d]*$/iu, LABELLED_FIGURE = /[:=]\s*\d[\d\s.,'’]*[^\p{L}\d]*$/u, IN_THOUSANDS = /\d\s?(?:k|mille|millions?)(?!\p{L})/iu, COUNTED = new RegExp(`${LARGE_NUMBER.source}(?!\\s*\\p{L}{3,})`, "iu");
/** La ligne porte-t-elle un montant ? La devise n'est pas exigée. Sans mot de prix, « 3 000 bouteilles » chez le fournisseur est une quantité. */
const hasSum = (written: string): boolean => {
  const line = written.replace(NOT_A_SUM, " "), talk = pricedTalk(line) || !PAID.test(line);
  return PRICED.test(line) || BARE_FIGURE.test(line) || LABELLED_FIGURE.test(line) || (talk && PAID.test(line) && /\s\d{3,}[^\p{L}\d]*$/u.test(line)) || (talk ? LARGE_NUMBER.test(line) || /\d\s?%/.test(line) || IN_THOUSANDS.test(line) : COUNTED.test(line));
};
/** Mots de liaison, devises et chiffres : ce qui reste d'une ligne une fois ôtés dit si elle a un autre sujet. */
const LINKS = new RegExp(`(?<!\\p{L})(?:les?|la|l|une?|des?|du|d|aux?|à|a|par|pour|et|soit|ou|notre|nos|our|the|to|by|of|from|for|ht|ttc|${MONEY}|francs?)(?!\\p{L})`, "giu"), EVERY = (pattern: RegExp) => new RegExp(pattern.source, "giu");
const restOf = (line: string, ...words: RegExp[]): boolean => /\p{L}/u.test([LINKS, ...words.map(EVERY)].reduce((left, word) => left.replace(word, " "), line));
/** Ligne sans montant qui qualifie celui d'à côté : « (coût interne armateur) », « prix d'achat armateur », « interne ». « Transporteur au choix » n'en est pas une. */
const qualifies = (line: string, question = ""): boolean => !hasSum(line) && !/\?\s*$/.test(line) && insideCue(line, question) &&
  (costNamed(line, question) || /^\s*[([{]/.test(line) || privateNote(line, question) || FREIGHT_BILL.test(line) || (!PAID_BY.test(line) &&
    (!restOf(line.replace(INTERNAL_WORK, "autre"), PAID, BOUGHT, PRICE_TALK, PAYING, INTERNAL) || ((PRICE_TALK.test(line) || PAYING.test(line)) && !ASKING.test(line) && !/^\s*merci/i.test(line) && (line.match(/\p{L}+/gu) ?? []).length <= 14))));
/** Somme que le client nomme lui-même : elle ne se rattache pas à un indice interne écrit sur une ligne voisine. */
const clientSum = (line: string): boolean => CLIENT_SUM.test(line) || GOODS.test(line) || TARGET.test(line);
const internalCost = (line: string, question = ""): boolean => costNamed(line, question) || (hasSum(line) && insideCue(line, question));
/** Question à laquelle un montant répond : « Quel est votre budget ? ». */
const AMOUNT_ASKED = /(?<!\p{L})(?:budget|valeur|montant|combien|prix|tarif|co[uû]t|value|amount|how much|price|target|cost)(?!\p{L}).*\?\s*$|(?:merci de|veuillez|pouvez-vous|pri[èe]re de|please|could you|kindly).*(?<!\p{L})(?:budget|valeur|montant|prix|value|amount|price)(?!\p{L})/iu;
const ASKING = /\?\s*$|^\s*(?:quel(?:le)?s?|combien|o[uù]|quand|pouvez|pourriez|merci de|veuillez|pri[èe]re de|what|which|how|when|where|could|can you|please|kindly)(?!\p{L})/iu;

/**
 * Attribution sans majuscule ni date : « moussa a écrit : », « awa@exemple.invalid wrote: ». Un nom seul ou une adresse suffit.
 * « Le transporteur a écrit : départ lundi » est un récit du client : il n'est écarté que s'il rapporte un prix ou une marge.
 */
const SPEECH = /(?<!\p{L})(wrote|(?:a\s+)?[ée]crit|schrieb|escribi[óo]|ha scritto|schreef|escreveu|said|replied|responded|a\s+(?:r[ée]pondu|dit|indiqu[ée]))\s*[:：]/giu;
const ADDRESS_ONLY = new RegExp(`^\\s*[<(\\[]*(?:mailto:)?${ADDRESS.source}[>)\\]]*\\s*[:：]`, "u");
const NARRATED = /^(?:le|la|les|l|un|une|des|du|de|d|notre|nos|votre|vos|mon|ma|mes|son|sa|ses|leurs?|ce|cet|cette|ces|comme|que|qu|qui|si|et|ou|mais|car|donc|par|pour|dans|sur|selon|il|elle|ils|elles|on|nous|vous|lui|me|m|te|t|se|s|y|en|the|a|an|our|your|my|his|her|its|their|this|that|as|and|but|if|who|which|he|she|they|it|you|us|to|by|in|at|of|for|from)$/i;
/** « J'ai écrit : », « vous avez écrit : », « par écrit : » : le client parle en son nom. */
const FIRST_PERSON = /(?<!\p{L})(?:je|i|we|ai|as|avons|avez|par|comme|ci-dessus|ci-dessous)$/iu;
function spokenBy(content: string, following: () => string): Array<{ from: number; end: number }> {
  const found: Array<{ from: number; end: number }> = [], alone = content.match(ADDRESS_ONLY);
  const judged = (rest: string) => { const own = rest.trim(); return own && /[.!?…]\s*$/.test(own) ? own : `${own}\n${following()}`; };
  const reported = (rest: string) => { const lines = judged(rest).split("\n"); return lines.some((line, i) => sensitive(line, lines[i - 1] ?? "")); };
  if (alone && reported(content.slice(alone[0].length))) found.push({ from: 0, end: alone[0].length });
  for (const verb of content.matchAll(SPEECH)) {
    const near = Math.max(0, verb.index - 400), before = content.slice(near, verb.index), address = before.match(new RegExp(`[<(\\[]*(?:mailto:)?${ADDRESS.source}[>)\\]]*\\s*$`, "u"));
    const sentence = Math.max(near === 0 ? 0 : before.lastIndexOf(" ") + 1, ...[...before.matchAll(/[.!?;:：,]\s+/g)].map((stop) => stop.index + stop[0].length)), name = before.slice(sentence), words = name.match(/\p{L}+/gu) ?? [], end = verb.index + verb[0].length, at = (index: number) => near + index;
    if (FIRST_PERSON.test(before.trimEnd())) continue;
    const attributed = /^(?:a\s+[ée]crit|wrote|schrieb|escribi|ha scritto|schreef|escreveu)/i.test(verb[1]);
    if (attributed && address) { found.push({ from: at(words.length <= 8 ? sentence : address.index!), end }); continue; }
    if (words.length === 0) continue;
    const named = attributed && words.length <= 4 && !words.some((word) => NARRATED.test(word));
    if (named || reported(content.slice(end, end + 2000))) found.push({ from: at(named ? sentence : sentence + name.trimEnd().lastIndexOf(" ") + 1), end });
  }
  return found;
}

/** Morceau de ligne : un libellé ouvre toujours un morceau. `glued` : suite de la même ligne, recollée à l'identique si ce n'est pas un en-tête. */
interface Piece { depth: number; content: string; glued: boolean; label: Label | null }
function pieces(body: string): Piece[] {
  const lines = body.replace(/\r\n?/g, "\n").split("\n").map((raw) => {
    const marks = raw.match(/^(?:\s*>)+/)?.[0] ?? "";
    return { depth: marks.replace(/[^>]/g, "").length, content: raw.slice(marks.length).replace(/^ /, "") };
  });
  // Ligne citée coupée par une messagerie : la fin perd son chevron, mais reste la suite de la phrase citée.
  lines.forEach((line, i) => {
    const before = lines[i - 1], after = lines[i + 1];
    if (before && after && before.depth > line.depth && after.depth > line.depth && line.content.trim() && before.content.trimEnd().length >= 55 && !/[.!?:;…]\s*$/.test(before.content) && (!ASKING.test(before.content) || sensitive(line.content, before.content)) && !internalCost(line.content, before.content)) line.depth = before.depth;
  });
  // Attribution coupée, puis texte à la suite : « Le 1 déc. 2026, X / a écrit : … » est relue comme une seule ligne.
  const opened = new RegExp(`${OPENING}(?!.*${SAID})[^\n]{0,200}$`, "iu");
  for (let i = 0; i + 1 < lines.length; i++) if (lines[i].depth === lines[i + 1].depth && opened.test(lines[i].content) && new RegExp(`^.{0,120}?${SAID}\\s*\\S`, "iu").test(lines[i + 1].content)) lines.splice(i, 2, { depth: lines[i].depth, content: `${lines[i].content} ${lines[i + 1].content}` });
  return lines.flatMap(({ depth, content }, index) => {
    const cuts = new Map<number, Label | null>();
    for (const pattern of [INLINE_LABEL, GLUED_LABEL]) for (const found of content.matchAll(pattern)) if (!LOWERCASE_WORD.test(content.slice(found.index))) cuts.set(found.index, null);
    for (const found of content.matchAll(INLINE_BANNER)) { cuts.set(found.index, "banner"); cuts.set(found.index + found[0].length, cuts.get(found.index + found[0].length) ?? null); }
    for (const pattern of [INLINE_CITED, INLINE_NAMED, INLINE_BARE, INLINE_DATED]) for (const found of content.matchAll(pattern)) {
      const end = found.index + found[0].length; if (pattern !== INLINE_DATED && !content.slice(end).trim()) continue; // Seule sur sa ligne : lue plus bas.
      if (pattern === INLINE_CITED && !/@|\b\d{4}\b|\d{1,2}\s?[:h]\s?\d{2}/.test(found[0])) continue;
      for (const at of [...cuts.keys()]) if (at > found.index && at < end) cuts.delete(at);
      cuts.set(found.index, "cited"); cuts.set(end, null);
    }
    const following = () => lines.slice(index + 1, index + 20).filter((l) => l.content.trim()).slice(0, content.trim().endsWith(":") ? 8 : 1).map((l) => l.content).join("\n");
    const cited = [...cuts].filter(([, kind]) => kind === "cited").map(([from]) => from);
    for (const { from, end } of spokenBy(content, following)) {
      // Déjà lue par une forme plus précise, avec sa date ou son adresse.
      if (cited.some((other) => other <= from && !content.slice(other, from).match(SPEECH)) || ATTRIBUTION.test(content) || (from === 0 && NAMED_ATTRIBUTION.test(content))) continue;
      for (const at of [...cuts.keys()]) if (at > from && at < end) cuts.delete(at);
      cuts.set(from, "cited"); if (!cuts.has(end)) cuts.set(end, null);
    }
    const at = [...new Set([0, ...cuts.keys()])].filter((n) => n < content.length || n === 0).sort((a, b) => a - b);
    return at.map((from, i): Piece => {
      const value = content.slice(from, at[i + 1] ?? content.length);
      return { depth, content: value, glued: i > 0, label: cuts.get(from) ?? LABEL_PATTERNS.find(([, pattern]) => pattern.test(value))?.[0] ?? null };
    });
  });
}

const ADDRESSES = new RegExp(ADDRESS, "gu");
/** « Nom <adresse> ; adresse, … » en tête d'un champ. Ce qui suit est le corps : une adresse citée dans le texte n'est pas un destinataire. */
const RECIPIENT = `\\s*(?:(?:"[^"]*"|'[^']*'|[^\\s<>@;,:]+(?:\\s+[^\\s<>@;,:]+){0,5})?\\s*[<\\[]+\\s*(?:mailto:)?${ADDRESS.source}[\\s>\\]]*[>\\]]|${ADDRESS.source}(?:\\s*[<\\[](?:mailto:)?${ADDRESS.source}[>\\]])?)`;
const RECIPIENTS = new RegExp(`^${RECIPIENT}(?:\\s*[;,]${RECIPIENT})*`, "u");
/** « Nom <adresse> », ou une adresse seule : l'écriture d'un expéditeur, et non d'un lieu d'enlèvement. */
const MAILBOX = new RegExp(`^(?:\\s*${ADDRESS.source}|[^<>@\\d]{0,80}[<\\[]\\s*(?:mailto:)?${ADDRESS.source}\\s*[>\\]]|[^<>@\\d,()]{0,80}${ADDRESS.source}[\\s;,.]*$)`, "u");
const MESSAGE_DATE = /\d{1,2}\s?[:h]\s?\d{2}|(?<!\p{L})(?:lun|mar|mer|jeu|ven|sam|dim|mon|tue|wed|thu|fri|sat|sun)[\p{L}]*[.,]?\s+\p{L}*\.?\s*\d/iu;
interface Header { end: number; address: string; to: string[]; subject: string; rest: string }
/**
 * En-tête complet à partir d'un morceau, quelle que soit sa mise en page : un libellé par ligne, tous sur une ligne, repliés
 * ou valeur à la ligne. null si rien n'établit qu'il s'agit d'un message : « De : Dakar À : Abidjan » est un trajet.
 */
function headerAt(all: readonly Piece[], start: number): Header | null {
  const fields: Array<{ label: Label; value: string; glued: boolean }> = [];
  const isField = (piece: Piece | undefined) => !!piece?.label && piece.label !== "banner" && piece.label !== "cited";
  let end = start, sender = -1;
  for (; end < all.length && fields.length < 16; end++) {
    const piece = all[end], next = all[end + 1];
    if (isField(piece)) {
      // Un second expéditeur ouvre le message suivant.
      if (piece.label === "from") { if (sender >= 0) break; sender = fields.length; }
      fields.push({ label: piece.label!, value: piece.content.replace(LABEL_PATTERNS.find(([kind]) => kind === piece.label)![1], ""), glued: piece.glued }); continue;
    }
    if (piece.label) break;
    const last = fields[fields.length - 1], follows = isField(next) && next!.label !== "from";
    if (!piece.content.trim()) {
      // Jusqu'à trois lignes vides entre deux en-têtes.
      const resumed = all.slice(end, end + 4).findIndex((p) => p.content.trim()), after = resumed > 0 ? all[end + resumed] : undefined;
      if (!isField(after) || after!.label === "from") break;
      end += resumed - 1; continue;
    }
    // Valeur à la ligne, adresse repliée, ou fin de ligne coupée avant le libellé suivant.
    const wrapped = follows && (next!.glued || (piece.content.length <= 100 && sender >= 0));
    if (!piece.glued && (wrapped || (!last.value.trim() && last.label !== "subject") || /^\s*[<[(]?[^\s<>]+@[^\s<>]+[>\])]?\s*$/.test(piece.content))) { last.value += ` ${piece.content}`; continue; }
    break;
  }
  const value = (label: Label) => fields.filter((f) => f.label === label).map((f) => f.value.replace(/[*]/g, "").trim());
  const has = (label: Label) => fields.some((f) => f.label === label), afterSender = (label: Label) => sender >= 0 && fields.findIndex((f) => f.label === label) > sender;
  const from = value("from")[0] ?? "", to = [...value("to"), ...value("cc")], mailTo = to.some((v) => ADDRESS.test(v));
  const proven = sender >= 0
    ? MAILBOX.test(from) || has("sent") || has("cc") || mailTo || afterSender("subject") || (has("date") && MESSAGE_DATE.test(value("date")[0])) ||
      (has("to") && INSIDE_TALK.test(`${fields[fields.length - 1].value} ${all.slice(end, end + 12).map((p) => p.content).join(" ")}`)) || (ADDRESS.test(from) && (fields.length > 1 ? !has("to") : !/\d/.test(from.replace(ADDRESS, ""))))
    // Expéditeur effacé : une date d'envoi avec destinataire et objet reste l'en-tête d'un message, d'auteur inconnu.
    : has("sent") && has("to") && (has("subject") || mailTo);
  if (!proven) return null;
  const last = fields[fields.length - 1], tail = last.value.replace(/[*]/g, ""), collapsed = last.glued || fields.length === 1;
  const listed = last.label === "to" || last.label === "cc" ? tail.match(RECIPIENTS)?.[0] ?? "" : last.label === "from" ? tail.slice(0, (tail.match(ADDRESS)?.index ?? 0) + addressOf(tail).length) : "";
  // Dernier champ suivi de texte sur la même ligne : ce texte appartient au message cité, il est jugé avec lui et jamais rendu au client.
  const rest = tail.slice(listed.length).replace(/^[\s>\])};,.]+/, ""), keptRest = collapsed || (listed && (/\d/.test(rest) || rest.split(/\s+/).length > 3)) ? rest : "";
  const recipients = fields.flatMap((f) => f.label !== "to" && f.label !== "cc" ? [] : (f === last ? listed : f.value).match(ADDRESSES) ?? []);
  return { end, address: addressOf(from), to: recipients.map((a) => a.toLowerCase()), subject: value("subject")[0] ?? "", rest: keptRest };
}

function segments(body: string, from: string, to: string[]): Segment[] {
  const all = pieces(body);
  const found: Segment[] = [{ address: from, to, quoted: false, lines: [], subject: "" }];
  const atDepth: Segment[] = [found[0]];
  const start = (depth: number, address: string, recipients: string[] = [], subject = "") => {
    const segment: Segment = { address, to: recipients, quoted: true, lines: [], subject };
    found.push(segment); atDepth.length = Math.min(atDepth.length, depth); atDepth[depth] = segment; return segment;
  };
  const header = (value: string) => value.replace(/\*/g, "");
  /** Dernière ligne citée, tant que trois lignes au plus l'en séparent. */
  let quote: { segment: Segment; depth: number; last: string; gap: number; internal?: "open" | "done" } | null = null;
  /** Marge ou coût interne qui a perdu son chevron : mis à part, sans auteur, donc écarté même si la citation était un message adressé au client. */
  let withheld: Segment | null = null;
  /**
   * Ligne sans chevron au contact d'une citation : réponse du client, ou ligne citée qui a perdu son chevron ? Ordinaire
   * (« 24 tonnes »), elle reste au client. Un prix suit la citation, sauf en réponse à une question qui le demandait. Un montant
   * associé à un indice interne n'est jamais une réponse : écarté avec son indice, écrit avant ou après, sur la ligne ou à côté.
   */
  const lineAt = (at: number) => { let text = all[at].content, next = at + 1; for (; all[next]?.glued; next++) text += all[next].content; return { text, next, depth: all[at].depth }; };
  /** Les lignes écrites qui suivent, quatre au plus. La ligne citée suivante en fait partie, et les clôt. */
  const ahead = (from: number, depth: number) => { const found: Array<{ text: string; own: boolean }> = []; for (let at = from; at < all.length && found.length < 4 && found.at(-1)?.own !== false;) { const line = lineAt(at); if (line.text.trim()) found.push({ text: line.text, own: line.depth < depth }); at = line.next; } return found; };
  const internalLine = (line: string, next: number, asked: NonNullable<typeof quote>): boolean => {
    const following = ahead(next, asked.depth), [first, second] = following, sumBelow = (l: typeof first) => !!l?.own && hasSum(l.text) && !clientSum(l.text);
    if (!hasSum(line)) {
      const named = costNamed(line, asked.last), cue = named || (insideCue(line, asked.last) && !/\?\s*$/.test(line) && sumBelow(first)) || (qualifies(line, asked.last) && (asked.internal !== undefined || sumBelow(second)));
      if (cue) asked.internal = asked.internal === "done" && !sumBelow(first) ? "done" : "open"; else if (asked.internal === "done") asked.internal = undefined;
      return cue;
    }
    const mine = clientSum(line), context = `${asked.last} ${line}`;
    // Indice sur la ligne ; indice écrit avant ; indice écrit après, sauf s'il annonce (« Coût armateur : ») ou introduit le montant suivant.
    const before = !mine && (asked.internal === "open" || (asked.internal === "done" && !restOf(line)) || (asked.internal === undefined && asked.gap <= 3 && (costNamed(asked.last) || (!ASKING.test(asked.last) && insideCue(asked.last)))));
    const at = first && !hasSum(first.text) ? [first, second].findIndex((l) => l && qualifies(l.text, context)) : -1, cue = at === 0 ? first : at === 1 && !hasSum(second.text) ? second : undefined;
    const after = !!cue && !/[:：=]\s*$/.test(cue.text) && (/^\s*[([{]/.test(cue.text) || !mine || (costNamed(cue.text, context) && !(at === 0 && sumBelow(second))));
    // « (coûts internes) » sous plusieurs montants les qualifie tous, sauf celui que le client nomme.
    const stacked = !mine && following.find((l) => !hasSum(l.text)), group = !!stacked && /^\s*[([{]/.test(stacked.text) && qualifies(stacked.text, context);
    const inside = insideCue(line, asked.last) || before || after || group; asked.internal = inside ? "done" : undefined; return inside;
  };
  const lostMark = (i: number): "no" | "quoted" | "internal" => {
    if (!quote || all[i].depth >= quote.depth || !all[i].content.trim()) return "no";
    const { text: line, next } = lineAt(i); quote.gap++;
    if (internalLine(line, next, quote)) { quote.gap = 0; return "internal"; }
    if (quote.gap > 3) return "no";
    if (!sensitive(line, quote.last)) return "no";
    const author = quote.segment.address, external = !!author && !isOperatorEmail(author) && author !== from;
    if (!external && AMOUNT_ASKED.test(quote.last)) return "no";
    const after = all.slice(next, next + 40).filter((piece) => !piece.glued && piece.content.trim()).slice(0, 3).some((piece) => piece.depth >= quote!.depth);
    return after || external || (!author && !!quote.segment.attributed) || new RegExp(`^\\s*(?:[\\d\\p{Ll}]|${MONEY})`, "u").test(line) ? "quoted" : "no";
  };
  let open: Segment | null = null; // Segment qui a reçu le morceau précédent : la suite de la même ligne s'y recolle.
  for (let i = 0; i < all.length; i++) {
    const { depth, content, glued, label } = all[i], previous: Segment | null = open; open = null;
    if (label === "cited") {
      // Rien à la suite sur la ligne, puis des chevrons : l'auteur cité est un cran plus bas.
      const next = all.slice(i + 1).find((l) => l.content.trim() || l.depth > depth);
      quote = null; start(next && !next.glued && next.depth > depth ? next.depth : depth, addressOf(content)).attributed = true; continue;
    }
    if (!glued) {
      // Lignes entières : les morceaux d'une même ligne sont relus ensemble.
      const block = (n: number) => { let text = header(all[i].content), lines = 1, end = i + 1; for (; end < all.length && (all[end].glued || lines < n); end++) { if (!all[end].glued) { lines++; text += " "; } text += header(all[end].content); } return { text: text.replace(/\s+/g, " "), end }; };
      // « 24 palettes. moussa a écrit : » : l'auteur est plus loin sur la ligne, le début reste au client.
      const follows = all.slice(i + 1, block(1).end).some((piece) => piece.label === "cited");
      const attribution = [1, 2, 3, 4].map((n) => ({ n, ...block(n) })).find(({ n, text }) => ATTRIBUTION.test(text) || (n < 3 && BARE_ATTRIBUTION.test(text)) || (n === 1 && !follows && (NAMED_ATTRIBUTION.test(text) || MAIL_ATTRIBUTION.test(text))));
      if (attribution && content.trim()) {
        const next = all.slice(attribution.end).find((l) => l.content.trim() || l.depth > depth);
        // Suivie de chevrons : l'auteur cité est un cran plus bas. Sinon, tout ce qui suit est la citation.
        start(next && next.depth > depth ? next.depth : depth, addressOf(attribution.text)).attributed = true; quote = null; i = attribution.end - 1; continue;
      }
    }
    if (label === "banner" || (!glued && !all[i + 1]?.glued && BANNER.test(header(content)))) { start(depth, ""); continue; }
    const head = label ? headerAt(all, i) : null;
    if (head) { const segment = start(depth, head.address, head.to, head.subject); if (head.rest) segment.lines.push(head.rest); i = head.end - 1; continue; }
    if (glued && quote && previous === quote.segment && depth < quote.depth) { previous.lines[previous.lines.length - 1] += content; open = previous; continue; }
    if (glued && previous && previous === withheld) { previous.lines[previous.lines.length - 1] += content; open = previous; continue; }
    const lost = glued ? "no" : lostMark(i);
    if (lost === "internal") { withheld = { address: "", to: [], quoted: true, lines: [content], subject: "" }; found.push(withheld); open = withheld; continue; }
    if (lost === "quoted") { quote!.segment.lines.push(content); open = quote!.segment; continue; }
    if (depth >= atDepth.length || !atDepth[depth]) start(depth, "");
    else atDepth.length = depth + 1;
    const segment = atDepth[depth];
    if (glued && previous === segment && segment.lines.length) segment.lines[segment.lines.length - 1] += content; else segment.lines.push(content);
    open = segment;
    if (depth > 0 && content.trim()) quote = { segment, depth, last: glued && quote ? quote.last + content : content, gap: 0 };
  }
  return found.filter((segment) => segment.lines.some((line) => line.trim()));
}

const TRUNCATED = 4000;
/** Texte lisible du message ; null s'il est illisible : un encodage non compris ne part jamais à l'IA. */
function readable(raw: string): { body: string | null; cut: boolean } {
  const { body, cut } = decoded(raw);
  return { body: body === null ? null : labelledRows(legible(body)), cut };
}
/** En-tête mis en tableau : « De | Moussa <adresse> », « Envoyé | mardi ». Lu en texte, il perd ses deux-points et parfois l'espace qui suit. */
function labelledRows(body: string): string {
  const lines = body.split("\n"), written = lines.flatMap((line, at) => line.trim() ? [at] : []);
  // « Date » n'est pas « Da » suivi de « te » : le libellé le plus long l'emporte.
  const row = (at: number | undefined) => at === undefined ? null : ROW_PATTERNS.flatMap(([kind, pattern]) => { const found = lines[at].match(pattern); return found ? [{ kind, label: found[1], value: found[2].trim() }] : []; }).sort((a, b) => b.label.length - a.label.length)[0] ?? null;
  for (let n = 0; n < written.length; n++) {
    if (row(written[n])?.kind !== "from") continue;
    const rows: string[] = []; let next = n, mail = false;
    for (let read = row(written[next]); read && rows.length < 8 && (next === n || read.kind !== "from"); read = row(written[next])) {
      const value = read.value || (lines[written[next + 1]] ?? "").trim();
      mail ||= read.kind === "sent" || (next === n ? MAILBOX : ADDRESS).test(value);
      rows.push(`${read.label} : ${value}`); next += read.value ? 1 : 2;
    }
    // Une adresse ou une date d'envoi : sans elles, « De Dakar / A Abidjan / Date … » est un trajet.
    if (rows.length < 3 || !mail) continue;
    for (let at = written[n]; at <= (written[next - 1] ?? lines.length - 1); at++) lines[at] = "";
    lines[written[n]] = rows.join("\n"); n = next - 1;
  }
  return lines.join("\n");
}
/** Octets de Windows-1252 au-delà de Latin-1 : « À » mal décodé s'écrit « Ã€ ». */
const CP1252: Record<string, number> = Object.fromEntries([..."€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ"].map((c, i) => [c, [0x80, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x8b, 0x8c, 0x8e, 0x91, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0x9b, 0x9c, 0x9e, 0x9f][i]]));
const TRAIL = `[\\u0080-\\u00bf${Object.keys(CP1252).join("")}]`, MOJIBAKE = new RegExp(`[\\u00c2-\\u00df]${TRAIL}|[\\u00e0-\\u00ef]${TRAIL}{2}|[\\u00f0-\\u00f4]${TRAIL}{3}`, "g");
const utf8 = (bytes: number[], otherwise: string): string => { try { return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bytes)); } catch { return otherwise; } };
/** Un libellé mal décodé (« EnvoyÃ© », « =C3=80 : ») ou coupé par un caractère invisible ne serait pas reconnu comme un en-tête. */
function legible(body: string): string {
  const printable = /=(?:C[23]=[89AB][0-9A-F]|E2=8\d=[89AB][0-9A-F])/i.test(body) ? body.replace(/=\r?\n/g, "").replace(/(?:=[0-9A-F]{2})+/gi, (run) => utf8(run.slice(1).split("=").map((hex) => parseInt(hex, 16)), run)) : body;
  return printable.replace(MOJIBAKE, (run) => utf8([...run].map((c) => CP1252[c] ?? c.charCodeAt(0)), run)).replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, "").normalize("NFC");
}
function decoded(raw: string): { body: string | null; cut: boolean } {
  const compact = raw.replace(/\s/g, "");
  if (/boundary=/i.test(raw)) { const body = decodeEmailQuoteView(raw, () => ""); return { body: body.trim() ? body : null, cut: body.length >= TRUNCATED }; }
  if (compact.length >= 24 && /^[A-Za-z0-9+/]+={0,2}$/.test(compact) && (compact.length > 60 || !/^[a-z]+$/i.test(compact)) && !/\s\S{1,20}\s/.test(raw)) {
    try {
      const bytes = Uint8Array.from(atob(compact.slice(0, compact.length - compact.length % 4)), (c) => c.charCodeAt(0));
      let body: string; try { body = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { body = new TextDecoder("windows-1252").decode(bytes); }
      return /\p{Cc}/u.test(body.replace(/[\t\n\r\f]/g, "")) ? { body: null, cut: false } : /boundary=/i.test(body) ? decoded(body) : { body: renderEmailHtmlWithQuotes(body), cut: false };
    } catch { return { body: null, cut: false }; }
  }
  return { body: renderEmailHtmlWithQuotes(raw), cut: false };
}

/** Auteurs cités ou transférés dans le corps d'un message. */
function authorsOf(email: Pick<FacingEmail, "body_text">): string[] {
  const { body } = readable(email.body_text ?? "");
  return body === null ? [] : [...new Set(segments(body, "", []).map((part) => part.address).filter(Boolean))];
}

// ───────────────────────────── Tri et masquage ─────────────────────────────
const looksLikeOffer = (content: string): boolean => OFFER_WORDS.test(content) && new RegExp(`\\d[\\d\\s.,]*\\s?${MONEY}|${MONEY}\\s?\\d`, "i").test(content);
const GENERIC_NAME = /\s+(?:lines?|shipping|logistics?|logistique|sarl|sas?|suarl|ltd|limited|inc|gmbh|llc|group|groupe|co|company|agency|agence|s[ée]n[ée]gal|international|maritime|transports?|freight|cargo|forwarding|transit)\.?$/i;
const SEP = "[\\s\\u00a0\\u202f.,'’]?";

export interface FacingView {
  messages: Array<{ id: string; date: string | null; subject: string; from: string; client: boolean; content: string }>;
  /** Limites à signaler à l'opérateur : jamais d'identité ni de montant. */
  limits: string[];
  /** Retire identités de partenaires et montants d'achat d'un texte interne avant qu'il ne serve au client. */
  redact(value: string): string;
  /** Fait dont la valeur peut être transmise ; sinon seule son existence l'est. */
  disclosable(fact: { fact_key: string; source_type?: string | null; source_email_id?: string | null; source_attachment_id?: string | null; value_text?: string | null; value_number?: number | null }, attachmentEmailId?: string | null): boolean;
}
const flat = (value: string) => value.toLowerCase().replace(/\s+/g, " ").trim();
const bareSubject = (value: string | null | undefined) => flat((value ?? "").replace(/^(?:\s*(?:re|r[ée]f?|r[ée]p|fwd?|tr|aw|wg|sv|rv)\s*(?:\[\d+\])?\s*[:：])+/i, ""));
export function clientFacingView(emails: readonly FacingEmail[], disclosure: Disclosure): FacingView {
  const { partners, partnerEmailIds, purchaseAmounts, supplierContacts } = disclosure;
  const isPartner = (address: string) => supplierContacts.has(address) || partners.some((p) => sameParty(address, p.email));
  const amountPatterns = purchaseAmounts.map((amount) => {
    const digits = String(Math.trunc(amount)), grouped = digits.split("").map((d, i) => (i && (digits.length - i) % 3 === 0 ? SEP : "") + d).join(""), written = `(?<![\\d])${grouped}(?:[.,]\\d{1,2})?(?![\\d])`;
    // Un petit nombre n'est un montant que s'il porte une devise : « 1200 cartons » reste.
    return new RegExp(digits.length >= 6 ? `(?:${MONEY}\\s?)?${written}(?:\\s?${MONEY})?` : `${MONEY}\\s?${written}|${written}\\s?${MONEY}`, "gi");
  });
  const names = [...new Set(partners.flatMap(({ name }) => { const all = [name]; for (let short = name; GENERIC_NAME.test(short);) { short = short.replace(GENERIC_NAME, ""); all.push(short); } return all; }).filter((n) => n.length >= 3))].sort((a, b) => b.length - a.length)
    .map((name) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(name).replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}])`, "giu"));
  const contacts = partners.flatMap(({ email }) => !email ? [] : [new RegExp(PUBLIC_MAIL.test(domainOf(email)) ? escape(email) : `(?:[\\p{L}\\p{N}._%+'-]+@)?(?:[\\p{L}\\p{N}-]+\\.)*${escape(domainOf(email))}`, "giu")]);
  const replaceAll = (value: string, patterns: RegExp[]) => patterns.reduce((result, pattern) => result.replace(pattern, WITHHELD), value);
  const redact = (value: string) => replaceAll(value, [...contacts, ...names, ...amountPatterns]);
  const revealing = (value: string) => replaceAll(value, [...contacts, ...amountPatterns]) !== value;
  const suspicious = (value: string) => redact(value) !== value || looksLikeOffer(value);
  /** Le client peut nommer lui-même une compagnie : on ne le censure que si son texte révèle aussi un achat ou un contact. */
  const redactClient = (value: string) => revealing(value) ? redact(value) : value;

  const parsed = emails.map((email) => {
    const from = addressOf(email.from_address), to = [...(email.to_addresses ?? []), ...(email.cc_addresses ?? [])].map(addressOf).filter(Boolean);
    const { body, cut } = readable(email.body_text ?? "");
    return { email, from, to, cut, unreadable: body === null, parts: body === null ? [] : segments(body, from, to) };
  });
  // Client : adresse confirmée du dossier ; sinon premier interlocuteur externe qui n'est ni partenaire ni auteur d'une offre.
  const candidate = (part: Segment) => part.address && !isOperatorEmail(part.address) && !isPartner(part.address) && !looksLikeOffer(part.lines.join("\n"));
  const open = parsed.filter(({ email }) => !partnerEmailIds.has(email.id));
  const presumed = open.flatMap(({ parts }) => parts.filter((p) => !p.quoted)).find(candidate) ?? open.filter(({ from }) => isOperatorEmail(from)).flatMap(({ parts }) => parts).find(candidate);
  const clients = disclosure.clientEmails.length ? [...disclosure.clientEmails] : presumed ? [presumed.address] : [];
  const isClient = (address: string) => clients.includes(address) || (!isPartner(address) && clients.some((client) => sameParty(address, client)));

  /** Ce que nous avons réellement écrit au client dans ce fil : seule preuve qu'une citation sans destinataires lui était adressée. */
  const written = parsed.filter(({ email, from, to }) => isOperatorEmail(from) && to.some(isClient) && !partnerEmailIds.has(email.id))
    .map(({ parts }) => flat(parts.filter((part) => !part.quoted).map((part) => part.lines.join("\n")).join("\n"))).filter(Boolean);
  const alreadySent = (value: string) => !!flat(value) && written.some((message) => message.includes(flat(value)));

  const messages: FacingView["messages"] = [], limits = new Set<string>(), dropped = new Map<string, string>(), kept = new Map<string, string>();
  /** Un sujet suit la conversation : il n'est transmis que si elle a commencé avec le client, et non par un échange écarté. */
  const chronological = [...parsed].sort((a, b) => String(a.email.sent_at ?? a.email.received_at ?? "").localeCompare(String(b.email.sent_at ?? b.email.received_at ?? "")));
  const sharedSubject = (id: string): boolean => {
    const subject = bareSubject(parsed.find(({ email }) => email.id === id)?.email.subject); if (!subject) return true;
    const same = chronological.filter(({ email }) => bareSubject(email.subject) === subject), first = same[0];
    const facing = ({ email, from, to }: typeof first) => !partnerEmailIds.has(email.id) && (isClient(from) || (isOperatorEmail(from) && to.some(isClient)));
    // Le premier message connu répond ou transfère : l'origine manque. Un échange écarté au même sujet suffit alors à le retenir.
    const continued = flat(first.email.subject ?? "") !== subject;
    const open = continued ? same.every(facing) : facing(first);
    const borrowed = first.parts.some((part) => part.quoted && (bareSubject(part.subject) + " ").startsWith(subject + " ") && !isClient(part.address) && !(part.address && !isPartner(part.address) && part.to.some(isClient)));
    if (!open || borrowed) limits.add("Le sujet d'un échange écarté n'est pas transmis à l'IA.");
    return open && !borrowed;
  };
  for (const { email, from, to, cut, unreadable, parts } of parsed) {
    const drop = (part: Segment) => dropped.set(email.id, `${dropped.get(email.id) ?? ""}\n${part.lines.join("\n")}`);
    if (partnerEmailIds.has(email.id) || isPartner(from)) {
      dropped.set(email.id, ""); limits.add("Des messages d'un partenaire ne sont pas transmis à l'IA."); continue;
    }
    if (unreadable) { if (text(email.body_text)) limits.add("Un message illisible n'est pas transmis à l'IA."); dropped.set(email.id, ""); continue; }
    if (cut) limits.add("Un message long n'est transmis à l'IA que partiellement.");
    const internal = isOperatorEmail(from), client = isClient(from), toClient = internal && to.some(isClient);
    const content: string[] = [];
    for (const part of parts) {
      let own = part.lines.join("\n").trim(); const fromClient = isClient(part.address), addressed = part.to.some(isClient);
      let keep: boolean, doubtful = false;
      if (fromClient) keep = true;
      else if (part.address && isPartner(part.address)) { keep = false; limits.add("Des propos d'un partenaire, cités ou transférés, ne sont pas transmis à l'IA."); }
      else if (!part.quoted) { keep = toClient; doubtful = !internal; if (internal && !keep) limits.add("Des échanges internes ne sont pas transmis à l'IA."); }
      else if (isOperatorEmail(part.address)) {
        // Nos propos cités : gardés s'ils étaient adressés au client ; sinon, seulement les lignes que nous lui avons déjà écrites.
        const shared = addressed ? part.lines : part.lines.filter((line) => !line.trim() || alreadySent(line));
        if (shared.length < part.lines.length) {
          limits.add("Des échanges internes, cités ou transférés, ne sont pas transmis à l'IA.");
          drop({ ...part, lines: part.lines.filter((line) => !shared.includes(line)) });
        }
        own = shared.join("\n").trim(); keep = own !== ""; if (!keep) continue;
      }
      // Auteur inconnu : écarté, sauf message que le client a lui-même reçu et nous transmet, sans indice d'un achat.
      else { keep = (!!part.address && addressed && !suspicious(own)) || alreadySent(own); doubtful = !keep; }
      if (doubtful) limits.add("Des propos dont la provenance n'est pas établie ne sont pas transmis à l'IA.");
      if (!keep) { drop(part); continue; }
      const shown = fromClient ? redactClient(own) : redact(own);
      if (shown !== own) limits.add("Des informations internes ont été masquées dans un message transmis à l'IA.");
      content.push(part.quoted ? `[Message cité — ${fromClient ? "client" : isOperatorEmail(part.address) ? "SODATRA" : "auteur non vérifié"}]\n${shown}` : shown);
      kept.set(email.id, `${kept.get(email.id) ?? ""}\n${shown}`);
    }
    if (content.length) messages.push({ id: email.id, date: email.sent_at ?? email.received_at ?? null, subject: sharedSubject(email.id) ? redact(email.subject ?? "") : "", from: client ? from : internal ? "SODATRA" : "auteur non vérifié", client, content: content.join("\n\n") });
  }
  return { messages, limits: [...limits], redact,
    disclosable: (fact, attachmentEmailId) => {
      if (fact.source_type === "partner_response" || EXPORT_SEA_FREIGHT_PARTNER_FACT_KEYS.has(fact.fact_key) || COST_KEY.test(fact.fact_key)) return false;
      const sources = [fact.source_email_id, attachmentEmailId].filter((id): id is string => !!id);
      // Message d'un partenaire, ou absent du fil : sa provenance n'est pas établie ici.
      if (sources.some((id) => partnerEmailIds.has(id) || !parsed.some(({ email }) => email.id === id))) return false;
      // Une pièce n'est transmise que si le client l'a envoyée ou reçue.
      if (fact.source_attachment_id && !attachmentEmailId) return false;
      if (attachmentEmailId) return parsed.some(({ email, from, to }) => email.id === attachmentEmailId && (isClient(from) || (isOperatorEmail(from) && to.some(isClient))));
      const value = flat(fact.value_text ?? ""), number = value ? null : fact.value_number ?? null;
      if (!value && number === null) return true;
      const states = (content: string) => value ? flat(content).includes(value) : numbersIn(content).includes(number!);
      // Dès qu'une partie du message est écartée, la valeur doit se lire dans la partie gardée.
      if (sources.length) return sources.every((id) => !dropped.has(id) || states(kept.get(id) ?? ""));
      return ![...dropped.values()].some(states) || [...kept.values()].some(states);
    } };
}
