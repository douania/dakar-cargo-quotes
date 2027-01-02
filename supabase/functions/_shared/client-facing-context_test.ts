import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { clientFacingView, type Disclosure, type FacingEmail } from "./client-facing-context.ts";

const CLIENT = "Acheteur <achats@client-fictif.invalid>", STAFF = "cotation@sodatra.sn", PARTNER = "offres@ligne-fictive.invalid";
const disclosure = (extra: Partial<Disclosure> = {}): Disclosure => ({ partners: [{ name: "Ligne Fictive Shipping", email: PARTNER }], partnerEmailIds: new Set(), purchaseAmounts: [777123, 1200], clientEmails: [], supplierContacts: new Set(), ...extra });
const mail = (id: string, from: string, body: string, to: string[] = [STAFF], extra: Partial<FacingEmail> = {}): FacingEmail => ({ id, subject: "Export", body_text: body, from_address: from, to_addresses: to, cc_addresses: [], sent_at: null, received_at: null, ...extra });
const shown = (emails: FacingEmail[], extra: Partial<Disclosure> = {}) => clientFacingView(emails, disclosure(extra)).messages.map((m) => m.content).join("\n");
const absent = (content: string, ...secrets: string[]) => secrets.forEach((s) => assert(!content.includes(s), `${s} dans ${content}`));
const present = (content: string, ...kept: string[]) => kept.forEach((s) => assert(content.includes(s), `${s} absent de ${content}`));

Deno.test("texte du client : trajet, quantités, budget, compagnie souhaitée et message long restent entiers", () => {
  const body = `Bonjour,\nDe : Dakar\nÀ : Abidjan\nDate : 12 janvier\n1200 cartons, 25 000 kg.\nBudget : 900 000 FCFA.\nNous préférons Ligne Fictive.\n${"Détail de colisage. ".repeat(400)}FIN DU MESSAGE`;
  const view = clientFacingView([mail("1", CLIENT, body)], disclosure()); assertEquals([view.messages[0].content, view.limits], [body, []]);
});
Deno.test("texte du client qui contient l'achat ou le contact du partenaire : seuls ces éléments sont masqués", () => {
  const content = shown([mail("1", CLIENT, "2 conteneurs. Ligne Fictive (offres@ligne-fictive.invalid) annonce 777 123 FCFA et USD 1,200.00.")]); absent(content, "777", "1,200", "Fictive", "ligne-fictive"); present(content, "2 conteneurs");
});
Deno.test("collègue du client, même domaine : gardé ; autre expéditeur externe : exclu et signalé", () => {
  const view = clientFacingView([mail("1", CLIENT, "Demande."), mail("2", "logistique@client-fictif.invalid", "Poids : 12 t."), mail("3", "x@inconnu.invalid", "TEXTE-INCONNU")], disclosure());
  assertEquals(view.messages.map((m) => m.id), ["1", "2"]); assert(view.limits.some((l) => /provenance/.test(l)));
});
Deno.test("messagerie publique : deux adresses du même hébergeur ne sont pas la même partie", () => {
  const partners = [{ name: "Ligne Fictive", email: "ligne@gmail.com" }], content = shown([mail("1", "acheteur@gmail.com", "Demande client."), mail("2", "ligne@gmail.com", "SECRET")], { partners }); present(content, "Demande client."); absent(content, "SECRET");
});
Deno.test("client confirmé dans le dossier : le premier expéditeur, inconnu, n'est pas pris pour lui", () => {
  const content = shown([mail("1", "x@inconnu.invalid", "TEXTE-INCONNU"), mail("2", CLIENT, "Demande.")], { clientEmails: ["achats@client-fictif.invalid"] }); assertEquals(content, "Demande.");
});
Deno.test("offre d'un fournisseur non encore enregistré : jamais prise pour une demande du client", () => {
  const content = shown([mail("1", "x@autre-ligne.invalid", "Our ocean freight is USD 4321 per container."), mail("2", CLIENT, "Demande.")]); assertEquals(content, "Demande.");
  assertEquals(shown([mail("1", "x@autre-ligne.invalid", "Bonjour, voici les conditions."), mail("2", CLIENT, "Demande.")], { supplierContacts: new Set(["x@autre-ligne.invalid"]) }), "Demande.");
});
Deno.test("message envoyé à la fois au client et au partenaire : gardé, identités et achats masqués ; envoyé au seul partenaire : exclu", () => {
  const content = shown([mail("1", CLIENT, "Demande."), mail("2", STAFF, "Bonjour, Ligne Fictive Shipping confirme 777.123 FCFA.", ["achats@client-fictif.invalid", PARTNER]), mail("3", STAFF, "NEGOCIATION", [PARTNER]), mail("4", STAFF, "SANS-DESTINATAIRE", [])]);
  present(content, "confirme"); absent(content, "Fictive", "777", "NEGOCIATION", "SANS-DESTINATAIRE");
});
Deno.test("citations imbriquées : la demande du client citée par le partenaire dans un message client reste, le partenaire part", () => {
  const nested = `Voici notre retour.\n\nLe 3 déc. 2026, Cotation <${STAFF}> a écrit :\n> Merci.\n>\n> Le 2 déc. 2026, Ligne <${PARTNER}> a écrit :\n>> SECRET 777123\n>>\n>> Le 1 déc. 2026, Acheteur <achats@client-fictif.invalid> a écrit :\n>>> 2 conteneurs pour Abidjan\n> SUITE-NOTRE-TEXTE`;
  const content = shown([mail("1", CLIENT, "Demande."), mail("0", STAFF, "Merci.\nSUITE-NOTRE-TEXTE", ["achats@client-fictif.invalid"]), mail("2", CLIENT, nested)]); present(content, "Voici notre retour.", "Merci.", "2 conteneurs pour Abidjan", "SUITE-NOTRE-TEXTE"); absent(content, "SECRET", "777123");
});
Deno.test("en-têtes repliés, en gras, autres langues ou séparés par une ligne vide : le bloc cité reste reconnu", () => {
  for (const header of [`*From:* Jean <${PARTNER}>\n*Sent:* Monday\n*Subject:* Offre`, `From: Jean\n  <${PARTNER}>\nSent: Monday\nSubject: Offre`, `Von: Jean <${PARTNER}>\nGesendet: Montag\nBetreff: Offre`, `De : Jean [mailto:${PARTNER}]\n\nEnvoyé : lundi\n\nObjet : Offre`,
    `2026-12-02 10:00 GMT Jean <${PARTNER}>:`, `Am 02.12.2026 schrieb Jean <${PARTNER}>:\n`.replace(`Jean <${PARTNER}>`, `Jean <${PARTNER}>`), `Début du message transféré :\n\nDe: Jean <${PARTNER}>\nObjet: Offre`]) {
    const content = shown([mail("1", CLIENT, "Demande."), mail("2", CLIENT, `Texte du client.\n\n${header}\n\nCONDITIONS-SECRETES`)]); present(content, "Texte du client."); absent(content, "CONDITIONS-SECRETES", "Jean", "ligne-fictive");
  }
});
Deno.test("message en plusieurs parties et contenu illisible : décodé ou exclu, jamais transmis brut", () => {
  const mime = `Content-Type: multipart/alternative; boundary="b1"\n\n--b1\nContent-Type: text/plain; charset=utf-8\nContent-Transfer-Encoding: base64\n\n${btoa(`Texte client.\n\nFrom: Jean <${PARTNER}>\nSent: Monday\nSubject: Offre\n\nSECRET`)}\n--b1--`;
  const content = shown([mail("1", CLIENT, mime)]); present(content, "Texte client."); absent(content, "SECRET", "U0VDUkVU");
  const broken = btoa(String.fromCharCode(...Array.from({ length: 90 }, (_, i) => i % 9))), view = clientFacingView([mail("1", CLIENT, broken)], disclosure()); assertEquals(view.messages, []); assert(view.limits.some((l) => /illisible/.test(l)));
  assertEquals(shown([mail("1", CLIENT, "Merci"), mail("2", CLIENT, "confirmation")]), "Merci\nconfirmation");
});
Deno.test("faits : valeur du partenaire, de son message ou de sa citation masquée ; valeur aussi écrite par le client transmise", () => {
  const view = clientFacingView([mail("1", CLIENT, `Poids 12 t.\n\nDe : Jean <${PARTNER}>\nObjet : Offre\n\nPoids 12 t. Transit 18 jours.`), mail("2", PARTNER, "x")], disclosure());
  const fact = (fact_key: string, value_text: string, extra = {}) => view.disclosable({ fact_key, value_text, source_type: "email", ...extra });
  assertEquals([fact("cargo.weight", "12 t", { source_email_id: "1" }), fact("timing.transit", "18 jours", { source_email_id: "1" }), fact("cargo.x", "x", { source_email_id: "2" }), fact("cargo.value", "5"), fact("pricing.margin", "5"), fact("cargo.x", "x", { source_type: "partner_response" })], [true, false, false, true, false, false]);
  assertEquals(view.disclosable({ fact_key: "cargo.x", value_text: "x" }, "2"), false); absent(view.redact("Retenir Ligne Fictive à FCFA 777 123, tél. offres@ligne-fictive.invalid"), "Fictive", "777", "@");
});
Deno.test("contre-revue V4 : citation reconnue quelle que soit la mise en page de ses en-têtes ; ce qui précède reste au client", () => {
  const M = "Moussa <m@sodatra.sn>", X = "SECRET marge 15 %", leaks: string[] = [];
  for (const head of [`De: ${M}; Envoyé: 01/12/2026; À: x@sodatra.sn; Objet: fret; `, `DE : ${M} ENVOYÉ : MARDI 1 DÉCEMBRE À : OPS OBJET : COÛTS `, `from: ${M} to: ops@sodatra.sn `, "De : Moussa À : Fatou ", "De : Moussa\nÀ : Fatou\n\n", "De : Moussa Date : mardi 1 décembre 2026 À : Fatou ", "From: Moussa Diop Date: 12/1/2026 To: Fatou ", "Envoyé : mardi 1 décembre 2026 À : ops@sodatra.sn Objet : coûts\n\n",
    `Envoyé par : ${M}\n`, `Expéditeur : ${M} Destinataire : ops@sodatra.sn Sujet : coûts `, `Message de ${M} :\n`, `${M}, 1 déc. 2026 à 10:00 :\n`, "Le 1 déc. 2026 à 10:00, m@sodatra.sn a écrit :", "Le mar. 1 déc. 2026, Moussa\na écrit : ", "De : Moussa\n\n\nEnvoyé : mardi\n\n\nÀ : Fatou\n\n\n", `De - ${M} Envoyé - mardi Objet - x\n`, `De ${M} Envoyé mardi À ops Objet x\n`, `Fw: De:${M}Envoyé:mardiÀ:opsObjet:x\n`,
    `De\t${M}\nEnvoyé\tmardi\nÀ\tops\nObjet\tcoûts\n\n`, `| From | ${M} |\n| Date | 1 Dec 2026 |\n| Subject | costs |\n\n`, `*De :* ${M} *Envoyé :* mardi *Objet :* coûts\n`, "[01/12/2026, 10:00] Moussa : ", `01/12/2026 10:00 ${M} : `,
    `De : ${M} `, "De : m@sodatra.sn ", `Date : mardi 1 décembre 2026 10:00 De : Moussa À : Fatou Objet : x\n`, `On Tue, 1 Dec 2026, 10:00 Moussa, <m@sodatra.sn> wrote: > `, `-----Message d'origine-----\nDe : ${M} Envoyé : mardi À : ${CLIENT}; ops@sodatra.sn Objet : x\n\nOK\n\nDe : Fatou Envoyé : lundi À : Moussa Objet : y `]) {
    const view = clientFacingView([mail("1", CLIENT, `24 palettes de mangues.\n\n${head}${X}`)], disclosure({ clientEmails: ["achats@client-fictif.invalid"] })), content = view.messages.map((m) => m.content).join("\n");
    if (content.includes("SECRET") || !content.includes("24 palettes de mangues.") || view.limits.length === 0 || /marge|moussa|@/i.test(view.limits.join())) leaks.push(`${head} → ${content}`);
  }
  assertEquals(leaks, []);
});
Deno.test("contre-revue V4 : texte du client qui ressemble à un en-tête, rendu à l'identique", () => {
  for (const body of ["De Dakar\nA Abidjan\nDate mi-janvier", "Demande de cotation\nDate souhaitée 12 janvier\nTotal 24 palettes", "12/01/2027 10:00 Dakar : chargement", "[2x40'] Mangues : 24 palettes", "Devis pour Awa <awa@client-fictif.invalid>\nMerci\nObjet assurance",
    "De : Dakar\n\nÀ : Abidjan\n\n24 palettes", "De : Dakar À : Abidjan Date : 12 janvier 2027. 24 palettes", "Objet : cotation\nDe : Dakar\nÀ : Abidjan\n24 palettes", "De : usine Thiès (resp@usine.invalid) 24 palettes", "Le coût de : 300 Objet : 24 palettes", "Mode : maritime Envoyé : mardi 24 palettes", "Mode : maritime Date : lundi 12 janvier, 24 palettes", "Conteneur A : 20DV, conteneur B : 40HC", "Incoterm : FOB. Destination : Abidjan. Date : 15/01 08:00.",
    "Pièces jointes : facture\nDate : 12/01/2027\nDestinataire : Port d'Abidjan", "Le 12 janvier, le transitaire a écrit : ok.", "Notify party: John <john@buyer.invalid> To: order of bank.", "Merci de répondre à Jean <jean@client-fictif.invalid> : 24 palettes", "De Dakar à Abidjan, 24 palettes"]) {
    const view = clientFacingView([mail("1", CLIENT, body)], disclosure({ clientEmails: ["achats@client-fictif.invalid"] })); assertEquals([view.messages[0]?.content, view.limits], [body, []]);
  }
});
Deno.test("contre-revue V5 : texte du client qui cite, rapporte ou répond entre les lignes, rendu à l'identique", () => {
  for (const body of ["Notre transitaire a écrit : chargement le 12", "J'ai écrit : 24 palettes", "As we wrote: 24 pallets, value EUR 9000", "Confirmation par écrit : oui", "On a écrit : Fragile sur les cartons", "Contact : jean@client-fictif.invalid : chargement", "jean@client-fictif.invalid : responsable", "Mon chef a dit : urgent", "Budget : 900 000 FCFA"]) {
    const view = clientFacingView([mail("1", CLIENT, `24 palettes.\n${body}\nMerci`)], disclosure({ clientEmails: ["achats@client-fictif.invalid"] })); assertEquals([view.messages[0]?.content, view.limits], [`24 palettes.\n${body}\nMerci`, []]);
  }
});
