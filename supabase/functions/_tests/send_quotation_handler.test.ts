/**
 * `send-quotation` et `send-external-quote-request` réels : le premier constate un envoi fait à la
 * main, le second prépare un brouillon pour un partenaire. Aucun n'expédie quoi que ce soit.
 */
import { assert, assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { type Call, loadHandler, post, type Row, USER_ID, withEdgeFixture } from "./edge-handler-fixture.ts";

const handler = await loadHandler(() => import("../send-quotation/index.ts"));
const CASE = "22222222-2222-4222-8222-222222222222", VERSION = "33333333-3333-4333-8333-333333333333";
const DRAFT = "44444444-4444-4444-8444-444444444444", OTHER = "55555555-5555-4555-8555-555555555555";
const REQUEST = { case_id: CASE, version_id: VERSION, draft_id: DRAFT };

const tables = (): Record<string, Row[]> => ({
  quote_cases: [{ id: CASE, status: "QUOTED_VERSIONED" }],
  quotation_versions: [{ id: VERSION, case_id: CASE, is_selected: true, source_kind: "canonical" }],
  email_drafts: [{ id: DRAFT, sent_at: null, status: "draft", quotation_version_id: VERSION, to_addresses: ["client@example.invalid"], subject: "Offre", body_text: "Texte", body_html: null }],
  quotation_documents: [{ id: "pdf", file_path: "v1.pdf", quotation_version_id: VERSION, document_type: "pdf" }],
  case_timeline_events: [], runtime_events: [],
});

/** La fixture consigne toute tentative externe et échoue, même si le handler intercepte l'erreur.
 * Aucune autre Edge Function ne doit non plus être sollicitée. */
const assertNothingDelegated = (calls: Call[]) =>
  assertEquals(calls.map((call) => call.path).filter((path) => !/^\/(auth|rest)\/v1\//.test(path)), []);

async function send(change: (tables: Record<string, Row[]>) => void = () => {}, body: Row = REQUEST, times = 1) {
  const initial = tables(); change(initial);
  return await withEdgeFixture({ tables: initial }, async ({ tables, calls, writes }) => {
    let response!: Response, json: Row = {};
    for (let i = 0; i < times; i++) { response = await handler(post(body)); json = await response.json(); }
    assertNothingDelegated(calls);
    return { status: response.status, data: json.data as Row, tables, changes: writes().filter((call) => call.method === "PATCH").map((call) => call.path) };
  });
}

Deno.test("envoi : le marquage nominal est manuel, tracé, et rien n'est expédié", async () => {
  const { status, data, tables, changes } = await send();
  assertEquals(status, 200);
  assertEquals([data.email_dispatched, data.delivery_mode, data.status_after], [false, "manual_confirmed", "SENT"]);
  assertEquals(changes, ["/rest/v1/email_drafts", "/rest/v1/quote_cases"]);
  assertEquals([tables.email_drafts[0].status, tables.quote_cases[0].status], ["sent", "SENT"]);
  const event = tables.case_timeline_events[0];
  assertEquals([event.actor_type, event.actor_user_id, (event.event_data as Row).transport], ["user", USER_ID, "external_to_app"]);
});

Deno.test("envoi : rejouer la requête ne modifie rien une seconde fois", async () => {
  const { data, tables, changes } = await send(() => {}, REQUEST, 2);
  assertEquals(data.idempotent, true);
  assertEquals(changes.length, 2);
  assertEquals(tables.case_timeline_events.length, 1);
});

const REFUSED: Array<[string, (tables: Record<string, Row[]>) => void, Row?]> = [
  ["sans PDF généré", (t) => { t.quotation_documents = []; }],
  ["avec le PDF d'une autre version", (t) => { t.quotation_documents[0].quotation_version_id = OTHER; }],
  ["sans destinataire", (t) => { t.email_drafts[0].to_addresses = []; }],
  ["sans objet", (t) => { t.email_drafts[0].subject = " "; }],
  ["sans contenu", (t) => { t.email_drafts[0].body_text = ""; }],
  ["avec le brouillon d'une autre version", (t) => { t.email_drafts[0].quotation_version_id = OTHER; }],
  ["avec un brouillon sans version", (t) => { t.email_drafts[0].quotation_version_id = null; }],
  ["pour une version non sélectionnée", (t) => { t.quotation_versions[0].is_selected = false; }],
  ["pour une version d'un autre dossier", (t) => { t.quotation_versions[0].case_id = OTHER; }],
  ["pour une version de scénario", (t) => { t.quotation_versions[0].source_kind = "scenario"; }],
  ["pour un dossier non chiffré", (t) => { t.quote_cases[0].status = "NEED_INFO"; }],
  ["pour un dossier invisible", (t) => { t.quote_cases = []; }],
  ["avec un identifiant invalide", () => {}, { ...REQUEST, version_id: "v1" }],
];
for (const [name, change, body] of REFUSED) {
  Deno.test(`envoi refusé ${name}, sans aucune modification`, async () => {
    const result = await send(change, body);
    assert([400, 409].includes(result.status), `statut ${result.status}`);
    assertEquals(result.changes, []);
    assertEquals(result.tables.case_timeline_events, []);
  });
}

const partnerRequest = await loadHandler(() => import("../send-external-quote-request/index.ts"));
async function askPartner(change: Row = {}, times = 1) {
  return await withEdgeFixture({ tables: {
    external_quote_requests: [{ id: "request", case_id: CASE, status: "draft", purpose: "freight_rate", purpose_detail: "Merci de coter.", partner_name: "Partenaire", partner_email: "partner@example.invalid", ...change }],
    quote_cases: [{ id: CASE, reference: "SYNTHETIC", status: "NEED_INFO" }], quote_facts: [], email_drafts: [], case_timeline_events: [],
  } }, async ({ tables, calls }) => {
    let response!: Response, json: Row = {};
    for (let i = 0; i < times; i++) { response = await partnerRequest(post({ case_id: CASE, request_id: "request" })); json = await response.json(); }
    assertNothingDelegated(calls);
    return { status: response.status, json, tables };
  });
}

Deno.test("demande partenaire : seul un brouillon est préparé, une seule fois, sans expédition", async () => {
  const { status, json, tables } = await askPartner({}, 2);
  assertEquals([status, json.idempotent], [200, true]);
  assertEquals(tables.email_drafts.map((draft) => [draft.status, draft.sent_at, draft.created_by]), [["draft", undefined, USER_ID]]);
  assertEquals(tables.external_quote_requests[0].email_sent_at, undefined);
});

Deno.test("demande partenaire sans adresse : refusée, aucun brouillon", async () => {
  const { status, tables } = await askPartner({ partner_email: " " });
  assertEquals([status, tables.email_drafts, tables.external_quote_requests[0].status], [400, [], "draft"]);
});

// Preuve de sensibilité permanente : la fixture voit une tentative dont l'erreur est interceptée.
for (const [name, attempt] of [
  ["requête externe", () => fetch("https://mail.example.invalid/send", { method: "POST" })],
  ["connexion directe", () => Deno.connect({ hostname: "mail.example.invalid", port: 25 })],
  ["connexion chiffrée", () => Deno.connectTls({ hostname: "mail.example.invalid", port: 465 })],
  ["WebSocket", async () => { await Promise.resolve(); new WebSocket("wss://mail.example.invalid"); }],
] as Array<[string, () => Promise<unknown>]>) {
  Deno.test(`détecteur : ${name} interceptée par l'appelant, tout de même signalée`, async () => {
    for (const awaited of [true, false]) {
      await assertRejects(() => withEdgeFixture({}, async () => {
        const swallowed = (async () => { try { await attempt(); } catch { /* interceptée */ } })();
        if (awaited) await swallowed;
      }), Error, "mail.example.invalid");
    }
  });
}
