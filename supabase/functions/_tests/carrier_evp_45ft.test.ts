// Lot 2.2 bis V2 — témoin F13 : frais armateur en francs CFA facturés par EVP, conteneurs de 45 pieds compris (2,25 EVP).
// Avant F13, run-pricing comptait un 45 pieds pour 1 EVP ; le moteur le comptait déjà pour 2,25. Données fictives.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { fact, fixture, type Row, type State } from './pricing-recipe-fixture.ts';

const flag = Deno.env.get('QUOTATION_ENGINE_DISABLE_SERVE'); Deno.env.set('QUOTATION_ENGINE_DISABLE_SERVE', '1');
const { generateQuotationLines } = await import('../quotation-engine/index.ts');
if (flag === undefined) Deno.env.delete('QUOTATION_ENGINE_DISABLE_SERVE'); else Deno.env.set('QUOTATION_ENGINE_DISABLE_SERVE', flag);

type Box = { type: string; quantity: number };
const tariff = (operation_type: string): Row => ({ carrier: 'MSC', charge_code: 'EVPX', charge_name: 'Frais par EVP', calculation_method: 'PER_TEU', default_amount: 1000, currency: 'XOF', operation_type,
  evidence_level: 'official', is_active: true, is_variable: false, effective_date: '2024-01-01', source_documents: ['SYNTHETIC'], base_reference: null, notes: null });
const query = (rows: Row[]): Row => new Proxy({}, { get: (_t, key) => key === 'then' ? (ok: (v: unknown) => void) => ok({ data: rows, error: null, count: rows.length })
  : key === 'maybeSingle' || key === 'single' ? () => Promise.resolve({ data: rows[0] ?? null, error: null }) : () => query(rows) });
/** Ligne du vrai moteur, pour un tarif propre à l'import. */
async function engineLine(containers: Box[]): Promise<Row> {
  const db = { from: (table: string) => query(table === 'carrier_billing_templates' ? [tariff('IMPORT')] : []) };
  const { lines } = await generateQuotationLines(db as never, { finalDestination: 'Dakar', transportMode: 'maritime', cargoType: 'conteneur', containers, cargoValue: 100000, cargoCurrency: 'XOF', incoterm: 'DAP', carrier: 'MSC' } as never);
  const found = (lines as unknown as Row[]).filter(l => String(l.id).startsWith('carrier_')); assertEquals(found.length, 1); return found[0];
}
/** Vrai run-pricing : le moteur rend un poste de 1 000, plus les lignes `extra` ; total du dossier enregistré. */
async function priced(s: State, containers: Box[], templates: Row[], extra: Row[] = []) {
  Object.assign(s.tables.quote_cases[0], { status: 'ACK_READY_FOR_PRICING', request_type: 'SEA_FCL_IMPORT' }); s.tables.quote_gaps = [];
  s.tables.quote_facts = [fact('service.package', 'AIR_IMPORT_DAP'), fact('routing.incoterm', 'DAP'), fact('routing.destination_city', 'Dakar'), fact('cargo.weight_kg', 10000), fact('carrier.name', 'MSC'), fact('cargo.containers', containers)];
  for (const table of ['terminal_designation_aliases', 'terminal_designation_suggestions', 'terminal_designations', 'terminal_tariff_codes']) s.tables[table] = [];
  s.tables.carrier_billing_templates = templates;
  const operationnel = 1000 + extra.reduce((sum, l) => sum + l.amount, 0);
  s.engineResponse = { lines: [{ id: 'thc', bloc: 'operationnel', category: 'Terminal (DPW)', description: 'THC', amount: 1000, currency: 'FCFA', source: { type: 'OFFICIAL', reference: 'S', confidence: 1 } }, ...extra],
    totals: { honoraires: 0, debours: 0, operationnel, dap: operationnel, ddp: operationnel }, currency: 'XOF', duty_breakdown: [] };
  const result = await s.invoke('run-pricing', { case_id: 'fixture-case', allow_provisional: false }); assertEquals(result.status, 200, JSON.stringify(result.body));
  return s.tables.pricing_runs.at(-1)!;
}

const box = (type: string, quantity = 1): Box => ({ type, quantity });
for (const [name, containers, evp, amount] of [['20 pieds', [box('20DV')], 1, 1000], ['40 pieds', [box('40HC')], 2, 2000], ['45 pieds HC', [box('45HC')], 2.25, 2250], ['45 pieds HQ', [box('45HQ')], 2.25, 2250],
  ['2 × 45 pieds', [box('45HC', 2)], 4.5, 4500], ['20 + 40 + 45 pieds', [box('20DV'), box('40HC'), box('45HC')], 5.25, 5250]] as Array<[string, Box[], number, number]>) {
  Deno.test(`F13 témoin — ${name} à 1 000 FCFA par EVP : ${amount} FCFA, montant ferme compté une fois dans le total`, async () => fixture(async s => {
    const base = Number((await priced(s, containers, [])).total_ht);
    const saved = await priced(s, containers, [tariff('ALL')]), line = (saved.tariff_lines as Row[]).find(l => l.category === 'MSC_EVPX')!;
    assertEquals([line.amount, line.quantity, line.unitPrice, line.currency, line.source.type], [amount, evp, 1000, 'XOF', 'OFFICIAL']); assertEquals(saved.total_ht, base + amount);
    const engine = await engineLine(containers); assertEquals([engine.amount, engine.currency, engine.source.type], [amount, 'XOF', 'OFFICIAL']);
    const both = await priced(s, containers, [tariff('ALL')], [engine]); // déjà chiffré par le moteur : jamais ajouté une seconde fois
    assertEquals(both.total_ht, base + amount); assert(!(both.tariff_lines as Row[]).some(l => l.category === 'MSC_EVPX'));
  }));
}
