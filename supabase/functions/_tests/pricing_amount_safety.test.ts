// Lot 2.2 bis — protection permanente des montants (défauts T1 à T9). Les vrais run-pricing,
// price-service-lines, quotation-engine et generate-quotation-version sont exécutés ; tous les
// tarifs, dossiers et taux sont fictifs. Les témoins positifs vérifient ce qui doit rester chiffré.
import { assert, assertEquals, assertRejects, assertStringIncludes } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { fact, fixture, type Row, type State } from './pricing-recipe-fixture.ts';
import { HS_TAX_FIELDS } from '../_shared/hs-tax-profile.ts';

const flag = Deno.env.get('QUOTATION_ENGINE_DISABLE_SERVE'); Deno.env.set('QUOTATION_ENGINE_DISABLE_SERVE', '1');
const { generateQuotationLines } = await import('../quotation-engine/index.ts');
if (flag === undefined) Deno.env.delete('QUOTATION_ENGINE_DISABLE_SERVE'); else Deno.env.set('QUOTATION_ENGINE_DISABLE_SERVE', flag);

// ───────────────────────────── Dossiers fictifs ─────────────────────────────
const setFact = (s: State, key: string, value: string | number | object) => {
  s.tables.quote_facts = s.tables.quote_facts.filter(f => f.fact_key !== key);
  s.tables.quote_facts.push(fact(key, value));
};
const emptyEngine = () => ({ lines: [] as Row[], totals: { honoraires: 0, debours: 0, operationnel: 0, dap: 0, ddp: 0 }, currency: 'XOF', duty_breakdown: [] });
/** Import aérien DDP : manutention 190 kg × 100 = 19 000, livraison 200, dédouanement 300, agence 400. */
function firmAir(s: State) {
  s.tables.quote_cases[0].status = 'ACK_READY_FOR_PRICING'; s.tables.quote_gaps = [];
  s.tables.quote_facts.push(fact('cargo.hs_code', '1234567890'), fact('cargo.value', 10000), fact('cargo.value_currency', 'XOF'), fact('customs.regime_code', 'TEST'));
  s.tables.hs_codes.push({ code_normalized: '1234567890', dd: 0, rs: 1, pcs: 0.8, pcc: 0.5, cosec: 0.4, surtaxe: 0, tin: 0, t_conj: 0, tva: 18 });
  s.engineResponse = emptyEngine();
}
function firmExport(s: State) {
  s.tables.quote_cases[0].status = 'ACK_READY_FOR_PRICING'; s.tables.quote_cases[0].request_type = 'SEA_FCL_EXPORT'; s.tables.quote_gaps = [];
  s.tables.quote_facts = [fact('service.package', 'EXPORT_SENEGAL'), fact('routing.incoterm', 'FOB'), fact('routing.final_destination', 'Dakar'),
    fact('cargo.weight_kg', 25000), fact('cargo.description', 'SYNTHETIC GOODS'), fact('cargo.containers', [{ type: '20DV', quantity: 1 }])];
  s.tables.case_timeline_events = [];
  // V2 (B2) : fret au périmètre, donc offre partenaire validée ; sans elle, run-pricing refuse le dossier (export_freight_reintroduction).
  s.tables.external_quote_requests = [{ id: 'freight-offer', case_id: 'fixture-case', purpose: 'freight_rate', status: 'facts_validated', is_selected: true }];
  s.tables.external_quote_response_facts = [{ id: 'freight-fact', case_id: 'fixture-case', request_id: 'freight-offer', fact_key: 'cargo.freight_cost', validation_status: 'validated', proposed_value_number: 1200 }];
}
/** Deux lots aériens de 100 kg et 50 kg, mêmes tarifs fictifs. */
function twoLots(s: State) {
  firmAir(s);
  setFact(s, 'service.package', 'AIR_IMPORT_DAP'); setFact(s, 'routing.incoterm', 'DAP');
  s.tables.quote_request_lines = [100, 50].map((kg, i) => ({ id: `lot-${i + 1}`, case_id: 'fixture-case', line_index: i + 1, line_label: `Lot ${i + 1}`,
    request_type_hint: 'AIR_IMPORT', extracted_facts_json: [{ key: 'cargo.weight_kg', value: kg }, { key: 'cargo.description', value: 'SYNTHETIC GOODS' }] }));
}
const catalogue = (service_code: string, base_price: number, extra: Row = {}): Row => ({ id: service_code, service_code, service_name: 'SYNTHETIC', active: true,
  pricing_mode: 'FIXED', unit_type: 'forfait', base_price, min_price: 0, currency: 'XOF', mode_scope: null, description: 'SYNTHETIC', ...extra });
const quantityRule = (service_key: string, quantity_basis: string, default_unit: string): Row => ({ id: `rule-${service_key}`, service_key, quantity_basis, default_unit, requires_fact_key: null, notes: null });
const run = async (s: State) => {
  const result = await s.invoke('run-pricing', { case_id: 'fixture-case', allow_provisional: false });
  const saved = s.tables.pricing_runs.at(-1)!;
  assert(saved, JSON.stringify(result.body));
  return { result, saved, line: (key: string): Row | undefined => (saved.tariff_lines ?? []).find((l: Row) => l.category === key) };
};
const ok = async (s: State) => { const r = await run(s); assertEquals(r.result.status, 200, JSON.stringify(r.result.body)); return r; };
const toConfirm = (l: Row | undefined) => String(l?.source?.type ?? '').startsWith('TO_CONFIRM');
/** Somme des lignes confirmées en XOF, telle qu'un lecteur du devis la referait. */
const visibleSum = (lines: Row[]) => lines.filter(l => !toConfirm(l) && ['XOF', 'FCFA', 'CFA'].includes(String(l.currency ?? 'XOF'))).reduce((n, l) => n + Number(l.amount ?? 0), 0);
const price = async (s: State, service: string, extra: Row = {}) => {
  const r = await s.invoke('price-service-lines', { case_id: 'fixture-case', service_lines: [{ id: 'l1', service, unit: 'forfait', quantity: 1, currency: 'XOF' }], ...extra });
  return { status: r.status, line: r.body?.data?.priced_lines?.[0] as Row };
};

// ───────────────────────────── T1 : service retiré ─────────────────────────────
Deno.test('T1 — un service retiré disparaît des lignes, des honoraires, de la TVA et du total', async () => fixture(async s => {
  firmAir(s); setFact(s, 'service.overrides', { add: [], remove: ['AGENCY'] });
  const { saved, line } = await ok(s);
  assertEquals(line('AGENCY'), undefined); assertEquals(line('CUSTOMS_DAKAR')?.amount, 300);
  assertEquals([saved.total_ht, saved.total_ttc], [19500, 19554]); // 19 000 + 200 + 300 ; TVA 18 % sur 300 seulement.
}));
Deno.test('T1 — le retrait de tous les honoraires ne laisse ni honoraire ni TVA', async () => fixture(async s => {
  firmAir(s); setFact(s, 'service.overrides', { add: [], remove: ['AGENCY', 'CUSTOMS_DAKAR'] });
  const { saved } = await ok(s); assertEquals([saved.total_ht, saved.total_ttc], [19200, 19200]);
}));
Deno.test('T1 — un ajout explicite ultérieur l\'emporte, et sans retrait rien ne disparaît', async () => {
  for (const overrides of [{ add: ['AGENCY'], remove: ['AGENCY'] }, { add: [], remove: [] }]) await fixture(async s => {
    firmAir(s); setFact(s, 'service.overrides', overrides);
    const { saved, line } = await ok(s); assertEquals(line('AGENCY')?.amount, 400); assertEquals(saved.total_ht, 19900);
    assertEquals(saved.tariff_lines.filter((l: Row) => l.category === 'AGENCY').length, 1);
  });
});
Deno.test('T1 — multi-lot : le service retiré ne revient dans aucun lot', async () => fixture(async s => {
  twoLots(s); const before = await ok(s);
  assertEquals(before.saved.tariff_lines.filter((l: Row) => l.category === 'AGENCY').length, 2);
  setFact(s, 'service.overrides', { add: [], remove: ['AGENCY'] }); s.tables.quote_cases[0].status = 'ACK_READY_FOR_PRICING';
  const { saved } = await ok(s);
  assertEquals(saved.tariff_lines.filter((l: Row) => l.category === 'AGENCY'), []);
  assertEquals(Number(before.saved.total_ht) - Number(saved.total_ht), 800);
}));

// ───────────────────────────── T2 : quantités ─────────────────────────────
const perTonne = (s: State) => {
  s.tables.service_quantity_rules = [quantityRule('PORT_CHARGES', 'TONNE', 'tonne')];
  s.tables.pricing_service_catalogue = [catalogue('PORT_CHARGES', 1000, { pricing_mode: 'UNIT_RATE', unit_type: 'tonne' })];
};
for (const [kg, expected] of [[25000, 25000], [25400, 26000], [400, 1000]] as const) {
  Deno.test(`T2 — export mono-lot ${kg} kg à 1 000 la tonne = ${expected}`, async () => fixture(async s => {
    firmExport(s); perTonne(s); setFact(s, 'cargo.weight_kg', kg);
    const { saved, line } = await ok(s); assertEquals(line('PORT_CHARGES')?.amount, expected); assertEquals(saved.total_ht, expected);
  }));
}
Deno.test('T2 — poids inconnu : tarif à la tonne sans montant, jamais facturé pour 1 tonne', async () => fixture(async s => {
  firmExport(s); perTonne(s); s.tables.quote_facts = s.tables.quote_facts.filter(f => f.fact_key !== 'cargo.weight_kg');
  s.tables.pricing_service_catalogue.push(catalogue('DOCUMENTATION_BL', 700));
  const { saved, line } = await ok(s);
  assertEquals(line('PORT_CHARGES')?.amount, null); assert(toConfirm(line('PORT_CHARGES'))); assertEquals(line('PORT_CHARGES')?.quantity, null);
  assertEquals(saved.total_ht, 700, 'le forfait connu reste compté');
}));
for (const [basis, unit] of [['EVP', 'EVP'], ['COUNT', 'voyage']] as const) {
  Deno.test(`T2 — base ${basis} : conteneurs connus multipliés, inconnus jamais comptés pour 1`, async () => fixture(async s => {
    firmExport(s); s.tables.unit_conversions = [{ key: '20DV', factor: 1, conversion_type: 'CONTAINER_TO_EVP' }, { key: '40HC', factor: 2, conversion_type: 'CONTAINER_TO_EVP' }];
    s.tables.service_quantity_rules = [quantityRule('PORT_CHARGES', basis, unit)];
    s.tables.pricing_service_catalogue = [catalogue('PORT_CHARGES', 1000, { pricing_mode: 'UNIT_RATE', unit_type: unit })];
    setFact(s, 'cargo.containers', [{ type: '20DV', quantity: 1 }, { type: '40HC', quantity: 2 }]);
    assertEquals((await price(s, 'PORT_CHARGES')).line.rate, basis === 'EVP' ? 5000 : 3000);
    for (const containers of [[], [{ type: '20DV' }], [{ type: '20DV', quantity: 1 }, { type: '40HC', quantity: null }]]) {
      setFact(s, 'cargo.containers', containers);
      const { line } = await price(s, 'PORT_CHARGES'); assertEquals([line.rate, line.source], [null, 'missing_quantity'], JSON.stringify(containers));
    }
  }));
}
Deno.test('T2 — facteur EVP inconnu : montant inconnu, facteur 1 jamais supposé', async () => fixture(async s => {
  firmExport(s); s.tables.service_quantity_rules = [quantityRule('PORT_CHARGES', 'EVP', 'EVP')];
  s.tables.pricing_service_catalogue = [catalogue('PORT_CHARGES', 1000, { pricing_mode: 'UNIT_RATE', unit_type: 'EVP' })];
  assertEquals((await price(s, 'PORT_CHARGES')).line.rate, null);
}));
Deno.test('T2 — un forfait reste chiffré sans quantité, un prix au kilogramme ne multiplie pas des tonnes', async () => fixture(async s => {
  firmExport(s); perTonne(s); s.tables.quote_facts = s.tables.quote_facts.filter(f => f.fact_key !== 'cargo.weight_kg');
  s.tables.pricing_service_catalogue = [catalogue('PORT_CHARGES', 1000)];
  assertEquals((await price(s, 'PORT_CHARGES')).line.rate, 1000);
  setFact(s, 'cargo.weight_kg', 25000); s.tables.pricing_service_catalogue = [catalogue('PORT_CHARGES', 3, { pricing_mode: 'UNIT_RATE', unit_type: 'kg' })];
  assertEquals((await price(s, 'PORT_CHARGES')).line.rate, null);
}));
Deno.test('T2 — grille par unité : prix × quantité connue ; grille au forfait inchangée', async () => fixture(async s => {
  firmExport(s); s.tables.pricing_service_catalogue = []; s.tables.service_quantity_rules = [quantityRule('PORT_CHARGES', 'TONNE', 'tonne')];
  const card = (unit: string): Row => ({ id: 'synthetic-card', service_key: 'PORT_CHARGES', scope: 'export', unit, value: 1000, currency: 'XOF', source: 'internal', confidence: 1, status: 'active', container_type: null, corridor: null });
  s.tables.pricing_rate_cards = [card('tonne')]; assertEquals((await price(s, 'PORT_CHARGES')).line.rate, 25000);
  s.tables.service_quantity_rules = [quantityRule('PORT_CHARGES', 'FLAT', 'forfait')]; s.tables.pricing_rate_cards = [card('forfait')];
  assertEquals((await price(s, 'PORT_CHARGES')).line.rate, 1000);
}));
Deno.test('T2 — tarif client à l\'unité et quantité inconnue : aucun repli silencieux sur le catalogue', async () => fixture(async s => {
  firmExport(s); perTonne(s); setFact(s, 'client.code', 'SYNTHETIC'); s.tables.pricing_service_catalogue = [catalogue('PORT_CHARGES', 9999)];
  s.tables.pricing_client_overrides = [{ id: 'o', client_code: 'SYNTHETIC', service_code: 'PORT_CHARGES', pricing_mode: 'UNIT_RATE', base_price: 10, min_price: 0, currency: 'XOF', mode_scope: null, valid_from: null, valid_to: null, active: true }];
  assertEquals((await price(s, 'PORT_CHARGES')).line.rate, 250);
  s.tables.quote_facts = s.tables.quote_facts.filter(f => f.fact_key !== 'cargo.weight_kg');
  assertEquals((await price(s, 'PORT_CHARGES')).line.rate, null);
}));
const transportRate = (container_type: string, rate_amount: number, extra: Row = {}): Row => ({ id: `t-${container_type}`, origin: 'Dakar Port', destination: 'KAOLACK', container_type, cargo_category: 'Dry',
  rate_amount, rate_currency: 'XOF', is_active: true, evidence_level: 'validated_internal', validity_start: null, validity_end: null, client_code: null, source_document: 'TARIFS_LIVRAISONS_CONTENEURS_20P_40P_OFFICIELS', provider: null, ...extra });
Deno.test('T2 — transport conteneurisé : tous les voyages sont comptés, une taille sans barème réserve le tout', async () => fixture(async s => {
  firmExport(s); s.tables.quote_cases[0].request_type = 'SEA_FCL_IMPORT'; setFact(s, 'service.package', 'DAP_PROJECT_IMPORT'); setFact(s, 'routing.destination_city', 'Kaolack');
  setFact(s, 'cargo.weight_per_container_kg', 5000);
  s.tables.local_transport_rates = [transportRate("20' Dry", 1000), transportRate("40' Dry", 1500)];
  setFact(s, 'cargo.containers', [{ type: '20DV', quantity: 2 }, { type: '40HC', quantity: 1 }]);
  assertEquals((await price(s, 'TRUCKING')).line.rate, 3500);
  s.tables.local_transport_rates.pop();
  assertEquals((await price(s, 'TRUCKING')).line.rate, null);
}));
Deno.test('T2 — multi-lot : chaque lot est chiffré sur son propre poids', async () => fixture(async s => {
  twoLots(s); const { saved } = await ok(s);
  assertEquals(saved.tariff_lines.filter((l: Row) => l.category === 'AIR_HANDLING').map((l: Row) => l.amount), [10000, 5000]);
  assertEquals(saved.total_ht, visibleSum(saved.tariff_lines));
}));

// ───────────────────────────── T3 : devises ─────────────────────────────
Deno.test('T3 — 200 USD restent 200 USD, à confirmer, hors du total ; FCFA et CFA valent XOF', async () => {
  for (const alias of ['XOF', 'FCFA', 'CFA']) await fixture(async s => {
    firmExport(s); s.tables.pricing_service_catalogue = [catalogue('PORT_CHARGES', 1000, { currency: alias }), catalogue('DOCUMENTATION_BL', 200, { currency: 'USD' })];
    const { saved, line } = await ok(s);
    assertEquals(saved.total_ht, 1000, alias); assertEquals(saved.total_ttc, 1000);
    assertEquals([line('DOCUMENTATION_BL')?.amount, line('DOCUMENTATION_BL')?.currency], [200, 'USD']); assert(toConfirm(line('DOCUMENTATION_BL')));
    assertStringIncludes(String(line('DOCUMENTATION_BL')?.source.note), '200 USD');
    assertEquals(saved.outputs_json.quoteQualification.level, 'provisional');
  });
});
Deno.test('T3 — pourcentage client : la devise de la base est respectée, jamais relue en XOF', async () => fixture(async s => {
  firmExport(s); setFact(s, 'client.code', 'SYNTHETIC');
  s.tables.pricing_client_overrides = [{ id: 'o', client_code: 'SYNTHETIC', service_code: 'PORT_CHARGES', pricing_mode: 'PERCENTAGE', base_price: 50, min_price: 0, currency: 'XOF', mode_scope: null, valid_from: null, valid_to: null, active: true }];
  s.tables.pricing_service_catalogue = [catalogue('PORT_CHARGES', 1000)];
  assertEquals((await price(s, 'PORT_CHARGES')).line.rate, 500);
  s.tables.pricing_service_catalogue = [catalogue('PORT_CHARGES', 1000, { currency: 'USD' })];
  assertEquals([(await price(s, 'PORT_CHARGES')).line.rate, (await price(s, 'PORT_CHARGES')).line.source], [null, 'TO_CONFIRM']);
}));
Deno.test('T3 — une ligne du moteur en devise étrangère n\'entre pas dans le total du dossier', async () => fixture(async s => {
  firmAir(s); s.engineResponse!.lines = [{ id: 'x', bloc: 'terminal', category: 'Terminal', description: 'SYNTHETIC', amount: 500, currency: 'EUR', source: { type: 'OFFICIAL', reference: 'S', confidence: 1 } }];
  const { saved } = await ok(s); assertEquals(saved.total_ht, 19900);
}));

// ───────────────────────────── T4 : inconnu, zéro, gratuit ─────────────────────────────
Deno.test('T4 — inconnu = absent, zéro voulu = zéro, dans le calcul puis dans la version', async () => fixture(async s => {
  firmExport(s); s.tables.pricing_service_catalogue = [catalogue('PORT_CHARGES', 1000), catalogue('CUSTOMS_EXPORT', 0), catalogue('THC_EXPORT', 0, { description: 'Tarif à confirmer' })];
  const { saved, line } = await ok(s);
  assertEquals(line('SEA_FREIGHT')?.amount, null); assert(toConfirm(line('SEA_FREIGHT')));
  assertEquals(line('THC_EXPORT')?.amount ?? null, null);
  assertEquals(line('CUSTOMS_EXPORT')?.amount, 0); assert(!toConfirm(line('CUSTOMS_EXPORT')));
  assertEquals(saved.total_ht, 1000);
}));
Deno.test('T4 — « Tarif à confirmer » à 0 n\'est jamais une gratuité, quel que soit le sens', async () => fixture(async s => {
  firmExport(s); s.tables.quote_cases[0].request_type = 'SEA_FCL_IMPORT'; setFact(s, 'service.package', 'DAP_PROJECT_IMPORT');
  s.tables.pricing_service_catalogue = [catalogue('SURVEY', 0, { description: 'Tarif à confirmer' })]; assertEquals((await price(s, 'SURVEY')).line.rate, null);
  s.tables.pricing_service_catalogue = [catalogue('SURVEY', 0, { description: 'Offert' })]; assertEquals((await price(s, 'SURVEY')).line.rate, 0);
}));

// ───────────────────────────── T5 : pannes ─────────────────────────────
Deno.test('T5 — panne du chiffrage sans aucun montant : échec, statut restauré, relance complète sans doublon', async () => fixture(async s => {
  firmAir(s); s.failService = true;
  const failed = await s.invoke('run-pricing', { case_id: 'fixture-case', allow_provisional: false });
  assert(failed.status >= 400, JSON.stringify(failed.body));
  assert(s.tables.pricing_runs.every(r => r.status !== 'success')); assertEquals(s.tables.quote_cases[0].status, 'ACK_READY_FOR_PRICING');
  s.failService = false; const { saved } = await ok(s); assertEquals(saved.total_ht, 19900);
}));
Deno.test('T5 — panne avec montants déjà établis : résultat partiel qualifié, services listés, relance sans cumul', async () => fixture(async s => {
  firmAir(s); s.failService = true;
  s.engineResponse!.lines = [{ id: 'duties_total', bloc: 'debours', category: 'Droits & Taxes', description: 'D', amount: 5000, currency: 'FCFA', source: { type: 'CALCULATED', reference: 'S', confidence: 1 } }];
  Object.assign(s.engineResponse!.totals, { debours: 5000, ddp: 5000 });
  const { saved, line } = await ok(s);
  assertEquals(saved.total_ht, 5000); assertEquals(saved.outputs_json.quoteQualification.level, 'partial');
  for (const key of ['AIR_HANDLING', 'TRUCKING', 'CUSTOMS_DAKAR', 'AGENCY']) { assertEquals(line(key)?.amount, null, key); assert(toConfirm(line(key)), key); }
  s.failService = false; s.tables.quote_cases[0].status = 'ACK_READY_FOR_PRICING';
  const again = await ok(s); assertEquals(again.saved.total_ht, 24900);
}));
for (const mode of ['malformed', 'incomplete', 'duplicate']) Deno.test(`T5 — réponse ${mode} : aucun service demandé ne disparaît en silence`, async () => fixture(async s => {
  firmAir(s); s.serviceMode = mode; const r = await run(s);
  if (r.result.status !== 200) { assert(r.saved.status !== 'success'); return; }
  for (const key of ['AIR_HANDLING', 'TRUCKING', 'CUSTOMS_DAKAR', 'AGENCY']) assert(r.line(key), key);
  assertEquals(r.saved.outputs_json.quoteQualification.level, 'partial'); assertEquals(r.saved.total_ht, visibleSum(r.saved.tariff_lines));
}));
Deno.test('T5 — multi-lot : panne totale = échec, jamais des lots « réussis » à zéro', async () => fixture(async s => {
  twoLots(s); s.failService = true;
  const failed = await s.invoke('run-pricing', { case_id: 'fixture-case', allow_provisional: false });
  assert(failed.status >= 400 || failed.body.success === false, JSON.stringify(failed.body));
  assert(s.tables.pricing_runs.every(r => r.status !== 'success'));
}));
for (const table of ['pricing_service_catalogue', 'pricing_client_overrides', 'service_quantity_rules', 'fee_rules', 'pricing_modifiers', 'local_transport_rates']) {
  Deno.test(`T5 — ${table} illisible : erreur, jamais une table supposée vide`, async () => fixture(async s => {
    firmExport(s); s.tables.pricing_service_catalogue = [catalogue('PORT_CHARGES', 1000)]; s.failTable = table;
    assert((await price(s, 'PORT_CHARGES')).status >= 500);
  }));
}

// ───────────────────────────── T7 : une fois, et une seule ─────────────────────────────
Deno.test('T7 — scénario de référence : 19 900 HT, chaque prestation ferme comptée une fois', async () => fixture(async s => {
  firmAir(s); const { saved } = await ok(s);
  assertEquals(saved.tariff_lines.map((l: Row) => [l.category, l.amount]).sort(), [['AGENCY', 400], ['AIR_HANDLING', 19000], ['CUSTOMS_DAKAR', 300], ['TRUCKING', 200]]);
  assertEquals([saved.total_ht, saved.total_ttc], [19900, 20026]);
}));
Deno.test('T7 — informative, à confirmer, remplacée : affichées, jamais additionnées', async () => fixture(async s => {
  firmAir(s);
  s.engineResponse!.lines = [
    { id: 'info', bloc: 'operationnel', category: 'Magasinage', description: 'Franchise', amount: 0, currency: 'FCFA', source: { type: 'OFFICIAL', reference: 'S', confidence: 1 } },
    { id: 'pending', bloc: 'operationnel', category: 'Surestaries', description: 'À confirmer', amount: 7777, currency: 'FCFA', source: { type: 'TO_CONFIRM', reference: 'S', confidence: 0 } }];
  const { saved } = await ok(s); assertEquals(saved.total_ht, 19900); assertEquals(saved.tariff_lines.length, 6);
}));
Deno.test('T7 — un nouveau calcul ne cumule pas le précédent ; total = lignes confirmées, mono et multi-lot', async () => {
  for (const prepare of [firmAir, twoLots]) await fixture(async s => {
    prepare(s); const first = await ok(s); s.tables.quote_cases[0].status = 'ACK_READY_FOR_PRICING'; const second = await ok(s);
    assertEquals(second.saved.total_ht, first.saved.total_ht); assertEquals(second.saved.total_ht, visibleSum(second.saved.tariff_lines)); assert(second.saved.total_ht > 0);
  });
});
Deno.test('T7 — la version émise reprend le total et les lignes du calcul, et reste inchangée après un nouveau calcul', async () => fixture(async s => {
  firmAir(s); const { saved } = await ok(s);
  const created = await s.invoke('generate-quotation-version', { case_id: 'fixture-case', pricing_run_id: saved.id });
  assertEquals(created.status, 200, JSON.stringify(created.body));
  const version = s.tables.quotation_versions[0], frozen = JSON.stringify(version.snapshot);
  assertEquals(version.snapshot.totals.total_ht, 19900);
  assertEquals(version.snapshot.lines.reduce((n: number, l: Row) => n + Number(l.amount), 0), 19900);
  s.tables.pricing_service_catalogue.forEach(c => { c.base_price *= 2; }); s.tables.quote_cases[0].status = 'ACK_READY_FOR_PRICING'; await run(s);
  assertEquals(JSON.stringify(s.tables.quotation_versions[0].snapshot), frozen);
}));

// ───────────────────────────── T8 : validité, hors moteur ─────────────────────────────
Deno.test('T8 — redevance PAD export : en vigueur chiffrée, périmée, future ou contradictoire jamais servie', async () => fixture(async s => {
  firmExport(s); s.tables.pricing_service_catalogue = []; setFact(s, 'cargo.pad_category', 'T02');
  const pad = (id: string, amount: number, effective_date: string, expiry_date: string | null = null): Row => ({ id, provider: 'PAD', category: 'DROIT_PASSAGE', operation_type: 'EXPORT', cargo_type: 'CONTENEUR',
    classification: 'T02', amount, unit: 'tonne', is_active: true, evidence_level: 'official', effective_date, expiry_date, source_document: 'SYNTHETIC' });
  const rate = async (...rows: Row[]) => { s.tables.port_tariffs = rows; return (await price(s, 'PORT_CHARGES')).line.rate; };
  assertEquals(await rate(pad('a', 10, '2024-01-01')), 250);
  assertEquals(await rate(pad('a', 10, '2024-01-01'), pad('b', 20, '2025-01-01'), pad('c', 90, '2999-01-01')), 500);
  assertEquals(await rate(pad('a', 10, '2019-01-01', '2020-12-31')), null);
  assertEquals(await rate(pad('a', 10, '2024-01-01'), pad('b', 20, '2024-01-01')), null);
}));
Deno.test('T8 — frais armateur ajoutés par run-pricing : version en vigueur seulement, comptée une fois', async () => fixture(async s => {
  firmAir(s); s.tables.quote_cases[0].request_type = 'SEA_FCL_IMPORT'; setFact(s, 'carrier.name', 'MSC');
  s.tables.terminal_designation_aliases = []; s.tables.terminal_designation_suggestions = []; s.tables.terminal_designations = []; s.tables.terminal_tariff_codes = [];
  s.engineResponse!.lines = [{ id: 'thc', bloc: 'operationnel', category: 'Terminal (DPW)', description: 'THC', amount: 1000, currency: 'FCFA', source: { type: 'OFFICIAL', reference: 'S', confidence: 1 } }];
  Object.assign(s.engineResponse!.totals, { operationnel: 1000, dap: 1000, ddp: 1000 });
  const template = (default_amount: number, effective_date: string): Row => ({ carrier: 'MSC', charge_code: 'DOCS', charge_name: 'Documentation', calculation_method: 'PER_BL', default_amount, currency: 'XOF', operation_type: 'ALL',
    evidence_level: 'official', is_active: true, is_variable: false, effective_date, source_documents: ['SYNTHETIC'], base_reference: null, notes: null });
  s.tables.carrier_billing_templates = []; const base = Number((await ok(s)).saved.total_ht);
  for (const [rows, expected] of [[[template(100, '2023-01-01'), template(150, '2024-01-01')], 150], [[template(100, '2999-01-01')], null], [[template(1, '2024-01-01'), template(2, '2024-01-01')], null]] as const) {
    s.tables.carrier_billing_templates = [...rows]; s.tables.quote_cases[0].status = 'ACK_READY_FOR_PRICING';
    const { saved } = await ok(s), found = saved.tariff_lines.filter((l: Row) => l.category === 'MSC_DOCS');
    assertEquals(found.map((l: Row) => l.amount), [expected]); assertEquals(saved.total_ht, base + (expected ?? 0));
  }
}));

// ───────────────────────────── T9 : provisions estimatives ─────────────────────────────
Deno.test('T9 — la provision de magasinage reste visible, sourcée et hors du total', async () => fixture(async s => {
  firmAir(s); s.tables.quote_cases[0].request_type = 'SEA_FCL_IMPORT';
  setFact(s, 'cargo.description', 'SYNTHETIC GOODS'); setFact(s, 'cargo.weight_kg', 100000);
  s.engineResponse!.lines = [{ id: 'thc', bloc: 'operationnel', category: 'Terminal (DPW)', description: 'THC', amount: 1000, currency: 'FCFA', source: { type: 'OFFICIAL', reference: 'S', confidence: 1 } }];
  Object.assign(s.engineResponse!.totals, { operationnel: 1000, dap: 1000, ddp: 1000 });
  s.tables.terminal_designation_aliases = []; s.tables.terminal_designation_suggestions = []; s.tables.terminal_tariff_codes = [];
  s.tables.terminal_designations = [{ id: 'd', designation_label: 'SYNTHETIC GOODS', storage_code_p1: 'S1', unit_basis: 'T', terminal_provider: 'dakar_terminal' }];
  const before = (await ok(s)).saved; s.tables.quote_cases[0].status = 'ACK_READY_FOR_PRICING';
  s.tables.terminal_tariff_codes = [{ code: 'S1', amount_per_unit: 100, unit_basis: 'T', currency: 'XOF', evidence_level: 'official', source_document: 'SYNTHETIC', period: 'P1', tariff_type: 'storage', terminal_provider: 'dakar_terminal' }];
  const { saved, line } = await ok(s), estimate = line('TERMINAL_STORAGE_PROVISION_ESTIMATE');
  assert(Number(estimate?.amount) > 0); assert(toConfirm(estimate)); assertEquals(estimate?.source.reserve_code, 'ESTIMATE_NOT_VALIDATED');
  assertEquals([saved.total_ht, saved.total_ttc], [before.total_ht, before.total_ttc]); assert(Number(saved.total_ht) >= 1000);
}));

// ───────────────────────────── Moteur réel : T3, T4, T6, T8 ─────────────────────────────
function database(tables: Record<string, Row[]>, failing: string | null = null) {
  return { from: (table: string) => {
    let rows = [...(tables[table] ?? [])], single = false;
    const q: Row = new Proxy({}, { get: (_t, name) => {
      if (name === 'then') return (done: (v: unknown) => void) => done(table === failing ? { data: null, count: null, error: { message: 'SYNTHETIC READ FAILURE' } }
        : { data: single ? rows[0] ?? null : rows, count: rows.length, error: null });
      return (key: string, value: unknown) => {
        if (name === 'eq') rows = rows.filter(r => r[key] === value);
        if (name === 'in') rows = rows.filter(r => (value as unknown[]).includes(r[key]));
        if (name === 'like') rows = rows.filter(r => String(r[key]).startsWith(String(value).replace(/%$/, '')));
        if (name === 'ilike') rows = rows.filter(r => String(r[key]).toLowerCase().includes(String(value).replaceAll('%', '').toLowerCase()));
        if (name === 'or' && table === 'hs_codes') rows = rows.filter(r => key.split(',').some(t => { const [k, , v] = t.split('.'); return r[k] === v; }));
        if (name === 'single' || name === 'maybeSingle') single = true;
        return q;
      };
    } });
    return q;
  } };
}
const hs = (code: string, extra: Row = {}): Row => ({ ...Object.fromEntries(HS_TAX_FIELDS.map(k => [k, 0])), code, code_normalized: code, dd: 10, bic: false, mercurialis: false, tax_profile_status: 'legacy', ...extra });
const promad = { code: 'PROMAD', rate: 0, is_active: true, effective_date: '2024-01-01' };
type EngineRequest = Parameters<typeof generateQuotationLines>[1];
const air: EngineRequest = { finalDestination: 'Dakar', transportMode: 'aerien', incoterm: 'DDP', cargoType: 'general', cargoValue: 100000, cargoCurrency: 'XOF' } as EngineRequest;
const sea = { ...air, transportMode: 'maritime', incoterm: 'DAP', containers: [{ type: '20DV', quantity: 2 }] } as EngineRequest;
const mali = { ...sea, finalDestination: 'Bamako, Mali' } as EngineRequest;
const engine = async (tables: Record<string, Row[]>, request: EngineRequest, ...rest: [null?, boolean?]) => (await generateQuotationLines(database(tables), request, ...rest)) as unknown as { lines: Row[]; warnings: string[]; dutyBreakdown: Row[] };
const duties = (out: { lines: Row[] }) => out.lines.find(l => String(l.id).startsWith('duties_'))!;

Deno.test('T6 — un article sans tarif douanier : total sans montant, article cité, sous-total connu informatif', async () => {
  const out = await engine({ hs_codes: [hs('1111111111')], tax_rates: [promad] }, { ...air, hsCode: '1111111111,9999999999' });
  const line = duties(out); assertEquals(line.amount, null); assertEquals(line.source.type, 'TO_CONFIRM'); assertEquals(line.source.reserve_code, 'CUSTOMS_ARTICLES_MISSING');
  assertStringIncludes(line.source.note, '9999999999'); assertStringIncludes(line.notes, 'Sous-total partiel');
  assertEquals(out.dutyBreakdown.map(d => d.hs_code), ['1111111111']);
});
Deno.test('T6 — témoin : tous les articles connus restent calculés, y compris un vrai taux nul', async () => {
  const out = await engine({ hs_codes: [hs('1111111111'), hs('2222222222', { dd: 0 })], tax_rates: [promad] }, { ...air, hsCode: '1111111111,2222222222' });
  assertEquals([duties(out).amount, duties(out).source.type], [5000, 'CALCULATED']);
  const free = await engine({ hs_codes: [hs('2222222222', { dd: 0 })], tax_rates: [promad] }, { ...air, hsCode: '2222222222' });
  assertEquals([duties(free).amount, duties(free).source.type], [0, 'CALCULATED']);
});
Deno.test('T6 — un article détaillé sans code HS rend le total incomplet', async () => {
  const out = await engine({ hs_codes: [hs('1111111111')], tax_rates: [promad] }, { ...air, hsCode: '1111111111',
    articlesDetail: [{ hs_code: '1111111111', value: 60000, currency: 'XOF' }, { hs_code: '', value: 40000, currency: 'XOF', description: 'SANS CODE' }] } as EngineRequest);
  assertEquals(duties(out).amount, null); assertStringIncludes(duties(out).source.note, 'SANS CODE'); assertEquals(out.dutyBreakdown[0].caf, Math.round(out.dutyBreakdown[0].dd_amount * 10));
  assert(out.dutyBreakdown[0].caf < 70000, 'la valeur de l\'article manquant n\'est pas reportée sur l\'article connu');
});
Deno.test('T6 — l\'exonération justifiée d\'un régime est conservée ; un régime introuvable n\'est pas ferme', async () => {
  const tables = { hs_codes: [hs('1111111111')], tax_rates: [promad], customs_regimes: [{ code: 'EXO', name: 'SYNTHETIC', is_active: true, dd: false }] };
  assertEquals([duties(await engine(tables, { ...air, hsCode: '1111111111', regimeCode: 'EXO' })).amount, duties(await engine(tables, { ...air, hsCode: '1111111111', regimeCode: 'EXO' })).source.type], [0, 'CALCULATED']);
  const unknown = duties(await engine(tables, { ...air, hsCode: '1111111111', regimeCode: 'ABSENT' }));
  assertEquals([unknown.source.type, unknown.source.reserve_code], ['TO_CONFIRM', 'CUSTOMS_REGIME_UNKNOWN']);
});
Deno.test('T4 — taux PROMAD absent ou valeur marchandise inconnue : droits inconnus, pas minorés', async () => {
  const known = { hs_codes: [hs('1111111111')] };
  assertEquals(duties(await engine(known, { ...air, hsCode: '1111111111' })).amount, null);
  assertEquals(duties(await engine({ ...known, tax_rates: [promad] }, { ...air, hsCode: '1111111111' })).amount, 10000);
  const noValue = await engine({ ...known, tax_rates: [promad] }, { ...air, cargoValue: 1, hsCode: '1111111111' }, null, true);
  assertEquals(duties(noValue).amount, null); assertEquals(noValue.dutyBreakdown, []);
});
const portRow = (amount: number, effective_date: string | null, expiry_date: string | null = null): Row => ({ provider: 'PAD', category: 'REDEVANCE_VARIABLE', operation_type: 'IMPORT', cargo_type: 'CONTENEUR_20',
  amount, is_active: true, evidence_level: 'official', effective_date, expiry_date, source_document: 'SYNTHETIC' });
const fee = async (rows: Row[]) => (await engine({ port_tariffs: rows }, sea)).lines.find(l => String(l.id).startsWith('redevance_'));
Deno.test('T8 — tarif portuaire périmé, futur, sans date ou contradictoire : à confirmer', async () => {
  for (const rows of [[portRow(1111, '2019-01-01', '2020-12-31')], [portRow(1111, '2999-01-01')], [portRow(1111, null)], [portRow(1, '2024-01-01'), portRow(2, '2024-01-01')]]) {
    const line = await fee(rows); assertEquals([line?.amount, line?.source.type], [null, 'TO_CONFIRM'], JSON.stringify(rows));
  }
});
Deno.test('T8 — témoin : le tarif en vigueur est servi, le plus récent remplace l\'ancien sans s\'y ajouter', async () => {
  assertEquals((await fee([portRow(1111, '2024-01-01')]))?.amount, 2222);
  assertEquals((await fee([portRow(1111, '2019-01-01', '2020-12-31'), portRow(100, '2021-01-01'), portRow(300, '2024-01-01'), portRow(900, '2999-01-01')]))?.amount, 600);
  assertEquals(await fee([]), undefined);
});
const charge = (default_amount: number, effective_date: string | null, extra: Row = {}): Row => ({ carrier: 'GENERIC', operation_type: 'IMPORT', is_active: true, evidence_level: 'official', currency: 'XOF',
  calculation_method: 'PER_BL', default_amount, charge_code: 'DOC', charge_name: 'Documentation', effective_date, ...extra });
Deno.test('T8 — frais armateur : seule la version en vigueur compte, une fois', async () => {
  const amounts = async (rows: Row[]) => (await engine({ carrier_billing_templates: rows }, sea)).lines.filter(l => String(l.id).startsWith('carrier_')).map(l => l.amount);
  assertEquals(await amounts([charge(100, '2023-01-01'), charge(150, '2024-01-01'), charge(999, '2999-01-01')]), [150]);
  assertEquals(await amounts([charge(100, '2999-01-01')]), [null]);
  assertEquals(await amounts([charge(100, '2024-01-01'), charge(100, '2024-01-01')]), [100]);
  assertEquals(await amounts([charge(100, '2024-01-01'), charge(120, '2024-01-01')]), [null]);
  assertEquals((await amounts([charge(100, '2024-01-01'), charge(7, '2024-01-01', { charge_code: 'ISPS', charge_name: 'ISPS' })])).sort(), [100, 7]);
});
Deno.test('T8 — franchise de magasinage périmée ou contradictoire : aucune gratuité présumée', async () => {
  const franchise = (free_days: number, effective_date: string): Row => ({ provider: 'PAD', cargo_type: 'FCL', container_type: '20DV', free_days, rate_per_day: 10, rate_unit: 'X', is_active: true, effective_date, expiry_date: null });
  const amount = async (rows: Row[]) => (await engine({ warehouse_franchise: rows }, sea)).lines.find(l => l.id === 'warehouse_franchise')?.amount;
  assertEquals([await amount([franchise(10, '2024-01-01')]), await amount([franchise(10, '2999-01-01')]), await amount([franchise(10, '2024-01-01'), franchise(15, '2024-01-01')])], [0, null, null]);
});
Deno.test('T8 — Mali : frontière et terminal périmés ou sans prix 40\' restent à confirmer ; en vigueur, ils sont chiffrés', async () => {
  const border = (amount_20ft: number | null, amount_40ft: number | null, effective_date: string): Row => ({ country: 'MALI', corridor: 'KIDIRA_DIBOLI', charge_code: 'B', charge_name: 'B', amount_20ft, amount_40ft, currency: 'XOF', is_active: true, effective_date });
  const terminal = (effective_date: string, extra: Row = {}): Row => ({ country: 'MALI', terminal_name: 'K', charge_code: 'T', charge_name: 'T', calculation_method: 'PER_TONNE', rate_per_tonne: 10, currency: 'XOF', is_active: true, effective_date, ...extra });
  const amounts = async (tables: Record<string, Row[]>, request = mali) => (await engine(tables, request)).lines.filter(l => ['border', 'terminal'].includes(l.bloc)).map(l => l.amount);
  const big = { ...mali, containers: [{ type: '40HC', quantity: 1 }], cargoWeight: 5 } as EngineRequest;
  assertEquals(await amounts({ border_clearing_rates: [border(100, 200, '2024-01-01')], destination_terminal_rates: [terminal('2024-01-01')] }, big), [200, 50]);
  assertEquals(await amounts({ border_clearing_rates: [border(100, null, '2024-01-01')], destination_terminal_rates: [terminal('2999-01-01')] }, big), [null, null]);
  assertEquals(await amounts({ destination_terminal_rates: [terminal('2024-01-01')] }), [null], 'poids inconnu : poste visible');
});
Deno.test('T8/T4 — transport Mali : formule en vigueur exigée, prix du carburant jamais inventé', async () => {
  const zone = { zone_name: 'Bamako', is_accessible: true, distance_from_dakar_km: 1000, security_level: 'LOW', security_surcharge_percent: 0, estimated_transit_days: 2 };
  const formula = { corridor: 'DAKAR_MALI', container_type: '20DV', base_rate_per_km: '10', fixed_costs: '500', fuel_reference_price: '100', is_active: true, effective_date: '2024-01-01', expiry_date: null };
  const fuel = { country: 'MALI', fuel_type: 'DIESEL', price_per_liter: '150' };
  const transport = async (tables: Record<string, Row[]>) => (await engine({ mali_transport_zones: [zone], ...tables }, mali)).lines.filter(l => l.category === 'Transport Mali').map(l => l.amount);
  assertEquals(await transport({ transport_rate_formula: [formula], fuel_price_tracking: [fuel] }), [21000, 4200]);
  assertEquals(await transport({ transport_rate_formula: [formula] }), [21000, null]);
  assertEquals(await transport({ transport_rate_formula: [{ ...formula, expiry_date: '2024-12-31' }], fuel_price_tracking: [fuel] }), [null]);
});
Deno.test('T3 — moteur : une ligne en devise étrangère est réservée avec son montant d\'origine', async () => {
  const rate: Row = { country: 'MALI', corridor: 'KIDIRA_DIBOLI', charge_code: 'B', charge_name: 'B', amount_20ft: 100, amount_40ft: 100, currency: 'EUR', is_active: true, effective_date: '2024-01-01' };
  const line = (await engine({ border_clearing_rates: [rate] }, mali)).lines.find(l => l.bloc === 'border')!;
  assertEquals([line.amount, line.currency, line.source.type, line.source.reserve_code], [200, 'EUR', 'TO_CONFIRM', 'FOREIGN_CURRENCY_NOT_CONVERTED']);
});
Deno.test('T2 — moteur : nombre de conteneurs absent = prestations réservées, pas un conteneur supposé', async () => {
  const { containers: _none, ...base } = sea as Row;
  const lines = (await engine({ port_tariffs: [portRow(1000, '2024-01-01')] }, { ...base, containerType: '20DV' } as EngineRequest)).lines;
  assert(lines.some(l => l.id === 'container_quantity_missing' && l.amount === null)); assert(!lines.some(l => String(l.id).startsWith('redevance_')));
});
for (const table of ['port_tariffs', 'carrier_billing_templates', 'customs_regimes', 'tax_rates']) Deno.test(`T5 — moteur : ${table} illisible interrompt le calcul`, async () => {
  await assertRejects(() => generateQuotationLines(database({ hs_codes: [hs('1111111111')] }, table), { ...air, hsCode: '1111111111', regimeCode: 'X' }), Error, 'TARIFF_READ_FAILED');
});
