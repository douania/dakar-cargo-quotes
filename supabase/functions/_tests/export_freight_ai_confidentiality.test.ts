/**
 * B3 — l'IA qui rédige les questions au client ne reçoit aucun montant ni texte venant d'un partenaire.
 * Elle sait seulement que l'information existe, pour ne pas la redemander. IA et base synthétiques.
 */
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { loadHandler, post, withEdgeFixture } from "./edge-handler-fixture.ts";

const handler = await loadHandler(() => import("../qualify-quotation-minimal/index.ts"));
const THREAD = "44444444-4444-4444-8444-444444444444";
const fact = (fact_key: string, source_type: string, value: string | number) => ({ case_id: "case-1", is_current: true, confidence: 1, fact_key, source_type,
  value_text: typeof value === "string" ? value : null, value_number: typeof value === "number" ? value : null });

Deno.test("B3 — questions au client : l'IA de rédaction ne reçoit ni le coût d'achat ni le partenaire", async () => {
  const sent: string[] = [];
  await withEdgeFixture({
    ai: { detected_ambiguities: [], questions: [], clarification_draft: { subject_fr: "s", subject_en: "s", body_fr: "b", body_en: "b" }, can_proceed: true },
    tables: {
      emails: [{ id: "mail-1", thread_ref: THREAD, subject: "Export fictif", body_text: "Bonjour, un conteneur.", from_address: "client@example.invalid", to_addresses: [], sent_at: "2026-12-01", received_at: null }],
      quote_cases: [{ id: "case-1", status: "NEED_INFO", thread_id: THREAD }], quote_gaps: [],
      quote_facts: [fact("cargo.freight_cost", "partner_response", 777123), fact("cargo.freight_note", "partner_response", "PARTENAIRE-SECRET"),
        fact("pricing.sea_freight", "manual_input", 777456), fact("routing.destination_city", "email", "Ville-Fictive")],
    },
  }, async () => {
    const simulated = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const request = new Request(input as Request, init);
      if (request.url.includes("ai.gateway")) sent.push(await request.clone().text());
      return await simulated(request);
    };
    try { assertEquals((await handler(post({ thread_id: THREAD }))).status, 200); } finally { globalThis.fetch = simulated; }
  });
  assertEquals(sent.length, 1);
  for (const secret of ["777123", "777456", "PARTENAIRE-SECRET"]) assert(!sent[0].includes(secret), secret);
  for (const kept of ["cargo.freight_cost", "cargo.freight_note", "routing.destination_city: Ville-Fictive"]) assert(sent[0].includes(kept), kept);
});

// ───────────────────────────── Contre-revue V2 : fil mixte, citations, transferts ─────────────────────────────
type Rows = Record<string, unknown>[];
const drafting = await loadHandler(() => import("../generate-reply-draft/index.ts"));
const PARTNER = "Fournisseur-Secret Lines", PARTNER_MAIL = "tarifs@fournisseur-secret.invalid";
const SECRETS = ["777123", "777 123", "777,123", "777.123", "fournisseur-secret", "tarifs@", "Jean Secretaire", "4321", "marge", "15 %", "888 456", "888456"];
const OFFER = `Bonjour,\nNotre fret maritime est de 777 123 FCFA par conteneur.\nJean Secretaire\n${PARTNER}`;
const CLIENT = "Acheteur Fictif <achats@client-fictif.invalid>", STAFF = "Cotation <cotation@sodatra.sn>";
const REQUEST = "Bonjour,\nNous exportons 2 conteneurs 20DV de mangues, valeur 12 500 000 FCFA, vers Abidjan.\nBudget transport : 900 000 FCFA.\nMerci";
const mail = (id: string, from: string, to: string[], body: string, subject = "Export mangues", extra = {}) =>
  ({ id, thread_ref: THREAD, subject, body_text: body, from_address: from, to_addresses: to, cc_addresses: [], sent_at: `2026-12-0${id}`, received_at: null, ...extra });
const base = (emails: Rows, extra: Record<string, Rows> = {}): Record<string, Rows> => ({
  emails, quote_cases: [{ id: "case-1", status: "NEED_INFO", thread_id: THREAD, request_type: "SEA_FCL_EXPORT" }], quote_gaps: [], quote_facts: [], external_quote_responses: [],
  external_quote_requests: [{ id: "req-1", case_id: "case-1", partner_name: PARTNER, partner_email: PARTNER_MAIL }],
  external_quote_response_facts: [{ id: "f-1", case_id: "case-1", request_id: "req-1", fact_key: "cargo.freight_cost", proposed_value_number: 777123, proposed_value_text: null }], ...extra });
const ANSWER = { detected_ambiguities: [], questions: [], clarification_draft: { subject_fr: "s", subject_en: "s", body_fr: "b", body_en: "b" }, can_proceed: true };
/** Vrai traitement, IA simulée : renvoie le texte exact reçu par le modèle et la réponse de la fonction. */
async function run(target: typeof handler, tables: Record<string, Rows>, body: unknown, ai: unknown = ANSWER, intercept?: Parameters<typeof withEdgeFixture>[0]["intercept"]) {
  const sent: string[] = []; let status = 0, reply = "";
  await withEdgeFixture({ ai, tables, intercept }, async () => {
    const simulated = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const request = new Request(input as Request, init);
      if (request.url.includes("ai.gateway")) sent.push((JSON.parse(await request.clone().text()).messages as Array<{ content: string }>).map((m) => m.content).join("\n"));
      return await simulated(request);
    };
    try { const response = await target(post(body)); status = response.status; reply = await response.text(); } finally { globalThis.fetch = simulated; }
  });
  return { sent, status, reply };
}
const ask = (tables: Record<string, Rows>, ai?: unknown) => run(handler, tables, { thread_id: THREAD }, ai);
const clean = (content: string, where: string, secrets = SECRETS) => { for (const secret of secrets) assert(!content.toLowerCase().includes(secret.toLowerCase()), `${where} : ${secret}`); };
const keeps = (content: string, where: string, kept = ["2 conteneurs 20DV", "12 500 000 FCFA", "900 000 FCFA", "Abidjan"]) => { for (const text of kept) assert(content.includes(text), `${where} : ${text}`); };

Deno.test("B3 — fil mixte : le message du fournisseur n'atteint pas l'IA, la demande du client reste entière", async () => {
  const { sent, status, reply } = await ask(base([mail("1", CLIENT, ["cotation@sodatra.sn"], REQUEST), mail("2", `Jean Secretaire <${PARTNER_MAIL}>`, ["cotation@sodatra.sn"], OFFER, "Re: offre 777 123 FCFA Fournisseur-Secret"),
    mail("3", CLIENT, ["cotation@sodatra.sn"], "La température demandée est de 12 °C.")]));
  assertEquals([status, sent.length], [200, 1]); clean(sent[0], "IA"); clean(reply, "réponse"); keeps(sent[0], "client"); keeps(sent[0], "client", ["12 °C", "achats@client-fictif.invalid"]);
  assert(JSON.parse(reply).context_limits.length > 0, "la limite est signalée");
});
Deno.test("B3 — seul le premier message vient du fournisseur : il n'est pas pris pour le client", async () => {
  const { sent } = await ask(base([mail("1", PARTNER_MAIL, ["cotation@sodatra.sn"], OFFER), mail("2", CLIENT, ["cotation@sodatra.sn"], REQUEST)])); clean(sent[0], "IA"); keeps(sent[0], "client");
});
const quotes: Array<[string, string]> = [
  ["citation chevrons", `Le mer. 2 déc. 2026 à 10:00, Jean Secretaire <${PARTNER_MAIL}> a écrit :\n> ${OFFER.replaceAll("\n", "\n> ")}`],
  ["citation coupée sur deux lignes", `On Wed, Dec 2, 2026 at 10:00 AM Jean Secretaire <\n${PARTNER_MAIL}> wrote:\n\n> ${OFFER.replaceAll("\n", "\n> ")}`],
  ["en-têtes Outlook", `De : Jean Secretaire <${PARTNER_MAIL}>\nEnvoyé : mercredi 2 décembre 2026 10:00\nÀ : cotation@sodatra.sn\nObjet : Offre 777 123 FCFA\n\n${OFFER}`],
  ["transfert", `---------- Forwarded message ---------\nFrom: Jean Secretaire <${PARTNER_MAIL}>\nDate: Wed, Dec 2, 2026\nSubject: Offre\nTo: <cotation@sodatra.sn>\n\n${OFFER}`],
  ["message d'origine sans adresse", `-----Message d'origine-----\nDe : Jean Secretaire\nEnvoyé : mercredi 2 décembre 2026\nObjet : Offre\n\n${OFFER}`],
  ["chevrons sans en-tête", `> ${OFFER.replaceAll("\n", "\n> ")}`],
  ["HTML", `<div>Voir ci-dessous.</div><div class="gmail_quote">Le 2 déc. 2026, Jean Secretaire &lt;${PARTNER_MAIL}&gt; a écrit :<blockquote>Notre fret est de 777&nbsp;123 FCFA<br>${PARTNER}</blockquote></div>`],
];
const wrapped = (own: string, quote: string) => quote.startsWith("<") ? `<p>${own.replaceAll("\n", "<br>")}</p>${quote}` : `${own}\n\n${quote}`;
Deno.test("B3 — message fournisseur cité ou transféré dans le corps d'un autre message : retiré, le texte du client reste", async () => {
  for (const [name, quote] of quotes) for (const encoded of [false, true]) for (const [who, from, to] of [["client", CLIENT, ["cotation@sodatra.sn"]], ["interne vers client", STAFF, ["achats@client-fictif.invalid"]]] as Array<[string, string, string[]]>) {
    const body = wrapped(who === "client" ? REQUEST : "Bonjour, nous préparons votre devis.", quote), bytes = new TextEncoder().encode(body);
    const { sent, reply } = await ask(base([mail("1", CLIENT, ["cotation@sodatra.sn"], REQUEST), mail("2", from, to, encoded ? btoa(String.fromCharCode(...bytes)) : body)]));
    clean(sent[0], `${name}, ${who}`); clean(reply, name); keeps(sent[0], name); if (who !== "client") keeps(sent[0], name, ["nous préparons votre devis"]);
  }
});
Deno.test("B3 — demande du client transférée en interne : gardée ; note interne sur la marge : écartée", async () => {
  const forward = `Pour info, marge de 15 %.\n\n---------- Forwarded message ---------\nFrom: ${CLIENT}\nDate: Tue, Dec 1, 2026\nSubject: Export mangues\nTo: <cotation@sodatra.sn>\n\n${REQUEST}`;
  const { sent } = await ask(base([mail("1", STAFF, ["ops@sodatra.sn"], forward), mail("2", STAFF, ["ops@sodatra.sn"], "Coût d'achat 777 123 FCFA, marge 15 %.")])); clean(sent[0], "IA"); keeps(sent[0], "client");
});
Deno.test("B3 — message interne envoyé au fournisseur, ou expéditeur inconnu : exclus, avec la limite signalée", async () => {
  const { sent, reply } = await ask(base([mail("1", CLIENT, ["cotation@sodatra.sn"], REQUEST), mail("2", STAFF, [PARTNER_MAIL], `Bonjour ${PARTNER}, pouvez-vous baisser vos 777 123 FCFA ?`),
    mail("3", "Sales <sales@autre-compagnie.invalid>", ["cotation@sodatra.sn"], "Our ocean freight is USD 4321 per container.")]));
  clean(sent[0], "IA"); assert(!sent[0].includes("autre-compagnie")); keeps(sent[0], "client"); assert(/provenance/i.test(reply), reply);
});
Deno.test("B3 — faits structurés, questions en attente et sujets : aucune identité ni aucun achat, les données du client restent", async () => {
  const structured = (fact_key: string, value: string | number, extra = {}) => ({ ...fact(fact_key, "email", value), id: fact_key, source_email_id: null, source_attachment_id: null, ...extra });
  const tables = base([mail("1", CLIENT, ["cotation@sodatra.sn"], REQUEST, `Export mangues (offre ${PARTNER} 777 123 FCFA)`), mail("2", PARTNER_MAIL, ["cotation@sodatra.sn"], OFFER)], {
    quote_gaps: [{ case_id: "case-1", status: "open", is_blocking: true, gap_key: "cargo.weight_kg", gap_category: "cargo", question_fr: `Poids pour l'offre de ${PARTNER} à 777 123 FCFA ?` }],
    quote_facts: [structured("cargo.value", 12500000), structured("routing.destination_city", "Abidjan"), structured("cargo.description", "Mangues fraîches"), structured("timing.transit", "VALEUR-FOURNISSEUR", { source_email_id: "2" }),
      structured("carrier.quote", "PIECE-FOURNISSEUR", { source_attachment_id: "piece-1" }), structured("pricing.margin", 888456), structured("commercial.note", `Retenir ${PARTNER}`)],
    email_attachments: [{ id: "piece-1", email_id: "2" }] });
  const { sent } = await ask(tables); clean(sent[0], "IA", [...SECRETS.filter((s) => s !== "marge"), "VALEUR-FOURNISSEUR", "PIECE-FOURNISSEUR"]); keeps(sent[0], "faits", ["12500000", "destination_city: Abidjan", "Mangues fraîches", "timing.transit", "pricing.margin"]);
  const fallback = await ask(tables, "réponse illisible"); assertEquals(fallback.status, 200); clean(fallback.reply, "brouillon de secours"); assert(fallback.reply.includes("Poids pour"));
});
Deno.test("B3 — réponse reçue dans une autre adresse du fournisseur : reconnue par son rattachement à la demande", async () => {
  const { sent } = await ask(base([mail("1", CLIENT, ["cotation@sodatra.sn"], REQUEST), mail("2", "jean.perso@gmail.com", ["cotation@sodatra.sn"], OFFER)], { external_quote_responses: [{ id: "r-1", case_id: "case-1", request_id: "req-1", source_email_id: "2" }] }));
  clean(sent[0], "IA"); assert(!sent[0].includes("jean.perso"));
});
Deno.test("B3 — fournisseurs du dossier illisibles : l'IA n'est pas appelée", async () => {
  for (const table of ["external_quote_requests", "external_quote_responses", "quote_cases"]) {
    const { sent, status } = await run(handler, base([mail("1", CLIENT, ["cotation@sodatra.sn"], REQUEST)]), { thread_id: THREAD }, ANSWER, (call) => call.path.endsWith(`/${table}`) ? Response.json({ message: "panne" }, { status: 500 }) : undefined);
    assertEquals([sent.length, status >= 500], [0, true], table);
  }
});
Deno.test("B3 — brouillon de réponse au client : ni le message du fournisseur, ni sa citation, ni son sujet", async () => {
  const action = (related: string): Record<string, Rows> => ({ case_timeline_events: [{ id: "act", case_id: "case-1", event_type: "manual_action", related_email_id: related, created_at: "2026-12-03", event_data: { dedupe_key: "clé", action_code: "PREPARE_CLIENT_REPLY_DRAFT", status: "open" } }] });
  const emails = [mail("1", CLIENT, ["cotation@sodatra.sn"], REQUEST), mail("2", PARTNER_MAIL, ["cotation@sodatra.sn"], OFFER, "Offre Fournisseur-Secret 777 123 FCFA"), mail("3", CLIENT, ["cotation@sodatra.sn"], `${REQUEST}\n\n${quotes[2][1]}`)];
  for (const related of ["1", "2", "3"]) {
    const { sent, status } = await run(drafting, base(emails, action(related)), { case_id: "case-1", action_dedupe_key: "clé" }, { subject: "Votre demande", body: "Bonjour, nous revenons vers vous rapidement." });
    assertEquals([status, sent.length], [200, 1]); clean(sent[0], `message ${related}`); if (related !== "2") keeps(sent[0], related);
  }
});

// ───────────────────────────── Contre-revue V3 ─────────────────────────────
const SECOND = "Awa Tarif <awa@autre-domaine.invalid>", CITED = "Bonjour,\nTarif : 648 321 XOF, valable 30 jours.\nAwa Tarif, Compagnie Discrète";
const HIDDEN = ["648 321", "648321", "autre-domaine", "Awa Tarif", "30 jours", "Compagnie Discrète"], INTERNAL = "Marge interne de 15 %, dossier confidentiel. Appeler Compagnie Discrète.";
const PRIVATE = ["marge", "15 %", "confidentiel", "Compagnie Discrète"];
const action = (related: string): Record<string, Rows> => ({ case_timeline_events: [{ id: "act", case_id: "case-1", event_type: "manual_action", related_email_id: related, created_at: "2026-12-03", event_data: { dedupe_key: "clé", action_code: "PREPARE_CLIENT_REPLY_DRAFT", status: "open" } }] });
/** Demandes réellement préparées pour le modèle simulé, dans les deux fonctions protégées. */
async function both(emails: Rows, extra: Record<string, Rows>, check: (content: string, where: string) => void, related = "1") {
  const question = await ask(base(emails, extra)); assertEquals([question.status, question.sent.length], [200, 1]); check(question.sent[0], "questions au client"); assert(!question.reply.includes("648"), question.reply);
  const draft = await run(drafting, base(emails, { ...action(related), ...extra }), { case_id: "case-1", action_dedupe_key: "clé" }, { subject: "Votre demande", body: "Bonjour, nous revenons vers vous rapidement." });
  assertEquals([draft.status, draft.sent.length], [200, 1], draft.reply); check(draft.sent[0], "brouillon de réponse"); return question.reply;
}
const answered = (source: string): Record<string, Rows> => ({ external_quote_responses: [{ id: "r-1", case_id: "case-1", request_id: "req-1", source_email_id: source }] });
const cite = (from: string, body: string, to = "cotation@sodatra.sn", subject = "Tarif") => `${REQUEST}\n\nDe : ${from}\nEnvoyé : mercredi 2 décembre 2026 10:00\nÀ : ${to}\nObjet : ${subject}\n\n${body}`;

Deno.test("B3 — adresse secondaire d'un fournisseur, connue par sa réponse rattachée : sa citation n'atteint aucun modèle", async () => {
  // La réponse rattachée est dans ce fil, dans un autre fil, ou transférée par un collègue.
  const direct = { ...mail("9", SECOND, ["cotation@sodatra.sn"], CITED), thread_ref: "autre-fil" }, relayed = { ...mail("9", STAFF, ["ops@sodatra.sn"], `Pour info\n\nDe : ${SECOND}\nEnvoyé : mardi\nÀ : cotation@sodatra.sn\nObjet : Tarif\n\n${CITED}`), thread_ref: "autre-fil" };
  for (const [name, source] of [["même fil", { ...direct, thread_ref: THREAD }], ["autre fil", direct], ["transfert interne", relayed]] as Array<[string, Rows[number]]>)
    for (const quote of [cite(SECOND, CITED), cite("Collègue <paul@autre-domaine.invalid>", CITED), `${REQUEST}\n\nLe mer. 2 déc. 2026 à 10:00, ${SECOND} a écrit :\n> ${CITED.replaceAll("\n", "\n> ")}`])
      await both([mail("1", CLIENT, ["cotation@sodatra.sn"], quote, "Export mangues"), source], answered("9"), (content, where) => { clean(content, `${name}, ${where}`, HIDDEN); keeps(content, `${name}, ${where}`); });
});
Deno.test("B3 — échange interne cité dans un message du client : écarté, avec une limite qui ne révèle rien", async () => {
  const quotes = [cite("Moussa <moussa@sodatra.sn>", INTERNAL, "Fatou <fatou@sodatra.sn>", "Dossier confidentiel"), cite("Moussa <moussa@sodatra.sn>", INTERNAL, "Fatou"), `${REQUEST}\n\nLe 2 déc. 2026, Moussa <moussa@sodatra.sn> a écrit :\n> ${INTERNAL}`, `${REQUEST}\n\nMoussa Diop a écrit :\n${INTERNAL}`,
    cite("Moussa <moussa@sodatra.sn>", `Merci.\n\nDe : Fatou <fatou@sodatra.sn>\nEnvoyé : lundi\nÀ : moussa@sodatra.sn\nObjet : Marge\n\n${INTERNAL}`, "achats@client-fictif.invalid")];
  for (const [i, quote] of quotes.entries()) {
    const reply = await both([mail("1", CLIENT, ["cotation@sodatra.sn"], quote)], {}, (content, where) => { clean(content, `${i}, ${where}`, PRIVATE); keeps(content, `${i}, ${where}`); });
    const { context_limits } = JSON.parse(reply); assert(context_limits.length > 0); clean(JSON.stringify(context_limits), "limites", [...PRIVATE, "moussa", "fatou"]);
  }
});
Deno.test("B3 — auteur cité inconnu : écarté même sans vocabulaire tarifaire ; citations imbriquées triées une à une", async () => {
  const nested = `${REQUEST}\n\nLe 3 déc. 2026, Cotation <cotation@sodatra.sn> a écrit :\n> Bien reçu, nous revenons vers vous.\n>\n> Le 2 déc. 2026, Moussa <moussa@sodatra.sn> a écrit :\n>> ${INTERNAL}\n>>\n>> Le 1 déc. 2026, ${SECOND} a écrit :\n>>> ${CITED.replaceAll("\n", "\n>>> ")}\n>>>\n>>> Le 30 nov. 2026, Acheteur Fictif <achats@client-fictif.invalid> a écrit :\n>>>> Colis fragile`;
  const ours = mail("2", STAFF, ["achats@client-fictif.invalid"], "Bien reçu, nous revenons vers vous.");
  await both([mail("1", CLIENT, ["cotation@sodatra.sn"], nested), ours], {}, (content, where) => { clean(content, where, [...HIDDEN, ...PRIVATE]); keeps(content, where, ["Colis fragile", "nous revenons vers vous", "2 conteneurs 20DV"]); });
  for (const from of ["X <x@inconnu.invalid>", "Personne sans adresse"]) await both([mail("1", CLIENT, ["cotation@sodatra.sn"], cite(from, "Départ jeudi, conditions habituelles : 648 321."))], {}, (content, where) => { clean(content, where, ["648 321", "conditions habituelles"]); keeps(content, where); });
});
Deno.test("B3 — informations du client et messages que nous lui avons adressés : conservés, même cités", async () => {
  const sent = "Bonjour,\nNous vous proposons un départ le 12 janvier.\nCordialement", buyer = "Quantité confirmée : 40 palettes.";
  const emails = [mail("1", CLIENT, ["cotation@sodatra.sn"], REQUEST), mail("2", STAFF, ["achats@client-fictif.invalid"], sent), mail("3", CLIENT, ["cotation@sodatra.sn"], `D'accord.\n\nLe 2 déc. 2026, Cotation <cotation@sodatra.sn> a écrit :\n> ${sent.replaceAll("\n", "\n> ")}`),
    mail("4", CLIENT, ["cotation@sodatra.sn"], `Voir ci-dessous.\n\nDe : Destinataire <reception@acheteur-final.invalid>\nEnvoyé : lundi\nÀ : achats@client-fictif.invalid\nObjet : Quantité\n\n${buyer}`), mail("5", CLIENT, ["cotation@sodatra.sn"], cite("Cotation <cotation@sodatra.sn>", "Votre conteneur part de Dakar.", "Acheteur Fictif <achats@client-fictif.invalid>"))];
  for (const related of ["3", "5"]) await both(emails, {}, (content, where) => keeps(content, where, ["12 janvier", "D'accord", "40 palettes", "part de Dakar"].filter((t) => where !== "brouillon de réponse" || (related === "3" ? ["12 janvier", "D'accord"] : ["part de Dakar"]).includes(t))), related);
});
Deno.test("B3 — sujet, faits et pièces issus d'un message écarté : seule leur existence est transmise", async () => {
  const value = (fact_key: string, extra: Record<string, unknown>) => ({ ...fact(fact_key, "email", ""), id: fact_key, value_text: null, value_number: null, source_email_id: null, source_attachment_id: null, ...extra });
  const facts = [value("cargo.note", { value_text: "PIECE-INTERNE", source_attachment_id: "p-1" }), value("timing.validity", { value_text: "30 jours", source_email_id: "1" }), value("cargo.reference", { value_number: 648321, source_email_id: "1" }), value("cargo.other", { value_text: "HORS-FIL", source_email_id: "email-inconnu" }), value("cargo.weight_kg", { value_number: 24000, source_email_id: "1" }), value("cargo.quantity", { value_text: "2 conteneurs", source_email_id: "1" })];
  const emails = [mail("2", STAFF, ["ops@sodatra.sn"], INTERNAL, "Marge 15 % Compagnie Discrète"), mail("1", CLIENT, ["cotation@sodatra.sn"], `Poids 24 000 kg.\n${cite(SECOND, CITED)}`, "Re: Marge 15 % Compagnie Discrète")];
  await both(emails, { quote_facts: facts, email_attachments: [{ id: "p-1", email_id: "2" }] }, (content, where) => { clean(content, where, [...HIDDEN, ...PRIVATE, "PIECE-INTERNE", "HORS-FIL"]); if (where !== "brouillon de réponse") keeps(content, where, ["24000", "2 conteneurs", "timing.validity"]); });
});

// ───────────────────────────── Contre-revue V4 : en-têtes regroupés et retours à la ligne dégradés ─────────────────────────────
const LEAD = "Bonjour, merci de préparer notre cotation.\nNous exportons 2 conteneurs 20DV de mangues vers Abidjan.";
const LEGIT = ["préparer notre cotation", "2 conteneurs 20DV", "Abidjan"];
const PRICE = "Tarif : 648 321 XOF, valable 30 jours.\nAwa Tarif, Compagnie Discrète", MARGIN = "Marge interne de 15 %, dossier confidentiel.";
type Head = [name: string, head: (from: string, to: string, subject: string) => string];
/** Mêmes en-têtes, mises en page dégradées : tout sur une ligne, en partie, collés, repliés, valeur à la ligne. */
const HEADS: Head[] = [
  ["français, une ligne", (f, t, s) => `De : ${f} Envoyé : mardi 1 décembre 2026 À : ${t} Objet : ${s}\n\n`],
  ["anglais, une ligne", (f, t, s) => `From: ${f} Sent: Tuesday, December 1, 2026 10:00 AM To: ${t} Subject: ${s}\n\n`],
  ["anglais, Date", (f, t, s) => `From: ${f} Date: Tue, Dec 1, 2026 at 10:00 AM To: ${t} Subject: ${s}\n`],
  ["copie au milieu", (f, t, s) => `De : ${f} Envoyé : mardi 1 décembre 2026 10:00 À : ${t} Cc : ${t} Objet : ${s}\n\n`],
  ["deux lignes", (f, t, s) => `De : ${f} Envoyé : mardi 1 décembre 2026\nÀ : ${t} Objet : ${s}\n\n`],
  ["expéditeur seul, puis regroupés", (f, t, s) => `De : ${f}\nEnvoyé : mardi 1 décembre 2026 À : ${t} Objet : ${s}\n\n`],
  ["ligne repliée", (f, t, s) => `De : ${f} Envoyé : mardi 1\ndécembre 2026 À :\n${t} Objet : ${s}\n\n`],
  ["valeurs à la ligne", (f, t, s) => `De :\n${f}\nEnvoyé :\nmardi 1 décembre 2026\nÀ :\n${t}\nObjet :\n${s}\n\n`],
  ["cellules collées", (f, t, s) => `De : ${f}Envoyé : mardi 1 décembre 2026À : ${t}Objet : ${s}\n\n`],
  ["en gras", (f, t, s) => `*De :* ${f} *Envoyé :* mardi 1 décembre 2026 *À :* ${t} *Objet :* ${s}\n\n`],
  ["séparateurs", (f, t, s) => `De : ${f} | Envoyé : mardi 1 décembre 2026 | À : ${t} | Objet : ${s}\n\n`],
  ["objet en premier", (f, t, s) => `Objet : ${s} De : ${f} Envoyé : mardi 1 décembre 2026 À : ${t}\n\n`],
  ["corps sur la même ligne", (f, t, s) => `De : ${f} Envoyé : mardi 1 décembre 2026 À : ${t} Objet : ${s} `],
  ["sans objet, corps à la suite", (f, t) => `De : ${f} Envoyé : mardi 1 décembre 2026 À : ${t} `],
  ["transfert sur une ligne", (f, t, s) => `---------- Message transféré --------- De : ${f} Date : mar. 1 déc. 2026 à 10:00 Objet : ${s} À : ${t}\n\n`],
  ["message d'origine sur une ligne", (f, t, s) => `-----Original Message----- From: ${f} Sent: Tuesday To: ${t} Subject: ${s} `],
  ["attribution et corps à la suite", (f) => `Le mar. 1 déc. 2026 à 10:00, ${f} a écrit : `],
  ["attribution anglaise à la suite", (f) => `On Tue, Dec 1, 2026 at 10:00 AM ${f} wrote: `],
];
const AUTHORS: Array<[string, string, string, string, string[]]> = [
  ["fournisseur, adresse secondaire", "Awa Tarif <awa@autre-domaine.invalid>", "fret", PRICE, [...HIDDEN]], ["fournisseur, sans adresse", "Awa Tarif", "fret", PRICE, [...HIDDEN]],
  ["interne", "Moussa <m@sodatra.sn>", "coûts Compagnie Discrète", MARGIN, [...PRIVATE]], ["interne, sans adresse", "Moussa", "coûts Compagnie Discrète", MARGIN, [...PRIVATE]],
];
/** Client confirmé dans le dossier : le tri des propos est jugé seul, sans la recherche du client. */
const KNOWN: Record<string, Rows> = { quote_facts: [{ ...fact("contacts.client_email", "manual_input", "achats@client-fictif.invalid"), id: "client" }] };
const source = { ...mail("9", SECOND, ["cotation@sodatra.sn"], CITED), thread_ref: "autre-fil" };
Deno.test("B3 — en-têtes regroupés ou dégradés : ni l'offre du fournisseur ni l'échange interne n'atteint un modèle, le client reste", async () => {
  for (const [layout, head] of HEADS) for (const [who, from, subject, body, secrets] of AUTHORS) for (const glue of ["\n\n", " "]) {
    const to = who.startsWith("interne") ? "ops@sodatra.sn" : "cotation@sodatra.sn", where = `${layout}, ${who}, ${glue === " " ? "même ligne" : "nouvelle ligne"}`;
    const reply = await both([mail("1", CLIENT, ["cotation@sodatra.sn"], `${LEAD}${glue}${head(from, to, subject)}${body}`), source], { ...KNOWN, ...answered("9") }, (content, target) => { clean(content, `${where}, ${target}`, secrets); keeps(content, `${where}, ${target}`, LEGIT); });
    const { context_limits } = JSON.parse(reply); assert(context_limits.length > 0, where); clean(JSON.stringify(context_limits), where, [...HIDDEN, ...PRIVATE.filter((s) => s !== "confidentiel"), "moussa", "sodatra.sn"]);
  }
});
Deno.test("B3 — en-têtes regroupés dans un contenu HTML, encodé ou mal décodé : même protection", async () => {
  const html = (v: string) => v.replaceAll("<", "&lt;").replaceAll(">", "&gt;"), bytes = (v: string) => new TextEncoder().encode(v), latin = (v: string) => String.fromCharCode(...bytes(v));
  const qp = (v: string) => [...bytes(v)].map((b) => b === 61 || b > 126 ? `=${b.toString(16).toUpperCase().padStart(2, "0")}` : String.fromCharCode(b)).join("").replace(/([^\n]{60})(?=[^\n])/g, (_, l) => /=.?$/.test(l) ? l : `${l}=\n`);
  const part = (type: string, encoding: string, v: string) => `Content-Type: multipart/alternative; boundary="b1"\n\n--b1\nContent-Type: text/${type}; charset=utf-8\nContent-Transfer-Encoding: ${encoding}\n\n${v}\n--b1--`;
  for (const [who, from, subject, body, secrets] of AUTHORS) {
    const plain = `${LEAD}\n\nDe\u00a0: ${from} Envoyé\u00a0: mardi 1 décembre 2026 À\u00a0: ops@sodatra.sn Objet\u00a0: ${subject}\n\n${body}`;
    const cells = `<p>${LEAD}</p><table><tr><td><b>De&nbsp;:</b> ${html(from)}</td><td><b>Envoyé&nbsp;:</b> mardi 1 décembre 2026</td><td><b>À&nbsp;:</b> ops@sodatra.sn</td><td><b>Objet&nbsp;:</b> ${html(subject)}</td></tr></table><p>${html(body)}</p>`;
    const rows = [["De", html(from)], ["Envoyé", "mardi 1 décembre 2026"], ["À", "ops@sodatra.sn"], ["Objet", html(subject)]].map(([label, value]) => `<tr><td>${label}</td><td>${value}</td></tr>`).join("");
    for (const [form, content] of [["HTML", cells], ["tableau sans deux-points", `<p>${LEAD}</p><table>${rows}</table><p>${html(body)}</p>`], ["tableau, une balise par ligne", `<p>${LEAD}</p>\n<table>${rows.replaceAll("><", ">\n<")}</table>\n<p>${html(body)}</p>`], ["HTML, une ligne", `<div>${html(plain.replace(/\n+/g, " "))}</div>`], ["base64", btoa(latin(plain))], ["HTML en base64", btoa(latin(cells))], ["MIME imprimable", part("plain", "quoted-printable", qp(plain))], ["MIME HTML", part("html", "quoted-printable", qp(cells))], ["MIME base64", part("plain", "base64", btoa(latin(plain)))],
      ["imprimable brut", qp(plain)], ["UTF-8 lu en latin-1", latin(plain)], ["espaces invisibles", plain.replaceAll("De\u00a0:", "De\u200b\u00a0:").replaceAll("À", "A\u0300")]])
      await both([mail("1", CLIENT, ["cotation@sodatra.sn"], content), source], { ...KNOWN, ...answered("9") }, (shown, where) => { clean(shown, `${form}, ${who}, ${where}`, secrets); keeps(shown, `${form}, ${who}, ${where}`, LEGIT); });
  }
});
Deno.test("B3 — auteur sans adresse, citations imbriquées ou ligne citée coupée : chaque propos est trié séparément", async () => {
  const buyer = "Acheteur Fictif <achats@client-fictif.invalid>", collapsed = (from: string, to: string) => `De : ${from} Envoyé : mardi 1 décembre 2026 À : ${to} Objet : suite`;
  const cases: Array<[string, string, string[]]> = [
    ["De, Envoyé et À sans adresse", `${LEAD}\n\nDe : Moussa\nEnvoyé : mardi 1 décembre 2026\nÀ : Fatou\n\n${MARGIN}`, []], ["De, Date et heure sans adresse", `${LEAD}\n\nDe : Moussa Date : 01/12/2026 10:00 À : Fatou\n\n${MARGIN}`, []], ["auteur nommé et texte à la suite", `${LEAD}\n\nMoussa Diop a écrit : ${MARGIN}`, []],
    ["bannière et texte à la suite", `${LEAD} -----Message d'origine----- ${MARGIN}`, []], ["ligne citée coupée", `${LEAD}\n\n> ${collapsed("Moussa", "Fatou")}\n>\n> Nous retenons pour ce dossier confidentiel, avec la Compagnie Discrète, une\nmarge interne de 15 %\n> pour ce client.`, []],
    ["imbriquées", `${LEAD}\n\n${collapsed("Moussa <m@sodatra.sn>", "ops@sodatra.sn")}\n\n${MARGIN}\n\n${collapsed("Awa Tarif <awa@autre-domaine.invalid>", "cotation@sodatra.sn")} ${PRICE}\n\n${collapsed(buyer, "cotation@sodatra.sn")}\n\nColis fragile, 24 palettes.`, ["Colis fragile, 24 palettes"]],
    ["imbriquées, tout sur une ligne", `${LEAD} ${collapsed(buyer, "cotation@sodatra.sn")} Colis fragile, 24 palettes. ${collapsed("Moussa <m@sodatra.sn>", "ops@sodatra.sn")} ${MARGIN}`, ["Colis fragile, 24 palettes"]]];
  for (const [name, body, kept] of cases) await both([mail("1", CLIENT, ["cotation@sodatra.sn"], body), source], { ...KNOWN, ...answered("9") }, (content, where) => { clean(content, `${name}, ${where}`, [...HIDDEN, ...PRIVATE]); keeps(content, `${name}, ${where}`, [...LEGIT, ...kept]); });
});
Deno.test("B3 — textes du client et messages adressés au client : conservés malgré des libellés ou des en-têtes regroupés", async () => {
  const own = ["De : Dakar À : Abidjan", "De : Dakar À : Abidjan Date : 12 janvier 2027 Conteneur A : 20DV", "From: Dakar port To: Abidjan", "Objet : demande de cotation De : Dakar À : Abidjan", "Le coût de : 300 palettes", "Le transporteur a écrit : départ lundi"];
  for (const line of own) await both([mail("1", CLIENT, ["cotation@sodatra.sn"], `${LEAD}\n${line}\n24 palettes.`)], KNOWN, (content, where) => keeps(content, `${line}, ${where}`, [...LEGIT, line, "24 palettes"]));
  const ours = "Votre conteneur part le 12 janvier. Merci de confirmer le poids.", collapsed = (from: string, to: string) => `De : ${from} Envoyé : mardi 1 décembre 2026 À : ${to} Objet : suite`;
  for (const [name, body, kept] of [["notre message au client", `${LEAD}\n\n${collapsed("Cotation <cotation@sodatra.sn>", CLIENT)}\n\n${ours}`, ours], ["sur la même ligne", `${LEAD} ${collapsed("Cotation <cotation@sodatra.sn>", CLIENT)} ${ours}`, ours], ["le client se cite", `D'accord.\n\n${collapsed(CLIENT, "cotation@sodatra.sn")} ${LEAD}`, "D'accord"]])
    await both([mail("1", CLIENT, ["cotation@sodatra.sn"], body)], KNOWN, (content, where) => keeps(content, `${name}, ${where}`, [...LEGIT, kept]));
  // Un destinataire client cité dans le TEXTE d'un échange interne n'en fait pas un message adressé au client.
  await both([mail("1", CLIENT, ["cotation@sodatra.sn"], `${LEAD}\n\nDe : Moussa <m@sodatra.sn> Envoyé : mardi 1 décembre 2026 À : ops@sodatra.sn Ne pas écrire à achats@client-fictif.invalid : ${MARGIN}`)], KNOWN, (content, where) => { clean(content, where, PRIVATE); keeps(content, where, LEGIT); });
});
Deno.test("B3 — client non confirmé : la demande reste lue, même si elle cite une offre ou parle de « notre cotation »", async () => {
  const quote = `\n\nDe : Awa Tarif <awa@autre-domaine.invalid> Envoyé : mardi 1 décembre 2026 À : cotation@sodatra.sn Objet : fret\n\n${PRICE}`;
  for (const body of [`${LEAD}${quote}`, `${LEAD}\nBudget : 900 000 FCFA.`]) await both([mail("1", CLIENT, ["cotation@sodatra.sn"], body), source], answered("9"), (content, where) => { clean(content, where, HIDDEN); keeps(content, where, LEGIT); });
});
Deno.test("B3 — élément masqué : la question nécessaire reste posée, et le fait signalé sans sa valeur", async () => {
  const body = `${LEAD}\n\nDe : Awa Tarif <awa@autre-domaine.invalid> Envoyé : mardi 1 décembre 2026 À : cotation@sodatra.sn Objet : fret\n\n${PRICE}`;
  const tables = base([mail("1", CLIENT, ["cotation@sodatra.sn"], body), source], { ...answered("9"), quote_gaps: [{ case_id: "case-1", status: "open", is_blocking: true, gap_key: "cargo.weight_kg", gap_category: "cargo", question_fr: "Quel est le poids total ?" }],
    quote_facts: [...KNOWN.quote_facts, { ...fact("timing.validity", "email", "30 jours"), id: "v", source_email_id: "1", source_attachment_id: null }, { ...fact("cargo.quantity", "email", "2 conteneurs"), id: "q", source_email_id: "1", source_attachment_id: null }] });
  const { sent, status, reply } = await ask(tables, { ...ANSWER, questions: [{ field: "cargo.weight_kg", question_fr: "Quel est le poids total ?", question_en: "Weight?", priority: "high" }], can_proceed: false });
  assertEquals(status, 200); clean(sent[0], "IA", HIDDEN); keeps(sent[0], "IA", [...LEGIT, "Quel est le poids total ?", "timing.validity"]); assert(reply.includes("Quel est le poids total ?"), reply); clean(reply, "réponse", HIDDEN);
});
// ───── V5 : auteur en minuscules, adresse seule, chevron perdu
const EXTRA = [...HIDDEN, ...PRIVATE];
Deno.test("B3 V5 — auteur sans majuscule ou adresse seule, sur sa ligne ou suivi du texte : aucun modèle ne lit la citation", async () => {
  for (const who of ["awa tarif", "moussa", "awa@autre-domaine.invalid", "<m@sodatra.sn>"]) for (const verb of ["a écrit :", "wrote:"]) for (const [lead, gap] of [["\n\n", "\n"], ["\n\n", " "], [" ", " "], ["\n\n", "\n> "]]) for (const body of [PRICE, MARGIN]) {
    const quoted = gap === "\n> " ? body.replaceAll("\n", "\n> ") : body, where = JSON.stringify([who, verb, lead, gap, body === PRICE ? "prix" : "marge"]);
    const reply = await both([mail("1", CLIENT, ["cotation@sodatra.sn"], `${LEAD}${lead}${who} ${verb}${gap}${quoted}`), source], { ...KNOWN, ...answered("9") }, (content, target) => { clean(content, `${where}, ${target}`, EXTRA); keeps(content, `${where}, ${target}`, LEGIT); });
    const { context_limits } = JSON.parse(reply); assert(context_limits.length > 0, where); clean(JSON.stringify(context_limits), where, [...HIDDEN, "marge", "15 %", "moussa", "sodatra.sn"]);
  }
});
Deno.test("B3 V5 — ligne citée sans chevron, courte ou longue : le prix et la marge suivent leur citation", async () => {
  const head = "Le mar. 1 déc. 2026 à 10:00, Awa Tarif <awa@autre-domaine.invalid> a écrit :\n", price = "Tarif : 648 321 XOF";
  for (const [name, body] of [["ligne précédente courte", `${head}> Bonjour,\n> notre prix est de\n${price}\n> valable 30 jours`], ["ligne vide citée", `${head}> Fret maritime\n>\n${price}\n>\n> Merci`], ["dernière ligne", `${head}> Notre prix est de\n${price}`], ["devise à la ligne précédente", `${head}> Notre prix est de XOF\n648 321\n> valable 30 jours`],
    ["après une réponse du client", `${head}> Fret maritime\nligne banale\n${price}\n> Merci`], ["question du fournisseur", `${head}> Confirmez-vous le prix ?\n${price}\n> Merci`], ["auteur sans adresse", `moussa a écrit :\n> Bonjour\nMarge interne de 15 %\n> Merci`], ["sans auteur", `> Pouvez-vous confirmer ?\n${price}\n> Merci`], ["anglais", `awa wrote:\n> Our price is\n${price}\n> valid`]])
    await both([mail("1", CLIENT, ["cotation@sodatra.sn"], `${LEAD}\n\n${body}`), source], { ...KNOWN, ...answered("9") }, (content, where) => { clean(content, `${name}, ${where}`, EXTRA); keeps(content, `${name}, ${where}`, LEGIT); });
});
Deno.test("B3 V5 — réponses du client intercalées, récits et propos à la première personne : conservés dans les deux requêtes", async () => {
  const ours = "Le mar. 1 déc. 2026 à 10:00, Cotation <cotation@sodatra.sn> a écrit :\n";
  for (const [body, kept] of [["> Quel est le poids de la marchandise ?\n24 tonnes\n\n> Quelle est la destination ?\nAbidjan", ["24 tonnes", "Abidjan"]], [`${ours}> Quel est votre budget ?\n900 000 FCFA\n> Quelle date ?\n12 janvier`, ["900 000 FCFA", "12 janvier"]], ["> Merci de nous indiquer la valeur de la marchandise\n12 500 000 FCFA\n> et le poids\n24 t", ["12 500 000 FCFA", "24 t"]],
    ["> What is the weight?\n24 tons\n> Value of the goods?\nUSD 9000", ["24 tons", "USD 9000"]], ["Le transporteur a écrit : départ lundi", ["Le transporteur a écrit : départ lundi"]], ["Je vous ai écrit : budget 900 000 FCFA", ["Je vous ai écrit : budget 900 000 FCFA"]], ["I wrote: budget USD 5000", ["I wrote: budget USD 5000"]]] as Array<[string, string[]]>)
    await both([mail("1", CLIENT, ["cotation@sodatra.sn"], `${LEAD}\n\n${body}`)], KNOWN, (content, where) => keeps(content, `${body}, ${where}`, [...LEGIT, ...kept]));
});
// ───── Clôture : une marge ou un coût interne n'est jamais la réponse à « Quel prix ? »
const INSIDE = ["15 %", "15%", "648 321", "marge", "margin", "mark-up", "bénéfice", "prix d'achat", "coût d'achat", "prix de revient", "fournisseur", "buying", "cost price"];
Deno.test("B3 clôture — reproductions d'Astra : marge sans chevron après « Quel prix ? », suivie ou non de la citation", async () => {
  for (const body of ["> Quel prix ?\nMarge interne de 15 %\n> Merci", "> Quel prix ?\nMarge interne de 15 %", "> Bonjour\n> Quel prix ?\n\nMarge interne de 15 %\n\n> Merci"])
    await both([mail("1", CLIENT, ["cotation@sodatra.sn"], `${LEAD}\n\n${body}`)], KNOWN, (content, where) => { clean(content, `${body}, ${where}`, INSIDE); keeps(content, `${body}, ${where}`, LEGIT); });
});
Deno.test("B3 clôture — marge et coût interne, toutes écritures, sur une ou deux lignes, à toute place : aucun modèle ne les lit", async () => {
  const ours = "Le mar. 1 déc. 2026 à 10:00, Cotation <cotation@sodatra.sn> a écrit :\n", sent = `> De : Cotation <cotation@sodatra.sn>\n> Envoyé : mardi 1 décembre 2026 10:00\n> À : ${CLIENT}\n> Objet : Votre demande\n>\n`;
  const secrets = ["Marge interne de 15 %", "Marge interne :\n15 %", "Marge interne\nSoit 15 %", "Internal margin 15%", "Mark-up 15 %", "Bénéfice 15 %", "Prix d'achat du fret : 648 321 FCFA", "Coût d'achat\n648 321 FCFA", "Prix de revient 648 321 XOF", "Coût fournisseur : 648 321 FCFA", "Buying rate 648 321 XOF", "Cost price\nXOF 648 321"];
  for (const head of ["", ours, sent]) for (const asked of ["> Quel prix ?", "> Quel est votre budget ?", "> How much?", "> Merci de nous confirmer le montant"]) {
    const body = secrets.flatMap((secret) => [`${head}${asked}\n${secret}\n> Merci`, `${head}${asked}\n${secret}`]);
    await both(body.map((text, i) => mail(String(i + 1), CLIENT, ["cotation@sodatra.sn"], `${LEAD}\n\n${text}`)), KNOWN, (content, where) => { clean(content, `${JSON.stringify([head.slice(0, 20), asked])}, ${where}`, INSIDE); keeps(content, where, LEGIT); });
  }
});
Deno.test("B3 clôture — budget, valeur et prix d'achat de sa propre marchandise : la réponse du client reste lue", async () => {
  for (const [body, kept] of [["> Quel prix ?\nNotre budget est de 900 000 FCFA\n> Merci", "Notre budget est de 900 000 FCFA"], ["> Quel est votre budget ?\n900 000 FCFA\n> Merci", "900 000 FCFA"], ["> Quel est le poids ?\n24 tonnes\n> Merci", "24 tonnes"],
    ["> Quelle est la valeur de la marchandise ?\nPrix d'achat : 12 500 000 FCFA\n> Merci", "12 500 000 FCFA"], ["> Quel prix ?\nPrix d'achat de la marchandise : 12 500 000 FCFA", "12 500 000 FCFA"], ["> Quel délai ?\nNous avons une marge de 3 jours", "une marge de 3 jours"]])
    await both([mail("1", CLIENT, ["cotation@sodatra.sn"], `${LEAD}\n\n${body}`)], KNOWN, (content, where) => keeps(content, `${body}, ${where}`, [...LEGIT, kept]));
  // Sur deux lignes, la marge est écartée et le budget, nommé, reste au client.
  await both([mail("1", CLIENT, ["cotation@sodatra.sn"], `${LEAD}\n\n> Quel est votre budget ?\nMarge interne de 15 %\nBudget : 900 000 FCFA\n> Merci`)], KNOWN, (content, where) => { clean(content, where, ["15 %", "marge"]); keeps(content, where, [...LEGIT, "Budget : 900 000 FCFA"]); });
});
Deno.test("B3 clôture — fournisseur, armateur ou « interne » nommé à côté du montant : écarté, même sous une question sur la valeur", async () => {
  // Les trois premiers : reproductions d'Astra.
  const named = ["Prix d'achat fournisseur : 648 321 FCFA", "Coût d'achat interne : 648 321 FCFA", "Achat armateur : 648 321 FCFA", "Achat armateur\n648 321 FCFA", "Notre achat transporteur : 648 321 FCFA", "Armateur : 648 321 FCFA", "Payé à l'armateur : 648 321 FCFA", "Coût net compagnie maritime 648 321 XOF", "Coût fret : 648 321 FCFA", "Interne - achat\n648 321 FCFA", "Supplier purchase price: XOF 648 321", "Carrier buy rate XOF 648 321", "Vendor cost\nXOF 648 321"];
  for (const asked of ["> Quel prix ?", "> Quel est votre budget ?", "> Merci de nous indiquer la valeur", "> Quelle est la valeur de la marchandise ?", "> Value of the goods?", "> Bonjour"]) {
    const body = named.flatMap((line) => [`${asked}\n${line}\n> Merci`, `${asked}\n${line}`]);
    await both(body.map((text, i) => mail(String(i + 1), CLIENT, ["cotation@sodatra.sn"], `${LEAD}\n\n${text}`)), KNOWN, (content, where) => { clean(content, `${asked}, ${where}`, ["648 321", "prix d'achat", "coût", "notre achat", "- achat", "armateur", "interne", "vendor", "supplier", "carrier"]); keeps(content, where, LEGIT); });
  }
  for (const [body, kept] of [["> Quelle est la valeur de la marchandise ?\nFacture fournisseur : 12 500 000 FCFA\n> Merci", "Facture fournisseur : 12 500 000 FCFA"], ["> Value of the goods?\nPurchase price USD 9000\n> Thanks", "Purchase price USD 9000"], ["> Quel prix ?\nBudget de 900 000 FCFA, transporteur au choix\n> Merci", "Budget de 900 000 FCFA, transporteur au choix"],
    ["> Pouvez-vous confirmer ?\nLe fournisseur livre le 12 janvier\n> Merci", "Le fournisseur livre le 12 janvier"], ["> Pouvez-vous confirmer ?\nAwa, service achats\n> Merci", "Awa, service achats"]])
    await both([mail("1", CLIENT, ["cotation@sodatra.sn"], `${LEAD}\n\n${body}`)], KNOWN, (content, where) => keeps(content, `${body}, ${where}`, [...LEGIT, kept]));
});
// ───── Dernier blocage : un montant et son indice interne vont ensemble, avec ou sans devise, avant ou après, sur une ou deux lignes
const SECRET = ["648 321", "648321", "648.321", "648,321"];
/** Chaque réponse part dans son propre message ; les deux modèles simulés ne doivent lire aucun de ses montants. */
const hidden = async (asked: string, answers: string[], head = "") => {
  const bodies = answers.flatMap((answer) => [`${head}${asked}\n${answer}\n> Merci`, `${head}${asked}\n${answer}`]), one = (text: string, i: number) => mail(String(i + 1), CLIENT, ["cotation@sodatra.sn"], `${LEAD}\n\n${text}`);
  await both(bodies.map(one), KNOWN, (content, where) => { clean(content, `${asked}, ${where}`, SECRET); keeps(content, where, LEGIT); });
};
for (const [name, answer] of [["A — payé à l'armateur, sans devise", "Payé à l'armateur : 648 321"], ["B — interne, sans devise", "Interne : 648 321"], ["C — qualification après un prix de fret", "Prix fret : 648 321 FCFA\n(coût interne armateur)"], ["D — montant puis qualification", "648 321 FCFA\n(prix d'achat armateur)"]])
  Deno.test(`B3 dernier blocage — cas ${name}`, async () => { await hidden("> Quel prix ?", [answer]); });
Deno.test("B3 dernier blocage — toutes les écritures du montant et de l'indice, sous une question de prix, de budget ou de valeur", async () => {
  const amounts = ["648 321 FCFA", "648 321", "648321", "648.321", "XOF 648,321"], cues = ["Payé à l'armateur", "Interne", "Coût interne", "Prix d'achat armateur", "Commission partenaire", "Marge interne", "Paid to carrier", "Internal cost", "Supplier buying rate"];
  const answers = cues.flatMap((cue) => amounts.flatMap((amount) => [`${cue} : ${amount}`, `${cue}\n${amount}`, `${cue} :\n${amount}`, `${amount} (${cue})`, `${amount}\n(${cue})`, `${amount}\n${cue}`, `Prix fret : ${amount}\n\n(${cue})`, `${amount}\nDakar - Abidjan\n(${cue})`]));
  for (const asked of ["> Quel prix ?", "> Quel est votre budget ?", "> Quelle est la valeur de la marchandise ?", "> How much?"]) await hidden(asked, answers);
  await hidden("> Quel prix ?", ["Notre coût : 648 321", "Cost to us: 648 321", "648 321 FCFA\n700 500 FCFA\n(coûts internes)", "Interne :\n- 700 500\n- 648 321", "Fret 20 DRY : 648 321\nFret 40 HC : 700 500\n(prix armateur)"]);
  await hidden("> Quel prix ?", answers.slice(0, 40), "Le mar. 1 déc. 2026 à 10:00, Cotation <cotation@sodatra.sn> a écrit :\n");
});
Deno.test("B3 dernier blocage — témoins : les réponses légitimes du client restent lues par les deux modèles", async () => {
  for (const [body, kept] of [["> Quel est votre budget ?\nBudget : 900 000 FCFA\n> Merci", ["Budget : 900 000 FCFA"]], ["> Quel est votre budget ?\n900 000\n> Merci", ["900 000"]], ["> Quelle est la valeur de la marchandise ?\n12 500 000 FCFA\n> Merci", ["12 500 000 FCFA"]], ["> Quelle est la valeur de la marchandise ?\n12 500 000 FCFA\n(facture fournisseur)", ["12 500 000 FCFA", "(facture fournisseur)"]],
    ["> Quelle est la valeur de la marchandise ?\n12 500 000 FCFA\n(prix d'achat)", ["12 500 000 FCFA", "(prix d'achat)"]], ["> Quelle est la valeur ?\nFacture fournisseur : 12 500 000", ["Facture fournisseur : 12 500 000"]], ["> Quel prix ?\nPrix cible du fret : 900 000 FCFA\n> Merci", ["Prix cible du fret : 900 000 FCFA"]], ["> Quel prix ?\nPrix fret : 900 000 FCFA\n> Merci", ["Prix fret : 900 000 FCFA"]],
    ["> Quel est le poids ?\n24 tonnes\n> Quel est votre budget ?\n900 000 FCFA\n> Quelle est la destination ?\nAbidjan", ["24 tonnes", "900 000 FCFA", "Abidjan"]], ["> Pouvez-vous confirmer ?\nAwa, service achats\nTél. +221 33 800 12 34\n> Merci", ["Awa, service achats", "+221 33 800 12 34"]], ["> Quel est votre budget ?\n900 000 FCFA\nService achats : 33 800 12 34", ["900 000 FCFA", "33 800 12 34"]],
    ["> Quel est le poids ?\nLe fournisseur charge 24 000 kg en 2 500 cartons", ["24 000 kg", "2 500 cartons"]], ["> Quel est votre budget ?\n900 000 FCFA\nLe fournisseur livre le 12 janvier", ["900 000 FCFA", "12 janvier"]], ["> Quel prix ?\nBudget 900 000 FCFA\nTransporteur au choix", ["Budget 900 000 FCFA", "Transporteur au choix"]],
    ["> Quel est votre budget ?\n900 000 FCFA\nle fournisseur livre le 12 janvier", ["900 000 FCFA", "12 janvier"]], ["> Quel est votre budget ?\n900 000 FCFA\nDirection des achats", ["900 000 FCFA", "Direction des achats"]], ["> Quel est votre budget ?\n900 000 FCFA\nTransport interne à notre charge", ["900 000 FCFA", "notre charge"]], ["> Quel est votre budget ?\n900 000 FCFA\n\nAchats - Société Exemple", ["900 000 FCFA", "Achats - Société Exemple"]]] as Array<[string, string[]]>)
    await both([mail("1", CLIENT, ["cotation@sodatra.sn"], `${LEAD}\n\n${body}`)], KNOWN, (content, where) => keeps(content, `${body}, ${where}`, [...LEGIT, ...kept]));
});
Deno.test("B3 dernier blocage — montant légitime voisin d'une information interne : le premier est lu, le second masqué et signalé", async () => {
  for (const [body, kept] of [["Budget : 900 000 FCFA\nCoût armateur : 648 321", "Budget : 900 000 FCFA"], ["Coût armateur : 648 321\nBudget : 900 000 FCFA", "Budget : 900 000 FCFA"], ["Budget : 900 000 FCFA\nCoût armateur\n648 321 FCFA", "Budget : 900 000 FCFA"], ["Interne : 648 321\nPrix cible : 900 000 FCFA", "Prix cible : 900 000 FCFA"],
    ["648 321 FCFA\n(prix d'achat armateur)\nPrix cible : 900 000 FCFA", "Prix cible : 900 000 FCFA"], ["Payé à l'armateur\n648 321\nValeur de la marchandise : 12 500 000 FCFA", "12 500 000 FCFA"], ["Coût interne : 648 321\n24 tonnes", "24 tonnes"], ["Prix cible : 900 000 FCFA\n648 321 FCFA\n(coût interne)", "Prix cible : 900 000 FCFA"], ["900 000 FCFA\nCoût armateur : 648 321", "900 000 FCFA"]]) {
    const reply = await both([mail("1", CLIENT, ["cotation@sodatra.sn"], `${LEAD}\n\n> Quel prix ?\n${body}\n> Merci`)], KNOWN, (content, where) => { clean(content, `${body}, ${where}`, SECRET); keeps(content, `${body}, ${where}`, [...LEGIT, kept]); });
    assert(JSON.parse(reply).context_limits.length > 0, body);
  }
});
// ───── Mention interne écrite après le montant : la ponctuation et le verbe employé ne décident plus
Deno.test("B3 mention après le montant — avec ou sans parenthèses, quel que soit le verbe : le coût est masqué, le budget du client reste lu", async () => {
  const notes = ["(Interne uniquement)", "Interne uniquement", "À payer à l’armateur", "À régler à l’armateur"];
  const same = ["Uniquement en interne", "Strictement interne", "Note interne", "Réservé à l'interne", "Chiffre interne, merci", "Internal only", "For internal use", "Ne pas communiquer au client", "Do not share with the client", "À verser au transporteur", "Règlement armateur", "Montant à régler à l'armateur avant le départ", "Solde dû à la compagnie", "Facturé par l'armateur", "To be settled with the carrier"];
  for (const note of [...notes, ...same]) {
    const reply = await both([mail("1", CLIENT, ["cotation@sodatra.sn"], `${LEAD}\n\n> Quel prix ?\nBudget : 900 000 FCFA\nPrix fret : 648 321 FCFA\n${note}\n> Merci`)], KNOWN, (content, where) => { clean(content, `${note}, ${where}`, SECRET); keeps(content, `${note}, ${where}`, [...LEGIT, "Budget : 900 000 FCFA"]); });
    assert(JSON.parse(reply).context_limits.length > 0, note);
  }
  await hidden("> Quel prix ?", [...notes, ...same].flatMap((note) => [`648 321 ${note}`, `648 321\n${note}`, `${note}\n648 321`, `Prix fret : 648 321 FCFA\n\n${note}`]));
});
Deno.test("B3 mention après le montant — témoins : une ligne qui parle d'autre chose ne fait pas perdre la réponse du client", async () => {
  for (const [body, kept] of [["> Quel prix ?\n900 000 FCFA\nTransport interne à notre charge", "900 000 FCFA"], ["> Quel prix ?\n900 000 FCFA\nNotre service interne vous rappelle", "900 000 FCFA"], ["> Quel prix ?\n900 000 FCFA\nTransporteur au choix", "900 000 FCFA"], ["> Quel prix ?\n900 000 FCFA\nArmateur : Maersk de préférence", "900 000 FCFA"], ["> Quel prix ?\n900 000 FCFA\nMerci de contacter le transporteur", "900 000 FCFA"],
    ["> Quel est votre budget ?\nBudget : 900 000 FCFA\nTransport local payé par le fournisseur", "Budget : 900 000 FCFA"], ["> Quel est votre budget ?\n900 000 FCFA\nConfidentiel", "900 000 FCFA"], ["> Quelle est la valeur de la marchandise ?\n12 500 000 FCFA\nFacturé par le fournisseur", "12 500 000 FCFA"], ["> Quel prix ?\nPrix cible : 900 000 FCFA\nDépart vers le transporteur le 12 janvier", "Prix cible : 900 000 FCFA"]])
    await both([mail("1", CLIENT, ["cotation@sodatra.sn"], `${LEAD}\n\n${body}`)], KNOWN, (content, where) => keeps(content, `${body}, ${where}`, [...LEGIT, kept]));
});
