// Lot 2.2 bis V2 — B2 (F12) : au moment du chiffrage, un fret export présent au périmètre exige une offre partenaire validée,
// même si l'analyse n'a pas été relancée. Vrais orchestration, run-pricing et price-service-lines ; dossier et tarifs fictifs.
import { assert, assertEquals, assertStringIncludes } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { exportSeaFreightCovered } from '../_shared/partner-gap-policy.ts';
import { fact, fixture, type Row, type State } from './pricing-recipe-fixture.ts';

const flag = Deno.env.get('BUILD_CASE_PUZZLE_DISABLE_SERVE'); Deno.env.set('BUILD_CASE_PUZZLE_DISABLE_SERVE', '1');
const { ensureExportSeaFreightPartnerOrchestration: orchestrate, EXPORT_SEA_FREIGHT_PARTNER_GAP_KEY: GAP } = await import('../build-case-puzzle/index.ts');
if (flag === undefined) Deno.env.delete('BUILD_CASE_PUZZLE_DISABLE_SERVE'); else Deno.env.set('BUILD_CASE_PUZZLE_DISABLE_SERVE', flag);

const CASE = 'fixture-case', OFFER_REQUIRED = 'Export freight partner offer required';
/** Catalogue fictif d'Astra : 8 000 de frais portuaires et 50 000 de fret. */
function dossier(s: State, pkg = 'EXPORT_SENEGAL') {
  Object.assign(s.tables.quote_cases[0], { status: 'ACK_READY_FOR_PRICING', request_type: pkg === 'EXPORT_SENEGAL' ? 'SEA_FCL_EXPORT' : 'SEA_FCL_IMPORT' });
  s.tables.quote_gaps = []; s.tables.case_timeline_events = []; s.tables.fee_lines = []; s.tables.fee_rules = [];
  s.tables.pricing_service_catalogue = [['PORT_CHARGES', 8000], ['SEA_FREIGHT', 50000]].map(([service_code, base_price]) => ({ id: service_code, service_code, service_name: `SYNTHETIC ${service_code}`, active: true,
    pricing_mode: 'FIXED', unit_type: 'forfait', base_price, min_price: 0, currency: 'XOF', mode_scope: 'SEA', description: 'SYNTHETIC TEST TARIFF' }));
  s.tables.service_quantity_rules = ['PORT_CHARGES', 'SEA_FREIGHT'].map(service_key => ({ id: service_key, service_key, quantity_basis: 'FLAT', default_unit: 'forfait', requires_fact_key: null, notes: null }));
  s.tables.quote_facts = [fact('service.package', pkg), fact('routing.incoterm', 'FOB'), fact('routing.final_destination', 'Dakar'), fact('cargo.weight_kg', 25000), fact('cargo.description', 'SYNTHETIC GOODS'), fact('cargo.containers', [{ type: '20DV', quantity: 1 }])];
  s.engineResponse = { success: true, lines: [], totals: { operationnel: 0, honoraires: 0, debours: 0, border: 0, terminal: 0, dap: 0, ddp: 0 }, metadata: {}, warnings: [] };
}
const scope = (s: State, overrides: Row | null) => { s.tables.quote_facts = [...s.tables.quote_facts.filter(f => f.fact_key !== 'service.overrides'), ...(overrides ? [fact('service.overrides', overrides, 'operator')] : [])]; };
const REMOVED = { add: [], remove: ['SEA_FREIGHT'] };
const analyse = async (s: State) => {
  const client = createClient('https://fixture.invalid', 'fixture-service', { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const result = await orchestrate({ case_id: CASE, serviceClient: client }); s.tables.quote_gaps.forEach(g => g.status ??= 'open'); return result;
};
const price = (s: State, allow_provisional = false) => { s.tables.quote_cases[0].status = 'ACK_READY_FOR_PRICING'; return s.invoke('run-pricing', { case_id: CASE, allow_provisional }); };
/** Règle du 26/12/2026 : l'offre lève le refus, mais ni elle ni le catalogue ne fixe le prix du fret. Il reste visible, à confirmer, hors total. */
const freightReserved = (s: State, count = 1) => {
  const lines = s.tables.pricing_runs.at(-1)!.tariff_lines.filter((l: Row) => l.category === 'SEA_FREIGHT');
  assertEquals(lines.map((l: Row) => [l.amount, l.source.type, l.source.sea_freight.status, l.source.sea_freight.catalogue.amount]), Array(count).fill([null, 'TO_CONFIRM', 'known', 50000]));
  assertEquals(lines[0].source.sea_freight.amount, 1200);
};
const total = async (s: State) => { const r = await price(s); assertEquals(r.status, 200, JSON.stringify(r.body)); return s.tables.pricing_runs.at(-1)!.total_ht; };
/** Refus avant toute écriture : aucun calcul, aucune demande, statut du dossier inchangé. */
async function refused(s: State, error: string, provisional = false) {
  const before = structuredClone([s.tables.pricing_runs, s.tables.external_quote_requests, s.tables.quote_gaps, s.tables.case_timeline_events]);
  const r = await price(s, provisional); assertEquals([r.status, r.body.error], [400, error]); assert(!JSON.stringify(r.body).includes('50000'));
  assertEquals([s.tables.pricing_runs, s.tables.external_quote_requests, s.tables.quote_gaps, s.tables.case_timeline_events], before); assertEquals(s.tables.quote_cases[0].status, 'ACK_READY_FOR_PRICING');
  return r.body;
}
const request = (status: string, purpose = 'freight_rate', id = 'req-1'): Row => ({ id, case_id: CASE, purpose, status, is_selected: false, partner_name: 'SYNTHETIC' });
const reply = (validation_status: string, fact_key = 'cargo.freight_cost', request_id = 'req-1'): Row => ({ id: `r-${request_id}-${fact_key}`, case_id: CASE, request_id, fact_key, validation_status, proposed_value_number: 1200 });
const openGaps = (s: State) => s.tables.quote_gaps.filter(g => g.status === 'open').map(g => g.gap_key);
/** Étapes 1 à 3 d'Astra : fret retiré avant la première analyse, donc ni blocage ni demande. */
const removedFirst = async (s: State) => { dossier(s); scope(s, REMOVED); await analyse(s); assertEquals([openGaps(s), s.tables.external_quote_requests], [[], []]); assertEquals(await total(s), 8000); s.tables.pricing_runs = []; };

for (const [name, overrides] of [['ajout explicite add: ["SEA_FREIGHT"]', { add: ['SEA_FREIGHT'], remove: [] }], ['ajout qui prime sur l\'ancien retrait', { add: ['SEA_FREIGHT'], remove: ['SEA_FREIGHT'] }],
  ['remise à zéro add: [], remove: []', { add: [], remove: [] }], ['suppression de l\'ajustement', null], ['retrait d\'un autre service', { add: [], remove: ['VGM_WEIGHING'] }], ['ajustement illisible', { add: null, remove: 'SEA_FREIGHT' }]] as Array<[string, Row | null]>) {
  Deno.test(`B2 — fret réintroduit sans nouvelle analyse (${name}) : chiffrage refusé, aucun montant du catalogue`, async () => fixture(async s => {
    await removedFirst(s); scope(s, overrides);
    for (const provisional of [false, true]) { const body = await refused(s, OFFER_REQUIRED, provisional); assertEquals(body.pricing_blockers, [GAP]); assertStringIncludes(body.details, 'offre'); assertStringIncludes(body.details, 'analyse'); }
  }));
}
Deno.test('B2 — reproduction d\'Astra au complet : 8 000, puis refus sans et avec nouvelle analyse, puis 8 000 après un nouveau retrait', async () => fixture(async s => {
  await removedFirst(s); scope(s, { add: ['SEA_FREIGHT'], remove: [] }); await refused(s, OFFER_REQUIRED);
  const r = await analyse(s); assertEquals([r.gapCreated, r.requestCreated], [true, true]); assertEquals(openGaps(s), [GAP]); await refused(s, 'Blocking gaps still open');
  scope(s, REMOVED); assertEquals(await total(s), 8000);
}));
Deno.test('B2 — relances successives : aucun doublon de demande, de blocage ni de calcul', async () => fixture(async s => {
  await removedFirst(s); scope(s, { add: [], remove: [] });
  for (let i = 0; i < 3; i++) await refused(s, OFFER_REQUIRED);
  assertEquals([s.tables.external_quote_requests, openGaps(s)], [[], []]); // le chiffrage ne crée jamais la demande : c'est le rôle de l'analyse
  for (let i = 0; i < 3; i++) { await analyse(s); await refused(s, 'Blocking gaps still open'); }
  assertEquals([s.tables.external_quote_requests.length, openGaps(s)], [1, [GAP]]);
}));
Deno.test('B2 — fret maintenu hors périmètre : chiffrage des autres services inchangé, relances comprises', async () => fixture(async s => {
  await removedFirst(s); for (let i = 0; i < 3; i++) { await analyse(s); assertEquals(await total(s), 8000); }
  assertEquals(s.tables.external_quote_requests, []); assert(!JSON.stringify(s.tables.pricing_runs).includes('50000'));
}));
Deno.test('B2 — offre partenaire validée déjà disponible : la réintroduction est chiffrée, sans nouvelle demande', async () => fixture(async s => {
  dossier(s); s.tables.external_quote_requests = [request('facts_validated')]; s.tables.external_quote_response_facts = [reply('validated')];
  scope(s, REMOVED); await analyse(s); assertEquals(await total(s), 8000);
  const before = structuredClone(s.tables.external_quote_requests); scope(s, { add: ['SEA_FREIGHT'], remove: [] });
  const saved = async () => { await total(s); return JSON.stringify(s.tables.pricing_runs.at(-1)!.tariff_lines); };
  assertStringIncludes(await saved(), 'SEA_FREIGHT'); await analyse(s); assertStringIncludes(await saved(), 'SEA_FREIGHT');
  assertEquals([s.tables.external_quote_requests, openGaps(s)], [before, []]);
}));
Deno.test('B2 — offre non probante : proposée, rejetée, close sans réponse, sans montant de fret ou d\'une autre demande', async () => {
  const cases: Array<[string, Row[], Row[], string]> = [
    ['proposée', [request('response_received')], [reply('proposed')], 'Open communication loops still pending'], ['rejetée', [request('closed')], [reply('rejected')], OFFER_REQUIRED],
    ['demande close sans réponse', [request('closed')], [], OFFER_REQUIRED], ['réponse sans montant de fret', [request('closed')], [reply('validated', 'routing.transit_time_days')], OFFER_REQUIRED],
    ['devise seule', [request('closed')], [reply('validated', 'cargo.freight_currency')], OFFER_REQUIRED], ['autre demande', [request('closed'), request('closed', 'handling', 'req-2')], [reply('validated', 'cargo.freight_cost', 'req-2')], OFFER_REQUIRED],
  ];
  for (const [, requests, replies, error] of cases) await fixture(async s => { await removedFirst(s); s.tables.external_quote_requests = requests; s.tables.external_quote_response_facts = replies; scope(s, { add: [], remove: [] }); await refused(s, error); });
});
Deno.test('B2 — demande partenaire déjà ouverte : elle reste la seule, et le chiffrage reste refusé', async () => {
  for (const status of ['draft', 'sent', 'response_received', 'partially_validated']) await fixture(async s => {
    await removedFirst(s); s.tables.external_quote_requests = [request(status)]; scope(s, { add: ['SEA_FREIGHT'], remove: [] });
    await refused(s, 'Open communication loops still pending'); const r = await analyse(s); assertEquals([r.requestCreated, r.requestAlreadyExists], [false, true]); assertEquals(s.tables.external_quote_requests.length, 1); await refused(s, 'Blocking gaps still open');
  });
});
Deno.test('B2 — blocage clos à la main sans offre : le chiffrage reste refusé', async () => fixture(async s => {
  dossier(s); await analyse(s); s.tables.quote_gaps.forEach(g => g.status = 'resolved'); s.tables.external_quote_requests.forEach(r => r.status = 'closed'); await refused(s, OFFER_REQUIRED);
}));
Deno.test('B2 — dossier export à plusieurs lots : même exigence', async () => fixture(async s => {
  const lots = () => [1, 2].map(i => ({ id: `lot-${i}`, case_id: CASE, line_index: i, line_label: `Lot ${i}`, request_type_hint: 'SEA_FCL_EXPORT', segment_text: `Lot ${i}`, source_excerpt: `Lot ${i}`, meta_json: {},
    extracted_facts_json: [{ key: 'cargo.weight_kg', value: 12000, valueType: 'number' }, { key: 'cargo.containers', value: [{ type: '20DV', quantity: 1 }], valueType: 'json' }] }));
  dossier(s); scope(s, REMOVED); s.tables.quote_request_lines = lots(); await analyse(s); scope(s, { add: ['SEA_FREIGHT'], remove: [] }); await refused(s, OFFER_REQUIRED);
}));
Deno.test('B2 — lecture des offres ou du périmètre impossible : aucun chiffrage réussi', async () => {
  for (const failure of ['external_quote_requests', 'external_quote_response_facts']) await fixture(async s => {
    await removedFirst(s); scope(s, { add: [], remove: [] }); s.failTable = failure; const r = await price(s); assert(r.status >= 400); assertEquals(s.tables.pricing_runs, []);
  });
  await fixture(async s => { await removedFirst(s); scope(s, { add: [], remove: [] }); s.failSelect = 'fact_key,value_text,value_number,value_json'; const r = await price(s); assert(r.status >= 400, JSON.stringify(r.body)); assert(s.tables.pricing_runs.every(p => p.status !== 'success')); });
});
Deno.test('B2 — témoin import : aucune offre de fret exigée', async () => fixture(async s => {
  dossier(s, 'DAP_PROJECT_IMPORT'); s.tables.quote_facts = s.tables.quote_facts.filter(f => f.fact_key !== 'routing.incoterm').concat(fact('routing.incoterm', 'DAP'), fact('service.overrides', { add: [], remove: ['PORT_DAKAR_HANDLING', 'DTHC', 'EMPTY_RETURN'] }));
  for (const table of ['carrier_billing_templates', 'terminal_designation_aliases', 'terminal_designation_suggestions', 'terminal_designations', 'terminal_tariff_codes']) s.tables[table] = [];
  const r = await price(s); assert(r.body.error !== OFFER_REQUIRED, JSON.stringify(r.body)); assertEquals(r.status, 200, JSON.stringify(r.body));
}));

// V3 — l'offre doit être maritime et couvrir le lot chiffré : une réponse d'une autre catégorie n'autorise rien.
Deno.test('B2 V3 — reproduction d\'Astra : offre aérienne validée seule, sans puis avec nouvelle analyse, chiffrage refusé', async () => {
  for (const key of ['cargo.freight_rate_per_kg', 'cargo.freight_cost']) await fixture(async s => {
    await removedFirst(s); s.tables.external_quote_requests = [request('facts_validated', 'air_tariff', 'air')]; s.tables.external_quote_response_facts = [reply('validated', key, 'air')];
    assertEquals(await total(s), 8000); s.tables.pricing_runs = []; scope(s, { add: ['SEA_FREIGHT'], remove: [] }); await refused(s, OFFER_REQUIRED);
    const r = await analyse(s); assertEquals([r.coveredByPartnerFact, r.gapCreated, r.requestCreated], [false, true, true]); assertEquals(openGaps(s), [GAP]); await refused(s, 'Blocking gaps still open');
    await analyse(s); assertEquals(s.tables.external_quote_requests.map(q => q.purpose), ['air_tariff', 'freight_rate']);
  });
});
Deno.test('B2 V3 — toute autre catégorie de demande, ou réponse sans demande connue : chiffrage refusé', async () => {
  for (const purpose of ['air_tariff', 'pre_carriage', 'origin_charges', 'documentation', 'stuffing_factory', 'general', null]) for (const key of ['cargo.freight_cost', 'pricing.sea_freight']) await fixture(async s => {
    await removedFirst(s); s.tables.external_quote_requests = purpose ? [request('facts_validated', purpose, 'autre')] : []; s.tables.external_quote_response_facts = [reply('validated', key, 'autre')];
    scope(s, { add: [], remove: [] }); await refused(s, OFFER_REQUIRED); assertEquals((await analyse(s)).coveredByPartnerFact, false, String(purpose));
  });
});
Deno.test('B2 V3 — demande de fret dont l\'offre validée est explicitement aérienne ou routière : chiffrage refusé', async () => {
  for (const [detail, source_excerpt] of [[null, 'Air freight DSS-CDG: 2.10 EUR/kg'], [null, 'Fret aérien : 2,10 EUR/kg'], [null, 'Fret routier Dakar - Bamako : 900 000'], ['Merci de coter le fret aérien', null]] as Array<[string | null, string | null]>) await fixture(async s => {
    await removedFirst(s); s.tables.external_quote_requests = [{ ...request('facts_validated'), purpose_detail: detail }]; s.tables.external_quote_response_facts = [{ ...reply('validated'), source_excerpt }];
    scope(s, { add: [], remove: [] }); await refused(s, OFFER_REQUIRED); assertEquals((await analyse(s)).coveredByPartnerFact, false);
  });
});
Deno.test('B2 V3 — offre maritime valide, seule ou à côté d\'une offre aérienne : chiffrage autorisé, sans nouvelle demande', async () => {
  for (const [air, source_excerpt] of [[false, null], [true, null], [false, 'Ocean freight 20DV: USD 1200, air freight on request']] as Array<[boolean, string | null]>) await fixture(async s => {
    await removedFirst(s); s.tables.external_quote_requests = [{ ...request('facts_validated'), is_selected: true }, ...(air ? [request('closed', 'air_tariff', 'air')] : [])];
    s.tables.external_quote_response_facts = [{ ...reply('validated'), source_excerpt, injected_fact_id: 'offre' }, ...(air ? [reply('rejected', 'cargo.freight_rate_per_kg', 'air')] : [])];
    scope(s, { add: ['SEA_FREIGHT'], remove: [] }); const n = s.tables.external_quote_requests.length; assertEquals(await total(s), 8000); freightReserved(s);
    const r = await analyse(s); assertEquals([r.coveredByPartnerFact, r.requestCreated, openGaps(s), s.tables.external_quote_requests.length], [true, false, [], n]); assertEquals(await total(s), 8000); freightReserved(s);
  });
});
Deno.test('B2 V3 — plusieurs lots : l\'offre d\'un lot ne couvre pas l\'autre', async () => {
  for (const [covered, lots] of [[false, [1]], [false, [2]], [true, [1, 2]], [true, [null]]] as Array<[boolean, Array<number | null>]>) await fixture(async s => {
    dossier(s); s.tables.quote_request_lines = [1, 2].map(i => ({ id: `lot-${i}`, case_id: CASE, line_index: i, line_label: `Lot ${i}`, request_type_hint: 'SEA_FCL_EXPORT', segment_text: `Lot ${i}`, source_excerpt: `Lot ${i}`, meta_json: {},
      extracted_facts_json: [{ key: 'cargo.weight_kg', value: 12000, valueType: 'number' }, { key: 'cargo.containers', value: [{ type: '20DV', quantity: 1 }], valueType: 'json' }] }));
    s.tables.external_quote_requests = lots.map((lot, i) => ({ ...request('facts_validated', 'freight_rate', `req-${i}`), related_lot_index: lot, is_selected: i === 0 })); s.tables.external_quote_response_facts = lots.map((_, i) => ({ ...reply('validated', 'pricing.sea_freight', `req-${i}`), injected_fact_id: `offre-${i}` }));
    if (!covered) await refused(s, OFFER_REQUIRED); else { assertEquals(await total(s), 16000); freightReserved(s, 2); assertEquals(s.tables.pricing_runs.at(-1)!.outputs_json.lots.map((lot: Row) => lot.totals.ht), [8000, 8000]); }
    assertEquals((await analyse(s)).coveredByPartnerFact, covered);
  });
});

// V4 — le montant validé doit être celui du fret maritime : le nommer ne suffit pas.
const offer = (source_excerpt: string | null, proposed_value_number: number | null, extra: Row = {}): Row => ({ ...reply('validated'), source_excerpt, proposed_value_number, proposed_value_text: null, injected_fact_id: 'offre', ...extra });
const AIR_PRICED = ['Air freight DSS-CDG: 2.10 EUR/kg, ocean freight on request', 'Fret maritime indisponible. Fret aérien à 2,10 EUR/kg'];
for (const excerpt of AIR_PRICED) {
  Deno.test(`B2 V4 — reproduction d'Astra : « ${excerpt} », sans puis avec nouvelle analyse, chiffrage refusé`, async () => {
    for (const value of [2.1, null]) for (const key of ['cargo.freight_cost', 'cargo.freight_rate_per_kg', 'pricing.sea_freight']) await fixture(async s => {
      await removedFirst(s); s.tables.external_quote_requests = [{ ...request('facts_validated'), is_selected: true }]; s.tables.external_quote_response_facts = [offer(excerpt, value, { fact_key: key })];
      scope(s, { add: ['SEA_FREIGHT'], remove: [] }); await refused(s, OFFER_REQUIRED);
      const r = await analyse(s); assertEquals([r.coveredByPartnerFact, r.gapCreated, r.requestCreated], [false, true, false]); await refused(s, 'Blocking gaps still open'); assertEquals(s.tables.external_quote_requests.length, 1);
    });
  });
}
Deno.test('B2 V4 — véritable offre maritime qui cite un autre mode : chiffrage autorisé, fret à confirmer, avec et sans nouvelle analyse', async () => {
  for (const excerpt of ['Ocean freight 20DV: USD 1200, air freight on request', 'Ocean freight: USD 1,200 per 20DV. Air freight: 2.10 EUR/kg', 'Fret aérien indisponible. Fret maritime : 1 200 USD']) await fixture(async s => {
    await removedFirst(s); s.tables.external_quote_requests = [{ ...request('facts_validated'), is_selected: true }]; s.tables.external_quote_response_facts = [offer(excerpt, 1200)];
    scope(s, { add: ['SEA_FREIGHT'], remove: [] }); assertEquals(await total(s), 8000, excerpt); freightReserved(s); const r = await analyse(s); assertEquals([r.coveredByPartnerFact, r.requestCreated, openGaps(s)], [true, false, []]); assertEquals(await total(s), 8000, excerpt);
  });
});
Deno.test('B2 V4 — lecture de l\'offre : montant du fret maritime, d\'un autre mode, indisponible ou ambigu', () => {
  const covers = (want: boolean, excerpt: string | null, value: number | string | null, detail: string | null = null, fact_key = 'cargo.freight_cost') => assertEquals(exportSeaFreightCovered(
    [{ id: 'req-1', purpose: 'freight_rate', purpose_detail: detail, related_lot_index: null }],
    [{ request_id: 'req-1', fact_key, validation_status: 'validated', source_excerpt: excerpt, proposed_value_number: typeof value === 'number' ? value : null, proposed_value_text: typeof value === 'string' ? value : null }]), want, `${excerpt} | ${value} | ${detail}`);
  // Autre mode chiffré, maritime indisponible, ou montant attribuable à plusieurs modes : bloqué.
  for (const excerpt of ['Ocean freight on request, air freight DSS-CDG: 2.10 EUR/kg', 'Air freight 2.10 EUR/kg ocean freight on request', 'Air freight: 2.10 EUR/kg\nOcean freight: on request', 'Air freight:\n2.10 EUR/kg\nOcean freight:\non request', 'Fret aérien 2,10 EUR/kg ; fret maritime sur demande',
    'Fret aérien 2,10 EUR/kg, fret maritime à confirmer', 'Air: 2.10 EUR/kg - Sea: N/A', 'Air freight 2.10 EUR/kg. We do not offer ocean freight.', 'Nous ne cotons pas le fret maritime. Aérien : 2,10 EUR/kg', 'Fret maritime : à venir, en attendant 2,10 EUR/kg par avion',
    'Fret maritime indisponible, nous proposons 2,10 EUR/kg', 'Air freight / Ocean freight: 2.10 EUR/kg / on request', 'Air/Ocean: 2.10 EUR/kg', 'Ocean | Air : USD 1200 | 2.10 EUR/kg', 'Sea-air 2.10 EUR/kg', '2.10 EUR/kg par avion, pas de maritime', 'Ocean freight USD 2.10, air freight EUR 2.10',
    'Road freight 2.10 EUR/kg, vessel TBA', 'Fret routier : 2,10 EUR/kg. Fret maritime sur demande', 'USD 1200 ocean freight 2.10 EUR/kg air freight', 'Ocean freight\nAir freight\n2.10 EUR/kg', 'Ocean freight on request', 'Fret maritime Dakar - Abidjan, sur demande', 'Tarif sur demande', 'No ocean freight, 2.10 EUR/kg',
    'Our air rate is 2.10 EUR/kg; the sea rate will follow', 'Sea freight - no space. 2.10 EUR/kg', 'As vessel is full we quote 2.10 EUR/kg', 'Ocean freight: waiting for carrier. Our rate: 2.10 EUR/kg by plane', 'Fret maritime : en cours de cotation ; 2,10 EUR/kg', 'Ocean freight: awaiting rates, 2.10 EUR/kg',
    'Express DHL 2.10 EUR/kg. Sea freight possible', 'Sea freight possible. Express DHL 2.10 EUR/kg', 'Le fret maritime n\'est pas disponible, par avion 2,10 EUR/kg', 'Ocean freight will be quoted later. Rate 2.10 EUR/kg', '2.10 EUR/kg (air). Ocean?']) covers(false, excerpt, 2.1);
  covers(false, 'Air freight USD 1200. Ocean freight: please ask', 1200); covers(false, 'Ocean freight USD 1200, air freight 2.10 EUR/kg', 2.1); covers(false, 'Ocean freight USD 1200, air freight 2.10 EUR/kg', null); covers(false, 'Ocean freight USD 1200, air freight 2.10 EUR/kg', 950);
  // Aucun montant validé, ou montant nul : ce n'est pas une offre chiffrée.
  for (const value of [null, 0, -5, 'sur demande', 'on request']) for (const excerpt of [null, 'Ocean freight']) covers(false, excerpt, value);
  // Montant du fret maritime identifié : couvert, même si un autre mode est cité.
  for (const excerpt of ['Ocean freight USD 1200', 'USD 1200 ocean freight', 'Ocean freight: USD 1,200.00', 'Fret maritime : 1 200 USD / 20DV', 'Fret maritime 1.200 USD', 'Ocean freight:\n20DV: USD 1200\n40HC: USD 2000', 'Air freight on request, ocean freight USD 1200', 'Air freight 2.10 EUR/kg, ocean freight USD 1200',
    'Ocean freight USD 1200. We can also offer air freight.', 'Sea freight USD 1200 (no air freight)', 'Ocean freight USD 1200 excluding trucking', 'Ocean freight USD 1200, THC on request', 'Ocean freight USD 1200 not including THC', 'Route: Dakar - Abidjan, ocean freight USD 1200', 'Ocean freight USD 1200, trucking USD 900', 'Fret maritime 1200 USD, fret aérien non disponible',
    'We are pleased to quote ocean freight at USD 1,200 per container, valid until 31/12', 'Ocean freight all-in USD 1200 (BAF included). Air option available at 2.10 EUR/kg', 'Ocean freight from Dakar Sea Port to Abidjan: 1200 USD/20DV, transit time 5 days', 'Fret maritime conteneur complet : 1200 USD', 'Sea freight: 1200 USD – air freight: on request']) covers(true, excerpt, 1200);
  covers(false, 'Ocean freight USD 1200, air freight on request', null); covers(true, 'Ocean freight 20DV: USD 1200', 'USD 1200'); // V5 : sans montant validé, l'extrait seul n'autorise rien
  covers(true, 'Ocean freight 2 x 20DV at USD 600', 1200);
  // Réponse sans mode écrit : la demande décide ; dans le doute, bloqué.
  covers(true, null, 1200); covers(true, 'USD 1200', 1200, 'Service requis : SEA_FREIGHT'); covers(true, 'USD 1200', 1200, 'Fret maritime et pré-acheminement routier'); covers(true, 'USD 1200', 1200, 'Fret maritime et fret aérien', 'pricing.sea_freight');
  covers(false, 'USD 1200', 1200, 'Fret maritime et fret aérien'); covers(false, 'USD 1200', 1200, 'Fret aérien'); covers(false, '2.10 EUR/kg', 2.1, null, 'cargo.freight_rate_per_kg'); covers(true, '2.10 EUR/kg', 2.1, 'Service requis : SEA_FREIGHT', 'cargo.freight_rate_per_kg');
});

// V5 — une seule règle pour les valeurs numériques et textuelles : montant validé, strictement positif, du fret maritime.
const VALUES: Array<[string, string | null, string | null, number | null]> = [
  ['zéro en texte avec devise', '0 USD', 'Fret maritime : 0 USD', null], ['zéro en texte seul', '0', 'Fret maritime : 0 USD', null], ['aucun montant validé', null, 'Fret maritime : 0 USD', null], ['montant dans le seul extrait', null, 'Fret maritime : 1200 USD', null],
  ['aérien dans la valeur, sans extrait', 'Fret aérien : 2,10 EUR/kg', null, null], ['aérien dans la valeur, extrait sans mode', 'Fret aérien : 2,10 EUR/kg', '2,10 EUR/kg', null], ['aérien dans la valeur, montant numérique', 'Fret aérien : 2,10 EUR/kg', '2,10 EUR/kg', 2.1],
];
for (const [name, text, excerpt, value] of VALUES) {
  Deno.test(`B2 V5 — ${name} : chiffrage refusé, sans puis avec nouvelle analyse`, async () => fixture(async s => {
    await removedFirst(s); s.tables.external_quote_requests = [{ ...request('facts_validated'), is_selected: true, purpose_detail: 'Fret maritime' }]; s.tables.external_quote_response_facts = [offer(excerpt, value, { proposed_value_text: text })];
    scope(s, { add: ['SEA_FREIGHT'], remove: [] }); await refused(s, OFFER_REQUIRED); assertEquals((await analyse(s)).coveredByPartnerFact, false); await refused(s, 'Blocking gaps still open');
  }));
}
Deno.test('B2 V5 — montant et mode validés : mêmes contrôles pour un nombre et pour un texte', () => {
  const covers = (want: boolean, text: unknown, excerpt: string | null, value: unknown = null, detail: string | null = 'Fret maritime') => assertEquals(exportSeaFreightCovered([{ id: 'req-1', purpose: 'freight_rate', purpose_detail: detail, related_lot_index: null }],
    [{ request_id: 'req-1', fact_key: 'cargo.freight_cost', validation_status: 'validated', source_excerpt: excerpt, proposed_value_number: value, proposed_value_text: text }]), want, JSON.stringify([text, excerpt, String(value), detail]));
  // Pas un montant : nul, négatif, non fini, ou nombre sans devise au milieu d'un texte.
  for (const text of ['0', '0 USD', 'USD 0.00', '0,00 EUR', '-1200 USD', 'USD -1200', '- 1200 USD', '-1200', '20DV', 'valable 30 jours', '1200 kg', 'Ocean freight 20DV', 'USD', '', '  ', 'NaN', 'Infinity', 'sur demande', 'gratuit', 'USD 1200 ou 0 USD']) for (const excerpt of [null, 'Fret maritime', 'Fret maritime : 1200 USD']) covers(false, text, excerpt);
  for (const value of [0, -0, -1200, NaN, Infinity, 'abc', '0', '', true, {}]) for (const excerpt of [null, 'Fret maritime : 1200 USD']) covers(false, null, excerpt, value);
  // La valeur validée et l'extrait nomment des modes différents, ou un autre mode que le maritime.
  for (const [text, excerpt] of [['Air freight USD 1200', 'Ocean freight USD 1200'], ['Ocean freight USD 1200', 'Air freight USD 1200'], ['Fret routier 1200 USD', null], ['1200 USD par avion', '1200 USD'], ['Fret maritime sur demande, aérien 1200 USD', null], ['Air freight', 'USD 1200']] as Array<[string, string | null]>) { covers(false, text, excerpt); covers(false, text, excerpt, 1200); }
  // Le texte validé, ou l'extrait, contredit le nombre validé.
  covers(false, '0 USD', null, 1200); covers(false, 'USD 950', 'Ocean freight', 1200); covers(false, null, 'Fret maritime : 0 USD', 1200); covers(false, 'sur demande', 'Ocean freight USD 1200', 1200);
  // Offres maritimes valides, en nombre ou en texte.
  for (const text of ['1200', '1 200', '1200 USD', 'USD 1,200.00', '1.200 USD', 'Fret maritime : 1200 USD', 'Ocean freight USD 1200 / 20DV', 'USD 1200, air freight on request', '1200 €', '1200 F CFA']) for (const excerpt of [null, 'Fret maritime : 1200 USD', 'USD 1200']) covers(!(text.startsWith('USD 1200, air')), text, excerpt);
  for (const value of [1200, '1200', '1200.00']) for (const text of [null, 'USD 1200', 'Ocean freight', 'Ocean freight 20DV']) covers(true, text, 'Ocean freight USD 1200', value);
  covers(true, 'Ocean freight USD 1200, air freight on request', null); covers(true, 'USD 1200', null, null, null); covers(false, 'USD 1200', null, null, 'Fret aérien');
});
