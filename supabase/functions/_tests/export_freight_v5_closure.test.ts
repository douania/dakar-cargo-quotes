// Fret export, contre-revue V5 : une offre écrite pour UN conteneur ne couvre pas un dossier qui en compte plusieurs (B6).
// Vraies fonctions, données et fonctions SQL fictives.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { fact, fixture, type State } from './pricing-recipe-fixture.ts';
import { freightUnit } from '../_shared/export-freight-price.ts';
import { commercial, dossier, freightOf, lastVersion, refusedSave, sale } from './export-freight-fixture.ts';

const unit = (wording: string) => freightUnit('cargo.freight_cost', `Fret maritime. ${wording}`);
const differing = (wordings: string[], expected: string) => wordings.filter(w => unit(w) !== expected).map(w => `${w} → ${unit(w)}`);
const SIZES = ['20', '40', '45'].flatMap(n => ["'", '’', ' ft', 'FT', ' pieds', 'DV', 'HC', 'HQ', "' HC", ' pieds HC', '”'].map(mark => n + mark));
const ONES = (size: string) => [`1 × ${size}`, `1x${size}`, `1 X ${size}`, `01 x ${size}`, `1 ${size}`, `un ${size}`, `1 conteneur de ${size}`, `un conteneur de ${size}`, `1 (un) conteneur de ${size}`, `un (1) conteneur ${size}`, `un seul conteneur de ${size}`, `1 TC ${size}`, `${size} x 1`];
const ONES_EN = (size: string) => [`1 x ${size}`, `one ${size}`, `one ${size} container`, `1 container of ${size}`, `a single ${size} container`, `1 unit of ${size}`, `one (1) container ${size}`];
/** Dossier d'Astra : deux conteneurs de 40HC réellement demandés, une seule offre. */
const twoBoxes = (s: State, wording: string, currency = 'XOF') => {
  dossier(s); s.tables.quote_facts = s.tables.quote_facts.filter(f => f.fact_key !== 'cargo.containers').concat(fact('cargo.containers', [{ type: '40HC', quantity: 2 }]));
  Object.assign(s.tables.external_quote_response_facts[0], { source_excerpt: `Fret maritime. ${wording}`, currency });
};

Deno.test('B6 V5 — offre limitée à un conteneur, en chiffres ou en lettres, en français ou en anglais : prix de ce conteneur', () => {
  const wordings = SIZES.flatMap(size => [...ONES(size).flatMap(one => [`Forfait de 300 000 FCFA pour ${one}`, `300 000 FCFA pour ${one}`]), ...ONES_EN(size).flatMap(one => [`Lump sum USD 2,000 for ${one}`, `USD 2000 for ${one}`])]);
  assertEquals(differing([...wordings, 'Forfait 300 000 FCFA pour un conteneur', 'Forfait 300 000 FCFA (1x40’)', 'Forfait 1x20DV : 300 000 FCFA', '1 x 40HC : forfait 300 000 FCFA', 'Lumpsum USD 2000, 1x40’HC', 'Forfait 300 000 FCFA pour une boîte de 40’', 'Forfait 300 000 FCFA pour 1 x 40HC ou 1 x 40DV', 'Forfait USD 1500 for one high cube 40’ container'], 'container'), []);
});
Deno.test('B6 V5 — plusieurs conteneurs nommés ensemble, ou aucun : le forfait reste un total', () => {
  assertEquals(differing(['1x20DV + 2x40HC', '2x40’ et 1x20’', '1x40’ + 1x20’', 'un 40’ et un 20’', '1x40HC, 1x20DV', '1 x 40’ & 2 x 20’', '2 x 40HC', '11 x 40HC', '21 conteneurs', '2 TEU', 'les 2 conteneurs'].map(c => `Forfait de 300 000 FCFA pour ${c}`)
    .concat(['Forfait 300 000 FCFA', 'Forfait global 300 000 FCFA', 'Lump sum USD 2000 for one 40’ and one 20’', 'Forfait global de 300 000 FCFA pour 2 × 40’']), 'total'), []);
});
Deno.test('B6 V5 — « global » pour un seul conteneur, ou un et plusieurs à la fois : indéterminé, jamais un total', () => {
  assertEquals(differing([...SIZES.map(size => `Forfait global de 300 000 FCFA pour 1 × ${size}`), 'Forfait global de 300 000 FCFA pour un 40’', 'Total 300 000 FCFA pour 1 conteneur', 'Forfait 600 000 FCFA pour 2 x 40HC (1x40HC dangereux)', 'Forfait 1 x 40HC, dossier de 2 x 40HC : 300 000 FCFA', 'Forfait 300 000 FCFA pour 1 TEU'], 'unspecified'), []);
});
Deno.test('B6 V5 — dossier de deux 40HC, offre pour un seul : du calcul à la version, ni marge de 50 000 ni écart de 250 000', async () => {
  for (const [wording, currency] of [['Forfait de 300 000 FCFA pour 1 × 40HC', 'XOF'], ['Forfait de 300 000 FCFA pour 1 conteneur de 40 pieds', 'XOF'], ['Forfait de 300 000 FCFA pour un 40’', 'XOF'], ['Lump sum XOF 300,000 for one 40’ container', 'XOF'], ['Forfait de 300 000 USD pour 1 x 40HC', 'USD'],
    ['Forfait de 300 000 FCFA pour un 40 high cube', 'XOF'], ['Forfait de 300 000 FCFA pour 1X40 H.C.', 'XOF'], ['Forfait de 300 000 FCFA pour 1x40', 'XOF'], ['Forfait de 300 000 FCFA pour un high cube', 'XOF'], ['Forfait de 300 000 FCFA pour l’envoi d’un quarante pieds', 'XOF']]) await fixture(async s => {
    twoBoxes(s, wording, currency); const { purchase } = await freightOf(s);
    assertEquals([purchase.amount, purchase.currency, purchase.unit, purchase.catalogue.gap_xof], [300000, currency, 'container', null], wording);
    await commercial(s, async d => {
      assertEquals(d.line().supplier.amount_ht_xof, null, wording);
      await refusedSave(d, sale(350000, { origin: 'sale_price', fiscal_reference: 'Avis fiscal fictif n° 1' }, 'taxes_included'), /non calculable/i);
      const decided = await d.save(sale(350000, { origin: 'sale_price', comparison_unavailable: true, fiscal_reference: 'Avis fiscal fictif n° 1' }, 'taxes_included')); assertEquals(decided.status, 200, JSON.stringify(decided.body)); await d.read();
      const { comparison, margin_xof, margin_rate } = d.line().sea_freight_sale; assertEquals([comparison, margin_xof, margin_rate], ['unavailable', null, null], wording);
      const created = await d.version(); assertEquals([created.status, created.body.data?.total_ht], [200, 358000], wording);
      const stored = JSON.stringify([d.line(), lastVersion(s)]); for (const invented of ['600000', '250000', '550000']) assert(!stored.includes(invented), `${wording} : ${invented}`);
      assert(!/"(?:margin_xof|margin_rate|gap_xof)":-?\d/.test(stored), wording);
    });
  });
});
Deno.test('B6 clôture — types et tailles écrits autrement : un seul conteneur n\'est jamais lu comme le total du dossier', () => {
  const kinds = ['', ' high cube', ' High-Cube', ' highcube', ' hi-cube', ' H.C.', ' H.C', ' H/C', ' H Q', '-HC', "' high cube", ' pieds H.C.', ' D.V.', ' std', ' standard', ' dry', ' reefer', ' frigorifique', ' open top', ' O.T.', ' flat rack', ' citerne', ' general purpose', ' box', ' TC'];
  const named = [...['20', '40', '45'].flatMap(n => kinds.map(k => n + k)), 'forty foot', 'quarante pieds', 'quarante high cube', 'vingt pieds', 'high cube', 'reefer', 'HC', 'FCL', 'FEU', 'conteneur high cube'];
  const wordings = named.flatMap(k => ['1 x ', '1x', '1X', 'un ', 'un seul ', '1 ', '1 (un) ', 'one ', 'a single ', "l'envoi d'un "].flatMap(one => [`Forfait de 300 000 FCFA pour ${one}${k}`, `Forfait ${one}${k} : 300 000 FCFA`, `Lump sum 300 000 XOF for ${one}${k}, Dakar - Abidjan`]));
  assertEquals(wordings.filter(w => unit(w) === 'total'), []); assertEquals(differing(['Forfait de 300 000 FCFA pour un 40 high cube', 'Forfait de 300 000 FCFA pour 1X40 H.C.', 'Forfait 300 000 FCFA 40 high cube'], 'container'), []);
  // Écriture non reconnue, mais qui semble viser un conteneur : confirmation demandée.
  assertEquals(differing(['Forfait 300 000 FCFA high cube', 'Forfait 300 000 FCFA pour une caisse maritime', 'Forfait global 300 000 FCFA pour un 40 high cube'], 'unspecified'), []);
});
Deno.test('B6 clôture — plusieurs conteneurs, mesures, dates et marchandises : le forfait reste un total', () => {
  assertEquals(differing(['2 x 40 high cube', '2x40', 'deux 40 H.C.', '2 x HC', '2 reefers', '2 FCL', 'un envoi FCL/FCL', '1x40 HC + 1x20 DV', '1 x 40 et 1 x 20', '3 conteneurs high cube', 'un envoi de 2 conteneurs', '40 tonnes de riz sec', 'un lot de 40 palettes', '1 x 20 cartons', 'un départ le 20 janvier', 'un navire le 20/01', 'une marchandise standard', 'le dossier, transit 40 jours'].map(c => `Forfait de 300 000 FCFA pour ${c}`).concat('Forfait vingt mille francs CFA'), 'total'), []);
});
