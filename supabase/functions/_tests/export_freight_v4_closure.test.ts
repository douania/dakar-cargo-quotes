// Fret export, contre-revue V4 : un prix unitaire le reste quand une quantité l'accompagne (B6).
// Vraies fonctions, données et fonctions SQL fictives.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { fact, fixture, type Row, type State } from './pricing-recipe-fixture.ts';
import { freightUnit } from '../_shared/export-freight-price.ts';
import { commercial, dossier, freightOf, lastVersion, refusedSave, sale } from './export-freight-fixture.ts';

const unit = (wording: string) => freightUnit('cargo.freight_cost', `Fret maritime. ${wording}`);
const SIZES = ['20', '40', '45'].flatMap(n => ["'", '’', '′', ' ft', 'FT', ' pieds', 'DV', 'HC', 'HQ', "' HC", '’HQ', ' pieds HC', ' FT HC', '"', '”', '-HC'].map(mark => n + mark));
const BOXES = ['conteneur', 'container', 'TC', 'TC 40', 'TC40’', 'CTR', 'CNTR', 'CONT.', 'cont', 'boîte', 'conteneur de 40’', 'conteneur 40 pieds', 'CTR 40HC', '40’ container'];
const TIMES = ['x 2', 'x2', 'X 2', '× 2', '×2', '* 2', '*3', 'x 1', 'x 12', '(x2)', '(× 2)'];
/** Dossier d'Astra : deux conteneurs de 40 pieds réellement demandés. */
const twoBoxes = (s: State, wording: string, extra: Row = {}) => {
  dossier(s); s.tables.quote_facts = s.tables.quote_facts.filter(f => f.fact_key !== 'cargo.containers').concat(fact('cargo.containers', [{ type: '40HC', quantity: 2 }]));
  Object.assign(s.tables.external_quote_response_facts[0], { source_excerpt: `Fret maritime. ${wording}`, ...extra });
};

Deno.test('B6 — prix par conteneur suivi d\'une quantité : toujours unitaire, quels que soient la taille, le signe et l\'abréviation', () => {
  const wrong: string[] = [], check = (wording: string) => { if (unit(wording) !== 'container') wrong.push(`${wording} → ${unit(wording)}`); };
  for (const box of [...SIZES, ...BOXES]) for (const times of ['x 2', '× 2', '*2']) { check(`Forfait de 300 000 FCFA par ${box} ${times}`); check(`Forfait de 300 000 FCFA / ${box} ${times}`); check(`Forfait par ${box} ${times} : 300 000 FCFA`); }
  for (const times of TIMES) for (const marker of ['par 40’', '/ 40ft', '/40HC', 'par conteneur', 'per 40’', 'per container', 'chaque 40’', 'pour chaque conteneur de 40’', 'le 40’', 'le conteneur', 'par TC', 'par 1 x 40’', '/ 1x40HC']) check(`Forfait de 300 000 FCFA ${marker} ${times}`);
  for (const wording of ['USD 1000/ctr, 2*40HC', 'USD 1,000 per FEU, qty 2', '300 000 FCFA/TC, soit 2 TC', 'Forfait de 300 000 FCFA par 40’x2', 'Forfait de 300 000 FCFA par conteneur, 2 x 40’', 'Forfait de 300 000 FCFA par conteneur (2x40’)', 'Forfait de 300 000 FCFA par conteneur pour 2 conteneurs', '2 x 40HC, forfait de 300 000 FCFA par conteneur', 'Forfait de 300 000 FCFA par 40’ ; quantité : 2', 'Lump sum XOF 300 000 per 40’ x 2',
    'Forfait : 300 000 FCFA x 2 conteneurs de 40’', 'Forfait de 300 000 FCFA × 2 x 40’', 'Forfait 2 x 40’ : 300 000 FCFA par conteneur', 'Forfait de 300 000 FCFA\npar 40’\nx 2', 'Forfait de 300 000 FCFA par 40’ fois 2', 'Forfait 300 000 FCFA p/40’ x 2', 'Forfait 300 000 FCFA, prix du conteneur x 2', 'USD 1,200/40HC x 2']) check(wording);
  assertEquals(wrong, []);
});
Deno.test('B6 — forfait réellement global : reste un total, que la quantité soit avant ou après la taille', () => {
  const wrong: string[] = [], check = (wording: string) => { if (unit(wording) !== 'total') wrong.push(`${wording} → ${unit(wording)}`); };
  for (const size of SIZES) for (const cargo of [`2 x ${size}`, `2x${size}`, `3*${size}`, `${size} x 2`, `${size} ×2`]) check(`Forfait global de 300 000 FCFA pour ${cargo}`);
  for (const cargo of ['2 conteneurs', '2 TC 40', '3 CTR', '2 CNTR 40’', '2 CONT. 40HC', '2 conteneurs de 40 pieds', 'deux conteneurs de 40 pieds', '2 (deux) conteneurs de 40’', 'les 2 conteneurs', 'les 2 x 40’', 'x2 40’', 'conteneurs 40’ x 2', '1x20DV + 2x40HC', '2x40’ et 1x20’']) for (const lump of ['Forfait global de', 'Forfait de', 'Total', 'Lump sum']) check(`${lump} 300 000 FCFA pour ${cargo}`);
  for (const wording of ['Lumpsum USD 2000, 2x40’HC', 'Lump sum 2x40HC USD 2000', 'Forfait USD 2000, 2 x 40’', '2x40HC, total 300 000 FCFA', 'Forfait 2 x 40’ : 300 000 FCFA', 'Forfait global 2x40’ à 300 000 FCFA', 'Forfait global de 300 000 FCFA par voie maritime pour 2 x 40’', 'Forfait : 300 000 FCFA (2x40’)', 'Forfait 300 000 FCFA, 2 x 25 tonnes', 'Forfait 300 000 FCFA, palettes 120 x 80 cm', 'Forfait 300 000 FCFA, palettes 120 x 80 x 100', 'Forfait global 300 000 FCFA du 20 au 40 janvier', 'Forfait de 300 000 FCFA, contact Awa']) check(wording);
  assertEquals(wrong, []);
});
Deno.test('B6 — indications contradictoires ou insuffisantes : unité indéterminée, jamais un total ni un prix unitaire supposé', () => {
  const wrong: string[] = [];
  for (const wording of ['Forfait dossier 600 000 FCFA (300 000 par conteneur)', 'All-in USD 2000 for 2x40HC', 'USD 2000, 2x40’HC', 'Forfait global de 300 000 FCFA par 40’ x 2', 'Total 300 000 FCFA / 40ft x 2', 'Forfait global de 300 000 FCFA pour 2 x 40’, soit 150 000 FCFA par conteneur', 'Forfait de 300 000 FCFA par 2 x 40’', 'Forfait de 300 000 FCFA / 2x40HC', 'Forfait de 300 000 FCFA par 2 conteneurs', 'Forfait : 300 000 FCFA x 2', 'Forfait : 2 x 300 000 FCFA',
    'Forfait global : 300 000 FCFA x 2 conteneurs', 'Forfait 2 x 40’ @ 300 000 FCFA', 'Forfait 2 conteneurs à 300 000 FCFA', 'Forfait 2 x 40’ à 300 000 FCFA chacun', '300 000 FCFA, 2 x 40’', 'Forfait 2 x 40’, 300 000 FCFA pièce', 'Forfait 2 x 40’ : 300 000 FCFA l’un', 'Forfait : 300 000 FCFA (TVA 18 %) x 2', 'Total 2 400 USD (2 x USD 1 200)', 'Forfait de 300 000 FCFA par 40’ x 2 et 5 000 FCFA / tonne']) if (unit(wording) !== 'unspecified') wrong.push(`${wording} → ${unit(wording)}`);
  assertEquals(wrong, []);
});
Deno.test('B6 — dossier de deux conteneurs 40’ : du calcul à la version, ni marge, ni taux, ni écart fictifs', async () => {
  for (const [wording, currency] of [['Forfait de 300 000 FCFA par 40’ × 2', 'XOF'], ['Forfait de 300 000 FCFA / 40ft x 2', 'XOF'], ['Forfait de 300 000 FCFA par conteneur, 2 x 40HC', 'XOF'], ['Forfait de 300 000 USD par 40’ x 2', 'USD']]) await fixture(async s => {
    twoBoxes(s, wording, { currency }); const { purchase } = await freightOf(s);
    assertEquals([purchase.amount, purchase.currency, purchase.unit, purchase.catalogue.gap_xof], [300000, currency, 'container', null], wording); assert(purchase.catalogue.gap_reason, wording);
    await commercial(s, async d => {
      assertEquals(d.line().supplier.amount_ht_xof, null, wording);
      await refusedSave(d, sale(350000, { origin: 'sale_price', fiscal_reference: 'Avis fiscal fictif n° 1' }, 'taxes_included'), /non calculable/i);
      await refusedSave(d, sale(300000, { origin: 'cost_price', comparison_unavailable: true }), /coût/i);
      if (currency === 'XOF') await refusedSave(d, sale(250000, { origin: 'sale_price', comparison_unavailable: true }), /sous le coût/i);
      const decided = await d.save(sale(350000, { origin: 'sale_price', comparison_unavailable: true, fiscal_reference: 'Avis fiscal fictif n° 1' }, 'taxes_included')); assertEquals(decided.status, 200, JSON.stringify(decided.body)); await d.read();
      const { comparison, margin_xof, margin_rate, cost } = d.line().sea_freight_sale; assertEquals([comparison, margin_xof, margin_rate, cost.amount, cost.unit], ['unavailable', null, null, 300000, 'container'], wording);
      const created = await d.version(); assertEquals([created.status, created.body.data?.total_ht], [200, 358000], wording);
      // Aucun coût total déduit : ni 600 000, ni marge de 50 000, ni écart de 250 000, dans la décision comme dans la version.
      for (const invented of ['600000', '250000', '550000']) assert(!JSON.stringify([d.line(), lastVersion(s)]).includes(invented), `${wording} : ${invented}`);
      assert(!/"(?:margin_xof|margin_rate|gap_xof)":-?\d/.test(JSON.stringify([d.line(), lastVersion(s)])), wording);
    });
  });
});
Deno.test('B6 — même offre relevée deux fois : un relevé contradictoire n\'est pas effacé par un « forfait », un relevé muet ne gêne pas', async () => {
  for (const [first, second, expected] of [['Forfait : 300 000 FCFA x 2', 'Forfait 300 000 FCFA', 'unspecified'], ['Forfait global de 300 000 FCFA par 40’ x 2', 'Forfait 300 000 FCFA', 'unspecified'], ['Montant : 300 000 FCFA', 'Forfait global 300 000 FCFA pour 2 x 40’', 'total'], ['Montant : 300 000 FCFA', 'Forfait de 300 000 FCFA par 40’ x 2', 'container']]) await fixture(async s => {
    twoBoxes(s, first); s.tables.external_quote_response_facts.push({ ...s.tables.external_quote_response_facts[0], id: 'offre-bis', source_excerpt: `Fret maritime. ${second}` }); const { purchase } = await freightOf(s);
    assertEquals([purchase.amount, purchase.unit, purchase.catalogue.gap_xof], [300000, expected, expected === 'total' ? 250000 : null], `${first} | ${second}`);
  });
});
Deno.test('B6 — même dossier, forfait réellement global : comparaison légitime conservée jusqu\'à la version', async () => {
  for (const wording of ['Forfait global de 300 000 FCFA pour 2 × 40’', 'Forfait global de 300 000 FCFA pour 40’ × 2']) await fixture(async s => {
    twoBoxes(s, wording); const { purchase } = await freightOf(s); assertEquals([purchase.unit, purchase.catalogue.gap_xof], ['total', 250000], wording);
    await commercial(s, async d => {
      const decided = await d.save(sale(350000, { origin: 'sale_price', fiscal_reference: 'Avis fiscal fictif n° 1' }, 'taxes_included')); assertEquals(decided.status, 200, JSON.stringify(decided.body)); await d.read();
      assertEquals([d.line().sea_freight_sale.margin_xof, (await d.version()).body.data.total_ht], [50000, 358000], wording);
    });
  });
});
