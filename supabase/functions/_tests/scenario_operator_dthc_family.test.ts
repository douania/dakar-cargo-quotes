// Lot 2.2 bis — F11 : la famille de manutention décidée par l'opérateur survit au scénario. Vrais handlers
// run-scenario-pricing et quotation-engine reliés entre eux en mémoire ; tarifs et dossiers fictifs.
import { assert, assertEquals, assertStringIncludes } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { DPW_DTHC_SOURCE_DOCUMENT } from '../_shared/dpw-dthc-tariff.ts';
import { handleRequest as scenario } from '../run-scenario-pricing/index.ts';
import { withoutExternalAttempts } from './edge-handler-fixture.ts';
import type { Row } from './pricing-recipe-fixture.ts';

const flag = Deno.env.get('QUOTATION_ENGINE_DISABLE_SERVE'); Deno.env.set('QUOTATION_ENGINE_DISABLE_SERVE', '1');
const { handleRequest: engine } = await import('../quotation-engine/index.ts');
if (flag === undefined) Deno.env.delete('QUOTATION_ENGINE_DISABLE_SERVE'); else Deno.env.set('QUOTATION_ENGINE_DISABLE_SERVE', flag);

const CASE = '11111111-1111-4111-8111-111111111111', SCENARIO = '22222222-2222-4222-8222-222222222222', HASH = 'a'.repeat(64), HOST = 'https://fixture.invalid';
const thc = (cargo_type: string, classification: string, amount: number, surcharge_percent = 0): Row => ({ id: cargo_type, provider: 'DPW', category: 'THC', operation_type: 'IMPORT', unit: 'EVP', cargo_type, classification, amount,
  surcharge_percent, source_document: DPW_DTHC_SOURCE_DOCUMENT, effective_date: '2025-01-01', expiry_date: null, is_active: true, evidence_level: 'official' });
const TARIFFS = [thc('BASIC', 'Produits de base', 70000), thc('STANDARD', 'Produits standards', 155000), thc('REEFER', 'Conteneurs frigorifiques', 170500),
  thc('DANGEROUS', 'Produits dangereux (IMDG classe 1-9)', 155000, 50), thc('SPECIAL', 'Conteneurs spéciaux', 200000)];
const fact = (fact_key: string, value: unknown, source_type = 'email_body', is_validated = false): Row => ({ id: fact_key, fact_key, fact_category: null, is_validated, source_type, confidence: 1,
  value_text: typeof value === 'string' ? value : null, value_number: typeof value === 'number' ? value : null, value_json: typeof value === 'object' ? value : null, value_date: null });
const FACTS = [fact('service.package', 'DAP_PROJECT_IMPORT'), fact('routing.incoterm', 'DAP'), fact('routing.destination_city', 'Mbour'), fact('routing.destination_port', 'DAKAR'), fact('routing.destination_country', 'SN'),
  fact('routing.terminal_operation_mode', 'LOLO'), fact('cargo.description', 'CIMENT FICTIF'), fact('cargo.weight_kg', 10000), fact('cargo.containers', [{ type: '20DV', quantity: 1 }])];
const operator = (family: string) => fact('pricing.dthc_family', family, 'operator', true);
const assume = (key: string, value: unknown): Row => ({ id: `a-${key}`, status: 'active', assumed_fact_key: key, assumed_value_type: 'text', assumed_value: value, statement: 'Choix fictif', basis: 'operator_expertise' });
const unit = (extra: Row = {}): Row => ({ unit_ref: 'lot-1', unit_kind: 'CONTAINER', equipment_code: '20dv', quantity: 1, packaging: 'unknown', gross_weight_kg: 10000, chargeable_weight_kg: null, volume_dm3: null,
  temperature_control_required: false, temperature_setpoint_celsius: null, classification_status: 'unknown', destination_ref: null, required_attachment_status: 'not_required', dangerous_goods: false,
  un_number: null, imo_class: null, ownership: 'COC', weight_basis: 'total', scenario_basis: 'Hypothèse fictive', ...extra });

interface Setup { air?: boolean; facts?: Row[]; assumptions?: Row[]; units?: Row[]; oldEngine?: boolean }
/** Calcul du scénario, puis calcul du moteur avec les paramètres du devis principal, sur les mêmes tarifs. */
const world = (setup: Setup, check: (h: { result: Row; lines: Row[]; handling: Row[]; main: (family?: string) => Promise<Row> }) => void | Promise<void>) => withoutExternalAttempts(async forbid => {
  const oldFetch = globalThis.fetch, keys = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'], old = keys.map(k => Deno.env.get(k));
  [HOST, 'anon', 'service'].forEach((v, i) => Deno.env.set(keys[i], v));
  const facts = [...(setup.air ? FACTS.filter(f => !['cargo.containers', 'routing.terminal_operation_mode'].includes(f.fact_key)) : FACTS), ...(setup.facts ?? [])], assumptions = setup.assumptions ?? [], recorded: Row[] = [], writes: string[] = [];
  const tables: Record<string, Row[]> = { port_tariffs: TARIFFS, quote_facts: facts, quote_scenario_assumptions: assumptions,
    quote_scenario_links: assumptions.map(a => ({ assumption_id: a.id, reserve_code: null, open_point_key: null })), quote_scenario_selections: [{ scenario_id: SCENARIO }], quote_cases: [{ id: CASE, request_type: 'SEA_FCL_IMPORT' }],
    quote_scenarios: [{ id: SCENARIO, case_id: CASE, status: 'draft', scope_hash: HASH, open_points: [], scope_snapshot: setup.air ? { schema_version: 1, transport_mode: 'AIR', movement_direction: 'IMPORT', terminal_operation_mode: null, cargo_units: setup.units } : { schema_version: 2, transport_mode: 'MARITIME', movement_direction: 'IMPORT', terminal_operation_mode: 'LOLO', cargo_units: setup.units ?? [unit()] } }] };
  const before = JSON.stringify(tables);
  const json = (body: unknown, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init), url = new URL(req.url), name = url.pathname.split('/').pop()!;
      if (url.origin !== HOST) return forbid(req.url);
      if (name === 'has_workspace_access') return json(true);
      if (name === 'user') return json({ id: '33333333-3333-4333-8333-333333333333', aud: 'authenticated' });
      if (url.pathname.startsWith('/functions/v1/quotation-engine')) {
        const body = await req.json(), sent = setup.oldEngine ? { ...body, params: { ...body.params, scenarioDthcFamily: undefined } } : body;
        return await engine(new Request(req.url, { method: 'POST', headers: req.headers, body: JSON.stringify(sent) }));
      }
      if (name === 'record_quote_scenario_pricing_run') { recorded.push((await req.json()).p_result); return json({ pricing_run_id: 'run', scenario_id: SCENARIO, run_seq: 1 }); }
      if (name === 'runtime_events') return json(null, 201);
      if (name === 'suggest-historical-lines') return json({ suggested_lines: [] }); // suggestions du devis principal, sans effet sur ses lignes
      if (!['GET', 'HEAD'].includes(req.method)) { writes.push(`${req.method} ${name}`); return json({ message: 'refused' }, 400); }
      let rows = tables[name] ?? [];
      for (const [column, filter] of url.searchParams) {
        if (filter.startsWith('eq.')) rows = rows.filter(r => !(column in r) || String(r[column]) === filter.slice(3));
        if (filter.startsWith('in.')) { const values = filter.slice(4, -1).split(',').map(v => v.replace(/^"|"$/g, '')); rows = rows.filter(r => !(column in r) || values.includes(String(r[column]))); }
      }
      return json(req.headers.get('Accept')?.includes('vnd.pgrst.object') ? rows[0] ?? null : rows, 200, { 'Content-Range': `*/${rows.length}` });
    }) as typeof fetch;
    const auth = { 'Content-Type': 'application/json', Authorization: 'Bearer synthetic' };
    const response = await scenario(new Request(`${HOST}/functions/v1/run-scenario-pricing`, { method: 'POST', headers: auth, body: JSON.stringify({ case_id: CASE, scenario_id: SCENARIO, expected_scope_hash: HASH, idempotency_key: 'synthetic-f11-1' }) }));
    assertEquals(response.status, 200, await response.clone().text());
    const result = recorded[0], lines = (result.tariff_lines ?? []) as Row[];
    await check({ result, lines, handling: lines.filter(l => String(l.id).startsWith('thc_')), main: async family => {
      const params = { finalDestination: 'Mbour', transportMode: 'maritime', incoterm: 'DAP', cargoWeight: 10, cargoDescription: 'CIMENT FICTIF', containers: [{ type: '20DV', quantity: 1 }], isIMO: false, dthcFamily: family };
      return await (await engine(new Request(HOST, { method: 'POST', headers: auth, body: JSON.stringify({ action: 'generate', params }) }))).json();
    } });
    assertEquals(writes, [], 'aucune écriture au dossier'); assertEquals(JSON.stringify(tables), before, 'faits, hypothèses et scénario inchangés');
  } finally { globalThis.fetch = oldFetch; keys.forEach((k, i) => old[i] === undefined ? Deno.env.delete(k) : Deno.env.set(k, old[i]!)); }
});
const codes = (r: Row) => (r.reservations as Row[]).map(x => x.code);
const amounts = (ls: Row[]) => ls.map(l => l.amount);
const reserved = (l: Row) => l.source.type === 'TO_CONFIRM';

Deno.test('F11 — BASIC décidé par l\'opérateur : même manutention que le calcul principal', async () => {
  let basic = 0;
  await world({ facts: [operator('BASIC')] }, async ({ result, handling, main }) => {
    const reference = (await main('BASIC')).lines.filter((l: Row) => String(l.id).startsWith('thc_'));
    assertEquals(amounts(handling), [70000]); assertEquals(amounts(handling), amounts(reference));
    assertEquals(handling[0].source.type, 'OFFICIAL'); assertStringIncludes(handling[0].notes, 'BASIC'); assertStringIncludes(handling[0].notes, "décision de l'opérateur");
    assert(!codes(result).includes('SCENARIO_THC_BASE_ESTIMATE')); assertEquals([result.status, result.firm_total_ht], ['success', 0]); basic = result.indicative_total_ht;
    assertEquals(amounts((await main('BASIC')).lines.filter((l: Row) => String(l.id).startsWith('thc_'))), [70000]); // calcul principal inchangé
  });
  await world({ facts: [operator('STANDARD')] }, ({ result }) => { assertEquals(result.indicative_total_ht - basic, 85000); });
});
Deno.test('F11 — STANDARD explicitement choisi : conservé, présenté comme décision et non comme hypothèse', async () => world({ facts: [operator('STANDARD')] }, ({ handling }) => {
  assertEquals(amounts(handling), [155000]); assertEquals(handling[0].source.type, 'OFFICIAL'); assert(!/hypothèse d’estimation/.test(handling[0].notes));
}));
Deno.test('F11 — aucune famille au dossier : hypothèse STANDARD inchangée, signalée comme estimation', async () => world({}, ({ result, handling }) => {
  assertEquals(amounts(handling), [155000]); assertEquals(handling[0].source.type, 'CALCULATED'); assertStringIncludes(handling[0].notes, 'hypothèse'); assert(codes(result).includes('SCENARIO_THC_BASE_ESTIMATE'));
}));
Deno.test('F11 — famille du dossier non confirmée par un humain : reprise, mais présentée comme indicative', async () => world({ facts: [fact('pricing.dthc_family', 'BASIC')] }, ({ handling }) => {
  assertEquals(amounts(handling), [70000]); assertEquals(handling[0].source.type, 'CALCULATED'); assertStringIncludes(handling[0].notes, 'non confirmée');
}));
Deno.test('F11 — changement volontaire dans le scénario : appliqué, tracé, sans toucher à la décision du dossier', async () => world({ facts: [operator('BASIC')], assumptions: [assume('pricing.dthc_family', 'STANDARD')] }, ({ result, handling }) => {
  assertEquals(result.blockers, []); assertEquals(amounts(handling), [155000]); assertStringIncludes(handling[0].notes, 'à la place de BASIC');
  assert(codes(result).includes('SCENARIO_DTHC_FAMILY_CHANGED')); assert(!handling[0].scenario_provenance.firm_eligible);
  assertEquals(result.overlay_json.find((o: Row) => o.fact_key === 'pricing.dthc_family').basis, 'assumption'); assertEquals(result.facts_snapshot.find((f: Row) => f.fact_key === 'pricing.dthc_family').value_text, 'BASIC');
}));
Deno.test('F11 — famille du scénario non reconnue : calcul refusé, jamais remplacée par STANDARD', async () => world({ facts: [operator('BASIC')], assumptions: [assume('pricing.dthc_family', 'ORDINAIRE')] }, ({ result }) => {
  assertEquals(result.blockers, ['SCENARIO_DTHC_FAMILY_INVALID']); assertEquals(result.indicative_total_ht, null);
}));
for (const [name, setup, reason] of [
  ['conteneur frigorifique', { units: [unit({ equipment_code: '40rf' })] }, '40RF'],
  ['équipement spécial', { units: [unit({ equipment_code: '40ot' })] }, '40OT'],
  ['marchandise dangereuse', { units: [unit({ dangerous_goods: true, un_number: 'UN3536' })] }, 'dangereux'],
  ['autre marchandise', { assumptions: [assume('cargo.description', 'MACHINES FICTIVES')] }, 'marchandise'],
] as Array<[string, Setup, string]>) Deno.test(`F11 — BASIC devenu incompatible (${name}) : signalé et réservé, aucune famille substituée`, async () => world({ facts: [operator('BASIC')], ...setup }, ({ result, handling }) => {
  assertEquals(amounts(handling), [null]); assert(reserved(handling[0])); assertStringIncludes(handling[0].notes, 'BASIC'); assertStringIncludes(handling[0].notes, reason);
  assert(codes(result).includes('SCENARIO_DTHC_FAMILY_CONFLICT')); assertEquals(result.status, 'success');
}));
Deno.test('F11 — lots mixtes : la décision vaut pour le lot compatible, l\'autre reste réservé', async () => world({ facts: [operator('BASIC')], units: [unit(), unit({ unit_ref: 'lot-2', equipment_code: '40rf' })] }, ({ handling }) => {
  assertEquals(amounts(handling), [70000, null]);
}));
Deno.test('F11 — danger inconnu : base de la famille décidée, supplément éventuel toujours réservé', async () => world({ facts: [operator('BASIC')], units: [unit({ dangerous_goods: null })] }, ({ handling }) => {
  assertEquals(amounts(handling), [70000, null]); assertEquals([handling[0].source.type, handling[1].source.type], ['CALCULATED', 'TO_CONFIRM']); assertStringIncludes(handling[0].description, 'hors supplément IMO');
}));
Deno.test('F11 — témoins : frigorifique, spécial et dangereux sans décision ordinaire, tarifs propres conservés', async () => {
  for (const [equipment, extra, amount] of [['20rf', {}, 170500], ['20ot', {}, 200000], ['20dv', { dangerous_goods: true, un_number: 'UN3536' }, 232500]] as const) {
    await world({ units: [unit({ equipment_code: equipment, ...extra })] }, ({ handling }) => assertEquals(amounts(handling), [amount], equipment));
  }
  await world({ facts: [operator('REEFER')], units: [unit({ equipment_code: '20rf' })] }, ({ handling }) => assertEquals(amounts(handling), [170500]));
});
Deno.test('F11 — témoin aérien : la famille portuaire n\'y joue aucun rôle, même illisible', async () => {
  const pack = Object.fromEntries(Object.entries(unit({ unit_kind: 'PACKAGE', equipment_code: null })).filter(([k]) => !['un_number', 'imo_class', 'ownership', 'weight_basis', 'scenario_basis'].includes(k)));
  for (const family of ['BASIC', 'ORDINAIRE']) await world({ air: true, units: [pack], facts: [operator(family)] }, ({ result, handling }) => {
    assert(!JSON.stringify([result.blockers, result.reservations, result.inputs_json]).includes('DTHC_FAMILY'), JSON.stringify(result.blockers)); assertEquals([result.inputs_json.dthc_family, handling], [undefined, []]);
  });
});
Deno.test('F11 — moteur antérieur qui ignorerait la décision : aucun montant retenu', async () => world({ facts: [operator('BASIC')], oldEngine: true }, ({ result }) => {
  assertEquals([result.status, result.blockers, result.indicative_total_ht], ['failed', ['QUOTATION_ENGINE_DTHC_FAMILY_NOT_ACKNOWLEDGED'], null]);
}));
Deno.test('Moteur — l\'action de configuration rend toujours la liste des pays de transit (déplacée par F10)', () => withoutExternalAttempts(async forbid => {
  const oldFetch = globalThis.fetch, keys = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'], old = keys.map(k => Deno.env.get(k));
  [HOST, 'anon', 'service'].forEach((v, i) => Deno.env.set(keys[i], v));
  try {
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(new Request(input, init).url); if (url.origin !== HOST) return forbid(url.href);
      return Promise.resolve(Response.json(url.pathname.endsWith('/user') ? { id: '33333333-3333-4333-8333-333333333333', aud: 'authenticated' } : true));
    }) as typeof fetch;
    const response = await engine(new Request(HOST, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer synthetic' }, body: JSON.stringify({ action: 'get_rules' }) }));
    assertEquals(response.status, 200); assertEquals((await response.json()).rules.transitCountries, ['MALI', 'MAURITANIE', 'GUINEE', 'BURKINA', 'NIGER', 'GAMBIE']);
  } finally { globalThis.fetch = oldFetch; keys.forEach((k, i) => old[i] === undefined ? Deno.env.delete(k) : Deno.env.set(k, old[i]!)); }
}));
