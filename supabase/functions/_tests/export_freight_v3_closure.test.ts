// Fret export, contre-revue V3 : décision refusée (B1), prestations combinées (B5), prix par conteneur (B6).
// Vraies fonctions, données et fonctions SQL fictives : une simultanéité simulée ne prouve aucun verrou SQL.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { fixture, type Row, type State } from './pricing-recipe-fixture.ts';
import { CID, commercial, type Desk, dossier, freightOf, lastVersion, onCall, refusedSave, sale, type Seen } from './export-freight-fixture.ts';

const demand = (s: State): Row => s.tables.external_quote_requests[0];
const storing = (c: Seen) => c.url.includes('/rpc/commercial_store');
/** Prix de vente avec traitement fiscal documenté : il entre dans le total confirmé. */
const firm = (amount: number) => sale(amount, { origin: 'sale_price', fiscal_reference: 'Avis fiscal fictif n° 1' }, 'taxes_included');
const save = async (d: Desk, action: Row, status: number, id?: string) => { const r = await d.save(action, id); assertEquals(r.status, status, JSON.stringify(r.body)); return r; };
const create = async (d: Desk, status: number) => { const r = await d.version(); assertEquals(r.status, status, JSON.stringify(r.body)); return r; };
/** Une requête échoue avant d'atteindre la base simulée. */
async function broken(match: (c: Seen) => boolean, run: () => Promise<void>) {
  const next = globalThis.fetch;
  globalThis.fetch = (input, init) => match({ method: init?.method ?? 'GET', url: String(input instanceof Request ? input.url : input), body: typeof init?.body === 'string' ? JSON.parse(init.body) : {} })
    ? Promise.resolve(Response.json({ message: 'panne' }, { status: 500 })) : next(input, init);
  try { await run(); } finally { globalThis.fetch = next; }
}

// ───────────────────────────── B1. Décision refusée ─────────────────────────────
/** L'offre est désélectionnée pendant l'enregistrement de la décision, qui est refusée. */
const refuseWhileSaving = (s: State, d: Desk, amount: number, id?: string) => onCall(storing, { before: () => { demand(s).is_selected = false; } }, async () => { await save(d, firm(amount), 409, id); });
const issues = (s: State, id: string) => s.freight.outcomes.filter(o => o.operation_id === id).map(o => o.outcome);
Deno.test('B1 — décision refusée puis offre d\'origine rétablie : inexploitable jusqu\'à un nouveau calcul et une nouvelle décision humaine', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    const id = crypto.randomUUID(); await refuseWhileSaving(s, d, 350000, id); assertEquals([d.revisions, issues(s, id)], [[], ['refused']], 'refus inscrit, aucune révision');
    const unknown = await s.invoke('generate-quotation-version', { case_id: CID, commercial_revision_id: id }); assert(unknown.status >= 400); demand(s).is_selected = true;
    for (let i = 0; i < 2; i++) { const r = await save(d, firm(350000), 409, id); assert(/refus/i.test(r.body.error.message), r.body.error.message); }
    const state = await d.read(); assertEquals([state.head_id, d.line().client_amount_xof, d.line().sea_freight_sale ?? null, state.sea_freight_check.current], [null, null, null, false], 'le prix refusé n\'est pas proposé comme décidé');
    await save(d, firm(350000), 409); assertEquals(s.tables.quotation_versions.length, 1); await d.recalculate();
    await save(d, firm(350000), 200); assertEquals((await create(d, 200)).body.data.total_ht, 358000); assertEquals(issues(s, id), ['refused'], 'historique intact');
  });
}));
Deno.test('B1 — relance de la même opération refusée après le retour de l\'offre : jamais un succès, aucun doublon', async () => {
  for (const moment of ['before', 'during'] as const) await fixture(async s => {
    dossier(s); await commercial(s, async d => {
      const id = crypto.randomUUID();
      if (moment === 'during') await refuseWhileSaving(s, d, 350000, id);
      else await onCall(c => c.url.includes('/rpc/commercial_actor_guard'), { after: () => { demand(s).is_selected = false; } }, async () => { await save(d, firm(350000), 409, id); });
      assertEquals(issues(s, id), ['refused'], moment); demand(s).is_selected = true;
      const r = await d.save(firm(350000), id); assertEquals(r.status, 409, `${moment} ${JSON.stringify(r.body)}`); await d.recalculate();
      assertEquals((await d.save(firm(350000), id)).status, 409, 'même après un nouveau calcul'); assertEquals(d.revisions, [], moment); await save(d, firm(350000), 200); await create(d, 200);
    });
  });
});
Deno.test('B1 — décision refusée : une autre décision sur le dossier n\'embarque pas le prix refusé', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    await refuseWhileSaving(s, d, 350000); demand(s).is_selected = true; await d.recalculate();
    await save(d, { type: 'add', line_id: 'operator:doc', label: 'Certificat d\'origine', kind: 'additional', amount: 5000, basis: 'taxes_included', service_key: 'DOCUMENTATION' }, 200);
    await create(d, 200); assertEquals(lastVersion(s).totals.total_payable, 13000); assert(!JSON.stringify(lastVersion(s).lines).includes('350000'));
  });
}));
Deno.test('B1 — décision antérieure valide et sa version : conservées après un refus, puis après le retour de l\'offre', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    await save(d, firm(350000), 200); const first = (await create(d, 200)).body.data.version_id, kept = structuredClone([d.revisions, s.tables.quotation_versions]);
    await refuseWhileSaving(s, d, 360000); demand(s).is_selected = true; await create(d, 409); await d.read();
    assertEquals(d.line().client_amount_xof, 350000, 'dernière décision valable'); assertEquals([d.revisions, s.tables.quotation_versions], kept); assertEquals(s.tables.quotation_versions.filter(v => v.is_selected).map(v => v.id), [first]);
  });
}));
Deno.test('B1 — refusée pour modification simultanée du dossier : la même opération ne réussit pas quand le dossier revient à l\'identique', async () => {
  for (const moment of ['lecture', 'écriture'] as const) await fixture(async s => {
    dossier(s); await commercial(s, async d => {
      const id = crypto.randomUUID(); let reads = 0; const next = globalThis.fetch;
      // « lecture » : l'application voit le dossier changé. « écriture » : seule la base le voit, au moment de la transaction.
      if (moment === 'écriture') globalThis.fetch = (input, init) => next(input, String(input).includes('/rpc/commercial_store_v2') ? { ...init, body: String(init!.body).replace('"p_context_hash":"c"', '"p_context_hash":"ancien"') } : init);
      try {
        if (moment === 'lecture') await onCall(c => c.url.includes('/rpc/commercial_read') && ++reads === 2, { reply: () => Response.json({ available: true, source_version_id: 'autre', source_hash: 'h', context_hash: 'autre', head_id: 'autre', draft: null, snapshot: s.tables.quotation_versions[0].snapshot, can_write: true, case_status: 'QUOTED_VERSIONED', freight_decision: { usable_id: null, head_state: 'undetermined', usable_draft: null, basis_issue: null } }) }, async () => {
          const early = globalThis.fetch; globalThis.fetch = (input, init) => early(input, String(input).includes('/rpc/commercial_store_v2') ? { ...init, body: String(init!.body).replace('"p_context_hash":"c"', '"p_context_hash":"ancien"') } : init);
          try { await save(d, firm(350000), 409, id); } finally { globalThis.fetch = early; }
        });
        else await save(d, firm(350000), 409, id);
      } finally { globalThis.fetch = next; }
      assertEquals([d.revisions, issues(s, id)], [[], ['refused']], moment); await save(d, firm(350000), 409, id); assertEquals(d.revisions, [], moment); await save(d, firm(350000), 200); await create(d, 200);
    });
  });
});
Deno.test('B1 — réponse perdue, puis offre changée : la relance n\'est jamais un succès, aucune version, sans doublon', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    const id = crypto.randomUUID(); await save(d, firm(350000), 200, id); demand(s).is_selected = false; await save(d, firm(350000), 409, id); demand(s).is_selected = true;
    await save(d, firm(350000), 409, id); await create(d, 409); assertEquals([d.revisions.length, s.tables.quotation_versions.length], [1, 1]);
  });
}));
Deno.test('B1 — création refusée dans la transaction : ni la décision ni une relance ne redeviennent utilisables', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    await save(d, firm(350000), 200); await onCall(c => c.url.includes('/rpc/commercial_create_version'), { before: () => { demand(s).is_selected = false; } }, async () => { await create(d, 409); });
    demand(s).is_selected = true; await create(d, 409); assertEquals([d.revisions.length, s.tables.quotation_versions.length], [1, 1]); const state = await d.read(); assertEquals([state.decision_check.usable, d.line().client_amount_xof], [false, null]); assert(/refus/i.test(state.decision_check.message));
    await d.recalculate(); await save(d, firm(350000), 200); assertEquals((await create(d, 200)).body.data.total_ht, 358000);
  });
}));
Deno.test('B1 — réponse perdue après un succès : la relance retrouve la même décision, sans doublon', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    const id = crypto.randomUUID(), request = (await d.save(firm(350000), id)).status; assertEquals(request, 200); await d.resend(); assertEquals([d.revisions.length, issues(s, id)], [1, ['accepted']]); await create(d, 200); assertEquals((await create(d, 200)).body.data.idempotent, true); assertEquals(s.tables.quotation_versions.length, 2);
    assertEquals((await d.save(firm(360000), id)).status, 409, 'même identifiant, autre contenu'); assertEquals(d.revisions.length, 1);
  });
}));
Deno.test('B1 — connexion coupée : avant la validation, rien n\'existe ; après, la décision est entière et la relance la retrouve', async () => {
  const lost = { reply: () => Response.json({ message: 'connexion perdue' }, { status: 500 }) };
  for (const cut of ['avant', 'après']) await fixture(async s => {
    dossier(s); await commercial(s, async d => {
      const id = crypto.randomUUID(), failing = async () => { const r = await d.save(firm(350000), id); assert(r.status >= 400, `${cut} ${JSON.stringify(r.body)}`); };
      if (cut === 'après') await onCall(storing, lost, failing); else await broken(storing, failing);
      assertEquals([d.revisions.length, issues(s, id)], cut === 'après' ? [1, ['accepted']] : [0, []], 'révision et issue ensemble, ou aucune des deux');
      await d.resend(); assertEquals([d.revisions.length, issues(s, id)], [1, ['accepted']], cut); await create(d, 200);
    });
  });
});
Deno.test('B1 — révision sans issue (ancien code) : inexploitable, non héritée, et la décision peut être reprise', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    await save(d, firm(350000), 200); s.freight.outcomes = []; const r = await create(d, 409); assert(/confirm/i.test(r.body.error.message), r.body.error.message);
    const state = await d.read(); assertEquals([state.decision_check.usable, d.line().client_amount_xof], [false, null]); await save(d, firm(350000), 200); assertEquals(d.revisions[1].draft.events.length, 1, 'rien de la révision sans issue n\'est repris'); await create(d, 200);
  });
}));
Deno.test('B1 — création refusée car l\'offre a changé : la décision ne redevient pas exploitable au retour de l\'offre', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    await save(d, firm(350000), 200); demand(s).is_selected = false; await create(d, 409); demand(s).is_selected = true; await create(d, 409); await save(d, firm(350000), 409);
    await d.recalculate(); await save(d, firm(350000), 200); await create(d, 200);
  });
}));
// Scénarios d'Astra (contre-revue V4) : une décision acceptée qui reprend une décision refusée.
const insurance: Row = { type: 'add', line_id: 'operator:assurance', label: 'Assurance', kind: 'additional', amount: 50000, basis: 'taxes_included', service_key: 'INSURANCE',
  addition_review: { schema_version: 1, source_reference: 'Offre fictive n° 1', scope: 'Lot unique', applicable: true, not_already_included: true } };
Deno.test('B1-D1 — B enregistrée pendant l\'enregistrement de A, offre changée puis rétablie : aucune version', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    const a = crypto.randomUUID(); let b: { status: number; body: Row } | undefined; const next = globalThis.fetch; let done = false;
    globalThis.fetch = async (input, init) => {
      const hit = !done && String(input).includes('/rpc/commercial_store_v2') && String(init!.body).includes(a), response = await next(input, init);
      if (hit) { done = true; b = await d.save(insurance); demand(s).is_selected = false; s.freight.read(); } return response;
    };
    try { await save(d, firm(350000), 200, a); } finally { globalThis.fetch = next; } // A est entièrement validée avant que B ne commence
    assertEquals([b!.status, d.revisions.length, d.revisions[1].parent_id], [200, 2, a]); demand(s).is_selected = true; await create(d, 409); assertEquals(s.tables.quotation_versions.length, 1);
  });
}));
Deno.test('B1-D2 — A puis B acceptées, A relancée pendant que l\'offre a changé, offre rétablie : aucune version', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    const a = crypto.randomUUID(); await save(d, firm(350000), 200, a); await save(d, insurance, 200);
    demand(s).is_selected = false; await save(d, firm(350000), 409, a); demand(s).is_selected = true; await create(d, 409); assertEquals(s.tables.quotation_versions.length, 1);
  });
}));
Deno.test('B1-D3 — témoin : A puis B acceptées, offre inchangée : version exacte', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => { await save(d, firm(350000), 200); await save(d, insurance, 200); assertEquals((await create(d, 200)).body.data.total_ht, 408000); });
}));

// ───────────────────────────── B5. Prestations combinées ─────────────────────────────
const REVIEW = { schema_version: 1, source_reference: 'Offre fictive n° 1', scope: 'Lot unique', applicable: true, not_already_included: true };
const add = (label: string, extra: Row = {}, scope = REVIEW.scope): Row => ({ type: 'add', line_id: 'operator:ajout', label, kind: 'additional', amount: 50000, basis: 'taxes_included', service_key: 'INSURANCE', addition_review: { ...REVIEW, scope }, ...extra });
Deno.test('B5 — fret combiné à une autre prestation : refusé, quels que soient l\'ordre, le signe et la langue', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    for (const label of ['Assurance + fret maritime', 'Fret maritime + assurance', 'Fret + documentation', 'Documentation + fret', 'Ocean Freight + Insurance', 'Insurance + Ocean Freight', 'Assurance & fret maritime', 'Assurance / fret maritime', 'Assurance, fret maritime', 'Assurance ; fret maritime', 'Assurance | transport maritime',
      'Assurance - fret maritime', 'Assurance (fret maritime)', 'Assurance avec fret maritime', 'Assurance ainsi que fret maritime', 'Assurance plus fret maritime', 'Assurance incluant le fret maritime', 'Assurance y compris le fret maritime', 'Assurance, fret maritime inclus', 'Assurance fret maritime inclus', 'Insurance incl. sea freight',
      'Insurance and ocean freight', 'Fret maritime et assurance du fret maritime', 'Assurance du fret maritime + fret maritime', 'Fret maritime (assurance comprise)', 'Assurance+fret', 'Inspection et acheminement maritime', 'Fret documentation', 'Fret aérien + fret maritime', 'Fret + camionnage', 'Assurance\u00a0+\u00a0Frêt maritime', 'Assurance ＋ fret maritime', 'Assurance\u2014fret maritime', 'Assurance fret maritime Dakar - Abidjan',
      'Manutention terminal et navire', 'Transport routier et maritime', 'Assurance + F R E T maritime', 'Assurance.Fret maritime Dakar', 'Assurance > fret maritime', 'Assurance et prix du fret', 'Assurance du lot et du prix du fret', 'Assurance + ocean', 'Assurance combinée au fret maritime', 'Assurance hors THC et fret maritime inclus', 'Assurance et transport']) await refusedSave(d, add(label), /fret maritime/i);
  });
}));
Deno.test('B5 — nature déclarée contredite par le périmètre : refusée, même si le libellé est neutre', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    for (const [label, key, scope] of [['Assurance', 'INSURANCE', 'Fret maritime Dakar Abidjan inclus'], ['Assurance', 'INSURANCE', 'Fret maritime Dakar - Abidjan'], ['Assurance du fret maritime', 'INSURANCE', 'Assurance + fret maritime'], ['Documentation', 'DOCUMENTATION', 'Documents ; ocean freight included'],
      ['Inspection', 'INSPECTION', 'Lot unique, transport maritime compris'], ['Emballage', 'PACKING', 'Empotage et traversée Dakar - Abidjan'], ['Provision douane', undefined, 'Droits + fret maritime']] as Array<[string, string | undefined, string]>)
      await refusedSave(d, add(label, { service_key: key, ...(key ? {} : { kind: 'customs_estimate' }) }, scope), /fret maritime/i);
  });
}));
Deno.test('B5 — nature non reconnue ou offre tout compris : précision demandée, puis lien déclaré et conservé', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    for (const label of ['Prestation Abidjan', 'Forfait tout compris', 'Porte à porte Dakar - Abidjan', 'Package export CFR Abidjan']) await refusedSave(d, add(label, { service_key: 'OTHER' }), /fret maritime/i);
    await refusedSave(d, add('Prestation Abidjan', { service_key: 'OTHER', freight_relation: 'includes_freight' }), /ventil/i); await refusedSave(d, add('Prestation Abidjan', { service_key: 'OTHER', freight_relation: 'unclear' }), /fret maritime/i);
    await refusedSave(d, add('Assurance + fret maritime', { freight_relation: 'unrelated' }), /fret maritime/i); await refusedSave(d, add('Prestation Abidjan', { service_key: 'OTHER', freight_relation: 'autre' }), /lien/i);
    await save(d, add('Prestation Abidjan', { service_key: 'OTHER', freight_relation: 'unrelated' }), 200); assertEquals(d.revisions[0].draft.lines.at(-1).freight_relation, 'unrelated'); assertEquals(d.revisions[0].draft.events[0].action.freight_relation, 'unrelated');
  });
}));
Deno.test('B5 — offre groupée sans ventilation : gardée en réserve sans montant, jamais chiffrée, retirée ou rétablie ensuite', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    await save(d, firm(350000), 200); await save(d, add('Assurance + fret maritime', { amount: null, basis: 'unknown' }), 200); assertEquals(d.revisions.at(-1)!.draft.lines.at(-1).freight_relation, 'includes_freight');
    for (const amount of [50000, 0]) assertEquals((await d.save({ type: 'edit', line_id: 'operator:ajout', amount, basis: 'taxes_included' })).status, 400);
    await save(d, { type: 'remove', line_id: 'operator:ajout' }, 200); assertEquals((await d.save({ type: 'edit', line_id: 'operator:ajout', amount: 50000, basis: 'taxes_included' })).status, 400); await save(d, { type: 'restore', line_id: 'operator:ajout' }, 200);
    assertEquals((await d.save(add('Fret maritime Dakar - Abidjan', { line_id: 'operator:bis', amount: null, basis: 'unknown' }))).status, 400, 'une seconde ligne de fret pur reste refusée, même sans montant');
    assertEquals((await create(d, 200)).body.data.total_ht, 358000);
  });
}));
Deno.test('B5 — rubrique groupée déjà enregistrée avec un montant : aucune version à 408 000, puis correction possible', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => {
    await save(d, firm(350000), 200); const draft = d.revisions[0].draft;
    draft.lines.push({ id: 'operator:ancien', label: 'Assurance + fret maritime', kind: 'additional', included: true, original: null, supplier: null, client_amount_xof: 50000, amount_basis: 'taxes_included', status: 'estimated', reason: 'Ajout antérieur fictif', service_key: 'INSURANCE' });
    const r = await d.version(); assert(r.status >= 400, JSON.stringify(r.body)); assertEquals(s.tables.quotation_versions.length, 1); assert(/fret maritime/i.test(r.body.error.message), r.body.error.message);
    await save(d, { type: 'remove', line_id: 'operator:ancien' }, 200); assertEquals((await d.save({ type: 'restore', line_id: 'operator:ancien' })).status, 400); assertEquals((await create(d, 200)).body.data.total_ht, 358000);
  });
}));
Deno.test('B5 — ligne de fret retirée : une offre groupée ne la remplace pas', async () => fixture(async s => {
  dossier(s); await commercial(s, async d => { await save(d, { type: 'remove', line_id: d.line().id }, 200); assertEquals((await d.save(add('Assurance + fret maritime'))).status, 400); assertEquals((await d.save(add('Assurance', {}, 'Fret maritime inclus'))).status, 400); });
}));
Deno.test('B5 — prestations distinctes du fret : toujours acceptées, comptées une fois, avec leur lien', async () => {
  const genuine: Array<[string, string, string, string]> = [['Assurance du fret maritime', 'INSURANCE', 'Lot unique', 'about_freight'], ['Assurance fret maritime', 'INSURANCE', 'Lot unique', 'about_freight'], ['Assurance de la marchandise et du fret maritime', 'INSURANCE', 'Lot unique', 'about_freight'], ['Ocean freight insurance', 'INSURANCE', 'Single lot', 'about_freight'],
    ['Assurance', 'INSURANCE', 'Lot unique, hors fret maritime', 'unrelated'], ['Assurance', 'INSURANCE', 'Transport Dakar - Abidjan', 'unrelated'], ['Droits de douane', 'CUSTOMS', 'Base CIF Abidjan', 'unrelated'], ['Certificat d\'origine', 'DOCUMENTATION', 'Lot unique, sans assurance ni fret maritime', 'unrelated'], ['Transport routier porte à porte', 'LOCAL_TRANSPORT', 'Thiès', 'unrelated'], ['Assurance ad valorem', 'INSURANCE', 'Valeur CIF Abidjan', 'unrelated'], ['Documentation + certificat d\'origine', 'DOCUMENTATION', 'Lot unique', 'unrelated'], ['Transport routier + manutention', 'LOCAL_TRANSPORT', 'Thiès - Dakar', 'unrelated'], ['Empotage, arrimage et pesée VGM', 'PACKING', 'Un conteneur', 'unrelated'],
    ['Formalités douanières et maritimes', 'CUSTOMS', 'Lot unique', 'unrelated'], ['Honoraires (hors fret maritime)', 'FEES', 'Dossier', 'unrelated'], ['Documentation du transport maritime', 'DOCUMENTATION', 'B/L et certificats', 'about_freight'], ['Fret aérien + assurance', 'OTHER', 'Échantillons', 'unrelated']];
  for (const [label, service_key, scope, relation] of genuine) await fixture(async s => {
    dossier(s); await commercial(s, async d => { await save(d, firm(350000), 200); await save(d, add(label, { service_key }, scope), 200); assertEquals((await create(d, 200)).body.data.total_ht, 408000, label); assertEquals(d.revisions.at(-1)!.draft.lines.at(-1).freight_relation, relation, label); });
  });
});

// ───────────────────────────── B6. Prix par conteneur ─────────────────────────────
Deno.test('B6 — forfait par conteneur : prix unitaire, aucun écart ni marge avec un total', async () => {
  const sizes = ['20', '40', '45'].flatMap(n => ["'", '’', '′', '‘', '´', ' ft', 'FT', ' pieds', 'DV', 'HC', 'HQ', ' feet', "' HC", '’HC'].map(mark => n + mark));
  const wordings = [...sizes.flatMap(size => [`Forfait par ${size} de 300 000 FCFA`, `Forfait de 300 000 FCFA / ${size}`]), 'Forfait par boîte de 300 000 FCFA', 'Forfait de 300 000 FCFA la boîte', 'Forfait par box de 300 000 FCFA', 'Forfait par conteneur : 300 000 FCFA', 'Forfait 300 000 FCFA par TC', 'Forfait 300 000 FCFA/TC 40', 'Forfait 300 000 FCFA à l’unité',
    'Forfait unitaire de 300 000 FCFA', 'Forfait de 300 000 FCFA pour chaque conteneur', 'Lump sum XOF 300 000 per container', 'Lump sum per 40’ : XOF 300 000', 'Forfait global de 300 000 FCFA par conteneur', 'Forfait 300 000 FCFA / 1x40’', 'Forfait par rotation : 300 000 FCFA'];
  for (const wording of wordings) await fixture(async s => {
    dossier(s); s.tables.external_quote_response_facts[0].source_excerpt = `Fret maritime. ${wording}`; const { purchase } = await freightOf(s);
    assert(purchase.unit !== 'total', `${wording} : ${purchase.unit}`); assertEquals([purchase.amount, purchase.catalogue.gap_xof], [300000, null], wording);
  });
  for (const wording of ['Forfait par 40’ de 300 000 FCFA', 'Forfait de 300 000 FCFA / 40’', 'Forfait par boîte de 300 000 FCFA']) await fixture(async s => {
    dossier(s); s.tables.external_quote_response_facts[0].source_excerpt = `Fret maritime. ${wording}`;
    await commercial(s, async d => {
      assertEquals(d.line().supplier.amount_ht_xof, null, wording); await refusedSave(d, firm(350000), /non calculable/i); await refusedSave(d, sale(300000, { origin: 'cost_price', comparison_unavailable: true }), /coût/i); await refusedSave(d, sale(50000, { origin: 'sale_price', comparison_unavailable: true }), /sous le coût/i);
      await save(d, sale(350000, { origin: 'sale_price', comparison_unavailable: true }), 200); await d.read(); assertEquals([d.line().sea_freight_sale.margin_xof, d.line().sea_freight_sale.margin_rate], [null, null], wording);
    });
  });
});
Deno.test('B6 — forfait réellement global : total conservé, même si la cargaison cite ses conteneurs', async () => {
  for (const wording of ['Forfait global : 300 000 FCFA', 'Forfait 300 000 FCFA', 'Forfait global de 300 000 FCFA pour 2 x 40’', 'Forfait global de 300 000 FCFA pour 2x20DV', 'Forfait de 300 000 FCFA pour 2 conteneurs 40HC', '2x40HC, total 300 000 FCFA', 'Total 300 000 FCFA pour 3 TC 20’', 'Lump sum XOF 300 000 for 2x20’ containers', 'Forfait global de 300 000 FCFA par voie maritime']) await fixture(async s => {
    dossier(s); s.tables.external_quote_response_facts[0].source_excerpt = `Fret maritime. ${wording}`; const { purchase } = await freightOf(s);
    assertEquals([purchase.unit, purchase.catalogue.gap_xof], ['total', 250000], wording);
  });
});
