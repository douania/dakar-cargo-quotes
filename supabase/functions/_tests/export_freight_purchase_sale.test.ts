// Fret maritime export : le coût d'achat (offre partenaire validée) et le prix de vente (décision commerciale)
// restent séparés. Vrais run-pricing, price-service-lines, generate-quotation-version, manage-commercial-preparation
// et rendu PDF ; dossier, offres, tarifs et fonctions SQL entièrement fictifs.
import { assert, assertEquals, assertStringIncludes } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { fact, fixture, pdfText, type Row, type State } from './pricing-recipe-fixture.ts';
import { clientTexts, commercial, type Desk, dossier, during, FLAT, freightLines, freightOf, lastVersion, offer, price, priced, printable, REASON, refusedSave, request, sale, toConfirm, twoLots, UID, CID, version } from './export-freight-fixture.ts';
import { generateDraftPdf } from '../export-quotation-version-pdf/index.ts';

// ───────────────────────────── 1. Calcul ─────────────────────────────
Deno.test('fret export — achat 300 000, catalogue 50 000 : achat conservé en interne, vente à confirmer, autres services chiffrés', async () => fixture(async s => {
  dossier(s); const { run, line, purchase } = await freightOf(s); toConfirm(line);
  assertEquals([run.total_ht, run.total_ttc], [8000, 8000]);
  assertEquals([purchase.status, purchase.amount, purchase.currency, purchase.unit, purchase.request_id, purchase.fact_id], ['known', 300000, 'XOF', 'total', 'req-1', 'offre-req-1']);
  assertEquals([purchase.catalogue.amount, purchase.catalogue.gap_xof], [50000, 250000]);
  assertEquals(run.outputs_json.quoteQualification.level, 'provisional'); assertEquals(run.outputs_json.quoteQualification.firmTotalPolicy, 'excludes_reserved_items');
  for (const secret of ['300000', '300 000', '50000', '250000', 'SECRET', 'req-1']) assert(!printable(run).includes(secret), secret);
}));
Deno.test('fret export — achat 1 200 USD : devise d\'origine, aucune conversion, aucun écart chiffré avec le catalogue', async () => fixture(async s => {
  dossier(s); s.tables.external_quote_response_facts = [offer('req-1', 1200, 'USD', 'Ocean freight, lump sum: USD 1200')];
  const { run, line, purchase } = await freightOf(s); toConfirm(line);
  assertEquals([purchase.amount, purchase.currency, purchase.catalogue.gap_xof, run.total_ht], [1200, 'USD', null, 8000]);
}));
Deno.test('fret export — devise absente, contredite ou unité inconnue : signalée, jamais supposée', async () => {
  const cases: Array<[string | null, string | null, Row | null, string | null, string]> = [
    [null, null, null, null, 'unspecified'], [null, 'Fret maritime : 1 200 USD', null, 'USD', 'unspecified'], ['XOF', 'Fret maritime : 1 200 USD', null, null, 'unspecified'],
    [null, null, offer('req-1', null, null, null, { id: 'devise', fact_key: 'cargo.freight_currency', proposed_value_text: 'EUR' }), 'EUR', 'unspecified'],
    ['USD', 'Ocean freight: USD 1200 per 20DV', null, 'USD', 'container'], ['USD', 'Ocean freight: USD 1200/TEU', null, 'USD', 'teu'], ['USD', 'Ocean freight: USD 1200 per ton', null, 'USD', 'tonne']];
  for (const [currency, excerpt, extra, expected, unit] of cases) await fixture(async s => {
    dossier(s); s.tables.external_quote_response_facts = [offer('req-1', 1200, currency, excerpt), ...(extra ? [extra] : [])];
    const { line, purchase } = await freightOf(s); toConfirm(line); assertEquals([purchase.amount, purchase.currency, purchase.unit], [1200, expected, unit], `${currency} ${excerpt}`);
  });
});
Deno.test('fret export — plusieurs montants dans l\'offre : aucun choix arbitraire', async () => fixture(async s => {
  dossier(s); s.tables.external_quote_response_facts = [offer('req-1', 300000, 'XOF', FLAT), offer('req-1', 280000, 'XOF', 'Fret maritime, forfait : 280 000 FCFA', { id: 'offre-2', fact_key: 'pricing.sea_freight' })];
  const { line, purchase } = await freightOf(s); toConfirm(line); assertEquals([purchase.status, purchase.amount, purchase.fact_id], ['ambiguous', null, null]);
}));
Deno.test('fret export — offres concurrentes : refus sans sélection, puis montant de la seule offre retenue', async () => fixture(async s => {
  dossier(s); s.tables.external_quote_requests = [request('req-1', { is_selected: false }), request('req-2', { is_selected: false })];
  s.tables.external_quote_response_facts = [offer('req-1', 300000, 'XOF', FLAT, { injected_fact_id: 'f1' }), offer('req-2', 280000, 'XOF', 'Fret maritime, forfait : 280 000 FCFA', { injected_fact_id: 'f2' })];
  assertEquals((await price(s)).status, 400); assertEquals(s.tables.pricing_runs, []);
  s.tables.external_quote_requests[1].is_selected = true;
  const { purchase } = await freightOf(s); assertEquals([purchase.request_id, purchase.amount], ['req-2', 280000]);
}));
Deno.test('fret export — tarif contractuel : proposé avec sa source, jamais ferme ; périmé, en pourcentage ou d\'un autre client : absent', async () => {
  const contract = (extra: Row = {}): Row => ({ id: 'contrat', client_code: 'CLIENT-A', service_code: 'SEA_FREIGHT', pricing_mode: 'FIXED', base_price: 350000, min_price: 0, currency: 'XOF', mode_scope: null, valid_from: '2026-01-01', valid_to: null, active: true, description: 'SYNTHETIC', ...extra });
  const cases: Array<[Row, string | null]> = [[contract(), 'contrat'], [contract({ mode_scope: 'SEA' }), 'contrat'], [contract({ pricing_mode: 'UNIT_RATE', base_price: 350 }), 'contrat'], [contract({ valid_to: '2026-01-31' }), null], [contract({ valid_from: '2099-01-01' }), null],
    [contract({ pricing_mode: 'PERCENTAGE', base_price: 80 }), null], [contract({ mode_scope: 'AIR' }), null], [contract({ client_code: 'CLIENT-B' }), null], [contract({ active: false }), null]];
  for (const [row, expected] of cases) await fixture(async s => {
    dossier(s); s.tables.quote_facts.push(fact('client.code', 'CLIENT-A')); s.tables.pricing_client_overrides = [row];
    const { run, line, purchase } = await freightOf(s); toConfirm(line); assertEquals(run.total_ht, 8000);
    assertEquals(purchase.contract?.override_id ?? null, expected, JSON.stringify(row)); assert(!printable(run).includes('350000'));
  });
});
Deno.test('fret export — plusieurs lots : fret à confirmer dans chaque lot, offre globale identifiée une seule fois, autres services chiffrés', async () => fixture(async s => {
  dossier(s); twoLots(s); const run = await priced(s), lines = freightLines(run);
  assertEquals(run.outputs_json.lots.map((lot: Row) => lot.totals.ht), [8000, 8000]); assertEquals([run.total_ht, run.total_ttc], [16000, 16000]); lines.forEach(toConfirm);
  assertEquals(lines.map(l => [l.lot_index, l.source.sea_freight.coverage, l.source.sea_freight.request_id]), [[1, 'case', 'req-1'], [2, 'case', 'req-1']]);
  assertEquals(lines.map(l => l.source.sea_freight.amount), [300000, null], 'le montant global n\'est ni dupliqué ni réparti'); for (const secret of ['300000', '50000', 'req-1']) assert(!printable(run).includes(secret), secret);
}));
Deno.test('fret export — plusieurs lots : chaque lot garde l\'offre qui le concerne', async () => fixture(async s => {
  dossier(s); twoLots(s); s.tables.external_quote_requests = [request('req-1', { related_lot_index: 1 }), request('req-2', { related_lot_index: 2, is_selected: false })];
  s.tables.external_quote_response_facts = [offer('req-1', 300000, 'XOF', FLAT, { injected_fact_id: 'f1' }), offer('req-2', 1200, 'USD', 'Ocean freight, lump sum: USD 1200', { injected_fact_id: 'f2' })];
  const lines = freightLines(await priced(s)); lines.forEach(toConfirm);
  assertEquals(lines.map(l => [l.source.sea_freight.coverage, l.source.sea_freight.request_id, l.source.sea_freight.amount, l.source.sea_freight.currency]), [['lot', 'req-1', 300000, 'XOF'], ['lot', 'req-2', 1200, 'USD']]);
}));
Deno.test('fret export — fret retiré : ni ligne, ni demande, ni montant ; nouveau calcul : aucun doublon', async () => fixture(async s => {
  dossier(s); for (let i = 0; i < 2; i++) { const run = await priced(s); assertEquals(freightLines(run).length, 1); assertEquals(run.total_ht, 8000); }
  assertEquals(s.tables.external_quote_requests.length, 1);
  s.tables.quote_facts.push(fact('service.overrides', { add: [], remove: ['SEA_FREIGHT'] }, 'operator')); const run = await priced(s);
  assertEquals([freightLines(run).length, run.total_ht, s.tables.external_quote_requests.length], [0, 8000, 1]); assert(!JSON.stringify(run.tariff_lines).includes('50000'));
}));
Deno.test('fret export — offre remplacée pendant le calcul : calcul refusé, rien n\'est annoncé réussi', async () => {
  for (const lots of [false, true]) await fixture(async s => {
    dossier(s); if (lots) twoLots(s);
    await during('/functions/v1/price-service-lines', () => { s.tables.external_quote_response_facts[0].proposed_value_number = 310000; }, async () => {
      const r = await price(s); assertEquals(r.status, 409, JSON.stringify(r.body)); assertEquals(r.body.pricing_blockers, ['EXPORT_FREIGHT_OFFER_CHANGED']);
    });
    assertEquals(s.tables.pricing_runs.map(r => r.status), ['blocked']); assert(s.tables.quote_cases[0].status !== 'PRICED_DRAFT');
  });
});
Deno.test('fret export — panne du chiffrage : l\'échec reste signalé, l\'achat n\'est pas perdu ; rien de chiffré : échec', async () => {
  await fixture(async s => { dossier(s); s.failService = true; assert((await price(s)).status >= 400); assert(s.tables.pricing_runs.every(r => r.status !== 'success')); });
  await fixture(async s => {
    dossier(s); const next = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const response = await next(input, init); if (!String(input instanceof Request ? input.url : input).includes('/functions/v1/price-service-lines')) return response;
      const data = await response.json(), sent = JSON.parse(String(init!.body)).service_lines.find((l: Row) => l.service === 'SEA_FREIGHT').id;
      data.data.priced_lines = data.data.priced_lines.filter((l: Row) => l.id !== sent); return new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
    };
    try { const { line, purchase } = await freightOf(s); toConfirm(line); assertEquals([line.source.reserve_code, purchase.amount], ['SERVICE_PRICING_UNAVAILABLE', 300000]); } finally { globalThis.fetch = next; }
  });
});
Deno.test('fret export — témoin import : le fret d\'un dossier import garde son chiffrage actuel', async () => fixture(async s => {
  dossier(s); s.tables.quote_cases[0].request_type = 'SEA_FCL_IMPORT'; s.tables.external_quote_requests = []; s.tables.external_quote_response_facts = [];
  s.tables.quote_facts = s.tables.quote_facts.filter(f => !['service.package', 'routing.incoterm'].includes(f.fact_key)).concat(fact('service.package', 'DAP_PROJECT_IMPORT'), fact('routing.incoterm', 'DAP'),
    fact('service.overrides', { add: ['SEA_FREIGHT'], remove: ['PORT_DAKAR_HANDLING', 'DTHC', 'EMPTY_RETURN'] }));
  for (const table of ['carrier_billing_templates', 'terminal_designation_aliases', 'terminal_designation_suggestions', 'terminal_designations', 'terminal_tariff_codes']) s.tables[table] = [];
  s.engineResponse = { success: true, lines: [], totals: { operationnel: 0, honoraires: 0, debours: 0, border: 0, terminal: 0, dap: 0, ddp: 0 }, metadata: {}, warnings: [] };
  const [line] = freightLines(await priced(s)); assertEquals([line.amount, line.source.type, line.source.sea_freight], [50000, 'catalogue_sodatra', undefined]);
}));

// ───────────────────────────── 2. Version source ─────────────────────────────
Deno.test('version — l\'achat reste dans la preuve interne, jamais dans les lignes de la version ni dans le PDF', async () => {
  for (const lots of [false, true]) await fixture(async s => {
    dossier(s); if (lots) twoLots(s); await priced(s); const r = await version(s); assertEquals(r.status, 200, JSON.stringify(r.body));
    const snapshot = s.tables.quotation_versions[0].snapshot; assertStringIncludes(JSON.stringify(snapshot.raw_lines), 'sea_freight');
    for (const part of [{ ...snapshot, raw_lines: [] }, s.tables.quotation_version_lines]) for (const secret of ['sea_freight', '300000', '50000', '250000', 'req-1', 'SECRET']) assert(!JSON.stringify(part).includes(secret), secret);
    const text = await pdfText(await generateDraftPdf(snapshot, 'SYNTHETIC')); assertStringIncludes(text, 'Fret maritime');
    for (const secret of ['300 000', '300000', '50 000', '50000', '250 000', 'SECRET', 'req-1', 'catalogue', 'achat']) for (const [where, content] of [['PDF', text], ['e-mail et projection', clientTexts(snapshot)]]) assert(!content.toLowerCase().includes(secret.toLowerCase()), `${where} : ${secret}`);
  });
});
Deno.test('version — offre remplacée, supprimée, désélectionnée ou remplacée par une autre après le calcul : ancienne base refusée', async () => {
  const changes: Array<[string, (s: State) => void]> = [['montant', s => { s.tables.external_quote_response_facts[0].proposed_value_number = 310000; }], ['devise', s => { s.tables.external_quote_response_facts[0].currency = 'EUR'; }],
    ['unité écrite', s => { s.tables.external_quote_response_facts[0].source_excerpt = 'Fret maritime : 300 000 FCFA par conteneur'; }], ['validation retirée', s => { s.tables.external_quote_response_facts[0].validation_status = 'rejected'; }],
    ['suppression', s => { s.tables.external_quote_requests = []; s.tables.external_quote_response_facts = []; }], ['lot de rattachement', s => { s.tables.external_quote_requests[0].related_lot_index = 2; }],
    ['nouvelle offre retenue', s => { s.tables.external_quote_requests[0].is_selected = false; s.tables.external_quote_requests.push(request('req-2')); s.tables.external_quote_response_facts.push(offer('req-2', 280000, 'XOF', 'Fret maritime, forfait : 280 000 FCFA')); }]];
  for (const [name, change] of changes) await fixture(async s => {
    dossier(s); await priced(s); change(s); const r = await version(s); assertEquals(r.status, 409, `${name} ${JSON.stringify(r.body)}`); assertEquals(s.tables.quotation_versions, []);
  });
});
Deno.test('version — une version déjà créée reste intacte ; relancée après un changement d\'offre, elle n\'est plus annoncée comme réussie', async () => fixture(async s => {
  dossier(s); await priced(s); await version(s); const saved = structuredClone(s.tables.quotation_versions);
  const same = await version(s); assertEquals([same.status, same.body.data.idempotent], [200, true]);
  s.tables.external_quote_response_facts[0].proposed_value_number = 310000; const r = await version(s);
  // Contre-revue V2 (B1) : une base périmée n'est plus un succès, même pour une version existante ; elle reste intacte et sélectionnée.
  assertEquals(r.status, 409); assert(/existe déjà et reste consultable/.test(r.body.error.message)); assertEquals(s.tables.quotation_versions, saved);
}));
Deno.test('version — offre remplacée pendant l\'enregistrement : la version n\'est ni annoncée ni sélectionnée', async () => fixture(async s => {
  dossier(s); await priced(s);
  await during('/rpc/create_canonical_quotation_version', () => { s.tables.external_quote_response_facts[0].proposed_value_number = 310000; }, async () => { const r = await version(s); assertEquals(r.status, 409, JSON.stringify(r.body)); });
  assert(s.tables.quotation_versions.every(v => v.is_selected === false));
}));
Deno.test('version — ancien calcul au fret chiffré par le catalogue : nouveau calcul exigé, mono-lot et multi-lot', async () => {
  for (const lots of [false, true]) await fixture(async s => {
    dossier(s); if (lots) twoLots(s); const run = await priced(s);
    for (const l of freightLines(run)) Object.assign(l, { amount: 50000, source: { type: 'catalogue_sodatra', reference: lots ? 'P5' : 'P5-export', confidence: 1 } });
    const r = await version(s); assertEquals(r.status, 409, JSON.stringify(r.body)); assertEquals(s.tables.quotation_versions, []);
  });
});

// ───────────────────────────── 3. Préparation commerciale ─────────────────────────────
Deno.test('préparation — l\'achat est repris de l\'offre, le prix de vente reste à confirmer, la fiscalité aussi', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    const line = d.line(); assertEquals([line.supplier.amount_ht_xof, line.supplier.evidence.amount, line.client_amount_xof, line.amount_basis, line.status], [300000, 300000, null, 'unknown', 'to_confirm']); assertEquals(d.state.sea_freight_check, { current: true, message: null });
  });
}));
Deno.test('préparation — prix de vente décidé : conservé avec sa marge et son auteur ; TVA non déterminée, donc hors du total', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    const r = await d.save(sale(350000, { origin: 'sale_price' })); assertEquals(r.status, 200, JSON.stringify(r.body)); await d.read(); const line = d.line();
    assertEquals([line.client_amount_xof, line.amount_basis, line.supplier.amount_ht_xof], [350000, 'unknown', 300000]); assertEquals([line.sea_freight_sale.origin, line.sea_freight_sale.comparison, line.sea_freight_sale.margin_xof], ['sale_price', 'above', 50000]);
    assertEquals([d.state.draft.events[0].actor_id, d.state.draft.events[0].action.reason], [UID, REASON]);
    assertEquals((await d.version()).status, 200); const { totals, lines } = lastVersion(s); assertEquals([totals.total_ht, totals.honoraires_tva, totals.total_payable], [8000, 0, 8000]);
    assertEquals([lines.find((l: Row) => l.category === 'SEA_FREIGHT').amount, lines.find((l: Row) => l.category === 'SEA_FREIGHT').source.type], [null, 'TO_CONFIRM']);
  });
}));
Deno.test('B2 — la base fiscale du fret n\'est jamais déduite : refusée sans traitement établi, 63 000 d\'écart sinon', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    for (const basis of ['before_sodatra_vat', 'taxes_included']) await refusedSave(d, sale(350000, { origin: 'sale_price' }, basis), /fiscal/i);
    const totals: Row[] = [];
    for (const basis of ['before_sodatra_vat', 'taxes_included']) {
      const r = await d.save(sale(350000, { origin: 'sale_price', fiscal_reference: 'Avis fiscal fictif n° 1 du 26/12/2026' }, basis)); assertEquals(r.status, 200, JSON.stringify(r.body)); assertEquals((await d.version()).status, 200); totals.push(lastVersion(s).totals);
    }
    assertEquals(totals.map(t => [t.total_ht, t.honoraires_tva, t.total_payable]), [[358000, 63000, 421000], [358000, 0, 358000]]);
  });
}));
Deno.test('préparation — vente au prix coûtant : seulement sur décision explicite, jamais reprise automatiquement', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    await refusedSave(d, sale(300000, { origin: 'sale_price' }), /prix coûtant/i); await refusedSave(d, sale(310000, { origin: 'cost_price' }), /coût/i);
    const r = await d.save(sale(300000, { origin: 'cost_price' })); assertEquals(r.status, 200, JSON.stringify(r.body)); await d.read(); assertEquals([d.line().sea_freight_sale.comparison, d.line().sea_freight_sale.margin_xof], ['equal', 0]);
  });
}));
Deno.test('préparation — vente sous le coût : bloquée, aucune habilitation existante ne désigne un responsable commercial', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    for (const extra of [{}, { comparison_unavailable: true }, { below_cost: true, authorized_by: UID }]) await refusedSave(d, sale(299999, { origin: 'sale_price', ...extra }), /sous le coût/i);
    await refusedSave(d, sale(0, { origin: 'sale_price' }), /sous le coût/i);
  });
}));
Deno.test('préparation — sans choix explicite de l\'origine du prix, le montant est refusé ; sur une autre ligne, rien ne change', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    await refusedSave(d, sale(350000), /origine/i); await refusedSave(d, sale(350000, { origin: 'autre' }), /origine/i);
    const port = d.state.draft.lines.find((l: Row) => l.original?.category === 'PORT_CHARGES').id;
    await refusedSave(d, { ...sale(9000, { origin: 'sale_price' }, 'taxes_included'), line_id: port }, /fret/i);
    await refusedSave(d, { type: 'add', line_id: 'operator:fret', label: 'Frêt maritime Dakar - Abidjan', kind: 'additional', amount: 50000, basis: 'taxes_included' }, /fret maritime/i);
    assertEquals((await d.save({ ...sale(9000, undefined, 'taxes_included'), line_id: port })).status, 200); assertEquals((await d.version()).status, 200); assertEquals(lastVersion(s).totals.total_payable, 9000);
  });
}));
Deno.test('préparation — montants non comparables : aucune marge fictive, confirmation explicite exigée', async () => {
  for (const [amount, currency, excerpt] of [[1200, 'USD', 'Ocean freight, lump sum: USD 1200'], [300000, 'XOF', 'Fret maritime : 300 000 FCFA par conteneur'], [300000, 'XOF', 'Fret maritime : 300 000 FCFA'], [1200, null, null]] as Array<[number, string | null, string | null]>) await fixture(async s => {
    dossier(s); s.tables.external_quote_response_facts = [offer('req-1', amount, currency, excerpt)];
    await commercial(s, async d => {
      assertEquals(d.line().supplier.amount_ht_xof, null); await refusedSave(d, sale(900000, { origin: 'sale_price' }), /non calculable/i); await refusedSave(d, sale(amount, { origin: 'cost_price', comparison_unavailable: true }), /coût/i);
      const r = await d.save(sale(900000, { origin: 'sale_price', comparison_unavailable: true })); assertEquals(r.status, 200, JSON.stringify(r.body)); await d.read(); const kept = d.line().sea_freight_sale;
      assertEquals([kept.comparison, kept.margin_xof, kept.margin_rate, kept.cost.amount, kept.cost.currency], ['unavailable', null, null, amount, currency]);
    });
  });
  // Un prix de vente inférieur au prix unitaire est forcément sous le coût, quelle que soit la quantité.
  await fixture(async s => { dossier(s); s.tables.external_quote_response_facts = [offer('req-1', 300000, 'XOF', 'Fret maritime : 300 000 FCFA par conteneur')]; await commercial(s, async d => { await refusedSave(d, sale(250000, { origin: 'sale_price', comparison_unavailable: true }), /sous le coût/i); }); });
});
Deno.test('préparation — tarif contractuel : retenu s\'il est attesté, en vigueur et exact ; périmé, modifié, inexact ou non attesté : refusé', async () => {
  const attested = (extra: Row = {}): Row => ({ origin: 'contract', contract: { override_id: 'contrat', quantity: 1, unit: 'forfait', reference: 'Contrat fictif CLIENT-A 2026', validated: true, applicable: true, ...extra } });
  const prepare = (s: State, extra: Row = {}) => { dossier(s); s.tables.quote_facts.push(fact('client.code', 'CLIENT-A'));
    s.tables.pricing_client_overrides = [{ id: 'contrat', client_code: 'CLIENT-A', service_code: 'SEA_FREIGHT', pricing_mode: 'FIXED', base_price: 350000, min_price: 0, currency: 'XOF', mode_scope: null, valid_from: '2026-01-01', valid_to: null, active: true, ...extra }]; };
  await fixture(async s => { prepare(s); await commercial(s, async d => {
    for (const [action, message] of [[sale(350000, attested({ validated: false })), /attest/i], [sale(350000, attested({ reference: '' })), /référence/i], [sale(340000, attested()), /contrat/i], [sale(350000, attested({ override_id: 'autre' })), /contrat/i], [sale(350000, { origin: 'contract' }), /contrat/i]] as Array<[Row, RegExp]>) await refusedSave(d, action, message);
    const r = await d.save(sale(350000, attested())); assertEquals(r.status, 200, JSON.stringify(r.body)); await d.read(); assertEquals([d.line().sea_freight_sale.origin, d.line().sea_freight_sale.contract.override_id, d.line().sea_freight_sale.margin_xof], ['contract', 'contrat', 50000]);
    s.tables.pricing_client_overrides[0].valid_to = '2026-01-31'; assertEquals((await d.version()).status, 409); assertEquals(s.tables.quotation_versions.length, 1);
  }); });
  for (const change of [{ valid_to: '2026-01-31' }, { base_price: 340000 }, { active: false }, { client_code: 'CLIENT-B' }]) await fixture(async s => { prepare(s); await commercial(s, async d => { Object.assign(s.tables.pricing_client_overrides[0], change); await refusedSave(d, sale(350000, attested()), /contrat/i, 409); }); });
  await fixture(async s => { prepare(s, { pricing_mode: 'UNIT_RATE', base_price: 400000 }); await commercial(s, async d => {
    await refusedSave(d, sale(800000, attested({ quantity: null, unit: null })), /quantité|unité/i); await refusedSave(d, sale(900000, attested({ quantity: 2, unit: 'conteneur' })), /contrat/i);
    assertEquals((await d.save(sale(800000, attested({ quantity: 2, unit: 'conteneur' })))).status, 200);
  }); });
  await fixture(async s => { prepare(s, { base_price: 250000 }); await commercial(s, async d => { await refusedSave(d, sale(250000, attested()), /sous le coût/i); }); });
});
Deno.test('B1 — offre remplacée après le calcul : base signalée périmée, nouvelle décision et nouvelle version refusées', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    assertEquals((await d.save(sale(350000, { origin: 'sale_price' }))).status, 200); const before = structuredClone([d.revisions, s.tables.quotation_versions]);
    s.tables.external_quote_response_facts[0].proposed_value_number = 400000; await d.read(); assertEquals(d.state.sea_freight_check.current, false); assertStringIncludes(d.state.sea_freight_check.message, 'calcul');
    assertEquals((await d.save(sale(450000, { origin: 'sale_price' }))).status, 409); assertEquals((await d.version()).status, 409); assertEquals([d.revisions, s.tables.quotation_versions], before, 'historique et versions intacts');
  });
}));
Deno.test('B1 — offre remplacée pendant l\'enregistrement : décision non acceptée, rejeu refusé, aucune version possible', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    const id = crypto.randomUUID(); await during('/rpc/commercial_store', () => { s.tables.external_quote_response_facts[0].proposed_value_number = 400000; }, async () => { assertEquals((await d.save(sale(350000, { origin: 'sale_price' }), id)).status, 409); });
    await d.read(); assertEquals(d.state.sea_freight_check.current, false); assertEquals((await d.save(sale(350000, { origin: 'sale_price' }), id)).status, 409); assertEquals([d.revisions.length, s.tables.quotation_versions.length], [0, 1], 'refus inscrit, ni révision ni version'); assertEquals(s.freight.outcomes.map(o => [o.operation_id, o.outcome]), [[id, 'refused']]);
  });
}));
Deno.test('B1 — offre remplacée pendant la création de la version : aucune version ; version antérieure intacte et toujours sélectionnée', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    await d.save(sale(350000, { origin: 'sale_price' })); assertEquals((await d.version()).status, 200); const kept = structuredClone(s.tables.quotation_versions.at(-1)!);
    await d.save(sale(360000, { origin: 'sale_price' }));
    await during('/rpc/commercial_create_version', () => { s.tables.external_quote_response_facts[0].proposed_value_number = 400000; }, async () => { const r = await d.version(); assertEquals(r.status, 409, JSON.stringify(r.body)); });
    assertEquals(s.tables.quotation_versions.at(-1)!, kept, 'aucune version écrite, même écartée');
    const replay = await s.invoke('generate-quotation-version', { case_id: CID, commercial_revision_id: d.revisions[0].id }); assertEquals(replay.status, 409); assertEquals(s.tables.quotation_versions.filter(v => v.is_selected).map(v => [v.id, v.snapshot]), [[kept.id, kept.snapshot]]);
  });
}));
Deno.test('B1 — lecture des offres impossible : ni décision, ni version', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    await d.save(sale(350000, { origin: 'sale_price' })); const revisions = d.revisions.length; s.failTable = 'external_quote_response_facts'; await assertRefusedRead(d);
    s.failTable = null; await d.read(); s.failTable = 'external_quote_requests'; assert((await d.version()).status >= 400); assertEquals([d.revisions.length, s.tables.quotation_versions.length], [revisions, 1]);
  });
}));
async function assertRefusedRead(d: Desk) { let failed = false; try { await d.read(); } catch { failed = true; } assert(failed, 'une offre illisible ne peut pas être annoncée à jour'); }
Deno.test('B1 — ancienne version au fret du catalogue : lisible, mais ni décision ni nouvelle version sans nouveau calcul', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    const raw = s.tables.quotation_versions[0].snapshot.raw_lines.find((l: Row) => l.category === 'SEA_FREIGHT'); Object.assign(raw, { amount: 50000, source: { type: 'catalogue_sodatra', reference: 'P5-export', confidence: 1 } });
    Object.assign(s.tables.quotation_versions[0].snapshot.totals, { subtotal_before_sodatra_vat: 58000, total_ht: 58000, total_payable: 58000 });
    await d.read(); assertEquals(d.state.sea_freight_check.current, false); await refusedSave(d, sale(350000, { origin: 'sale_price' }), /calcul/i, 409);
  });
}));
Deno.test('B3 — version commerciale, lignes enregistrées et PDF : aucun achat, marge, écart, fournisseur, justification ni contrat', async () => {
  const secrets = ['300000', '300 000', '350000', '350 000', '250000', '50000', 'margin', 'marge', 'SECRET', 'req-1', 'fingerprint', 'sea_freight_sale', 'Avis fiscal', 'coût', 'fournisseur', 'catalogue_sodatra'];
  for (const [action, visible] of [[sale(350000, { origin: 'sale_price' }), false], [sale(350000, { origin: 'sale_price', fiscal_reference: 'Avis fiscal fictif n° 1' }, 'taxes_included'), true], [sale(300000, { origin: 'cost_price' }), false]] as Array<[Row, boolean]>) await fixture(async s => {
    dossier(s); await commercial(s, async d => {
      assertEquals((await d.save(action)).status, 200); assertEquals((await d.version()).status, 200); const snapshot = lastVersion(s), text = await pdfText(await generateDraftPdf(snapshot, 'SYNTHETIC'));
      assertStringIncludes(text, 'Fret maritime'); assertStringIncludes(JSON.stringify(d.revisions.at(-1)!.draft), REASON); // preuve d'audit interne conservée
      for (const secret of secrets.filter(v => !visible || !/^350/.test(v))) for (const [where, content] of [['version', JSON.stringify(snapshot)], ['PDF', text], ['e-mail et projection', clientTexts(snapshot)]]) assert(!(visible ? content.replaceAll('350000', '').replaceAll('350 000', '') : content).toLowerCase().includes(secret.toLowerCase()), `${where} : ${secret}`);
    });
  });
});
