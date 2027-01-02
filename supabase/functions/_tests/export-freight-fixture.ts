// Dossier fictif de fret export partagé par les tests « achat / vente » et « contre-revue V2 » : données, moment
// précis d'une modification concurrente, et préparation commerciale. Les fonctions SQL sont simulées en mémoire :
// ni verrou, ni transaction, ni droit d'accès n'est prouvé ici.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { fact, type Row, type State } from './pricing-recipe-fixture.ts';
import { handleCommercialPreparation } from '../manage-commercial-preparation/index.ts';
import { buildDeterministicBody, buildLotSummaries, requiresDeterministicQuotationBody } from '../create-quotation-email-draft/index.ts';
import { projectClientQuote } from '../_shared/client-quote-projection.ts';

export const CASE = 'fixture-case';
export const catalogue = (service_code: string, base_price: number): Row => ({ id: service_code, service_code, service_name: `SYNTHETIC ${service_code}`, active: true,
  pricing_mode: 'FIXED', unit_type: 'forfait', base_price, min_price: 0, currency: 'XOF', mode_scope: 'SEA', description: 'SYNTHETIC TEST TARIFF' });
export const request = (id: string, extra: Row = {}): Row => ({ id, case_id: CASE, purpose: 'freight_rate', purpose_detail: 'Fret maritime', status: 'facts_validated', is_selected: true,
  related_lot_index: null, partner_name: 'FOURNISSEUR-SECRET', partner_email: 'contact-secret@partenaire.invalid', ...extra });
export const offer = (request_id: string, amount: number | null, currency: string | null, source_excerpt: string | null, extra: Row = {}): Row => ({ id: `offre-${request_id}`, case_id: CASE, request_id,
  fact_key: 'cargo.freight_cost', validation_status: 'validated', validated_at: '2026-12-20T10:00:00Z', proposed_value_number: amount, proposed_value_text: null, currency, source_excerpt, ...extra });
export const FLAT = 'Fret maritime, forfait global : 300 000 FCFA';

/** Dossier d'Astra : achat 300 000, catalogue 50 000, autres frais 8 000. */
export function dossier(s: State) {
  Object.assign(s.tables.quote_cases[0], { status: 'ACK_READY_FOR_PRICING', request_type: 'SEA_FCL_EXPORT' });
  s.tables.quote_gaps = []; s.tables.case_timeline_events = []; s.tables.fee_lines = []; s.tables.fee_rules = [];
  s.tables.pricing_service_catalogue = [catalogue('PORT_CHARGES', 8000), catalogue('SEA_FREIGHT', 50000)];
  s.tables.service_quantity_rules = ['PORT_CHARGES', 'SEA_FREIGHT'].map(service_key => ({ id: service_key, service_key, quantity_basis: 'FLAT', default_unit: 'forfait', requires_fact_key: null, notes: null }));
  s.tables.quote_facts = [fact('service.package', 'EXPORT_SENEGAL'), fact('routing.incoterm', 'FOB'), fact('routing.final_destination', 'Dakar'), fact('cargo.weight_kg', 25000),
    fact('cargo.description', 'SYNTHETIC GOODS'), fact('cargo.containers', [{ type: '20DV', quantity: 1 }])];
  s.tables.external_quote_requests = [request('req-1')]; s.tables.external_quote_response_facts = [offer('req-1', 300000, 'XOF', FLAT)];
}
export const twoLots = (s: State) => { s.tables.quote_request_lines = [1, 2].map(i => ({ id: `lot-${i}`, case_id: CASE, line_index: i, line_label: `Lot ${i}`, request_type_hint: 'SEA_FCL_EXPORT', segment_text: `Lot ${i}`, source_excerpt: `Lot ${i}`,
  meta_json: {}, extracted_facts_json: [{ key: 'cargo.weight_kg', value: 12000, valueType: 'number' }, { key: 'cargo.containers', value: [{ type: '20DV', quantity: 1 }], valueType: 'json' }] })); };
export const price = (s: State) => { s.tables.quote_cases[0].status = 'ACK_READY_FOR_PRICING'; return s.invoke('run-pricing', { case_id: CASE, allow_provisional: false }); };
export const priced = async (s: State) => { const r = await price(s); assertEquals(r.status, 200, JSON.stringify(r.body)); return s.tables.pricing_runs.at(-1)!; };
export const freightLines = (run: Row): Row[] => run.tariff_lines.filter((l: Row) => l.category === 'SEA_FREIGHT');
export const freightOf = async (s: State) => { const run = await priced(s), lines = freightLines(run); assertEquals(lines.length, 1); return { run, line: lines[0], purchase: lines[0].source.sea_freight as Row }; };
/** Brouillon d'e-mail et projection client d'une version. Le corps est toujours déterministe : aucune IA ne le rédige. */
export const clientTexts = (snapshot: Row): string => {
  assert(requiresDeterministicQuotationBody(snapshot)); const lots = Array.isArray(snapshot.lots) ? snapshot.lots : [];
  const body = buildDeterministicBody(snapshot, 1, lots.length > 0, buildLotSummaries(lots).map(l => l.line), true, snapshot.meta?.quoteQualification ?? { level: 'provisional', reasons: [], firmTotalPolicy: 'excludes_reserved_items' });
  assert(body.length > 50); return JSON.stringify([body, projectClientQuote(snapshot)]);
};
export const toConfirm = (line: Row) => { assertEquals([line.amount, line.source.type], [null, 'TO_CONFIRM']); };
/** Textes qui peuvent être imprimés ou repris hors de l'équipe : jamais un achat, un écart ni un fournisseur. */
export const printable = (run: Row) => JSON.stringify([run.outputs_json.quoteQualification, run.tariff_sources, run.tariff_lines.map((l: Row) => [l.label, l.description, l.notes, l.explanation, l.source.note, l.source.reference])]);
/** Change une donnée au moment précis où une adresse est appelée. */
export async function during(match: string, change: () => void, run: () => Promise<void>, when: 'before' | 'after' = 'before') {
  const next = globalThis.fetch; let done = false;
  globalThis.fetch = async (input, init) => {
    const hit = !done && String(input instanceof Request ? input.url : input).includes(match);
    if (hit) done = true;
    if (hit && when === 'before') change();
    const response = await next(input, init);
    if (hit && when === 'after') change();
    return response;
  };
  try { await run(); } finally { globalThis.fetch = next; }
  assert(done, `appel attendu : ${match}`);
}
export const version = (s: State) => s.invoke('generate-quotation-version', { case_id: CASE });

// ───────────────────────────── 3. Préparation commerciale ─────────────────────────────
export const UID = '11111111-1111-4111-8111-111111111111', CID = '22222222-2222-4222-8222-222222222222', VID = '33333333-3333-4333-8333-333333333333';
export const REASON = 'JUSTIFICATION-SECRETE pour ce dossier fictif';
export type Desk = { state: Row; save: (action: Row, id?: string) => Promise<{ status: number; body: Row }>; read: () => Promise<Row>; version: () => Promise<{ status: number; body: Row }>; line: () => Row; revisions: Row[];
  /** Nouveau calcul et nouvelle version source : seule suite possible après un changement d'offre ou de contrat. */
  recalculate: () => Promise<void>;
  /** Renvoie exactement la dernière demande d'enregistrement, comme après une réponse perdue. */
  resend: () => Promise<{ status: number; body: Row }> };
/** Du calcul à la préparation commerciale. Les fonctions SQL sont simulées : verrous et transactions ne sont pas prouvés ici. */
export async function commercial(s: State, run: (desk: Desk) => Promise<void>) {
  await priced(s); assertEquals((await version(s)).status, 200);
  let source = JSON.parse(JSON.stringify(s.tables.quotation_versions[0]).replaceAll(CASE, CID)); Object.assign(source, { id: VID }); s.tables.quotation_versions = [source];
  for (const table of ['external_quote_requests', 'external_quote_response_facts', 'quote_facts']) s.tables[table].forEach(r => { r.case_id = CID; });
  s.tables.quote_cases[0].id = CID;
  const revisions: Row[] = [], current = () => revisions.filter(r => r.source_version_id === source.id), next = globalThis.fetch, json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  s.tables.quote_commercial_revisions = revisions;
  globalThis.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input), body: Row = init?.body ? JSON.parse(String(init.body)) : {};
    s.freight.read();
    if (url.includes('/auth/v1/user')) return json({ id: UID, aud: 'authenticated', role: 'authenticated', email: 'operator@example.invalid' });
    if (url.includes('/rpc/commercial_actor_guard')) return json(null);
    if (url.includes('/rpc/commercial_read')) { const head = current().at(-1); return json({ available: true, source_version_id: source.id, source_hash: 'h', context_hash: 'c', head_id: head?.id ?? null, draft: head?.draft ?? null, snapshot: source.snapshot, can_write: true, case_status: 'QUOTED_VERSIONED', freight_decision: s.freight.decision(current(), source.pricing_run_id) }); }
    // Fret export : seules les fonctions transactionnelles sont appelées ; les anciennes ne doivent plus l'être.
    const answer = (r: { data?: Row; error?: Row }) => r.error ? json(r.error, 409) : json(r.data);
    if (url.includes('/rpc/commercial_store_v2')) return answer(s.freight.store(revisions, current(), body, source.pricing_run_id));
    if (url.includes('/rpc/commercial_create_version_v2')) {
      const existing = s.tables.quotation_versions.find(v => v.commercial_revision_id === body.p_revision);
      return answer(s.freight.version(current(), body, source.pricing_run_id, existing, () => {
        if (existing) return { version_id: existing.id, version_number: existing.version_number, idempotent: true, snapshot: existing.snapshot, status_after: 'QUOTED_VERSIONED' };
        s.tables.quote_cases[0].status = 'QUOTED_VERSIONED';
        s.tables.quotation_versions.forEach(v => { v.is_selected = false; }); const row = { id: crypto.randomUUID(), case_id: CID, commercial_revision_id: body.p_revision, version_number: s.tables.quotation_versions.length + 1, snapshot: body.p_snapshot, is_selected: true };
        s.tables.quotation_versions.push(row); return { version_id: row.id, version_number: row.version_number, idempotent: false, snapshot: row.snapshot, status_after: 'QUOTED_VERSIONED' };
      }));
    }
    assert(!/\/rpc\/commercial_(store|create_version)$/.test(url), 'fonction sans protection transactionnelle');
    if (url.includes('/rpc/select_quotation_version')) return selectVersion(s, body);
    return next(input, init);
  };
  const call = async (body: Row) => { const r = await handleCommercialPreparation(new Request('http://localhost/manage-commercial-preparation', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer fixture-token' }, body: JSON.stringify(body) })); return { status: r.status, body: await r.json() as Row }; };
  let sent: Row = {};
  const desk: Desk = { state: {}, revisions,
    read: async () => { const r = await call({ action: 'read', case_id: CID }); assertEquals(r.status, 200, JSON.stringify(r.body)); return desk.state = r.body.data; },
    line: () => desk.state.draft.lines.find((l: Row) => l.original?.category === 'SEA_FREIGHT'),
    resend: async () => { const r = await call(sent); assertEquals(r.status, 200, JSON.stringify(r.body)); return r; },
    save: async (action, id = crypto.randomUUID()) => { await desk.read(); return call(sent = { action: 'save', case_id: CID, source_version_id: source.id, parent_id: desk.state.head_id, source_hash: 'h', context_hash: 'c', operation_id: id,
      operations: [{ operation_id: crypto.randomUUID(), action: { line_id: desk.line()?.id, reason: REASON, ...action } }] }); },
    version: () => s.invoke('generate-quotation-version', { case_id: CID, commercial_revision_id: revisions.at(-1)!.id }),
    recalculate: async () => {
      s.tables.quote_cases[0].status = 'ACK_READY_FOR_PRICING'; const run = await s.invoke('run-pricing', { case_id: CID, allow_provisional: false }); assertEquals(run.status, 200, JSON.stringify(run.body));
      const created = await s.invoke('generate-quotation-version', { case_id: CID }); assertEquals(created.status, 200, JSON.stringify(created.body)); source = s.tables.quotation_versions.at(-1)!; await desk.read();
    } };
  try { await desk.read(); await run(desk); } finally { globalThis.fetch = next; }
}
export const sale = (amount: number | null, sea_freight?: Row, basis = 'unknown'): Row => ({ type: 'edit', amount, basis, ...(sea_freight ? { sea_freight } : {}) });
export const refusedSave = async (d: Desk, action: Row, message: RegExp, status = 400) => {
  const r = await d.save(action); assertEquals(r.status, status, JSON.stringify(r.body)); assert(message.test(r.body.error.message), r.body.error.message); assertEquals(d.revisions, []);
};
export const lastVersion = (s: State) => s.tables.quotation_versions.at(-1)!.snapshot as Row;

/** `select_quotation_version` simulée : une seule version canonique sélectionnée, comme la fonction SQL existante. */
const selectVersion = (s: State, body: Row): Response => {
  const wanted = s.tables.quotation_versions.find(v => v.id === body.p_version_id && v.case_id === body.p_case_id);
  if (!wanted) return Response.json({ code: '22023', message: 'NOT_FOUND' }, { status: 400 });
  s.tables.quotation_versions.forEach(v => { v.is_selected = v === wanted; }); return new Response(null, { status: 204 });
};
export interface Seen { method: string; url: string; body: Row }
/** Agit sur la première requête reconnue : modification avant ou après elle, ou réponse remplacée. */
export async function onCall(match: (call: Seen) => boolean, act: { before?: () => void; after?: () => void; reply?: (done: Response) => Response; always?: boolean }, run: () => Promise<void>) {
  const next = globalThis.fetch; let count = 0;
  globalThis.fetch = async (input, init) => {
    const call = { method: init?.method ?? (input instanceof Request ? input.method : 'GET'), url: String(input instanceof Request ? input.url : input), body: typeof init?.body === 'string' ? JSON.parse(init.body) : {} };
    const hit = (count === 0 || act.always) && match(call); if (hit) { count++; act.before?.(); }
    const response = await next(input, init); if (!hit) return response;
    act.after?.(); return act.reply ? act.reply(response) : response;
  };
  try { await run(); } finally { globalThis.fetch = next; }
  assert(count > 0, 'appel attendu');
}
/** Ajoute la sélection de version à un dossier dont les versions sont créées par la voie canonique. */
export async function withSelection(s: State, run: () => Promise<void>) {
  const next = globalThis.fetch;
  globalThis.fetch = (input, init) => String(input instanceof Request ? input.url : input).includes('/rpc/select_quotation_version')
    ? Promise.resolve(selectVersion(s, JSON.parse(String(init!.body)))) : next(input, init);
  try { await run(); } finally { globalThis.fetch = next; }
}
