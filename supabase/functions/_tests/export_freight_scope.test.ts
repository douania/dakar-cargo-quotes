// Lot 2.2 bis — F12 : l'offre de fret d'un export n'est exigée que si le fret est dans le périmètre. Vrais
// ensureExportSeaFreightPartnerOrchestration, run-pricing et price-service-lines, sur le même dossier fictif en mémoire.
import { assert, assertEquals, assertStringIncludes } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { fact, fixture, type Row, type State } from './pricing-recipe-fixture.ts';

const flag = Deno.env.get('BUILD_CASE_PUZZLE_DISABLE_SERVE'); Deno.env.set('BUILD_CASE_PUZZLE_DISABLE_SERVE', '1');
const { ensureExportSeaFreightPartnerOrchestration: orchestrate, EXPORT_SEA_FREIGHT_PARTNER_GAP_KEY: GAP } = await import('../build-case-puzzle/index.ts');
if (flag === undefined) Deno.env.delete('BUILD_CASE_PUZZLE_DISABLE_SERVE'); else Deno.env.set('BUILD_CASE_PUZZLE_DISABLE_SERVE', flag);

const CASE = 'fixture-case';
function dossier(s: State, pkg = 'EXPORT_SENEGAL') {
  s.tables.quote_cases[0].status = 'ACK_READY_FOR_PRICING'; s.tables.quote_cases[0].request_type = pkg === 'EXPORT_SENEGAL' ? 'SEA_FCL_EXPORT' : 'SEA_FCL_IMPORT';
  s.tables.quote_gaps = []; s.tables.case_timeline_events = [];
  s.tables.quote_facts = [fact('service.package', pkg), fact('routing.incoterm', 'FOB'), fact('routing.final_destination', 'Dakar'), fact('cargo.weight_kg', 25000),
    fact('cargo.description', 'SYNTHETIC GOODS'), fact('cargo.containers', [{ type: '20DV', quantity: 1 }])];
  s.engineResponse = { success: true, lines: [], totals: { operationnel: 0, honoraires: 0, debours: 0, border: 0, terminal: 0, dap: 0, ddp: 0 }, metadata: {}, warnings: [] };
}
const scope = (s: State, overrides: Row) => { s.tables.quote_facts = [...s.tables.quote_facts.filter(f => f.fact_key !== 'service.overrides'), fact('service.overrides', overrides, 'operator')]; };
const REMOVED = { add: [], remove: ['SEA_FREIGHT'] };
/** Relance de l'analyse, avec le vrai client Supabase ; seul le statut par défaut de la base est reproduit. */
const analyse = async (s: State) => {
  const client = createClient('https://fixture.invalid', 'fixture-service', { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const result = await orchestrate({ case_id: CASE, serviceClient: client }); s.tables.quote_gaps.forEach(g => g.status ??= 'open'); return result;
};
const openGaps = (s: State) => s.tables.quote_gaps.filter(g => g.status === 'open').map(g => g.gap_key);
const price = (s: State) => s.invoke('run-pricing', { case_id: CASE, allow_provisional: false });
const refused = async (s: State, error: string) => { const r = await price(s); assertEquals([r.status, r.body.error], [400, error]); assertEquals(s.tables.pricing_runs, []); };
const priced = async (s: State) => { const r = await price(s); assertEquals(r.status, 200, JSON.stringify(r.body)); return s.tables.pricing_runs.at(-1)!; };
const keys = (saved: Row) => (saved.tariff_lines as Row[]).map(l => l.service_code ?? l.service_key ?? l.id);
const request = (status: string, purpose = 'freight_rate', id = 'req-1'): Row => ({ id, case_id: CASE, purpose, status, is_selected: false, partner_name: 'SYNTHETIC' });
const reply = (validation_status: string, fact_key = 'cargo.freight_cost', request_id = 'req-1'): Row => ({ id: `r-${request_id}-${fact_key}`, case_id: CASE, request_id, fact_key, validation_status, proposed_value_number: 1200 });

Deno.test('F12 — témoin : fret inclus sans offre, un blocage et une seule demande, chiffrage refusé', async () => fixture(async s => {
  dossier(s); const first = await analyse(s); assertEquals([first.gapCreated, first.requestCreated], [true, true]);
  await analyse(s); assertEquals(openGaps(s), [GAP]); assertEquals(s.tables.external_quote_requests.map(r => [r.purpose, r.status]), [['freight_rate', 'draft']]);
  await refused(s, 'Blocking gaps still open');
}));
Deno.test('F12 — témoin : fret inclus avec une offre validée, aucun blocage', async () => fixture(async s => {
  dossier(s); s.tables.external_quote_requests = [request('facts_validated')]; s.tables.external_quote_response_facts = [reply('validated')];
  const r = await analyse(s); assertEquals([r.coveredByPartnerFact, r.gapCreated, r.requestCreated], [true, false, false]); assertEquals(openGaps(s), []); await priced(s);
}));
Deno.test('F12 — fret retiré avant l\'analyse : ni blocage, ni demande partenaire, les autres services sont chiffrés', async () => fixture(async s => {
  dossier(s); scope(s, REMOVED); const r = await analyse(s); assertEquals([r.gapCreated, r.requestCreated], [false, false]);
  assertEquals([openGaps(s), s.tables.external_quote_requests], [[], []]);
  const saved = await priced(s); const all = JSON.stringify(saved.tariff_lines); assert(!all.includes('SEA_FREIGHT')); assertStringIncludes(all, 'CUSTOMS_EXPORT'); assertStringIncludes(all, 'THC_EXPORT');
}));
Deno.test('F12 — retrait après le blocage et le brouillon : le chiffrage passe sans relancer l\'analyse, brouillon conservé', async () => fixture(async s => {
  dossier(s); await analyse(s); const draft = structuredClone(s.tables.external_quote_requests); scope(s, REMOVED);
  const saved = await priced(s); assert(!JSON.stringify(keys(saved)).includes('SEA_FREIGHT')); assertEquals(s.tables.external_quote_requests, draft);
}));
Deno.test('F12 — retrait puis nouvelle analyse : l\'ancien blocage est clos avec sa raison, brouillon intact, sans doublon', async () => fixture(async s => {
  dossier(s); await analyse(s); const draft = structuredClone(s.tables.external_quote_requests); scope(s, REMOVED);
  const r = await analyse(s); assertEquals([r.gapResolved, r.requestCreated], [true, false]); assertEquals(openGaps(s), []); assertEquals(s.tables.quote_gaps[0].status, 'resolved'); assert(s.tables.quote_gaps[0].resolved_at);
  const trace = s.tables.case_timeline_events.filter(e => e.event_type === 'gap_resolved'); assertEquals(trace.length, 1); assertEquals(trace[0].event_data.gap_key, GAP); assertStringIncludes(trace[0].event_data.reason, 'SEA_FREIGHT');
  await analyse(s); assertEquals(s.tables.case_timeline_events.filter(e => e.event_type === 'gap_resolved').length, 1); assertEquals(s.tables.external_quote_requests, draft); await priced(s);
}));
Deno.test('F12 — demande envoyée et réponse reçue : conservées telles quelles, sans bloquer le reste', async () => {
  for (const status of ['sent', 'response_received', 'partially_validated']) await fixture(async s => {
    dossier(s); scope(s, REMOVED); s.tables.external_quote_requests = [request(status)]; s.tables.external_quote_response_facts = [reply('proposed'), reply('proposed', 'cargo.freight_currency')];
    const before = structuredClone([s.tables.external_quote_requests, s.tables.external_quote_response_facts]); await analyse(s); await priced(s);
    assertEquals([s.tables.external_quote_requests, s.tables.external_quote_response_facts], before, status);
  });
});
Deno.test('F12 — plusieurs offres de fret validées sans choix : bloquant si le fret est inclus, sans objet s\'il est retiré', async () => {
  for (const removed of [false, true]) await fixture(async s => {
    dossier(s); if (removed) scope(s, REMOVED); s.tables.external_quote_requests = [request('facts_validated'), request('facts_validated', 'freight_rate', 'req-2')];
    s.tables.external_quote_response_facts = [reply('validated'), reply('validated', 'cargo.freight_cost', 'req-2')]; await analyse(s);
    if (removed) await priced(s); else await refused(s, 'Selected partner offer mismatch');
  });
});
Deno.test('F12 — réintroduction volontaire : exigence rétablie, demande existante réutilisée', async () => fixture(async s => {
  dossier(s); await analyse(s); scope(s, REMOVED); await analyse(s); scope(s, { add: ['SEA_FREIGHT'], remove: ['SEA_FREIGHT'] });
  const r = await analyse(s); assertEquals([r.gapCreated, r.requestCreated, r.requestAlreadyExists], [true, false, true]);
  assertEquals(openGaps(s), [GAP]); assertEquals(s.tables.external_quote_requests.length, 1); await refused(s, 'Blocking gaps still open');
  // Même sans nouvelle analyse, le brouillon redevient une demande en cours.
  s.tables.quote_gaps = []; scope(s, { add: [], remove: [] }); await refused(s, 'Open communication loops still pending');
}));
Deno.test('F12 — fret retiré : les autres protections de l\'export restent actives', async () => {
  const cases: Array<[string, (s: State) => void, string]> = [
    ['autre blocage', s => s.tables.quote_gaps.push({ id: 'g', case_id: CASE, gap_key: 'cargo.document_coverage', is_blocking: true, status: 'open' }), 'Blocking gaps still open'],
    ['autre demande partenaire', s => { s.tables.external_quote_requests = [request('sent', 'handling')]; }, 'Open communication loops still pending'],
    ['réponse sans rapport avec le fret', s => { s.tables.external_quote_requests = [request('response_received')]; s.tables.external_quote_response_facts = [reply('proposed', 'pricing.thc_export')]; }, 'Open communication loops still pending'],
    ['fret proposé dans une autre demande', s => { s.tables.external_quote_requests = [request('closed', 'handling')]; s.tables.external_quote_response_facts = [reply('proposed')]; }, 'Open communication loops still pending'],
  ];
  for (const [, prepare, error] of cases) await fixture(async s => { dossier(s); scope(s, REMOVED); prepare(s); await analyse(s); await refused(s, error); });
});
Deno.test('F12 — retrait d\'un autre service ou ajustement illisible : le fret reste exigé', async () => {
  for (const overrides of [{ add: [], remove: ['VGM_WEIGHING'] }, { add: null, remove: 'SEA_FREIGHT' }]) await fixture(async s => {
    dossier(s); scope(s, overrides); await analyse(s); assertEquals(openGaps(s), [GAP]); await refused(s, 'Blocking gaps still open');
  });
});
Deno.test('F12 — témoin import : ni l\'analyse ni le chiffrage ne changent, une demande de fret ouverte bloque toujours', async () => fixture(async s => {
  dossier(s, 'DAP_PROJECT_IMPORT'); scope(s, REMOVED); s.tables.external_quote_requests = [request('draft')];
  const r = await analyse(s); assertEquals([r.gapCreated, r.gapResolved, r.requestCreated], [false, false, false]); assertEquals(openGaps(s), []);
  const result = await price(s); assertEquals([result.status, result.body.error], [400, 'Open communication loops still pending']);
}));
