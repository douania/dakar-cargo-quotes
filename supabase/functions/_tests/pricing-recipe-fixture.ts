import {syntheticCustoms} from './customs-basis-fixture.ts';
import {customsBasisSnapshot} from '../_shared/customs-basis.ts';
import { equivalentHsTaxation } from "../_shared/hs-tax-profile.ts";
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { withoutExternalAttempts } from './edge-handler-fixture.ts';
import { FreightGuards } from './freight-guards-fixture.ts';

// Execute production handlers and renderer against an explicitly synthetic HTTP
// boundary. No SQL/RLS/runtime/AI correctness is inferred from this fixture.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Synthetic heterogeneous PostgREST rows, checked at each test boundary.
export type Row = Record<string, any>;
type Handler = (req: Request) => Promise<Response>;
export const handlers: Record<string, Handler> = {};
const serve = Deno.serve;
const disable = Deno.env.get('RUN_PRICING_DISABLE_SERVE');
try {
  Deno.env.delete('RUN_PRICING_DISABLE_SERVE');
  for (const name of ['price-service-lines', 'run-pricing', 'generate-quotation-version']) {
    (Deno as unknown as { serve: (handler: Handler) => unknown }).serve = handler => { handlers[name] = handler; return {}; };
    if (name === 'price-service-lines') await import('../price-service-lines/index.ts');
    else if (name === 'run-pricing') await import('../run-pricing/index.ts');
    else await import('../generate-quotation-version/index.ts');
    assert(handlers[name], `Production handler not captured: ${name}`);
  }
} finally {
  Deno.serve = serve;
  if (disable === undefined) Deno.env.delete('RUN_PRICING_DISABLE_SERVE');
  else Deno.env.set('RUN_PRICING_DISABLE_SERVE', disable);
}
export const fact = (key: string, value: string | number | object, source = 'email_body'): Row => ({
  id: key, case_id: 'fixture-case', fact_key: key, is_current: true, is_validated: false, source_type: source,
  value_text: typeof value === 'string' ? value : null, value_number: typeof value === 'number' ? value : null,
  value_json: typeof value === 'object' ? value : null,
});
export async function pdfText(bytes: Uint8Array): Promise<string> {
  const raw = new TextDecoder('latin1').decode(bytes), out: string[] = [];
  for (const m of raw.matchAll(/\/Length (\d+)\s*>>\s*stream\r?\n/g)) {
    try {
      const start = m.index! + m[0].length;
      const decoded = new TextDecoder('latin1').decode(await new Response(new Blob([bytes.slice(start, start + Number(m[1]))]).stream()
        .pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
      for (const t of decoded.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) out.push(t[1].replace(/../g, h => String.fromCharCode(parseInt(h, 16))));
    } catch { /* non-text streams */ }
  }
  return out.join(' ').replace(/\s+/g, ' ');
}
export type State = { customsState?: ReturnType<typeof syntheticCustoms>; rejectCustomsFinish?: boolean; tables: Record<string, Row[]>; calls: string[]; failTable: string | null; failSelect: string | null; failService: boolean; engineCalls: number;
  airState: Row | null; freight: FreightGuards;
  engineResponse: Row | null; engineRequests: Row[]; engineTaxMutation: string | null; serviceMode: string | null;
  invoke: (name: string, body: Row) => Promise<{ status: number; body: Row }> };
/** Échoue si une fonction a tenté de joindre un hôte externe, même en interceptant l'erreur. */
export const fixture = (run: (state: State) => Promise<void>) => withoutExternalAttempts(forbid => serveFixture(run, forbid));
async function serveFixture(run: (state: State) => Promise<void>, forbid: (target: string) => never) {
  const oldFetch = globalThis.fetch;
  const keys = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'LOVABLE_API_KEY'];
  const oldEnv = keys.map(key => Deno.env.get(key));
  Deno.env.set(keys[0], 'https://fixture.invalid'); Deno.env.set(keys[1], 'fixture-anon'); Deno.env.set(keys[2], 'fixture-service'); Deno.env.delete(keys[3]);
  const tables: Record<string, Row[]> = Object.fromEntries([
    'quote_request_lines', 'pricing_runs', 'quotation_versions', 'quotation_version_lines', 'runtime_events', 'case_timeline_events',
    'external_quote_requests', 'external_quote_response_facts', 'client_gap_requests', 'fee_lines', 'fee_rules', 'service_quantity_rules',
    'unit_conversions', 'pricing_rate_cards', 'pricing_service_catalogue', 'pricing_modifiers', 'pricing_customs_tiers', 'pricing_client_overrides',
    'local_transport_rates', 'port_tariffs', 'maritime_fee_decisions', 'hs_codes', 'pad_designation_aliases', 'pad_nst_recommendation_rules',
    'nst_cn_mappings', 'nst_nhm_mappings', 'quote_service_pricing',
  ].map(name => [name, []]));
  tables.quote_cases = [{ id: 'fixture-case', request_type: 'AIR_IMPORT', status: 'NEED_INFO', created_by: 'fixture-user', assigned_to: 'fixture-user', thread_id: null }];
  tables.quote_facts = [fact('service.package', 'AIR_IMPORT_DDP'), fact('routing.incoterm', 'DDP'), fact('routing.final_destination', 'Dakar'),
    fact('cargo.weight_kg', 190), fact('cargo.weight_net_kg', 151), fact('cargo.pieces_count', 30), fact('cargo.dimensions_evidence', { conflict: true })];
  tables.quote_gaps = ['cargo.hs_code', 'cargo.value'].map(gap_key => ({ case_id: 'fixture-case', gap_key, is_blocking: true, status: 'open' }));
  tables.case_timeline_events = [{ id: 'scope', case_id: 'fixture-case', event_type: 'service_scope_v1', actor_type: 'system',
    created_at: '2026-01-01T00:00:00Z', event_data: { freight_scope: false, customs_scope: true, request_evidence: { mode: 'destination' } } }];
  tables.service_quantity_rules = ['AIR_HANDLING', 'TRUCKING', 'CUSTOMS_DAKAR', 'AGENCY'].map(service_key => ({
    id: service_key, service_key, quantity_basis: service_key === 'AIR_HANDLING' ? 'KG' : 'FLAT', default_unit: service_key === 'AIR_HANDLING' ? 'kg' : 'forfait',
    requires_fact_key: service_key === 'AIR_HANDLING' ? 'cargo.chargeable_weight_kg' : null, notes: null,
  }));
  // Test-only tariffs; no real catalogue value is read, changed or claimed.
  tables.pricing_service_catalogue = ['AIR_HANDLING', 'TRUCKING', 'CUSTOMS_DAKAR', 'AGENCY'].map((service_code, i) => ({
    id: service_code, service_code, service_name: `SYNTHETIC ${service_code}`, active: true, pricing_mode: service_code === 'AIR_HANDLING' ? 'UNIT_RATE' : 'FLAT',
    unit_type: service_code === 'AIR_HANDLING' ? 'kg' : 'forfait', base_price: (i + 1) * 100, min_price: 0, currency: 'XOF', mode_scope: 'AIR', description: 'SYNTHETIC TEST TARIFF',
  }));
  tables.fee_lines = ['CUSTOMS_DAKAR', 'AGENCY'].map(code => ({ id: code, code, label_fr: `SYNTHETIC ${code}`, is_active: true }));
  tables.fee_rules = tables.fee_lines.map((line, i) => ({ id: line.id, fee_line_id: line.id, is_active: true,
    effective_from: '2026-01-01', direction: 'IMPORT', transport_mode: 'AIR', method: 'FIXED', amount: 300 + i * 100, currency: 'XOF' }));
  const state: State = { tables, calls: [], failTable: null, failSelect: null, failService: false, engineCalls: 0, engineResponse: null, engineRequests: [], engineTaxMutation: null, serviceMode: null, airState: null, freight: new FreightGuards(tables),
    invoke: async (name, body) => {
      const response = await handlers[name](new Request(`https://fixture.invalid/functions/v1/${name}`, { method: 'POST',
        headers: { Authorization: 'Bearer fixture-token', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
      return { status: response.status, body: await response.json() };
    } };
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname !== 'fixture.invalid') forbid(url.hostname); // External network/AI is forbidden in this fixture
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    const body: Row = init?.body ? JSON.parse(String(init.body)) : {};
    const name = url.pathname.split('/').pop()!; state.calls.push(`${method} ${url.pathname}`); state.freight.read();
    const json = (data: unknown, count = 0, status = 200) => new Response(method === 'HEAD' ? null : JSON.stringify(data), {
      status, headers: { 'Content-Type': 'application/json', 'Content-Range': `0-${Math.max(0, count - 1)}/${count}` },
    });
    if (url.pathname === '/auth/v1/user') return json({ id: 'fixture-user', email: 'operator@example.invalid' });
    if (url.pathname.includes('/functions/v1/')) {
      if (name === 'quotation-engine') {
        state.engineCalls++; state.engineRequests.push(body);
        if (state.engineResponse) {
          if (body.params.hsEstimate?.enabled) {
            if (state.engineTaxMutation === 'rates') tables.hs_codes.forEach(r => r.dd++);
            if (state.engineTaxMutation === 'candidates') tables.hs_codes.splice(1);
            if (state.engineTaxMutation === 'regime') tables.customs_regimes[0].tva = false;
            const actual = equivalentHsTaxation(tables.hs_codes, tables.hs_codes.length, { sourceDigits:body.params.hsCode,
              allowEstimate:true, cargoValue:body.params.cargoValue, currency:body.params.cargoCurrency,
              regimeCode:body.params.regimeCode, regime:tables.customs_regimes[0] ?? null,
              exemptionsReviewed:true, transportMode:'aerien' });
            return json({ ...state.engineResponse, lines:[{ id:'duties_total', category:'Droits & Taxes', amount:123,
              currency:'XOF', source:{ type:'CALCULATED',firm_eligible:false,hs_tax_equivalence:actual } }] });
          }
          return json({...state.engineResponse,...(body.params.customsBasisRef&&state.customsState?{customs_basis:customsBasisSnapshot(state.customsState.record,state.customsState.context)}:{})});
        }
        throw Error('Customs engine must not be called for missing customs inputs');
      }
      assertEquals(name, 'price-service-lines');
      if (state.failService) return json({ error: 'Synthetic service failure' }, 0, 503);
      const response = await handlers[name](new Request(url, { method: 'POST', headers, body: JSON.stringify(body) }));
      if (!state.serviceMode || !response.ok) return response;
      const data = await response.json(); const lines = data.data.priced_lines;
      if (state.serviceMode === 'malformed') delete data.data.priced_lines;
      if (state.serviceMode === 'incomplete') lines.pop();
      if (state.serviceMode === 'duplicate') lines[1] = lines[0];
      if (state.serviceMode === 'reserved-finite') { lines[0].rate = 987654; lines[0].source = 'TO_CONFIRM+synthetic-note'; }
      if (state.serviceMode === 'strip-air') lines.forEach((l: Row) => { delete l.air_handling; });
      return json(data);
    }
    if (url.pathname.includes('/rpc/')) {
      if (name === 'has_workspace_access') return json(true);
      if (name === 'assert_case_source_revisions_resolved') return state.failTable === name
        ? json({code:'08006',message:'Synthetic guard unavailable'},0,503)
        : state.tables.quote_gaps.some(g=>g.gap_key.startsWith('source_revision.') && g.status === 'open')
          ? json({code:'PT409',message:'Synthetic unresolved source revision'},0,409) : json(null);
      if (name === 'customs_basis_get') {
        const f=state.customsState;
        if(!f||body.p_case!==f.record.case_id||body.p_id!==f.record.id)return json({message:'Synthetic customs access conflict'},0,409);
        return json({head:f.record,context:f.context});
      }
      if (name === 'air_tariff_read') {
        if (state.failTable === name) return json({message:'Synthetic read unavailable'},0,503);
        return json(state.airState ? { ...state.airState, facts: tables.quote_facts, request_type: tables.quote_cases[0].request_type, lot_count: tables.quote_request_lines.length } : {selection:null});
      }
      if (name === 'air_handling_finish' || name === 'air_tariff_finish') {
        if (state.serviceMode === 'air-finish-race') state.airState!.selection.id='concurrent-selection';
        if (body.p_selection_id !== state.airState?.selection.id || body.p_context_hash !== state.airState?.context_hash) return json({message:'Synthetic context conflict'},0,409);
        Object.assign(tables.pricing_runs.find(r=>r.id===body.p_run_id)!,body.p_result);return json(null);
      }
      if (name === 'read_pad_weight_context') return json({ case_id: 'fixture-case', case_status: tables.quote_cases[0].status, context_hash: 'fixture', request_count: tables.quote_request_lines.length,
        heads: [], facts: tables.quote_facts.map(f => ({ key: f.fact_key, text: f.value_text, number: f.value_number, json: f.value_json })), scenario: null, weight_facts: [], weight_reconciliation: null });
      if (name === 'get_next_pricing_run_number') return json(tables.pricing_runs.length + 1);
      if (name === 'freight_revisions_read') return json(state.freight.read(body.p_client));
      if (name === 'create_canonical_quotation_version') {
        const existing = tables.quotation_versions.find(v=>v.case_id===body.p_case && v.pricing_run_id===body.p_run && !v.commercial_revision_id);
        const refused=!existing&&state.freight.guardVersion(body.p_run); if(refused) return json(refused,0,409);
        if(existing) return json({version_id:existing.id,version_number:existing.version_number,snapshot:existing.snapshot,idempotent:true,status_after:tables.quote_cases[0].status});
        const id=crypto.randomUUID(),n=tables.quotation_versions.length+1;
        const snapshot={...body.p_snapshot,meta:{...body.p_snapshot.meta,version_id:id,version_number:n}};
        tables.quotation_versions.forEach(v => v.is_selected = false);
        tables.quotation_versions.push({id,case_id:body.p_case,pricing_run_id:body.p_run,version_number:n,snapshot,created_by:body.p_actor,is_selected:true,source_kind:'canonical'});
        tables.quotation_version_lines.push(...body.p_lines.map((line:Row)=>({...line,quotation_version_id:id})));
        tables.quote_cases[0].status='QUOTED_VERSIONED';
        return json({version_id:id,version_number:n,snapshot,idempotent:false,status_after:'QUOTED_VERSIONED'});
      }
      throw Error(`Unexpected RPC: ${name}`);
    }
    assert(Array.isArray(tables[name]), `Unexpected table: ${name}`);
    if (state.failTable === name || (state.failSelect && url.searchParams.get('select') === state.failSelect)) return json({ code: '42501', message: `Synthetic ${name} denied` }, 0, 403);
    let rows = tables[name].filter(row => [...url.searchParams].every(([key, value]) => {
      if (value.startsWith('eq.')) return String(row[key]) === value.slice(3);
      if (value.startsWith('in.')) return value.slice(4, -1).split(',').map(s => s.replaceAll('"', '')).includes(String(row[key]));
      if (value.startsWith('is.')) return value === 'is.null' ? row[key] == null : String(row[key]) === value.slice(3);
      return true;
    }));
    if(method==='PATCH'&&name==='pricing_runs'&&body.outputs_json?.customs_basis&&state.rejectCustomsFinish)return json({code:'40001',message:'Synthetic atomic customs context rejection'},0,409);
    const refusedRun = method === 'PATCH' && name === 'pricing_runs' && rows.map(row => state.freight.guardRun({ ...row, ...body })).find(Boolean);
    if (refusedRun) return json(refusedRun, 0, 409);
    if (method === 'POST') {
      rows = (Array.isArray(body) ? body : [body]).map(row => ({ id: `fixture-${name}-${tables[name].length}`, created_at: new Date().toISOString(), ...row }));
      tables[name].push(...rows);
    } else if (method === 'PATCH') rows.forEach(row => Object.assign(row, body));
    else if (method === 'DELETE') tables[name] = tables[name].filter(row => !rows.includes(row));
    const count = rows.length;
    const order = url.searchParams.get('order');
    if (order) { const [key, direction] = order.split('.'); rows.sort((a, b) => String(a[key]).localeCompare(String(b[key])) * (direction === 'desc' ? -1 : 1)); }
    const limit = Number(url.searchParams.get('limit')); if (limit > 0) rows = rows.slice(0, limit);
    return json(headers.get('Accept')?.includes('vnd.pgrst.object') ? rows[0] ?? null : rows, count);
  };
  try { await run(state); await new Promise(resolve => setTimeout(resolve, 0)); } finally { globalThis.fetch = oldFetch; keys.forEach((key, i) => oldEnv[i] === undefined ? Deno.env.delete(key) : Deno.env.set(key, oldEnv[i]!)); }
}
