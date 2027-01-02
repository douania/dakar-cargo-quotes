// Lot 2.2 bis — blocages B1 à B4 de la contre-revue du 24/12/2026. Vrais run-pricing,
// price-service-lines et quotation-engine ; dossiers, tarifs et taux tous fictifs.
import { assert, assertEquals, assertRejects, assertStringIncludes } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { fact, fixture, type Row, type State } from './pricing-recipe-fixture.ts';
import { HS_TAX_FIELDS } from '../_shared/hs-tax-profile.ts';

const flag = Deno.env.get('QUOTATION_ENGINE_DISABLE_SERVE'); Deno.env.set('QUOTATION_ENGINE_DISABLE_SERVE', '1');
const { generateQuotationLines } = await import('../quotation-engine/index.ts');
if (flag === undefined) Deno.env.delete('QUOTATION_ENGINE_DISABLE_SERVE'); else Deno.env.set('QUOTATION_ENGINE_DISABLE_SERVE', flag);

const setFact = (s: State, key: string, value: string | number | object, extra: Row = {}) => {
  s.tables.quote_facts = s.tables.quote_facts.filter(f => f.fact_key !== key);
  s.tables.quote_facts.push({ ...fact(key, value), ...extra });
};
function firmAir(s: State) {
  s.tables.quote_cases[0].status = 'ACK_READY_FOR_PRICING'; s.tables.quote_gaps = [];
  s.tables.quote_facts.push(fact('cargo.hs_code', '1234567890'), fact('cargo.value', 10000), fact('cargo.value_currency', 'XOF'), fact('customs.regime_code', 'TEST'));
  s.tables.hs_codes.push({ code_normalized: '1234567890', dd: 0, rs: 1, pcs: 0.8, pcc: 0.5, cosec: 0.4, surtaxe: 0, tin: 0, t_conj: 0, tva: 18 });
  s.engineResponse = { lines: [], totals: { honoraires: 0, debours: 0, operationnel: 0, dap: 0, ddp: 0 }, currency: 'XOF', duty_breakdown: [] };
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
function twoLots(s: State) {
  firmAir(s); setFact(s, 'service.package', 'AIR_IMPORT_DAP'); setFact(s, 'routing.incoterm', 'DAP');
  s.tables.quote_request_lines = [100, 50].map((kg, i) => ({ id: `lot-${i + 1}`, case_id: 'fixture-case', line_index: i + 1, line_label: `Lot ${i + 1}`,
    request_type_hint: 'AIR_IMPORT', extracted_facts_json: [{ key: 'cargo.weight_kg', value: kg }, { key: 'cargo.description', value: 'SYNTHETIC GOODS' }] }));
}
const catalogue = (service_code: string, base_price: number, extra: Row = {}): Row => ({ id: service_code, service_code, service_name: 'SYNTHETIC', active: true,
  pricing_mode: 'FIXED', unit_type: 'forfait', base_price, min_price: 0, currency: 'XOF', mode_scope: null, description: 'SYNTHETIC', ...extra });
const quantityRule = (s: State, quantity_basis: string, default_unit: string) => {
  s.tables.service_quantity_rules = [{ id: 'rule', service_key: 'PORT_CHARGES', quantity_basis, default_unit, requires_fact_key: null, notes: null }];
};
const invokeRun = (s: State) => s.invoke('run-pricing', { case_id: 'fixture-case', allow_provisional: false });
const ok = async (s: State) => {
  const result = await invokeRun(s); assertEquals(result.status, 200, JSON.stringify(result.body));
  const saved = s.tables.pricing_runs.at(-1)!;
  return { saved, line: (key: string): Row | undefined => (saved.tariff_lines ?? []).find((l: Row) => l.category === key) };
};
const toConfirm = (l: Row | undefined) => String(l?.source?.type ?? '').startsWith('TO_CONFIRM');
const price = async (s: State, service: string) => {
  const r = await s.invoke('price-service-lines', { case_id: 'fixture-case', service_lines: [{ id: 'l1', service, unit: 'forfait', quantity: 1, currency: 'XOF' }] });
  return r.body?.data?.priced_lines?.[0] as Row;
};

// ───────────────────────────── B1 : devise renseignée mais non reconnue ─────────────────────────────
for (const currency of ['EUR', 'USD', '€', '$', '840', '   ', '', 'XOF/USD', 'XOFUSD', 'N/A']) {
  Deno.test(`B1 — 200 « ${currency} » restent en réserve avec leur devise d'origine, jamais 200 XOF`, async () => fixture(async s => {
    firmExport(s); s.tables.pricing_service_catalogue = [catalogue('PORT_CHARGES', 1000), catalogue('DOCUMENTATION_BL', 200, { currency })];
    const { saved, line } = await ok(s), freight = line('DOCUMENTATION_BL');
    assertEquals([saved.total_ht, saved.total_ttc], [1000, 1000]);
    assertEquals([freight?.amount, freight?.currency], [200, currency]); assert(toConfirm(freight));
    assertEquals(freight?.source.reserve_code, 'FOREIGN_CURRENCY_NOT_CONVERTED');
  }));
}
Deno.test('B1 — alias légitimes et contrat historique sans devise restent en francs CFA', async () => {
  for (const currency of ['XOF', 'FCFA', 'CFA', ' xof ', 'F CFA', 'F.CFA', null]) await fixture(async s => {
    firmExport(s); s.tables.pricing_service_catalogue = [catalogue('PORT_CHARGES', 1000), catalogue('DOCUMENTATION_BL', 200, { currency })];
    const { saved, line } = await ok(s); assertEquals(saved.total_ht, 1200, String(currency)); assert(!toConfirm(line('DOCUMENTATION_BL')));
  });
});
Deno.test('B1 — ligne du moteur : devise inconnue réservée, ligne interne sans devise conservée', async () => {
  for (const [currency, expected] of [['€', 19900], [' ', 19900], [undefined, 20400]] as const) await fixture(async s => {
    firmAir(s); s.engineResponse!.lines = [{ id: 'x', bloc: 'operationnel', category: 'Terminal', description: 'SYNTHETIC', amount: 500, currency, source: { type: 'OFFICIAL', reference: 'S', confidence: 1 } }];
    Object.assign(s.engineResponse!.totals, currency === undefined ? { operationnel: 500, dap: 500, ddp: 500 } : {});
    assertEquals((await ok(s)).saved.total_ht, expected, String(currency));
  });
});

const localRate = (rate_currency: string | null, container_type = "20' Dry"): Row => ({ origin: 'Dakar Port', destination: 'KAOLACK', container_type, cargo_category: 'Dry', rate_amount: 1000, rate_currency, is_active: true,
  evidence_level: 'validated_internal', validity_start: null, validity_end: null, client_code: null, source_document: 'TARIFS_LIVRAISONS_CONTENEURS_20P_40P_OFFICIELS', provider: null });
const toKaolack = (s: State) => {
  firmExport(s); s.tables.quote_cases[0].request_type = 'SEA_FCL_IMPORT'; setFact(s, 'service.package', 'DAP_PROJECT_IMPORT');
  setFact(s, 'routing.destination_city', 'Kaolack'); setFact(s, 'cargo.weight_per_container_kg', 5000);
};
Deno.test('B1 — transport en deux devises : jamais additionnées, même si aucune n\'est reconnue', async () => {
  for (const [first, second, expected] of [['€', '$', null], ['', 'XOF', null], ['EUR', 'USD', null], ['XOF', 'FCFA', 2000]] as const) await fixture(async s => {
    toKaolack(s); setFact(s, 'cargo.containers', [{ type: '20DV', quantity: 1 }, { type: '40HC', quantity: 1 }]);
    s.tables.local_transport_rates = [localRate(first), localRate(second, "40' Dry")];
    assertEquals((await price(s, 'TRUCKING')).rate, expected, `${first} ${second}`);
  });
});
for (const [rate_currency, firm] of [['XOF', true], [null, true], ['  ', false], ['€', false]] as const) {
  Deno.test(`B1 — barème de transport local en « ${rate_currency} » : ${firm ? 'ferme' : 'réservé, montant et devise conservés'}`, async () => {
    const rate = localRate(rate_currency);
    await fixture(async s => {
      toKaolack(s); s.tables.local_transport_rates = [rate];
      const priced = await price(s, 'TRUCKING'); assertEquals([priced.rate, priced.currency], [1000, rate_currency ?? 'XOF']);
    });
    const out = await generateQuotationLines(database({ local_transport_rates: [rate] }),
      { finalDestination: 'KAOLACK', transportMode: 'maritime', cargoType: 'conteneur', containers: [{ type: '20DV', quantity: 1 }], cargoValue: 100000, cargoCurrency: 'XOF', incoterm: 'DAP' } as unknown as EngineRequest);
    const line = (out.lines as unknown as Row[]).find(l => l.category === 'Transport')!;
    assertEquals([line.amount, line.currency, toConfirm(line)], [1000, rate_currency ?? 'XOF', !firm]);
  });
}

// ───────────────────────────── B2 : unité du tarif et quantité ─────────────────────────────
const unitRate = (s: State, unit_type: string | null, base_price = 1000, pricing_mode = 'UNIT_RATE') => {
  s.tables.pricing_service_catalogue = [catalogue('PORT_CHARGES', base_price, { pricing_mode, unit_type }), catalogue('DOCUMENTATION_BL', 700)];
};
for (const unit of ['tonne', 'TONNE', 't', 'per_tonne', 'FCFA/TONNE']) Deno.test(`B2 — quantité en tonnes et tarif « ${unit} » : 25 000`, async () => fixture(async s => {
  firmExport(s); quantityRule(s, 'TONNE', 'tonne'); unitRate(s, unit); const { saved, line } = await ok(s);
  assertEquals(line('PORT_CHARGES')?.amount, 25000); assertEquals(saved.total_ht, 25700);
}));
for (const unit of ['kg', 'EVP', 'voyage', 'per_container', 'conteneur', 'per_file', 'forfait', 'BL', 'unité inconnue', '', null]) {
  Deno.test(`B2 — quantité en tonnes et tarif « ${unit} » : réserve, hors total`, async () => fixture(async s => {
    firmExport(s); quantityRule(s, 'TONNE', 'tonne'); unitRate(s, unit); const { saved, line } = await ok(s);
    assertEquals(line('PORT_CHARGES')?.amount, null); assert(toConfirm(line('PORT_CHARGES'))); assertEquals(saved.total_ht, 700);
  }));
}
Deno.test('B2 — cas inverses : une quantité ne multiplie que le tarif exprimé dans la même unité', async () => fixture(async s => {
  firmExport(s); setFact(s, 'cargo.containers', [{ type: '20DV', quantity: 3 }]);
  s.tables.unit_conversions = [{ key: '20DV', factor: 1, conversion_type: 'CONTAINER_TO_EVP' }];
  const cases: Array<[string, string, string, number | null]> = [
    ['COUNT', 'voyage', 'voyage', 3000], ['COUNT', 'voyage', 'kg', null], ['COUNT', 'voyage', 'tonne', null], ['COUNT', 'voyage', 'EVP', null], ['COUNT', 'voyage', 'per_container', null],
    ['COUNT', 'conteneur', 'per_container', 3000], ['COUNT', 'conteneur', 'forfait', null], ['COUNT', 'tonne', 'tonne', null],
    ['EVP', 'EVP', 'TEU', 3000], ['EVP', 'EVP', 'per_container', null], ['EVP', 'EVP', 'tonne', null],
    ['KG', 'kg', 'kg', 25000000], ['KG', 'kg', 'tonne', null], ['KG', 'kg', 'voyage', null],
    ['FLAT', 'forfait', 'per_file', 1000], ['FLAT', 'BL', 'BL', 1000], ['FLAT', 'forfait', 'tonne', null], ['FLAT', 'tonne', 'tonne', null], ['FLAT', 'forfait', 'per_container', null],
    ['TONNE', 'voyage', 'voyage', null],
  ];
  for (const [basis, unit, tariff, expected] of cases) {
    quantityRule(s, basis, unit); unitRate(s, tariff);
    assertEquals((await price(s, 'PORT_CHARGES')).rate, expected, `${basis}/${unit} × ${tariff}`);
  }
}));
Deno.test('B2 — un forfait reste un forfait quelle que soit la règle de quantité ou son unité affichée', async () => fixture(async s => {
  firmExport(s);
  for (const [basis, unit] of [['TONNE', 'tonne'], ['COUNT', 'voyage'], ['EVP', 'EVP'], ['FLAT', 'forfait']]) for (const tariff of ['forfait', 'per_file', 'voyage', 'EVP']) {
    quantityRule(s, basis, unit); unitRate(s, tariff, 1000, 'FIXED'); assertEquals((await price(s, 'PORT_CHARGES')).rate, 1000, `${basis} ${tariff}`);
  }
}));
Deno.test('B2 — base d\'un pourcentage client : tarif unitaire incompatible, aucun montant', async () => fixture(async s => {
  firmExport(s); setFact(s, 'client.code', 'SYNTHETIC'); quantityRule(s, 'TONNE', 'tonne');
  s.tables.pricing_client_overrides = [{ id: 'o', client_code: 'SYNTHETIC', service_code: 'PORT_CHARGES', pricing_mode: 'PERCENTAGE', base_price: 50, min_price: 0, currency: 'XOF', mode_scope: null, valid_from: null, valid_to: null, active: true }];
  unitRate(s, 'tonne'); assertEquals((await price(s, 'PORT_CHARGES')).rate, 12500);
  unitRate(s, 'voyage'); assertEquals((await price(s, 'PORT_CHARGES')).rate, null);
}));
Deno.test('B2 — redevance PAD export : seul un tarif exprimé à la tonne multiplie le tonnage', async () => fixture(async s => {
  firmExport(s); s.tables.pricing_service_catalogue = []; setFact(s, 'cargo.pad_category', 'T02');
  const rate = async (unit: string) => {
    s.tables.port_tariffs = [{ id: 'pad', provider: 'PAD', category: 'DROIT_PASSAGE', operation_type: 'EXPORT', cargo_type: 'CONTENEUR', classification: 'T02', amount: 10, unit,
      is_active: true, evidence_level: 'official', effective_date: '2024-01-01', expiry_date: null, source_document: 'SYNTHETIC' }];
    return (await price(s, 'PORT_CHARGES')).rate;
  };
  assertEquals([await rate('tonne'), await rate('FCFA/TONNE'), await rate('conteneur'), await rate('EVP')], [250, 250, null, null]);
}));

// ───────────────────────────── B3 : contrat de réponse de price-service-lines ─────────────────────────────
/** Réponse HTTP 200 réelle, dégradée avant d'atteindre run-pricing. */
const degraded = async (s: State, mutate: (body: Row, lines: Row[]) => void, act: () => Promise<void>) => {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const response = await real(input, init);
    if (!String(input instanceof Request ? input.url : input).endsWith('/price-service-lines')) return response;
    const body = await response.json(); mutate(body, body.data?.priced_lines ?? []);
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try { await act(); } finally { globalThis.fetch = real; }
};
const keep = (line: Row, ...keys: string[]) => { for (const key of Object.keys(line)) if (!keys.includes(key)) delete line[key]; };
const invalid: Array<[string, (l: Row) => void]> = [
  ['réduite à id', l => keep(l, 'id')],
  ['réduite à id et montant', l => { keep(l, 'id'); l.rate = 123; }],
  ['sans devise', l => { delete l.currency; }], ['devise nulle', l => { l.currency = null; }],
  ['sans source', l => { delete l.source; }], ['source vide', l => { l.source = ' '; }], ['provenance inconnue', l => { l.source = 'inventee'; }],
  ['montant en texte', l => { l.rate = '300'; }], ['montant négatif', l => { l.rate = -5; }], ['montant absent', l => { delete l.rate; }],
  ['montant avec un statut d\'échec', l => { l.rate = 300; l.source = 'no_match'; }], ['source tarifaire sans montant', l => { l.rate = null; l.source = 'catalogue_sodatra'; }],
  ['sans explication', l => { delete l.explanation; }], ['sans confiance', l => { delete l.confidence; }], ['sans quantité', l => { delete l.quantity_used; }], ['quantité en texte', l => { l.quantity_used = '1'; }], ['sans unité', l => { delete l.unit_used; }],
  ['non applicable mais chiffrée', l => { l.source = 'fee_rule_skipped'; l.rate = 300; }],
];
for (const [name, mutate] of invalid) {
  Deno.test(`B3 — toutes les lignes ${name} : échec, jamais un succès chiffré`, async () => fixture(async s => {
    firmAir(s); await degraded(s, (_b, lines) => lines.forEach(mutate), async () => {
      const failed = await invokeRun(s); assert(failed.status >= 400, JSON.stringify(failed.body));
      assert(s.tables.pricing_runs.every(r => r.status !== 'success')); assertEquals(s.tables.quote_cases[0].status, 'ACK_READY_FOR_PRICING');
    });
    assertEquals((await ok(s)).saved.total_ht, 19900, 'relance complète sans cumul');
  }));
  Deno.test(`B3 — une seule ligne ${name} : service réservé, les autres conservés, résultat partiel`, async () => fixture(async s => {
    firmAir(s); await degraded(s, (_b, lines) => mutate(lines[0]), async () => {
      const { saved } = await ok(s), broken = saved.tariff_lines.filter((l: Row) => l.source?.reserve_code === 'SERVICE_PRICING_UNAVAILABLE');
      assertEquals(broken.length, 1); assertEquals([broken[0].amount, toConfirm(broken[0])], [null, true]);
      const lost = { AIR_HANDLING: 19000, TRUCKING: 200, CUSTOMS_DAKAR: 300, AGENCY: 400 }[String(broken[0].category)]!;
      assertEquals([saved.total_ht, saved.outputs_json.quoteQualification.level], [19900 - lost, 'partial']);
    });
  }));
}
const envelopes: Array<[string, (b: Row) => void]> = [['success:false', b => { b.success = false; }], ['ok:false', b => { b.ok = false; }], ['sans ok', b => { delete b.ok; }], ['erreur jointe', b => { b.error = { message: 'SYNTHETIC' }; }]];
for (const [name, mutate] of envelopes) Deno.test(`B3 — enveloppe ${name} avec des lignes normales : aucun montant retenu`, async () => fixture(async s => {
  firmAir(s); await degraded(s, b => mutate(b), async () => { const failed = await invokeRun(s); assert(failed.status >= 400, JSON.stringify(failed.body)); });
}));
Deno.test('B3 — témoins : vrai zéro, réserve légitime et ligne non applicable sont préservés', async () => fixture(async s => {
  firmAir(s); assertEquals((await ok(s)).saved.total_ht, 19900);
  const cases: Array<[Row, number | null | undefined]> = [[{ rate: 0 }, 0], [{ rate: null, source: 'TO_CONFIRM', confidence: 0 }, null], [{ rate: null, source: 'missing_quantity', confidence: 0, quantity_used: null }, null], [{ rate: 0, source: 'fee_rule_skipped' }, undefined]];
  for (const [change, amount] of cases) await degraded(s, (_b, lines) => { Object.assign(lines[0], change); }, async () => {
    s.tables.quote_cases[0].status = 'ACK_READY_FOR_PRICING'; const { saved } = await ok(s);
    assert(!saved.tariff_lines.some((l: Row) => l.source?.reserve_code === 'SERVICE_PRICING_UNAVAILABLE'), JSON.stringify(change));
    const present = saved.tariff_lines.map((l: Row) => l.category), missing = ['AIR_HANDLING', 'TRUCKING', 'CUSTOMS_DAKAR', 'AGENCY'].filter(k => !present.includes(k));
    assertEquals(missing.length, amount === undefined ? 1 : 0);
    if (amount !== undefined) assert(saved.tariff_lines.some((l: Row) => l.amount === amount));
  });
}));
Deno.test('B3 — export et multi-lot appliquent le même contrat', async () => {
  for (const prepare of [firmExport, twoLots]) await fixture(async s => {
    prepare(s); if (prepare === firmExport) s.tables.pricing_service_catalogue = [catalogue('PORT_CHARGES', 1000), catalogue('DOCUMENTATION_BL', 700)];
    await degraded(s, (_b, lines) => lines.forEach(l => { keep(l, 'id'); l.rate = 123; }), async () => {
      const failed = await invokeRun(s); assert(failed.status >= 400 || failed.body.success === false, JSON.stringify(failed.body));
      assert(s.tables.pricing_runs.every(r => r.status !== 'success'));
    });
  });
});

// ───────────────────────────── B4 : concordance des articles douaniers ─────────────────────────────
function database(tables: Record<string, Row[]>, failing: string | null = null) {
  return { from: (table: string) => {
    let rows = [...(tables[table] ?? [])], single = false, max = Infinity;
    const q: Row = new Proxy({}, { get: (_t, name) => {
      if (name === 'then') return (done: (v: unknown) => void) => done(table === failing ? { data: null, count: null, error: { message: 'SYNTHETIC READ FAILURE' } }
        : { data: single ? rows[0] ?? null : rows.slice(0, max), count: rows.length, error: null });
      return (key: string, value: unknown) => {
        if (name === 'eq') rows = rows.filter(r => r[key] === value);
        if (name === 'in') rows = rows.filter(r => (value as unknown[]).includes(r[key]));
        if (name === 'like') rows = rows.filter(r => String(r[key]).startsWith(String(value).replace(/%$/, '')));
        if (name === 'or') rows = rows.filter(r => key.split(',').some(t => { const [k, , v] = t.split('.'); return r[k] === v; }));
        if (name === 'limit') max = Number(key);
        if (name === 'single' || name === 'maybeSingle') single = true;
        return q;
      };
    } });
    return q;
  } };
}
const hs = (code: string, dd = 10): Row => ({ ...Object.fromEntries(HS_TAX_FIELDS.map(k => [k, 0])), code, code_normalized: code, dd, bic: false, mercurialis: false, tax_profile_status: 'legacy' });
type EngineRequest = Parameters<typeof generateQuotationLines>[1];
const article = (hs_code: string, value = 100000, description = 'ARTICLE'): Row => ({ hs_code, value, currency: 'XOF', description });
const duties = async (codes: Row[], hsCode: string, articlesDetail?: Row[], extra: Row = {}, failing: string | null = null) => {
  const out = await generateQuotationLines(database({ hs_codes: codes, tax_rates: [{ code: 'PROMAD', rate: 0, is_active: true, effective_date: '2024-01-01' }] }, failing),
    { finalDestination: 'Dakar', transportMode: 'aerien', incoterm: 'DDP', cargoType: 'general', cargoValue: 100000, cargoCurrency: 'XOF', hsCode, articlesDetail, ...extra } as unknown as EngineRequest);
  return { line: (out.lines as unknown as Row[]).find(l => String(l.id).startsWith('duties_'))!, breakdown: out.dutyBreakdown as Row[] };
};
const KNOWN = '1111111111', SIBLING = '1111112222', OTHER = '2222222222';
Deno.test('B4 — un seul article sous un autre code HS que le code général : total réservé et article nommé', async () => {
  for (const codes of [[hs(KNOWN)], [hs(KNOWN), hs(OTHER, 20)]]) {
    const { line } = await duties(codes, KNOWN, [article(OTHER, 100000, 'POMPE FICTIVE')]);
    assertEquals([line.amount, line.source.type, line.source.reserve_code], [null, 'TO_CONFIRM', 'CUSTOMS_ARTICLES_MISSING']);
    assertStringIncludes(line.source.note, 'POMPE FICTIVE'); assertStringIncludes(line.source.note, OTHER);
  }
});
Deno.test('B4 — un seul article sans code HS : total réservé', async () => {
  assertEquals((await duties([hs(KNOWN)], KNOWN, [article('')])).line.amount, null);
});
Deno.test('B4 — préfixe ambigu : jamais de montant ferme, avec un ou plusieurs articles', async () => {
  for (const code of ['111111', '11111199', '1111']) for (const others of [[], [article(KNOWN)]]) {
    const { line } = await duties([hs(KNOWN), hs(SIBLING, 20)], KNOWN, [article(code), ...others]);
    assertEquals([line.amount, line.source.type], [null, 'TO_CONFIRM'], `${code} ${others.length}`);
  }
});
Deno.test('B4 — le code général plus court que l\'article n\'est pas rapproché d\'un autre tarif', async () => {
  assertEquals((await duties([hs(KNOWN)], '111111', [article(SIBLING)])).line.amount, null);
  assertEquals((await duties([hs(KNOWN), hs(SIBLING, 20)], '111111', [article(KNOWN)])).line.amount, null);
});
Deno.test('B4 — cas légitimes conservés : code exact, ponctuation, préfixe SH6 à candidat unique, aucun détail', async () => {
  for (const [codes, general, detail] of [
    [[hs(KNOWN), hs(SIBLING, 20)], KNOWN, [article(KNOWN)]], [[hs(KNOWN), hs(SIBLING, 20)], KNOWN, [article('1111.11.11 11')]], [[hs(KNOWN)], KNOWN, [article('111111')]],
    [[hs(KNOWN)], '111111', [article(KNOWN)]], [[hs(KNOWN)], KNOWN, undefined], [[hs(KNOWN)], KNOWN, []],
  ] as Array<[Row[], string, Row[] | undefined]>) {
    const { line } = await duties(codes, general, detail); assertEquals([line.amount, line.source.type], [10000, 'CALCULATED'], `${general} ${JSON.stringify(detail)}`);
  }
});
Deno.test('B4 — préfixe à candidat unique parmi plusieurs articles : la valeur suit son article', async () => {
  const { line, breakdown } = await duties([hs(KNOWN), hs(OTHER, 20)], `${KNOWN},${OTHER}`, [article('111111', 75000), article(OTHER, 25000)]);
  assertEquals([line.amount, line.source.type], [12500, 'CALCULATED']); assertEquals(breakdown.map(d => d.caf), [75000, 25000]);
});
Deno.test('B4 — barème douanier illisible pendant le contrôle : aucun rapprochement supposé', async () => {
  await assertRejects(() => duties([hs(KNOWN)], KNOWN, [article('111111')], {}, 'hs_codes'), Error, 'TARIFF_READ_FAILED');
});
Deno.test('B4 — code HS décidé par l\'opérateur : il prime sur le code documentaire de l\'article unique, avec mention', async () => {
  const decided = await duties([hs(KNOWN)], KNOWN, [article(OTHER)], { hsCodeOperatorDecision: true });
  assertEquals([decided.line.amount, decided.line.source.type], [10000, 'CALCULATED']); assertStringIncludes(decided.line.notes, OTHER);
  assertEquals((await duties([hs(KNOWN)], KNOWN, [article(KNOWN, 1), article(OTHER)], { hsCodeOperatorDecision: true })).line.amount, null, 'plusieurs articles : un article non chiffré manque toujours');
});
Deno.test('B4 — run-pricing ne signale une décision que si elle est humaine et non contredite par un détail humain', async () => {
  const sent = async (hsFact: Row, detailFact: Row) => { let value: unknown; await fixture(async s => {
    firmAir(s); setFact(s, 'cargo.hs_code', '1234567890', hsFact); setFact(s, 'cargo.articles_detail', [article(OTHER)], detailFact);
    await ok(s); value = s.engineRequests[0].params.hsCodeOperatorDecision === true;
  }); return value; };
  const human = { source_type: 'operator' }, extracted = { source_type: 'attachment_extracted' };
  assertEquals([await sent(human, extracted), await sent(extracted, extracted), await sent(human, human), await sent(extracted, human)], [true, false, false, false]);
});

// ───────────── Seconde contre-revue (V2) : réserves mal formées, quantités absentes, chiffres HS contradictoires ─────────────
/** 25 t à 1 000 = 25 000, plus un forfait de 700. */
const perTonneExport = (s: State) => { firmExport(s); quantityRule(s, 'TONNE', 'tonne'); unitRate(s, 'tonne'); };
const onPerTonneLine = (change: Row) => (_b: Row, lines: Row[]) => { Object.assign(lines.find(l => l.rate === 25000)!, change); };
for (const source of ['TO_CONFIRM', 'TO_CONFIRM+synthetic-note', 'to_confirm', 'TO_CONFIRM:synthetic']) {
  Deno.test(`B3 — réserve reconnue « ${source} » : montant visible, hors total`, async () => fixture(async s => {
    perTonneExport(s); await degraded(s, onPerTonneLine({ source }), async () => {
      const { saved, line } = await ok(s); assertEquals([line('PORT_CHARGES')?.amount, saved.total_ht], [25000, 700]);
      assert(saved.outputs_json.quoteQualification.level !== 'firm');
    });
  }));
}
const refused: Array<[string, Row]> = [
  ...['TO_CONFIRM_PENDING', 'TO_CONFIRMED', 'TO_CONFIRM PENDING', 'TO_CONFIRMATION', 'TO_CONFIRM-1'].map((source): [string, Row] => [`provenance « ${source} »`, { source }]),
  ['quantité nulle', { quantity_used: null }], ['quantité zéro', { quantity_used: 0 }], ['quantité absente', { quantity_used: undefined }], ['quantité négative', { quantity_used: -25 }],
];
for (const [name, change] of refused) Deno.test(`B3 — montant positif avec ${name} : jamais ferme, service réservé`, async () => {
  await fixture(async s => {
    perTonneExport(s); await degraded(s, onPerTonneLine(change), async () => {
      const { saved, line } = await ok(s), l = line('PORT_CHARGES');
      assertEquals([l?.amount, l?.quantity, l?.source.reserve_code, saved.total_ht], [null, null, 'SERVICE_PRICING_UNAVAILABLE', 700]);
      assertEquals(saved.outputs_json.quoteQualification.level, 'partial');
    });
    assertEquals((await ok(s)).saved.total_ht, 25700, 'relance complète sans cumul');
  });
  // Seul service du dossier : rien n'est chiffré, le calcul échoue au lieu d'enregistrer 25 000.
  await fixture(async s => {
    perTonneExport(s); s.tables.pricing_service_catalogue.pop();
    await degraded(s, onPerTonneLine(change), async () => { await invokeRun(s); assert(s.tables.pricing_runs.every(r => !(Number(r.total_ht) > 0)), JSON.stringify(s.tables.pricing_runs)); });
  });
  for (const [prepare, category] of [[firmAir, 'TRUCKING'], [twoLots, 'AIR_HANDLING']] as const) await fixture(async s => {
    prepare(s); const full = (await ok(s)).saved, amount = full.tariff_lines.find((l: Row) => l.category === category).amount; assert(amount > 0);
    s.tables.quote_cases[0].status = 'ACK_READY_FOR_PRICING'; let first = true;
    await degraded(s, (_b, lines) => { const l = lines.find(x => x.rate === amount); if (l && first) { first = false; Object.assign(l, change); } }, async () => {
      assertEquals((await ok(s)).saved.total_ht, full.total_ht - amount, category);
    });
  });
});
Deno.test('B3 — vrai zéro, réserve et forfait : préservés, sans quantité inventée', async () => {
  for (const [prepare, category] of [[perTonneExport, 'DOCUMENTATION_BL'], [firmAir, 'TRUCKING'], [twoLots, 'AIR_HANDLING']] as const) {
    for (const quantity_used of [null, 0]) for (const change of [{ rate: 0 }, { rate: null, source: 'TO_CONFIRM' }]) await fixture(async s => {
      prepare(s); const full = (await ok(s)).saved, amount = full.tariff_lines.find((l: Row) => l.category === category).amount;
      s.tables.quote_cases[0].status = 'ACK_READY_FOR_PRICING';
      await degraded(s, (_b, lines) => { const l = lines.find(x => x.rate === amount); if (l) Object.assign(l, change, { quantity_used }); }, async () => {
        const l = (await ok(s)).line(category)!; assertEquals([l.amount, l.quantity, toConfirm(l)], [change.rate, quantity_used, change.rate === null], category);
        assert(l.source.reserve_code !== 'SERVICE_PRICING_UNAVAILABLE');
      });
    });
  }
  await fixture(async s => { perTonneExport(s); unitRate(s, 'forfait', 1000, 'FIXED'); const { saved, line } = await ok(s); assertEquals([line('PORT_CHARGES')?.amount, saved.total_ht], [1000, 1700]); });
});

const reserved = async (codes: Row[], general: string, detail: Row[] | undefined, label: string, extra: Row = {}) => {
  const { line } = await duties(codes, general, detail, extra); assertEquals([line.amount, line.source.type], [null, 'TO_CONFIRM'], label);
};
Deno.test('B4 — deux articles, chiffres 7 et 8 contradictoires (11111199) : droits à confirmer', async () => {
  await reserved([hs(KNOWN)], KNOWN, [article(KNOWN, 50000), article('11111199', 50000)], 'code à 8 chiffres');
  for (const code of ['1111112', '11111199', '111111119', '1111.11.99']) for (const list of [[article(code)], [article(KNOWN, 50000), article(code, 50000)]]) await reserved([hs(KNOWN)], KNOWN, list, `${code} × ${list.length}`);
});
Deno.test('B4 — cas inverse, code général 11111199 : aucun tarif d\'un autre code', async () => {
  for (const list of [undefined, [], [article(KNOWN)], [article('11111199')], [article(KNOWN, 50000), article('11111199', 50000)]]) await reserved([hs(KNOWN)], '11111199', list, JSON.stringify(list));
  await reserved([hs(KNOWN)], '11111199', [article(KNOWN)], 'une décision ne crée pas un tarif absent', { hsCodeOperatorDecision: true });
});
Deno.test('B4 — témoins compatibles sur tous les chiffres : 11111111 et SH6 111111 à candidat unique', async () => {
  for (const [general, list] of [[KNOWN, [article('11111111')]], ['11111111', undefined], ['11111111', [article(KNOWN)]], ['11111111', [article('111111')]], [KNOWN, [article(KNOWN, 50000), article('11111111', 50000)]],
    [KNOWN, [article('111111')]], ['111111', undefined], [KNOWN, [article(KNOWN, 50000), article('111111', 50000)]]] as Array<[string, Row[] | undefined]>) {
    const { line } = await duties([hs(KNOWN)], general, list); assertEquals([line.amount, line.source.type], [10000, 'CALCULATED'], `${general} ${JSON.stringify(list)}`);
  }
});
Deno.test('B4 — décision de l\'opérateur face à 11111199 : prioritaire pour un article unique, jamais pour plusieurs', async () => {
  const decided = await duties([hs(KNOWN)], KNOWN, [article('11111199')], { hsCodeOperatorDecision: true });
  assertEquals([decided.line.amount, decided.line.source.type], [10000, 'CALCULATED']); assertStringIncludes(decided.line.notes, '11111199');
  await reserved([hs(KNOWN)], KNOWN, [article(KNOWN, 50000), article('11111199', 50000)], 'plusieurs articles', { hsCodeOperatorDecision: true });
});
