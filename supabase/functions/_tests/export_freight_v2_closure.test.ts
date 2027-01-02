// Fret export, contre-revue V2 : modifications simultanées (B1), contournements du coût (B5), devises et unités (B6).
// Vraies fonctions, données et fonctions SQL fictives : une simultanéité simulée ne prouve aucun verrou SQL.
import { assert, assertEquals, assertNotEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { fact, fixture, type Row, type State } from './pricing-recipe-fixture.ts';
import { commercial, type Desk, dossier, FLAT, freightOf, lastVersion, offer, onCall, price, priced, refusedSave, request, sale, type Seen, twoLots, UID, version, withSelection } from './export-freight-fixture.ts';

const offered = (s: State): Row => s.tables.external_quote_response_facts[0];
const raise = (s: State) => () => { offered(s).proposed_value_number = 400000; };
const selected = (s: State) => s.tables.quotation_versions.filter(v => v.is_selected).map(v => v.id);
const frozen = (s: State) => s.tables.quotation_versions.map(v => [v.id, v.version_number, v.snapshot]);

// ───────────────────────────── B1. Calcul ─────────────────────────────
const writes: Array<[string, (c: Seen) => boolean]> = [
  ['enregistrement du calcul', c => c.method === 'PATCH' && c.url.includes('/pricing_runs') && c.body.status === 'success'],
  ['changement de statut du dossier', c => c.method === 'PATCH' && c.url.includes('/quote_cases') && c.body.status === 'PRICED_DRAFT'],
  ['dernière écriture (historique)', c => c.method === 'POST' && c.url.includes('/case_timeline_events') && c.body.new_value === 'PRICED_DRAFT']];
for (const [moment, match] of writes) Deno.test(`B1 — offre changée pendant l'écriture finale du calcul (${moment}) : jamais annoncé réussi`, async () => {
  for (const lots of [false, true]) for (const when of ['before', 'after'] as const) await fixture(async s => {
    dossier(s); if (lots) twoLots(s);
    await onCall(match, { [when]: raise(s) }, async () => { const r = await price(s); assertEquals([r.status, r.body.pricing_blockers], [409, ['EXPORT_FREIGHT_OFFER_CHANGED']], JSON.stringify(r.body)); });
    assertEquals(s.tables.pricing_runs.map(r => r.status), ['blocked']); assertNotEquals(s.tables.quote_cases[0].status, 'PRICED_DRAFT');
    assert((await version(s)).status >= 400); assertEquals(s.tables.quotation_versions, []);
    const retry = await price(s); assertEquals(retry.status, 200); assertEquals(s.tables.pricing_runs.at(-1)!.tariff_lines.find((l: Row) => l.category === 'SEA_FREIGHT').source.sea_freight.amount, 400000);
  });
});
Deno.test('B1 — toute modification utile de l\'offre pendant la dernière écriture bloque le calcul', async () => {
  const changes: Array<[string, (s: State) => void]> = [['coût', s => raise(s)()], ['devise', s => { offered(s).currency = 'USD'; }], ['unité', s => { offered(s).source_excerpt = 'Fret maritime : 300 000 FCFA par conteneur'; }],
    ['offre retirée', s => { s.tables.external_quote_response_facts = []; }], ['autre offre retenue', s => { s.tables.external_quote_requests[0].is_selected = false; s.tables.external_quote_requests.push(request('req-2')); s.tables.external_quote_response_facts.push(offer('req-2', 280000, 'XOF', 'Fret maritime, forfait : 280 000 FCFA')); }]];
  for (const [name, change] of changes) await fixture(async s => {
    dossier(s); await onCall(writes[2][1], { before: () => change(s) }, async () => { assertEquals((await price(s)).status, 409, name); }); assertEquals(s.tables.pricing_runs[0].status, 'blocked', name);
  });
});
Deno.test('B1 — calcul non enregistré ou offre illisible après l\'écriture : échec annoncé, dossier rendu à son état', async () => {
  for (const lots of [false, true]) {
    await fixture(async s => {
      dossier(s); if (lots) twoLots(s); const next = globalThis.fetch;
      globalThis.fetch = (input, init) => init?.method === 'PATCH' && String(input).includes('/pricing_runs') && String(init.body).includes('"status":"success"') ? Promise.resolve(Response.json({ message: 'panne' }, { status: 500 })) : next(input, init);
      try { const r = await price(s); assert(r.status >= 400, JSON.stringify(r.body)); } finally { globalThis.fetch = next; }
      assertNotEquals(s.tables.pricing_runs[0].status, 'success'); assertEquals(s.tables.quote_cases[0].status, 'ACK_READY_FOR_PRICING');
    });
    await fixture(async s => {
      dossier(s); if (lots) twoLots(s);
      await onCall(writes[2][1], { after: () => { s.failTable = 'external_quote_response_facts'; } }, async () => { assert((await price(s)).status >= 400); });
      assertEquals([s.tables.pricing_runs[0].status, s.tables.quote_cases[0].status], ['blocked', 'ACK_READY_FOR_PRICING']);
    });
  }
});

// ───────────────────────────── B1. Versions ─────────────────────────────
const creation = (c: Seen) => c.url.includes('/rpc/commercial_create_version');
/** Version commerciale à 358 000 sélectionnée, puis décision à 360 000 prête à devenir une version. */
async function twoDecisions(d: Desk) {
  assertEquals((await d.save(sale(350000, { origin: 'sale_price' }))).status, 200); assertEquals((await d.version()).status, 200);
  assertEquals((await d.save(sale(360000, { origin: 'sale_price' }))).status, 200);
}
Deno.test('B1 — version refusée : la version précédemment sélectionnée le reste, la relance ne réussit jamais', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    await twoDecisions(d); const before = selected(s), kept = frozen(s);
    await onCall(creation, { before: raise(s) }, async () => { assertEquals((await d.version()).status, 409); });
    assertEquals(selected(s), before, 'ancienne sélection conservée'); assertEquals(frozen(s), kept, 'aucune version écrite ; versions antérieures intactes');
    for (let i = 0; i < 2; i++) { const r = await d.version(); assertEquals(r.status, 409, JSON.stringify(r.body)); }
    offered(s).proposed_value_number = 300000; // l'offre d'origine revient : une décision refusée le reste
    assertEquals((await d.version()).status, 409); assertEquals(selected(s), before); assertEquals(frozen(s), kept);
    // L'offre a changé deux fois : seul un nouveau calcul, puis une nouvelle décision, produit une version.
    assertEquals((await d.save(sale(370000, { origin: 'sale_price' }))).status, 409); await d.recalculate();
    assertEquals((await d.save(sale(370000, { origin: 'sale_price' }))).status, 200); const r = await d.version(); assertEquals([r.status, r.body.data.idempotent], [200, false]); assertEquals(selected(s), [r.body.data.version_id]);
  });
}));
Deno.test('B1 — coût, devise, unité ou contrat changés pendant la création : refus, sélection conservée, relance refusée', async () => {
  const changes: Array<[string, (s: State) => void]> = [['devise', s => { offered(s).currency = 'USD'; }], ['unité', s => { offered(s).source_excerpt = 'Fret maritime : 300 000 FCFA par tonne'; }], ['suppression', s => { s.tables.external_quote_requests = []; s.tables.external_quote_response_facts = []; }],
    ['contrat modifié', s => { s.tables.pricing_client_overrides[0].base_price = 340000; }], ['contrat expiré', s => { s.tables.pricing_client_overrides[0].valid_to = '2026-01-31'; }]];
  for (const [name, change] of changes) await fixture(async s => {
    dossier(s); s.tables.quote_facts.push(fact('client.code', 'CLIENT-A'));
    s.tables.pricing_client_overrides = [{ id: 'contrat', client_code: 'CLIENT-A', service_code: 'SEA_FREIGHT', pricing_mode: 'FIXED', base_price: 350000, min_price: 0, currency: 'XOF', mode_scope: null, valid_from: '2026-01-01', valid_to: null, active: true }];
    await commercial(s, async d => {
      assertEquals((await d.save(sale(350000, { origin: 'contract', contract: { override_id: 'contrat', quantity: 1, unit: 'forfait', reference: 'Contrat fictif 1', validated: true, applicable: true } }))).status, 200);
      const before = selected(s); await onCall(creation, { before: () => change(s) }, async () => { assertEquals((await d.version()).status, 409, name); });
      assertEquals(selected(s), before, name); assertEquals((await d.version()).status, 409, name);
    });
  });
});
Deno.test('B1 — création interrompue après l\'écriture : relance acceptée si la base est intacte, refusée si elle a changé', async () => {
  for (const changed of [false, true]) await fixture(async s => {
    dossier(s); await commercial(s, async d => {
      await twoDecisions(d);
      await onCall(creation, { reply: () => Response.json({ message: 'connexion perdue' }, { status: 500 }) }, async () => { assert((await d.version()).status >= 400); });
      if (changed) raise(s)(); const r = await d.version(); assertEquals(r.status, changed ? 409 : 200, JSON.stringify(r.body)); assertEquals(s.tables.quotation_versions.length, 3, 'aucun doublon');
    });
  });
});
Deno.test('B1 — version refusée dans la transaction : rien à remettre en état, aucune écriture de compensation', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    await twoDecisions(d); const before = [selected(s), frozen(s), s.tables.quote_cases[0].status], from = s.calls.length;
    await onCall(creation, { before: raise(s) }, async () => { const r = await d.version(); assertEquals(r.status, 409); assert(/calcul/.test(r.body.error.message), r.body.error.message); });
    assertEquals([selected(s), frozen(s), s.tables.quote_cases[0].status], before); assertEquals(s.calls.slice(from).filter(c => /^(POST|PATCH|DELETE) .*\/(quotation_versions|quote_cases|case_timeline_events|select_quotation_version)$/.test(c)), []);
    assertEquals((await d.version()).status, 409);
  });
}));
Deno.test('B1 — offre changée juste après la validation : version exacte conservée, toute relance et toute suite refusées', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    await twoDecisions(d); await onCall(creation, { after: raise(s) }, async () => { assertEquals((await d.version()).status, 200); });
    const kept = frozen(s); const r = await d.version(); assertEquals(r.status, 409); assert(/existe déjà/.test(r.body.error.message), r.body.error.message);
    assertEquals((await d.save(sale(370000, { origin: 'sale_price' }))).status, 409); assertEquals(frozen(s), kept);
  });
}));
Deno.test('B1 — suspension technique : aucune version de fret export, même depuis une décision valide ; reprise possible ensuite', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    assertEquals((await d.save(sale(350000, { origin: 'sale_price' }))).status, 200); s.freight.suspended = true;
    const r = await d.version(); assertEquals(r.status, 409); assert(/suspendue/.test(r.body.error.message), r.body.error.message); assertEquals(s.tables.quotation_versions.length, 1);
    s.freight.suspended = false; assertEquals((await d.version()).status, 200, 'une suspension n\'invalide pas la décision');
  });
}));
Deno.test('B1 — sélection changée par un autre opérateur pendant le refus : son choix est respecté', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    await twoDecisions(d); const [source] = s.tables.quotation_versions;
    await onCall(creation, { before: raise(s), after: () => s.tables.quotation_versions.forEach(v => { v.is_selected = v === source; }) }, async () => { assertEquals((await d.version()).status, 409); });
    assertEquals(selected(s), [source.id]);
  });
}));
Deno.test('B1 — version source refusée : sélection et statut antérieurs rétablis, relance refusée, nouveau calcul accepté', async () => fixture(async s => {
  dossier(s); await withSelection(s, async () => {
    await priced(s); assertEquals((await version(s)).status, 200); const before = selected(s), kept = frozen(s);
    await priced(s); assertEquals(s.tables.quote_cases[0].status, 'PRICED_DRAFT');
    await onCall(c => c.url.includes('/rpc/create_canonical_quotation_version'), { before: raise(s) }, async () => { assertEquals((await version(s)).status, 409); });
    assertEquals(selected(s), before); assertEquals(frozen(s).slice(0, 1), kept); assertEquals(s.tables.quote_cases[0].status, 'PRICED_DRAFT');
    for (let i = 0; i < 2; i++) assertEquals((await version(s)).status, 409); offered(s).proposed_value_number = 300000; assertEquals((await version(s)).status, 409);
    await priced(s); const r = await version(s); assertEquals([r.status, r.body.data.idempotent], [200, false]); assertEquals(selected(s), [r.body.data.version_id]);
  });
}));

// ───────────────────────────── B5. Coût d'achat ─────────────────────────────
const second = (amount: number, wording = 'Fret maritime, forfait : 280 000 FCFA') => offer('req-1', amount, 'XOF', wording, { id: 'offre-2', fact_key: 'pricing.sea_freight' });
Deno.test('B5 — offre à plusieurs montants : aucun prix de vente retenu, même confirmé « sans contrôle », avant sa résolution', async () => fixture(async s => {
  dossier(s); s.tables.external_quote_response_facts.push(second(280000));
  await commercial(s, async d => {
    for (const amount of [50000, 290000, 900000]) for (const origin of ['sale_price', 'cost_price', 'contract']) await refusedSave(d, sale(amount, { origin, comparison_unavailable: true }), /plusieurs montants/i);
    assertEquals((await d.save(sale(null))).status, 200, 'le prix peut rester à confirmer');
  });
}));
Deno.test('B5 — offres concurrentes : refus, puis décision possible sur la seule offre retenue', async () => fixture(async s => {
  dossier(s); s.tables.external_quote_requests.push(request('req-2')); offered(s).injected_fact_id = 'f1';
  s.tables.external_quote_response_facts.push(offer('req-2', 280000, 'XOF', 'Fret maritime, forfait : 280 000 FCFA', { injected_fact_id: 'f2' })); s.tables.external_quote_requests[0].is_selected = false;
  await commercial(s, async d => { assertEquals(d.line().supplier.amount_ht_xof, 280000); await refusedSave(d, sale(50000, { origin: 'sale_price', comparison_unavailable: true }), /sous le coût/i); assertEquals((await d.save(sale(300000, { origin: 'sale_price' }))).status, 200); });
}));
Deno.test('B5 — même montant répété sans contradiction : une seule offre, coût établi', async () => fixture(async s => {
  dossier(s); s.tables.external_quote_response_facts.push(second(300000, 'Fret maritime 300 000'));
  const { purchase } = await freightOf(s); assertEquals([purchase.status, purchase.amount, purchase.unit], ['known', 300000, 'total']);
}));
Deno.test('B5 — vente sous le prix d\'une unité : bloquée malgré la confirmation « sans contrôle »', async () => {
  for (const wording of ['300 000 FCFA par conteneur', '300 000 FCFA / EVP', '300 000 FCFA']) await fixture(async s => {
    dossier(s); Object.assign(offered(s), { source_excerpt: `Fret maritime : ${wording}` }); await commercial(s, async d => { await refusedSave(d, sale(50000, { origin: 'sale_price', comparison_unavailable: true }), /sous le coût/i); });
  });
});
Deno.test('B5 — achat en devise étrangère sans taux : prix retenu sur confirmation explicite seulement', async () => fixture(async s => {
  dossier(s); s.tables.external_quote_response_facts = [offer('req-1', 1200, 'USD', 'Ocean freight, lump sum: USD 1200')];
  await commercial(s, async d => { await refusedSave(d, sale(900000, { origin: 'sale_price' }), /non calculable/i); assertEquals((await d.save(sale(900000, { origin: 'sale_price', comparison_unavailable: true }))).status, 200); });
}));
const REVIEW = { schema_version: 1, source_reference: 'Offre fictive n° 1', scope: 'Lot unique', applicable: true, not_already_included: true };
const add = (label: string, extra: Row = {}): Row => ({ type: 'add', line_id: 'operator:ajout', label, kind: 'additional', amount: 50000, basis: 'taxes_included', service_key: 'OTHER', addition_review: REVIEW, ...extra });
Deno.test('B5 — fret ajouté à la main sous un autre nom : refusé, quel que soit le libellé, le périmètre ou la nature', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    const labels = ['Transport maritime Dakar - Abidjan', 'Fret Dakar - Abidjan', 'Frêt_maritime', 'Transport par mer', 'Acheminement maritime vers Abidjan', 'Traversée Dakar - Abidjan', 'Ocean carriage', 'Seafreight DKR-ABJ', 'O/F Dakar Abidjan',
      'Shipping Dakar - Abidjan', 'Transport par bateau', 'Transport par navire', 'Expédition par voie maritime', 'Carriage by sea', 'Transport port à port', 'Transport international', 'Transport Dakar - Abidjan', 'F R E T maritime', 'Fret maritime et assurance',
      'Transport maritime et routier', 'Documentation et transport maritime', 'Surcharge carburant du fret maritime (BAF)', 'Location de slot navire', 'Liaison maritime Dakar - Abidjan', 'Navire Dakar - Abidjan'];
    for (const label of labels) await refusedSave(d, add(label), /fret maritime/i);
    await refusedSave(d, add('Prestation complémentaire', { service_key: 'SEA_FREIGHT' }), /fret maritime/i);
    await refusedSave(d, add('Prestation complémentaire', { addition_review: { ...REVIEW, scope: 'Transport maritime Dakar - Abidjan' } }), /fret maritime/i);
    await refusedSave(d, add('Transport maritime Dakar - Abidjan', { kind: 'customs_estimate' }), /fret maritime/i);
    await refusedSave(d, add('Prestation complémentaire', { service_key: undefined }), /prestation concernée/i); await refusedSave(d, add('Prestation complémentaire', { service_key: 'FRET_BIS' }), /prestation concernée/i);
    assertEquals(d.revisions, []); assertEquals((await d.save({ type: 'remove', line_id: d.line().id })).status, 200);
    assertEquals((await d.save(add('Transport maritime Dakar - Abidjan'))).status, 400, 'retirer la ligne de fret ne permet pas de la remplacer');
  });
}));
Deno.test('B5 — prestations complémentaires réellement distinctes : acceptées et comptées une fois', async () => {
  const genuine: Array<[string, string]> = [['Assurance du fret maritime', 'INSURANCE'], ['Sea freight insurance', 'INSURANCE'], ['Transport routier Thiès - Dakar', 'LOCAL_TRANSPORT'], ['Camionnage jusqu\'au port', 'LOCAL_TRANSPORT'], ['Pré-acheminement routier vers le terminal maritime', 'LOCAL_TRANSPORT'],
    ['Établissement du connaissement maritime', 'DOCUMENTATION'], ['Certificat d\'origine', 'DOCUMENTATION'], ['Empotage du conteneur', 'PACKING'], ['Frais hors fret maritime', 'OTHER'], ['Inspection avant expédition', 'INSPECTION'], ['Honoraires d\'agence maritime', 'FEES'], ['Pesée VGM', 'INSPECTION'], ['Assurance transport', 'INSURANCE'], ['Transit maritime', 'CUSTOMS'], ['Fret aérien des échantillons', 'OTHER']];
  for (const [label, service_key] of genuine) await fixture(async s => {
    dossier(s); await commercial(s, async d => {
      const r = await d.save(add(label, { service_key, addition_review: { ...REVIEW, scope: 'Lot unique, en complément du fret maritime' } })); assertEquals(r.status, 200, `${label} : ${JSON.stringify(r.body)}`);
      await d.version(); assertEquals(lastVersion(s).totals.total_payable, 58000, label); assertEquals([d.revisions[0].draft.lines.at(-1).service_key, d.revisions[0].draft.events[0].actor_id], [service_key, UID]);
    });
  });
});

// ───────────────────────────── B6. Devises et unités ─────────────────────────────
Deno.test('B6 — 300 000 USD écrits, francs CFA enregistrés : devise inconnue, ni écart, ni marge, ni conversion', async () => {
  const contradictions: Array<[string, Row]> = [['extrait', { currency: 'XOF', proposed_value_text: '300 000', source_excerpt: 'Ocean freight, lump sum: USD 300,000' }], ['valeur textuelle', { currency: 'XOF', proposed_value_text: '300 000 USD', source_excerpt: FLAT }],
    ['montant textuel en francs, extrait en dollars', { currency: null, proposed_value_text: '300 000 FCFA', source_excerpt: 'Ocean freight, lump sum: USD300000' }], ['symbole', { currency: 'XOF', proposed_value_text: '300 000', source_excerpt: 'Ocean freight, lump sum: $300,000' }],
    ['autre devise', { currency: 'XOF', source_excerpt: 'Fret maritime, forfait global : 300 000 MAD' }], ['franc CFA d\'Afrique centrale', { currency: 'XOF', source_excerpt: 'Fret maritime, forfait global : 300 000 XAF' }]];
  for (const [name, change] of contradictions) await fixture(async s => {
    dossier(s); Object.assign(offered(s), change); const { purchase } = await freightOf(s);
    assertEquals([purchase.amount, purchase.currency, purchase.catalogue.amount, purchase.catalogue.gap_xof], [300000, null, 50000, null], name); assert(/devise/i.test(purchase.catalogue.gap_reason) && /devise/i.test(purchase.note), name);
    await commercial(s, async d => {
      assertEquals(d.line().supplier.amount_ht_xof, null, name); await refusedSave(d, sale(350000, { origin: 'sale_price' }), /non calculable/i); await refusedSave(d, sale(300000, { origin: 'cost_price', comparison_unavailable: true }), /coût/i);
      assertEquals((await d.save(sale(350000, { origin: 'sale_price', comparison_unavailable: true }))).status, 200); await d.read(); assertEquals([d.line().sea_freight_sale.margin_xof, d.line().sea_freight_sale.margin_rate], [null, null]);
    });
  });
});
Deno.test('B6 — prix au m³, à la tonne, au conteneur ou à la pièce : unité exacte, aucun écart avec un forfait', async () => {
  for (const [wording, unit] of [['par m3', 'm3'], ['/ m³', 'm3'], ['par CBM', 'm3'], ['par mètre cube', 'm3'], ['par tonne', 'tonne'], ['W/M', 'freight_ton'], ['par conteneur', 'container'], ['/ EVP', 'teu'], ['par palette', 'unit'], ['par tonne ou m3', 'unspecified'], ['', 'unspecified']]) await fixture(async s => {
    dossier(s); offered(s).source_excerpt = `Fret maritime : 300 000 FCFA ${wording}`.trim(); const { purchase } = await freightOf(s);
    assertEquals([purchase.unit, purchase.catalogue.gap_xof], [unit, null], wording); assert(purchase.catalogue.gap_reason.length > 10, wording);
  });
});
Deno.test('B6 — comparaisons valides conservées ; catalogue à l\'unité, en devise ou limité à un lot : non calculable, avec son motif', async () => {
  await fixture(async s => { dossier(s); const { purchase } = await freightOf(s); assertEquals([purchase.catalogue.gap_xof, purchase.catalogue.gap_reason], [250000, null]); });
  await fixture(async s => { dossier(s); offered(s).source_excerpt = 'Fret maritime, forfait global : 300 000 FCFA. THC à destination : 100 USD'; const { purchase } = await freightOf(s); assertEquals([purchase.currency, purchase.catalogue.gap_xof], ['XOF', 250000]); });
  await fixture(async s => {
    dossier(s); Object.assign(s.tables.pricing_service_catalogue[1], { pricing_mode: 'UNIT_RATE', unit_type: 'conteneur' }); Object.assign(s.tables.service_quantity_rules[1], { quantity_basis: 'COUNT', default_unit: 'conteneur' });
    const { purchase, line } = await freightOf(s); assert(purchase.catalogue, JSON.stringify(line)); assertEquals(purchase.catalogue.gap_xof, null); assert(/unité/i.test(purchase.catalogue.gap_reason), JSON.stringify(purchase.catalogue));
  });
  await fixture(async s => { dossier(s); twoLots(s); const run = await priced(s), [first] = run.tariff_lines.filter((l: Row) => l.category === 'SEA_FREIGHT'); assertEquals([first.source.sea_freight.amount, first.source.sea_freight.catalogue.gap_xof], [300000, null]); assert(/lot/i.test(first.source.sea_freight.catalogue.gap_reason)); });
});
Deno.test('B6 — tarif contractuel dans une autre devise ou à l\'unité : jamais de marge fictive', async () => {
  const claim = (quantity: number): Row => ({ origin: 'contract', contract: { override_id: 'contrat', quantity, unit: 'conteneur', reference: 'Contrat fictif 1', validated: true, applicable: true } });
  for (const [contract, excerpt] of [[{ currency: 'USD', pricing_mode: 'FIXED' }, FLAT], [{ currency: 'XOF', pricing_mode: 'UNIT_RATE' }, 'Fret maritime : 300 000 FCFA par m3']] as Array<[Row, string]>) await fixture(async s => {
    dossier(s); offered(s).source_excerpt = excerpt; s.tables.quote_facts.push(fact('client.code', 'CLIENT-A')); s.tables.pricing_client_overrides = [{ id: 'contrat', client_code: 'CLIENT-A', service_code: 'SEA_FREIGHT', base_price: 350000, min_price: 0, mode_scope: null, valid_from: null, valid_to: null, active: true, ...contract }];
    await commercial(s, async d => {
      if (contract.currency === 'USD') return refusedSave(d, sale(350000, claim(1)), /contrat/i);
      await refusedSave(d, sale(700000, claim(2)), /non calculable/i); assertEquals((await d.save(sale(700000, { ...claim(2), comparison_unavailable: true }))).status, 200); await d.read(); assertEquals([d.line().sea_freight_sale.comparison, d.line().sea_freight_sale.margin_xof], ['unavailable', null]);
    });
  });
});
