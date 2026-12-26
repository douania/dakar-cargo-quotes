// Lot 2.2 bis — F10 : chaque lot d'un dossier garde sa propre destination. Vrais contrôle de preuve,
// run-pricing, price-service-lines, quotation-engine, version et PDF ; dossiers et tarifs tous fictifs.
import { assert, assertEquals, assertStringIncludes } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { validateLineLocations } from '../_shared/request-location-evidence.ts';
import { fact, fixture, pdfText, type Row, type State } from './pricing-recipe-fixture.ts';

const serve = Deno.serve;
(Deno as unknown as { serve: () => unknown }).serve = () => ({});
const { generateDraftPdf } = await import('../export-quotation-version-pdf/index.ts');
Deno.serve = serve;
const flag = Deno.env.get('QUOTATION_ENGINE_DISABLE_SERVE'); Deno.env.set('QUOTATION_ENGINE_DISABLE_SERVE', '1');
const { generateQuotationLines } = await import('../quotation-engine/index.ts');
if (flag === undefined) Deno.env.delete('QUOTATION_ENGINE_DISABLE_SERVE'); else Deno.env.set('QUOTATION_ENGINE_DISABLE_SERVE', flag);

type Lot = { kg: number; says?: string; proposes?: string; hint?: string; containers?: Row[] };
const noAlias = createClient('https://lot-destination.fixture.invalid', 'synthetic', { auth: { persistSession: false }, global: { fetch: async () => Response.json([], { headers: { 'Content-Range': '*/0' } }) } });
/** Lignes du dossier telles que build-case-puzzle les enregistre : même contrôle de preuve, même rejet conservé. */
async function lines(lots: Lot[], intro = ''): Promise<Row[]> {
  const segments = lots.map((lot, i) => `Lot ${i + 1} : ${lot.kg} kg SYNTHETIC GOODS\n${lot.says ?? 'sans autre indication'}`);
  const source = { id: 'mail', kind: 'email' as const, text: [intro, ...segments].join('\n\n') };
  return await Promise.all(lots.map(async (lot, i) => {
    const raw: Row[] = [{ key: 'cargo.weight_kg', value: lot.kg, valueType: 'number' }, { key: 'cargo.description', value: 'SYNTHETIC GOODS', valueType: 'text' },
      ...(lot.containers ? [{ key: 'cargo.containers', value: lot.containers, valueType: 'json' }] : []),
      ...(lot.proposes ? [{ key: 'routing.destination_city', value: lot.proposes, valueType: 'text', sourceExcerpt: lot.says }] : [])];
    const checked = await validateLineLocations(noAlias as never, raw, [source], segments[i]);
    return { id: `lot-${i + 1}`, case_id: 'fixture-case', line_index: i + 1, line_label: `Lot ${i + 1}`, request_type_hint: lot.hint ?? 'AIR_IMPORT',
      segment_text: segments[i], source_excerpt: segments[i], extracted_facts_json: checked.facts, meta_json: { routing_validation: checked.proofs } };
  }));
}
const deliver = (kg: number, place: string, more: Partial<Lot> = {}): Lot => ({ kg, says: `Lieu de livraison : ${place}`, proposes: place, ...more });
async function dossier(s: State, lots: Lot[], globals: Row[] = [], intro = '') {
  s.tables.quote_cases[0].status = 'ACK_READY_FOR_PRICING'; s.tables.quote_cases[0].request_type = lots[0].hint ?? 'AIR_IMPORT'; s.tables.quote_gaps = [];
  s.tables.quote_facts = [fact('service.package', 'AIR_IMPORT_DAP'), fact('routing.incoterm', 'DAP'), fact('routing.origin_airport', 'CDG'), fact('routing.destination_airport', 'DSS'),
    fact('cargo.weight_kg', lots.reduce((sum, lot) => sum + lot.kg, 0)), ...globals];
  s.tables.quote_request_lines = await lines(lots, intro);
  // V2 (B1) : le message du client est enregistré avec le dossier, comme en base ; la portée d'une destination y est relue.
  s.tables.quote_cases[0].thread_id = 'thread-1'; s.tables.email_threads = [{ id: 'thread-1', client_email: 'client@example.invalid' }];
  s.tables.emails = [{ id: 'mail', thread_ref: 'thread-1', from_address: 'client@example.invalid', subject: 'SYNTHETIC', body_html: null, sent_at: '2026-01-01T00:00:00Z', body_text: [intro, ...s.tables.quote_request_lines.map(l => l.segment_text)].join('\n\n') }];
  s.engineResponse = { lines: [], totals: { honoraires: 0, debours: 0, operationnel: 0, dap: 0, ddp: 0 }, currency: 'XOF', duty_breakdown: [] };
}
/** Valeur du dossier extraite d'un seul lot : c'est le cas réel qui contaminait les autres. */
const fromLot = (place: string) => ({ ...fact('routing.destination_city', place), source_excerpt: `Lieu de livraison : ${place}, Sénégal` });
async function run(s: State) {
  s.engineRequests.length = 0; s.tables.quote_cases[0].status = 'ACK_READY_FOR_PRICING';
  const result = await s.invoke('run-pricing', { case_id: 'fixture-case', allow_provisional: false });
  assertEquals(result.status, 200, JSON.stringify(result.body)); assert(!result.body.pricing_blockers, JSON.stringify(result.body));
  const saved = s.tables.pricing_runs.at(-1)!, line = (lot: number, category: string) => (saved.outputs_json.lots[lot - 1].lines as Row[]).find(l => l.category === category)!;
  return { saved, line, sent: s.engineRequests.map(r => (r.params ?? r).finalDestination as string) };
}
const reserved = (l: Row) => String(l?.source?.type ?? '') === 'TO_CONFIRM';
const UNKNOWN = 'Destination à confirmer';

Deno.test('F10 — Thiès et Mbour dans le même dossier : chaque lot envoie sa propre destination', async () => fixture(async s => {
  await dossier(s, [deliver(500, 'Thiès, Sénégal'), deliver(800, 'Mbour, Sénégal')], [fromLot('Mbour')]);
  assertEquals((await run(s)).sent, ['Thiès', 'Mbour']);
}));
Deno.test('F10 — ordre des lots inversé : même résultat pour chaque lot', async () => fixture(async s => {
  await dossier(s, [deliver(800, 'Mbour, Sénégal'), deliver(500, 'Thiès, Sénégal')], [fromLot('Mbour')]);
  assertEquals((await run(s)).sent, ['Mbour', 'Thiès']);
}));
for (const [name, lots, sent] of [
  ['premier', [{ kg: 500 }, deliver(800, 'Mbour, Sénégal')], [UNKNOWN, 'Mbour']],
  ['second', [deliver(500, 'Thiès, Sénégal'), { kg: 800 }], ['Thiès', UNKNOWN]],
] as Array<[string, Lot[], string[]]>) Deno.test(`F10 — destination absente sur le ${name} lot : inconnue, livraison réservée, rien d'emprunté à l'autre lot`, async () => {
  const known = sent.findIndex(d => d !== UNKNOWN) + 1, missing = 3 - known;
  for (const globals of [[fromLot(sent[known - 1])], []]) await fixture(async s => {
    await dossier(s, lots, globals); const { saved, line, sent: actual } = await run(s);
    assertEquals(actual, sent);
    const trucking = line(missing, 'TRUCKING'); assertEquals(trucking.amount, null); assert(reserved(trucking)); assertEquals(trucking.source.reserve_code, 'LOT_DESTINATION_UNPROVEN');
    assertEquals([line(known, 'TRUCKING').amount, reserved(line(known, 'TRUCKING'))], [200, false]);
    assertEquals(saved.outputs_json.lots[known - 1].totals.ht - saved.outputs_json.lots[missing - 1].totals.ht, 200 + line(known, 'AIR_HANDLING').amount - line(missing, 'AIR_HANDLING').amount);
    assertEquals(saved.outputs_json.quoteQualification.level, 'provisional');
  });
});
Deno.test('F10 — destination commune explicitement établie : appliquée aux deux lots', async () => {
  const intro = 'Les deux lots sont à livrer au même endroit. Destination finale : Kaolack';
  for (const global of [{ ...fact('routing.destination_city', 'Kaolack'), source_excerpt: 'Destination finale : Kaolack' }, fact('routing.destination_city', 'Kaolack', 'operator'), { ...fact('routing.final_destination', 'Kaolack, Sénégal'), is_validated: true }]) await fixture(async s => {
    await dossier(s, [{ kg: 500 }, { kg: 800 }], [global], intro); const { saved, line, sent } = await run(s);
    assertEquals(sent, ['Kaolack', 'Kaolack']); assertEquals([1, 2].map(i => line(i, 'TRUCKING').amount), [200, 200]); assertEquals(saved.outputs_json.routing.destination, 'Kaolack');
  });
});
Deno.test('F10 — le lot démontré prime sur la valeur du dossier ; l\'autre lot suit la phrase commune du client', async () => fixture(async s => {
  await dossier(s, [deliver(500, 'Thiès, Sénégal'), { kg: 800 }], [{ ...fact('routing.destination_city', 'Kaolack'), source_excerpt: 'Destination finale : Kaolack' }], 'Destination finale : Kaolack');
  assertEquals((await run(s)).sent, ['Thiès', 'Kaolack']);
}));
Deno.test('F10 — lot contraire à une décision de l\'opérateur : signalé et réservé, aucun des deux n\'est choisi', async () => fixture(async s => {
  await dossier(s, [deliver(500, 'Thiès, Sénégal'), deliver(800, 'Mbour, Sénégal')], [fact('routing.destination_city', 'Mbour', 'operator')]);
  const { saved, line, sent } = await run(s); assertEquals(sent, [UNKNOWN, 'Mbour']);
  assert(reserved(line(1, 'TRUCKING'))); const note = String(line(1, 'TRUCKING').source.note); assertStringIncludes(note, 'Thiès'); assertStringIncludes(note, 'Mbour'); assertStringIncludes(note, 'opérateur');
  assertEquals(saved.outputs_json.lots[0].routing.status, 'unknown');
}));
Deno.test('F10 — destination insuffisamment prouvée : jamais retenue, ni remplacée par celle du dossier', async () => {
  for (const [says, proposes] of [['Contact du destinataire : Thiès, Sénégal', 'Thiès, Sénégal'], ['Lieu de livraison : Thiès ou Kaolack', 'Thiès, Kaolack'], ['Lieu de livraison : Kaolack, Sénégal', 'Thiès, Sénégal'], ['Lieu de livraison : Thiès, Kaolack', 'Thiès, Kaolack']]) await fixture(async s => {
    await dossier(s, [{ kg: 500, says, proposes }, deliver(800, 'Mbour, Sénégal')], [fromLot('Mbour')]);
    assertEquals((s.tables.quote_request_lines[0].extracted_facts_json as Row[]).filter(f => f.key === 'routing.destination_city'), [], says);
    const { line, sent } = await run(s); assertEquals(sent, [UNKNOWN, 'Mbour'], says); assert(reserved(line(1, 'TRUCKING')));
  });
  // Ligne enregistrée avant le contrôle de preuve : valeur présente, mais jamais démontrée.
  await fixture(async s => {
    await dossier(s, [{ kg: 500 }, deliver(800, 'Mbour, Sénégal')]); s.tables.quote_request_lines[0].extracted_facts_json.push({ key: 'routing.destination_city', value: 'Thiès' });
    assertEquals((await run(s)).sent, [UNKNOWN, 'Mbour']);
  });
});
Deno.test('F10 — le contrôle de preuve accepte « ville, pays », conserve la proposition brute et garde le pays hors du Sénégal', async () => {
  const [sn, ml, bare] = await lines([deliver(1, 'Thiès, Sénégal'), deliver(1, 'Bamako, Mali'), deliver(1, 'Kaolack')]);
  const city = (l: Row) => (l.extracted_facts_json as Row[]).find(f => f.key === 'routing.destination_city')!;
  assertEquals([sn, ml, bare].map(l => city(l).value), ['Thiès', 'Bamako, Mali', 'Kaolack']);
  assertEquals([city(sn).location_evidence.rawValue, city(sn).location_evidence.reason], ['Thiès, Sénégal', 'explicit_final_delivery']);
  assertEquals([bare].map(l => city(l).location_evidence.rawValue), ['Kaolack']);
});
Deno.test('F10 — témoins : dossier à un seul lot et dossier sans aucune ville, comportement inchangé', async () => {
  await fixture(async s => {
    await dossier(s, [{ kg: 500 }], [fact('routing.destination_city', 'Mbour')]); s.tables.quote_request_lines = [];
    const result = await s.invoke('run-pricing', { case_id: 'fixture-case', allow_provisional: false }); assertEquals(result.status, 200, JSON.stringify(result.body));
    assertEquals(s.engineRequests.map(r => (r.params ?? r).finalDestination), ['Mbour']);
  });
  await fixture(async s => { await dossier(s, [{ kg: 500 }, { kg: 800 }]); const { line, sent } = await run(s); assertEquals(sent, ['DSS', 'DSS']); assertEquals(line(1, 'TRUCKING').amount, 200); });
});
Deno.test('F10 — destination inconnue et transit possible : le lot est bloqué, aucun barème portuaire n\'est supposé', async () => fixture(async s => {
  await dossier(s, [{ kg: 500 }, deliver(800, 'Bamako, Mali')]);
  const result = await s.invoke('run-pricing', { case_id: 'fixture-case', allow_provisional: false });
  assertEquals(result.body.pricing_blockers, ['MULTI_LOT_BLOCKED']); assertEquals(result.body.blocked_lots.map((l: Row) => [l.lot_index, l.blockers]), [[1, ['LOT_DESTINATION_REQUIRED']]]);
  assert(s.tables.pricing_runs.every(r => r.status !== 'success'));
}));

const tariff = (destination: string, rate_amount: number): Row => ({ id: destination, origin: 'Dakar Port', destination, container_type: "20' Dry", cargo_category: 'Dry', rate_amount, rate_currency: 'XOF', is_active: true,
  provider: 'SYNTHETIC', evidence_level: 'validated_internal', validity_start: null, validity_end: null, source_document: 'TARIFS_LIVRAISONS_CONTENEURS_20P_40P_OFFICIELS', notes: null });
/** Moteur réel, lecture seule en mémoire : tables absentes = vides. */
const database = (tables: Record<string, Row[]>) => {
  const query = (rows: Row[]): Row => new Proxy({}, { get: (_t, name) => {
    if (name === 'then') return (ok: (v: unknown) => void) => ok({ data: rows, error: null, count: rows.length });
    if (name === 'maybeSingle' || name === 'single') return () => Promise.resolve({ data: rows[0] ?? null, error: null });
    if (name === 'eq') return (column: string, value: unknown) => query(rows.filter(r => !(column in r) || r[column] === value));
    return () => query(rows);
  } });
  return { from: (table: string) => query(tables[table] ?? []) };
};
Deno.test('F10 — deux tarifs de transport différents : le moteur réel chiffre chaque lot sur sa destination, jamais une destination inconnue', async () => {
  const db = database({ local_transport_rates: [tariff('THIES / POPONGUINE', 100000), tariff('MBOUR', 170000)] });
  const transport = async (finalDestination: string) => ((await generateQuotationLines(db as never, { finalDestination, transportMode: 'maritime', cargoType: 'conteneur',
    containers: [{ type: '20DV', quantity: 1 }], cargoWeight: 10, cargoValue: 0, cargoCurrency: 'XOF', incoterm: 'DAP' } as never)).lines as unknown as Row[]).filter(l => /transport/i.test(`${l.category} ${l.id}`));
  assertEquals((await transport('Thiès')).map(l => l.amount), [100000]); assertEquals((await transport('Mbour')).map(l => l.amount), [170000]);
  const unknown = await transport(UNKNOWN); assertEquals(unknown.map(l => l.amount), [null]); assert(unknown.every(reserved));
});
Deno.test('F10 — conteneurs : deux tarifs de transport, sous-totaux et total général propres à chaque lot', async () => {
  for (const [second, amounts, sent] of [['Mbour, Sénégal', [100000, 170000], ['Thiès', 'Mbour']], [null, [100000, null], ['Thiès', UNKNOWN]]] as const) await fixture(async s => {
    const sea = { hint: 'SEA_FCL_IMPORT', containers: [{ type: '20DV', quantity: 1 }] };
    await dossier(s, [deliver(10000, 'Thiès, Sénégal', sea), second ? deliver(12000, second, sea) : { kg: 12000, ...sea }], [fromLot('Thiès'), fact('service.overrides', { add: [], remove: ['PORT_DAKAR_HANDLING', 'DTHC', 'EMPTY_RETURN'] })]);
    s.tables.quote_facts = s.tables.quote_facts.filter(f => !/service.package|_airport$/.test(f.fact_key));
    s.tables.local_transport_rates = [tariff('THIES / POPONGUINE', 100000), tariff('MBOUR', 170000)];
    const { saved, line, sent: actual } = await run(s), lots = saved.outputs_json.lots as Row[];
    assertEquals(actual, [...sent]); assertEquals([1, 2].map(i => line(i, 'TRUCKING').amount), [...amounts]); assertEquals(reserved(line(2, 'TRUCKING')), !second);
    assertEquals([saved.total_ht, saved.total_ttc], [lots[0].totals.ht + lots[1].totals.ht, lots[0].totals.ttc + lots[1].totals.ttc]);
    assertEquals(saved.outputs_json.totals.local_transport_debours_ttc, 100000 + (amounts[1] ?? 0));
  });
});

Deno.test('F10 — sous-totaux, total général, version et PDF distinguent les deux trajets', async () => fixture(async s => {
  await dossier(s, [deliver(500, 'Thiès, Sénégal'), deliver(800, 'Mbour, Sénégal')], [fromLot('Mbour')]);
  const { saved } = await run(s), lots = saved.outputs_json.lots as Row[];
  assertEquals(lots.map(l => [l.routing.destination, l.routing.origin, l.routing.status]), [['Thiès', 'CDG', 'lot'], ['Mbour', 'CDG', 'lot']]);
  assertEquals(saved.total_ht, lots[0].totals.ht + lots[1].totals.ht); assertEquals(saved.total_ttc, lots[0].totals.ttc + lots[1].totals.ttc); assert(lots[0].totals.ht > 0 && lots[1].totals.ht > 0);
  const version = await s.invoke('generate-quotation-version', { case_id: 'fixture-case' }); assertEquals(version.status, 200, JSON.stringify(version.body));
  const snapshot = s.tables.quotation_versions.at(-1)!.snapshot as Row;
  assertEquals(snapshot.lots.map((l: Row) => l.routing.destination), ['Thiès', 'Mbour']); assertEquals(snapshot.inputs.destination, 'Lot 1 : Thiès ; Lot 2 : Mbour');
  const pdf = await pdfText(await generateDraftPdf(snapshot, 'fixture-case'));
  assertStringIncludes(pdf, 'Lot 1 : CDG -> Thi'); assertStringIncludes(pdf, 'Lot 2 : CDG -> Mbour'); assert(!pdf.includes('ROUTE CDG -> Mbour'), pdf);
}));
Deno.test('F10 — témoin : une version antérieure, sans trajet par lot, garde son affichage', async () => fixture(async s => {
  await dossier(s, [deliver(500, 'Thiès, Sénégal'), deliver(800, 'Mbour, Sénégal')]); await run(s);
  await s.invoke('generate-quotation-version', { case_id: 'fixture-case' });
  const snapshot = structuredClone(s.tables.quotation_versions.at(-1)!.snapshot) as Row; snapshot.inputs.destination = 'Mbour'; for (const lot of snapshot.lots) delete lot.routing;
  assertStringIncludes(await pdfText(await generateDraftPdf(snapshot, 'fixture-case')), 'ROUTE CDG -> Mbour');
}));
