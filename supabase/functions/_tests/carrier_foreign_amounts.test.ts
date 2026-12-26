// Lot 2.2 bis — F13 : frais armateur en devise étrangère. Vrais run-pricing, quotation-engine,
// generate-quotation-version et PDF ; dossiers, tarifs et montants tous fictifs.
import { assert, assertEquals, assertStringIncludes } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { carrierChargeQuantity, priceCarrierCharge } from '../_shared/carrier-charge-pricing.ts';
import { fact, fixture, pdfText, type Row, type State } from './pricing-recipe-fixture.ts';

const serve = Deno.serve;
(Deno as unknown as { serve: () => unknown }).serve = () => ({});
const { generateDraftPdf } = await import('../export-quotation-version-pdf/index.ts');
Deno.serve = serve;
const flag = Deno.env.get('QUOTATION_ENGINE_DISABLE_SERVE'); Deno.env.set('QUOTATION_ENGINE_DISABLE_SERVE', '1');
const { generateQuotationLines } = await import('../quotation-engine/index.ts');
if (flag === undefined) Deno.env.delete('QUOTATION_ENGINE_DISABLE_SERVE'); else Deno.env.set('QUOTATION_ENGINE_DISABLE_SERVE', flag);

type Box = { type: string; quantity: unknown };
const box = (type: string, quantity: unknown = 1): Box => ({ type, quantity });
const charge = (charge_code: string, calculation_method: string, default_amount: number, currency: string | null, extra: Row = {}): Row => ({
  carrier: 'MSC', charge_code, charge_name: `Frais ${charge_code}`, calculation_method, default_amount, currency, operation_type: 'ALL',
  evidence_level: 'official', is_active: true, is_variable: false, effective_date: '2024-01-01', source_documents: ['SYNTHETIC'], base_reference: null, notes: null, ...extra });
/** Import maritime chiffré par le moteur (1 000) et les honoraires fictifs ; seuls les frais armateur varient. */
async function priced(s: State, containers: Box[] | null, charges: Row[]) {
  s.tables.quote_cases[0].status = 'ACK_READY_FOR_PRICING'; s.tables.quote_cases[0].request_type = 'SEA_FCL_IMPORT'; s.tables.quote_gaps = [];
  s.tables.quote_facts = [fact('service.package', 'AIR_IMPORT_DAP'), fact('routing.incoterm', 'DAP'), fact('routing.destination_city', 'Dakar'),
    fact('cargo.weight_kg', 10000), fact('carrier.name', 'MSC'), ...(containers ? [fact('cargo.containers', containers)] : [])];
  for (const table of ['terminal_designation_aliases', 'terminal_designation_suggestions', 'terminal_designations', 'terminal_tariff_codes']) s.tables[table] = [];
  s.engineResponse = { lines: [{ id: 'thc', bloc: 'operationnel', category: 'Terminal (DPW)', description: 'THC', amount: 1000, currency: 'FCFA', source: { type: 'OFFICIAL', reference: 'S', confidence: 1 } }],
    totals: { honoraires: 0, debours: 0, operationnel: 1000, dap: 1000, ddp: 1000 }, currency: 'XOF', duty_breakdown: [] };
  s.tables.carrier_billing_templates = charges;
  const result = await s.invoke('run-pricing', { case_id: 'fixture-case', allow_provisional: false });
  assertEquals(result.status, 200, JSON.stringify(result.body));
  const saved = s.tables.pricing_runs.at(-1)!;
  return { saved, line: (code: string) => (saved.tariff_lines as Row[]).find(l => l.category === `MSC_${code}`)! };
}
const view = (l: Row) => ({ unitPrice: l.unitPrice, unit: l.unit, quantity: l.quantity, amount: l.amount, currency: l.currency });
const reserved = (l: Row) => String(l?.source?.type ?? '') === 'TO_CONFIRM';
const TECHNICAL = /currency=|run-pricing|is_variable|default_amount|evidence_level|TEU=0|CNT=0|PER_(?:TEU|CNT|CONTAINER|BL|TONNE)|PERCENTAGE/;

const CASES: Array<[string, Box[], string, string, number, string, { unit: string; quantity: number; amount: number }]> = [
  ['1×20DV = 1 EVP', [box('20DV')], 'CMF', 'PER_TEU', 10, 'USD', { unit: 'EVP', quantity: 1, amount: 10 }],
  ['1×40HC = 2 EVP', [box('40HC')], 'CMF', 'PER_TEU', 10, 'USD', { unit: 'EVP', quantity: 2, amount: 20 }],
  ['1×40HC = 2 EVP, en euros', [box('40HC')], 'LOC', 'PER_TEU', 23, 'EUR', { unit: 'EVP', quantity: 2, amount: 46 }],
  ['2×40HC = 4 EVP', [box('40HC', 2)], 'CMF', 'PER_TEU', 10, 'USD', { unit: 'EVP', quantity: 4, amount: 40 }],
  ['1×20DV + 1×40HC = 3 EVP', [box('20DV'), box('40HC')], 'CMF', 'PER_TEU', 10, 'USD', { unit: 'EVP', quantity: 3, amount: 30 }],
  ['par conteneur, montant décimal', [box('40HC')], 'ISPS', 'PER_CONTAINER', 19.4, 'EUR', { unit: 'conteneur', quantity: 1, amount: 19.4 }],
  ['PER_CNT, montant décimal, sans bruit d\'arrondi', [box('20DV'), box('40HC', 2)], 'ISPS', 'PER_CNT', 19.4, 'EUR', { unit: 'conteneur', quantity: 3, amount: 58.2 }],
  ['PER_BL : une fois, quel que soit le nombre de conteneurs', [box('40HC', 3)], 'DOCS', 'PER_BL', 45, 'EUR', { unit: 'BL', quantity: 1, amount: 45 }],
];
for (const [name, boxes, code, method, amount, currency, expected] of CASES) {
  Deno.test(`F13 — ${name} : prix unitaire, quantité et total dans la devise d'origine, hors total en francs CFA`, async () => fixture(async s => {
    const base = Number((await priced(s, boxes, [])).saved.total_ht);
    const { saved, line } = await priced(s, boxes, [charge(code, method, amount, currency)]), l = line(code);
    assertEquals(view(l), { unitPrice: amount, currency, ...expected });
    assert(reserved(l)); assertEquals(l.source.reserve_code, 'FOREIGN_CURRENCY_NOT_CONVERTED');
    assertEquals(saved.total_ht, base);
    assert(!TECHNICAL.test(`${l.description} ${l.source.note} ${l.notes ?? ''}`), l.description);
    assertStringIncludes(l.source.technical_reason, currency); // provenance technique conservée en interne
  }));
}

const evidence = { firmEvidence: new Set(['official']) };
Deno.test('F13 — quantité inconnue ou conteneur non pris en charge : prix unitaire seul, jamais une quantité de 1', () => {
  for (const [boxes, method, issue] of [[[box('40HC', null)], 'PER_TEU', /nombre de conteneurs inconnu/], [[box('40HC', 0)], 'PER_CONTAINER', /nombre de conteneurs inconnu/], [[box('53XX')], 'PER_TEU', /53XX/],
    [[box('20DV'), box('53XX')], 'PER_TEU', /53XX/], [[], 'PER_TEU', /aucun conteneur/], [null, 'PER_CNT', /aucun conteneur/]] as const) for (const currency of ['USD', 'XOF']) {
    const p = priceCarrierCharge(charge('CMF', method, 10, currency), boxes as Box[] | null, evidence);
    assertEquals([p.status, p.amount, p.quantity, p.unitPrice, p.currency], ['TO_CONFIRM', null, null, 10, currency], JSON.stringify(boxes));
    assert(issue.test(p.reason!), p.reason!); assertStringIncludes(p.reason!, `10 ${currency} par`); assert(!p.reason!.includes('='), p.reason!);
  }
  assertEquals([carrierChargeQuantity('PER_TEU', [box('45HC')])?.quantity, carrierChargeQuantity('PER_CNT', [box('53XX', 2)])?.quantity, carrierChargeQuantity('PERCENTAGE', [box('20DV')])], [2.25, 2, null]);
});
Deno.test('F13 — run-pricing refuse un inventaire de conteneurs sans quantité ou sans type reconnu : aucun calcul', async () => {
  for (const boxes of [[box('40HC', null)], [box('53XX')]]) await fixture(async s => {
    await priced(s, [box('40HC')], []); const runs = s.tables.pricing_runs.length;
    s.tables.quote_cases[0].status = 'ACK_READY_FOR_PRICING'; Object.assign(s.tables.quote_facts.find(f => f.fact_key === 'cargo.containers')!, { value_json: boxes });
    assertEquals((await s.invoke('run-pricing', { case_id: 'fixture-case', allow_provisional: false })).status, 400); assertEquals(s.tables.pricing_runs.length, runs);
  });
});
Deno.test('F13 — devise inconnue ou illisible : aucun total présenté, devise lue conservée', async () => {
  for (const [currency, shown] of [['?', '?'], ['', 'INCONNUE'], ['$', '$'], ['XOF/USD', 'XOF/USD']]) await fixture(async s => {
    const { line } = await priced(s, [box('40HC')], [charge('CMF', 'PER_TEU', 10, currency)]), l = line('CMF');
    assertEquals([l.amount, l.quantity, l.unitPrice, l.currency], [null, 2, 10, shown]); assert(reserved(l)); assertStringIncludes(l.description, 'devise du tarif à vérifier');
  });
});
for (const currency of ['XOF', 'FCFA', 'CFA', null]) Deno.test(`F13 — témoin ${currency} : montant ferme inchangé, compté une seule fois`, async () => fixture(async s => {
  const base = Number((await priced(s, [box('40HC')], [])).saved.total_ht);
  const { saved, line } = await priced(s, [box('40HC')], [charge('CMF', 'PER_TEU', 10000, currency), charge('ISPS', 'PER_CNT', 500, currency), charge('DOCS', 'PER_BL', 300, currency)]);
  assertEquals(['CMF', 'ISPS', 'DOCS'].map(c => [line(c).amount, line(c).currency, reserved(line(c))]), [[20000, 'XOF', false], [500, 'XOF', false], [300, 'XOF', false]]);
  assertEquals(saved.total_ht, base + 20800);
}));
Deno.test('F13 — tarif variable, sans preuve ou au pourcentage : aucun total, motif lisible par un client', async () => fixture(async s => {
  const { line } = await priced(s, [box('40HC')], [charge('V1', 'PER_TEU', 10, 'USD', { is_variable: true }), charge('V2', 'PER_TEU', 10, 'USD', { evidence_level: 'observed' }),
    charge('V3', 'PERCENTAGE', 10, 'EUR'), charge('V4', 'PER_TEU', 0, 'EUR'), charge('V5', 'PER_TONNE', 5, 'XOF'), charge('V6', 'INCONNUE', 5, 'EUR')]);
  for (const code of ['V1', 'V2', 'V3', 'V4', 'V5', 'V6']) {
    const l = line(code); assertEquals(l.amount, null, code); assert(reserved(l)); assert(!TECHNICAL.test(`${l.description} ${l.source.note}`), l.description); assert(String(l.source.technical_reason).length > 0);
  }
}));

Deno.test('F13 — moteur, calcul, version, total et PDF donnent la même quantité et la même devise', async () => fixture(async s => {
  const charges = [charge('CMF', 'PER_TEU', 10, 'USD'), charge('LOC', 'PER_TEU', 23, 'EUR'), charge('ISPS', 'PER_CONTAINER', 19.4, 'EUR'), charge('DOCS', 'PER_BL', 45000, 'XOF')];
  const base = Number((await priced(s, [box('40HC')], [])).saved.total_ht);
  const { saved, line } = await priced(s, [box('40HC')], charges);
  const version = await s.invoke('generate-quotation-version', { case_id: 'fixture-case' }); assertEquals(version.status, 200, JSON.stringify(version.body));
  const snapshot = s.tables.quotation_versions.at(-1)!.snapshot as Row;
  const pdf = await pdfText(await generateDraftPdf(snapshot, 'fixture-case'));
  for (const [code, quantity, unit, amount, currency] of [['CMF', 2, 10, 20, 'USD'], ['LOC', 2, 23, 46, 'EUR'], ['ISPS', 1, 19.4, 19.4, 'EUR']] as const) {
    const l = snapshot.lines.find((x: Row) => x.category === `MSC_${code}`);
    assertEquals([l.quantity, l.unit_price, l.amount, l.currency], [quantity, unit, amount, currency], code);
    assertEquals(line(code).amount, amount);
    assertStringIncludes(pdf, `= ${amount === 19.4 ? '19,40' : amount} ${currency}`);
  }
  assert(!TECHNICAL.test(pdf), pdf); assertEquals([snapshot.totals.total_ht, saved.total_ht], [base + 45000, base + 45000]);
  assertEquals(snapshot.meta.quoteQualification.level, 'provisional');
}));

/** Lecture seule en mémoire : tables absentes = vides. */
const database = (tables: Record<string, Row[]>) => {
  const query = (rows: Row[]): Row => new Proxy({}, { get: (_t, key) => {
    if (key === 'then') return (ok: (v: unknown) => void) => ok({ data: rows, error: null, count: rows.length });
    if (key === 'maybeSingle' || key === 'single') return () => Promise.resolve({ data: rows[0] ?? null, error: null });
    if (key === 'eq') return (column: string, value: unknown) => query(rows.filter(r => !(column in r) || r[column] === value));
    if (key === 'in') return (column: string, values: unknown[]) => query(rows.filter(r => !(column in r) || values.includes(r[column])));
    return () => query(rows);
  } });
  return { from: (table: string) => query(tables[table] ?? []) };
};
Deno.test('F13 — le moteur applique la même méthode quand le tarif est propre à l\'import', async () => {
  const lines = async (containers: Box[], ...rows: Row[]) => ((await generateQuotationLines(database({ carrier_billing_templates: rows.map(r => ({ ...r, operation_type: 'IMPORT' })) }) as never,
    { finalDestination: 'Dakar', transportMode: 'maritime', cargoType: 'conteneur', containers, cargoValue: 100000, cargoCurrency: 'XOF', incoterm: 'DAP', carrier: 'MSC' } as never)).lines as unknown as Row[])
    .filter(l => String(l.id).startsWith('carrier_'));
  const [cmf, isps, xof] = await lines([box('40HC')], charge('CMF', 'PER_TEU', 10, 'USD'), charge('ISPS', 'PER_CONTAINER', 19.4, 'EUR'), charge('DOCS', 'PER_TEU', 1000, 'XOF'));
  assertEquals(view(cmf), { unitPrice: 10, unit: 'EVP', quantity: 2, amount: 20, currency: 'USD' }); assert(reserved(cmf));
  assertEquals(view(isps), { unitPrice: 19.4, unit: 'conteneur', quantity: 1, amount: 19.4, currency: 'EUR' }); assert(reserved(isps));
  assertEquals([xof.amount, reserved(xof)], [2000, false]);
  const [unknown] = await lines([box('53XX')], charge('CMF', 'PER_TEU', 10, 'USD')); assertEquals([unknown.amount, unknown.quantity], [null, null]);
});
