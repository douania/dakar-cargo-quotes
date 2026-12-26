// Lot 2.2 bis V2 — B1 (F10) : une destination du dossier ne vaut pour plusieurs lots que si le client l'a dite commune.
// Vrais run-pricing, price-service-lines et module de destination ; dossiers, messages et tarifs tous fictifs.
import { assert, assertEquals, assertStringIncludes } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { reservedToAnotherLot } from '../_shared/common-destination-evidence.ts';
import { validateLineLocations } from '../_shared/request-location-evidence.ts';
import { fact, fixture, pdfText, type Row, type State } from './pricing-recipe-fixture.ts';

const serve = Deno.serve;
(Deno as unknown as { serve: () => unknown }).serve = () => ({});
const { generateDraftPdf } = await import('../export-quotation-version-pdf/index.ts');
Deno.serve = serve;

const UNKNOWN = 'Destination à confirmer';
const noAlias = createClient('https://lot-scope.fixture.invalid', 'synthetic', { auth: { persistSession: false }, global: { fetch: async () => Response.json([], { headers: { 'Content-Range': '*/0' } }) } });
type Mail = { before?: string; after?: string; lots?: Array<{ kg: number; says?: string; place?: string; label?: string }>; excerpt?: string; place?: string; fact?: Row; stored?: string | null; more?: string[] };
/** Dossier à plusieurs lots : le message du client, ses segments, et la destination du dossier avec son extrait. */
async function dossier(s: State, mail: Mail) {
  const lots = mail.lots ?? [{ kg: 500 }, { kg: 800 }];
  const segments = lots.map((lot, i) => `Lot ${i + 1} : ${lot.kg} kg SYNTHETIC GOODS\n${lot.says ?? 'sans autre indication'}`);
  const body = [mail.before, ...segments, mail.after].filter(Boolean).join('\n\n');
  const source = { id: 'mail-1', kind: 'email' as const, text: body };
  Object.assign(s.tables.quote_cases[0], { status: 'ACK_READY_FOR_PRICING', request_type: 'AIR_IMPORT', thread_id: 'thread-1' }); s.tables.quote_gaps = [];
  s.tables.email_threads = [{ id: 'thread-1', client_email: 'client@example.invalid' }];
  const email = (id: string, body_text: string, from_address = 'client@example.invalid'): Row => ({ id, thread_ref: 'thread-1', from_address, subject: 'SYNTHETIC', body_text, body_html: null, sent_at: '2026-01-01T00:00:00Z' });
  s.tables.emails = mail.stored === null ? [] : [email('mail-1', mail.stored ?? body), ...(mail.more ?? []).map((text, i) => email(`mail-${i + 2}`, text))];
  s.tables.quote_facts = [fact('service.package', 'AIR_IMPORT_DAP'), fact('routing.incoterm', 'DAP'), fact('routing.origin_airport', 'CDG'), fact('routing.destination_airport', 'DSS'),
    fact('cargo.weight_kg', lots.reduce((sum, lot) => sum + lot.kg, 0)),
    ...(mail.excerpt || mail.fact ? [{ ...fact('routing.final_destination', mail.place ?? 'Kaolack'), source_excerpt: mail.excerpt ?? null, source_email_id: 'mail-1', ...mail.fact }] : [])];
  s.tables.quote_request_lines = await Promise.all(lots.map(async (lot, i) => {
    const raw: Row[] = [{ key: 'cargo.weight_kg', value: lot.kg, valueType: 'number' }, { key: 'cargo.description', value: 'SYNTHETIC GOODS', valueType: 'text' },
      ...(lot.place ? [{ key: 'routing.destination_city', value: lot.place, valueType: 'text', sourceExcerpt: lot.says }] : [])];
    const checked = await validateLineLocations(noAlias as never, raw, [source], segments[i]);
    return { id: `lot-${i + 1}`, case_id: 'fixture-case', line_index: i + 1, line_label: lot.label ?? `Lot ${i + 1}`, request_type_hint: 'AIR_IMPORT', segment_text: segments[i], source_excerpt: segments[i], extracted_facts_json: checked.facts, meta_json: { routing_validation: checked.proofs } };
  }));
  s.engineResponse = { lines: [], totals: { honoraires: 0, debours: 0, operationnel: 0, dap: 0, ddp: 0 }, currency: 'XOF', duty_breakdown: [] };
}
/** Pour chaque lot : destination envoyée au moteur, montant du transport, réserve ; et total du dossier enregistré. */
async function outcome(s: State) {
  s.engineRequests.length = 0; s.tables.quote_cases[0].status = 'ACK_READY_FOR_PRICING';
  const result = await s.invoke('run-pricing', { case_id: 'fixture-case', allow_provisional: false });
  assertEquals(result.status, 200, JSON.stringify(result.body)); assert(!result.body.pricing_blockers, JSON.stringify(result.body));
  const saved = s.tables.pricing_runs.at(-1)!, lots = saved.outputs_json.lots as Row[];
  const trucking = lots.map(lot => (lot.lines as Row[]).find(l => l.category === 'TRUCKING')!);
  assertEquals(saved.total_ht, lots.reduce((sum, lot) => sum + lot.totals.ht, 0)); // aucun montant réservé dans le total
  return { saved, lots, trucking, sent: s.engineRequests.map(r => (r.params ?? r).finalDestination as string),
    amounts: trucking.map(l => l.amount), reserved: trucking.map(l => l.source.type === 'TO_CONFIRM'), ht: lots.map(lot => lot.totals.ht) };
}
/** Attendu : aucun lot ne reçoit la destination, le transport est réservé et absent des totaux. */
async function refused(mail: Mail, why: string) {
  let base = 0;
  await fixture(async s => { await dossier(s, { ...mail, fact: { source_type: 'operator' }, excerpt: undefined }); base = (await outcome(s)).saved.total_ht; });
  await fixture(async s => {
    await dossier(s, mail); const o = await outcome(s), n = o.sent.length;
    assertEquals(o.sent, Array(n).fill(UNKNOWN), why); assertEquals(o.amounts, Array(n).fill(null), why); assertEquals(o.reserved, Array(n).fill(true), why);
    assertEquals(o.saved.total_ht, base - 200 * n, why); // 200 : transport fictif par lot, facturé seulement si la destination est décidée
    assertEquals(o.lots.map(l => l.routing.status), Array(n).fill('unknown'), why); assert(!JSON.stringify(o.lots.map(l => l.routing)).includes('common'), why);
  });
}
async function common(mail: Mail, why: string) {
  await fixture(async s => {
    await dossier(s, mail); const o = await outcome(s), n = o.sent.length;
    assertEquals(o.sent, Array(n).fill('Kaolack'), why); assertEquals(o.amounts, Array(n).fill(200), why); assertEquals(o.lots.map(l => l.routing.status), Array(n).fill('common'), why);
  });
}

for (const phrase of ['Lot 2 uniquement : Destination finale : Kaolack', 'Livraison à Kaolack pour le deuxième lot seulement.']) {
  Deno.test(`B1 — reproduction d'Astra : « ${phrase} » ne chiffre aucun transport ferme`, async () => { for (const at of ['before', 'after'] as const) await refused({ [at]: phrase, excerpt: phrase }, at); });
}
Deno.test('B1 — destination réservée au premier ou au second lot, en français ou en anglais : jamais étendue', async () => {
  for (const phrase of ['Lot 1 uniquement : Destination finale : Kaolack', 'Destination finale du premier lot : Kaolack', 'Destination finale : Kaolack (lot 1)', 'Destination finale : Kaolack, sauf lot 2', 'Le 1er lot est à livrer à Kaolack.',
    'Destination finale : Kaolack pour le second lot', 'Final destination: Kaolack for the second lot only', 'Lot n°2 - Destination finale : Kaolack', 'Destination finale : Kaolack (dernier lot)', 'Autre lot, destination finale : Kaolack']) await refused({ before: phrase, excerpt: phrase }, phrase);
});
Deno.test('B1 — réservation exprimée sans le mot « lot », ou phrase non reconnue : destination à confirmer', async () => {
  for (const phrase of ['Pour les 800 kg, destination finale : Kaolack', 'Destination finale de la machine rouge : Kaolack', 'Destination finale : Kaolack ou Thiès', 'Destination finale : Kaolack (à confirmer)', 'Destination finale : Kaolack ?',
    'Destination finale des deux lots : Kaolack ?', 'Les deux lots ne sont pas à livrer à Kaolack.', 'Les deux lots partent de Paris et le rouge a pour destination finale : Kaolack', 'Livraison des deux lots de Kaolack à Dakar', 'Au lieu de livrer les deux lots à Kaolack']) await refused({ before: phrase, excerpt: phrase }, phrase);
});
Deno.test('B1 — extrait amputé de sa restriction : la phrase complète du client est relue', async () => {
  const excerpt = 'Destination finale : Kaolack';
  for (const mail of [{ before: `Lot 2 uniquement : ${excerpt}` }, { before: `Lot 2 uniquement :\n${excerpt}` }, { before: `Pour la machine rouge :\n\n${excerpt}` }, { before: `${excerpt}\nSauf pour la machine rouge.` },
    { after: `${excerpt}, pour le deuxième lot seulement.` }, { before: excerpt, after: 'Attention : Kaolack pour le deuxième lot seulement.' }, { before: excerpt, more: ['Précision : seul le lot 2 est concerné.'] }]) await refused({ ...mail, excerpt }, JSON.stringify(mail));
});
Deno.test('B1 — l\'absence de mention dans les lots ne prouve rien : phrase isolée après les lots, ou message introuvable', async () => {
  const excerpt = 'Destination finale : Kaolack';
  await refused({ after: excerpt, excerpt }, 'après le dernier lot'); // peut ne viser que le dernier lot
  await refused({ before: excerpt, excerpt, stored: null }, 'message absent');
  await refused({ before: excerpt, excerpt, stored: 'Message sans rapport.' }, 'extrait introuvable');
  await refused({ before: excerpt, fact: {} }, 'aucun extrait');
  await fixture(async s => { // une phrase de l'équipe n'est pas une déclaration du client
    await dossier(s, { before: `Les deux lots sont à livrer à Kaolack.`, excerpt: 'Les deux lots sont à livrer à Kaolack.' }); s.tables.emails[0].from_address = 'agent@sodatra.sn';
    assertEquals((await outcome(s)).sent, [UNKNOWN, UNKNOWN]);
  });
});
Deno.test('B1 — destinations contradictoires hors des lots, ou placées chacune au-dessus de son lot : aucune n\'est commune', async () => {
  const excerpt = 'Destination finale : Kaolack';
  await refused({ after: `Les deux lots sont à livrer.\n${excerpt}\nDestination finale : Thiès`, excerpt }, 'deux destinations citées');
  await refused({ before: 'Les deux lots sont à livrer à Kaolack.', excerpt: 'Les deux lots sont à livrer à Kaolack.', more: ['Lieu de livraison : Thiès'] }, 'contredite dans un autre message');
  const stored = `${excerpt}\nmachine rouge 500 kg\n\nmoteur 800 kg`; // la destination peut n'introduire que la machine
  await fixture(async s => {
    await dossier(s, { before: excerpt, excerpt, stored }); s.tables.quote_request_lines.forEach((l, i) => { l.segment_text = l.source_excerpt = ['machine rouge 500 kg', 'moteur 800 kg'][i]; });
    assertEquals((await outcome(s)).sent, [UNKNOWN, UNKNOWN]);
  });
});
Deno.test('B1 — nombre de lots cité différent du dossier : le caractère commun n\'est pas prouvé', async () => {
  const phrase = 'Destination finale des deux lots : Kaolack';
  await refused({ before: phrase, excerpt: phrase, lots: [{ kg: 500 }, { kg: 800 }, { kg: 900 }] }, 'deux lots sur trois');
  await common({ before: 'Destination finale des trois lots : Kaolack', excerpt: 'Destination finale des trois lots : Kaolack', lots: [{ kg: 500 }, { kg: 800 }, { kg: 900 }] }, 'trois sur trois');
});
Deno.test('B1 — destination commune explicitement démontrée : appliquée à tous les lots et facturée', async () => {
  for (const phrase of ['Destination finale des deux lots : Kaolack', 'Les deux lots sont à livrer à Kaolack, Sénégal.', 'Livraison à Kaolack pour tous les lots', 'Both lots to be delivered to Kaolack', 'Final destination for all lots: Kaolack', 'Lots 1 et 2 : destination finale : Kaolack', 'Lot 1 & lot 2 - lieu de livraison : Kaolack', 'Destination commune : Kaolack']) {
    for (const at of ['before', 'after'] as const) await common({ [at]: phrase, excerpt: phrase }, `${at} ${phrase}`);
  }
  const excerpt = 'Destination finale : Kaolack';
  await common({ after: `Les deux lots sont à livrer au même endroit.\n${excerpt}`, excerpt }, 'phrase voisine');
  await common({ before: `Bonjour,\n\n${excerpt}`, excerpt }, 'en-tête du message, avant l\'énumération des lots');
});
Deno.test('B1 — ordre des lots inversé : même résultat, réservé ou commun', async () => {
  for (const lots of [[{ kg: 500 }, { kg: 800 }], [{ kg: 800 }, { kg: 500 }]]) {
    await refused({ before: 'Lot 2 uniquement : Destination finale : Kaolack', excerpt: 'Lot 2 uniquement : Destination finale : Kaolack', lots }, 'réservée');
    await common({ before: 'Destination finale des deux lots : Kaolack', excerpt: 'Destination finale des deux lots : Kaolack', lots }, 'commune');
  }
});
Deno.test('B1 — destination propre à un lot : conservée, l\'autre lot n\'en hérite pas', async () => {
  const said = (kg: number, place: string) => ({ kg, place, says: `Lieu de livraison : ${place}` });
  const phrase = 'Lot 2 uniquement : Destination finale : Kaolack';
  for (const [lots, sent, amounts] of [
    [[said(500, 'Thiès'), said(800, 'Kaolack')], ['Thiès', 'Kaolack'], [200, 200]], [[said(500, 'Kaolack'), said(800, 'Thiès')], ['Kaolack', 'Thiès'], [200, 200]],
    [[{ kg: 500 }, said(800, 'Kaolack')], [UNKNOWN, 'Kaolack'], [null, 200]], [[said(500, 'Kaolack'), { kg: 800 }], ['Kaolack', UNKNOWN], [200, null]],
  ] as const) await fixture(async s => {
    await dossier(s, { before: phrase, excerpt: phrase, lots: [...lots] }); const o = await outcome(s);
    assertEquals([o.sent, o.amounts], [[...sent], [...amounts]]); assertEquals(o.ht[1] - o.ht[0], (o.amounts[1] ?? 0) - (o.amounts[0] ?? 0) + (o.lots[1].lines.find((l: Row) => l.category === 'AIR_HANDLING').amount - o.lots[0].lines.find((l: Row) => l.category === 'AIR_HANDLING').amount));
  });
});
Deno.test('B1 — segment d\'un lot citant la destination réservée à un autre lot : jamais retenue pour lui', async () => fixture(async s => {
  const says = 'Lot 2 uniquement : Destination finale : Kaolack';
  await dossier(s, { lots: [{ kg: 500, says, place: 'Kaolack' }, { kg: 800, says: 'Lieu de livraison : Kaolack', place: 'Kaolack' }] });
  const o = await outcome(s); assertEquals([o.sent, o.amounts], [[UNKNOWN, 'Kaolack'], [null, 200]]);
  const both = 'Lots 1 et 2 : Destination finale : Kaolack'; // phrase recopiée dans chaque lot et les visant tous deux : valable pour chacun
  await dossier(s, { lots: [{ kg: 500, says: both, place: 'Kaolack' }, { kg: 800, says: both, place: 'Kaolack' }] });
  assertEquals((await outcome(s)).sent, ['Kaolack', 'Kaolack']);
}));
Deno.test('B1 — lot dont le texte annonce un autre lieu non retenu : la destination commune ne le remplace pas', async () => fixture(async s => {
  const phrase = 'Destination finale des deux lots : Kaolack';
  await dossier(s, { before: phrase, excerpt: phrase, lots: [{ kg: 500, says: 'Lieu de livraison : Thiès' }, { kg: 800 }] });
  assertEquals((await outcome(s)).sent, [UNKNOWN, 'Kaolack']);
}));
Deno.test('B1 — décision humaine : saisie appliquée à tous les lots ; extrait réservé seulement validé, jamais étendu', async () => {
  const phrase = 'Lot 2 uniquement : Destination finale : Kaolack';
  for (const source_type of ['operator', 'manual_input', 'operator_correction']) await common({ before: phrase, excerpt: phrase, fact: { source_type } }, source_type);
  await common({ before: 'Destination finale : Kaolack', excerpt: 'Destination finale : Kaolack', stored: null, fact: { is_validated: true } }, 'fait validé sans restriction');
  await refused({ before: phrase, excerpt: phrase, fact: { is_validated: true } }, 'validé mais réservé au lot 2');
  await fixture(async s => { // le lot 1 a sa propre destination : l'extrait validé du lot 2 ne la contredit pas
    await dossier(s, { before: phrase, excerpt: phrase, fact: { is_validated: true }, lots: [{ kg: 500, says: 'Lieu de livraison : Thiès', place: 'Thiès' }, { kg: 800 }] });
    assertEquals((await outcome(s)).sent, ['Thiès', UNKNOWN]);
  });
});
Deno.test('B1 — destination lue dans une pièce jointe du client : même exigence, texte complet relu', async () => {
  const excerpt = 'Destination finale : Kaolack';
  for (const [text, email_id, sent] of [['Les deux lots sont à livrer au même endroit.\n' + excerpt, 'mail-1', 'Kaolack'], ['Lot 2 uniquement :\n' + excerpt, 'mail-1', UNKNOWN],
    ['Les deux lots sont à livrer au même endroit.\n' + excerpt, 'autre-dossier', UNKNOWN]]) await fixture(async s => {
    await dossier(s, { excerpt, fact: { source_attachment_id: 'pj-1' } }); s.tables.email_attachments = [{ id: 'pj-1', email_id, extracted_text: text }];
    assertEquals((await outcome(s)).sent, [sent, sent], text);
  });
  await fixture(async s => { // lecture refusée : aucun chiffrage enregistré comme réussi
    await dossier(s, { excerpt, fact: { source_attachment_id: 'pj-1' } }); s.tables.email_attachments = []; s.failTable = 'email_attachments';
    assertEquals((await s.invoke('run-pricing', { case_id: 'fixture-case', allow_provisional: false })).status, 500); assert(s.tables.pricing_runs.every(r => r.status !== 'success'));
  });
});
Deno.test('B1 — réserve lisible : elle nomme la destination et indique comment la rendre commune', async () => fixture(async s => {
  const phrase = 'Lot 2 uniquement : Destination finale : Kaolack'; await dossier(s, { before: phrase, excerpt: phrase });
  const note = String((await outcome(s)).trucking[0].source.note); assertStringIncludes(note, 'Kaolack'); assertStringIncludes(note, 'tous les lots');
  const created = await s.invoke('generate-quotation-version', { case_id: 'fixture-case', pricing_run_id: s.tables.pricing_runs.at(-1)!.id }); assertEquals(created.status, 200, JSON.stringify(created.body));
  const pdf = await pdfText(await generateDraftPdf(s.tables.quotation_versions.at(-1)!.snapshot, 'fixture-case')); // consigne interne, absente du document client
  assertStringIncludes(pdf, 'confirmer'); assert(!/saisir|sans preuve|Kaolack/i.test(pdf), pdf);
}));

// V3 — une destination citée dans le texte d'un lot n'est la sienne que si rien, autour d'elle, ne la réserve à un autre lot.
const own = (says: string, label?: string) => ({ kg: 500, says, place: 'Kaolack', ...(label ? { label } : {}) });
const SECOND = { kg: 800, says: 'Lieu de livraison : Kaolack', place: 'Kaolack' };
/** Lot 1 : texte donné ; lot 2 : Kaolack démontré. Destinations, transport, et total comparé au même dossier où tout est démontré. */
async function firstLot(says: string, retained: boolean, extra: Partial<Mail> = {}, label?: string) {
  let full = 0; await fixture(async s => { await dossier(s, { lots: [own('Destination finale : Kaolack'), SECOND] }); full = (await outcome(s)).saved.total_ht; });
  await fixture(async s => {
    await dossier(s, { lots: [own(says, label), SECOND], ...extra }); const o = await outcome(s);
    assertEquals([o.sent, o.amounts, o.reserved], retained ? [['Kaolack', 'Kaolack'], [200, 200], [false, false]] : [[UNKNOWN, 'Kaolack'], [null, 200], [true, false]], says);
    assertEquals(o.saved.total_ht, full - (retained ? 0 : 200), says);
  });
}
for (const after of ['Pour le lot 2 uniquement.', 'Uniquement pour le deuxième lot.']) {
  Deno.test(`B1 V3 — reproduction d'Astra : « ${after} » à la ligne suivante, transport du premier lot à confirmer`, () => firstLot(`Destination finale : Kaolack\n${after}`, false));
}
Deno.test('B1 V3 — restriction après la destination, sous d\'autres formes : jamais retenue pour ce lot', async () => {
  for (const after of ['(lot 2)', 'Lot 2 seulement', 'Pour le lot 2.', 'Concerne le second lot.', 'Pour l\'autre lot uniquement', 'Only for the second lot.', 'For lot 2 only', 'Pour le deuxième uniquement.', 'Pour la machine rouge uniquement.',
    'Sauf lot 1.', 'Ne concerne pas le lot 1.', 'Excepté le premier lot', 'Livraison par camion.\nCette adresse vaut uniquement pour le lot 2.', '\nPour le lot 2 uniquement.', 'Lot B uniquement']) await firstLot(`Destination finale : Kaolack\n${after}`, false);
});
Deno.test('B1 V3 — restriction sur la même ligne ou juste avant : jamais retenue pour ce lot', async () => {
  for (const says of ['Destination finale : Kaolack, sauf lot 1', 'Destination finale : Kaolack, pour le lot 2', 'Destination finale : Kaolack, machine rouge seulement', 'Pour le lot 2 uniquement :\nDestination finale : Kaolack',
    'Uniquement pour la machine rouge :\nDestination finale : Kaolack', 'Sauf pour le lot 1 :\nDestination finale : Kaolack']) await firstLot(says, false);
});
Deno.test('B1 V3 — libellé sans numéro de lot, comme en crée l\'analyse : même protection', async () => {
  await firstLot('Destination finale : Kaolack\nPour le lot 2 uniquement.', false, {}, 'Quote 1 - SYNTHETIC');
  await firstLot('Destination finale : Kaolack', true, {}, 'Quote 1 - SYNTHETIC');
});
Deno.test('B1 V3 — restriction laissée hors du texte retenu pour le lot : le message complet du client est relu', async () => {
  for (const after of ['Pour le lot 2 uniquement.', 'Uniquement pour le deuxième lot.']) for (const cut of [true, false]) await fixture(async s => {
    await dossier(s, { lots: [own(`Destination finale : Kaolack\n${after}`), SECOND] });
    if (cut) { const l = s.tables.quote_request_lines[0]; l.segment_text = l.source_excerpt = String(l.segment_text).replace(`\n${after}`, ''); }
    assertEquals((await outcome(s)).sent, [UNKNOWN, 'Kaolack'], `${after} ${cut}`);
  });
});
Deno.test('B1 V3 — destination démontrée et texte ordinaire autour : le lot garde sa destination et son transport', async () => {
  for (const says of ['Destination finale : Kaolack\nPour le lot 1 uniquement.', 'Destination finale : Kaolack\nNe pas gerber.', 'Destination finale : Kaolack\nAutres informations : colis fragile', 'Destination finale : Kaolack\nLivraison uniquement en semaine',
    'Destination finale : Kaolack\nSauf lot 2.', 'Destination finale : Kaolack, pour les deux lots', 'Pour le lot 1 uniquement :\nDestination finale : Kaolack', 'Merci de livrer le lot à la date prévue\nDestination finale : Kaolack']) await firstLot(says, true);
});
Deno.test('B1 V3 — ordre inversé et second lot réservé : seul le lot visé est chiffré', async () => {
  for (const [lots, sent] of [[[{ kg: 500, says: 'Destination finale : Kaolack\nPour le lot 1 uniquement.', place: 'Kaolack' }, { kg: 800, says: 'Destination finale : Kaolack\nPour le lot 1 uniquement.', place: 'Kaolack' }], ['Kaolack', UNKNOWN]],
    [[{ kg: 500, says: 'Destination finale : Kaolack\nPour le lot 2 uniquement.', place: 'Kaolack' }, { kg: 800, says: 'Destination finale : Kaolack\nPour le lot 2 uniquement.', place: 'Kaolack' }], [UNKNOWN, 'Kaolack']]] as const) await fixture(async s => {
    await dossier(s, { lots: [...lots] }); assertEquals((await outcome(s)).sent, [...sent]);
  });
});
Deno.test('B1 V3 — destination du dossier : elle ne rétablit pas un lot dont elle est exclue ; une saisie de l\'opérateur le peut', async () => {
  const says = 'Destination finale : Kaolack\nPour le lot 2 uniquement.', excerpt = 'Destination finale : Kaolack';
  await firstLot(says, false, { excerpt }); await firstLot(says, false, { excerpt, before: excerpt });
  await fixture(async s => { await dossier(s, { lots: [own(says), SECOND], excerpt, fact: { source_type: 'operator' } }); assertEquals((await outcome(s)).sent, ['Kaolack', 'Kaolack']); });
});
Deno.test('B1 V3 — portée lue phrase par phrase : formulations réservées ailleurs, ou laissées au lot', () => {
  const D = 'Destination finale : Kaolack', L2 = 'Lot 2 : 800 kg SYNTHETIC GOODS\nDestination finale : Mbour';
  const go = (want: boolean, says: string, o: { segment?: string; rest?: string; label?: string; position?: number; count?: number; others?: string[] } = {}) => {
    const segment = o.segment ?? `Lot 1 : 500 kg SYNTHETIC GOODS\n${says}`;
    assertEquals(reservedToAnotherLot({ place: 'KAOLACK', segment, label: o.label ?? 'Lot 1', position: o.position ?? 1, count: o.count ?? 2, otherLots: [L2], others: o.others ?? [],
      sources: [{ id: 'mail-1', text: [segment, o.rest].filter(Boolean).join('\n') }] }), want, `${says} | ${o.rest ?? ''}`);
  };
  for (const a of ['Pour le lot n° 2 uniquement', 'Valable pour le lot 2', '(uniquement lot 2)', '(pour le 2ème lot)', '=> lot 2 uniquement', '- lot 2 only', 'Lot 2\nuniquement', 'Cette adresse concerne le lot 2.', 'Cette destination est celle du lot 2', 'à livrer pour le deuxième lot', 'Réservé au lot 2', 'Le premier lot est exclu', 'Hors lot 1', 'Pas pour le lot 1', 'Not for lot 1', 'Applies to lot 2 only', 'Delivery address for the second lot', 'Seulement pour la partie machine', 'Pour les 800 kg uniquement', 'idem lot 2', 'Pour le dernier lot.', 'Pour l\'expédition 2 uniquement', 'Pour le lot deux uniquement', 'Pour lot2 uniquement', 'Lot II uniquement', '2e lot seulement', 'Pour le second', 'Uniquement le second.', 'Le lot 2 uniquement est concerné.', 'LOT 2 UNIQUEMENT', 'C\'est pour le lot 2']) go(true, `${D}\n${a}`);
  for (const s of [`Lot 2 uniquement : ${D}`, `${D} – lot 2 uniquement`, `${D} ; uniquement pour le lot 2`, `Lot 1 à Mbour, lot 2 à Kaolack`, `${D}, seul le lot 2 est concerné`, `${D}, le lot 1 reste à Dakar`, `Le lot 2 ira à Kaolack`]) go(true, s);
  for (const a of ['', 'Pour le lot 1 uniquement', 'Hors lot 2', 'Pas pour le lot 2', 'Livraison du lundi au vendredi uniquement', 'Uniquement par camion', 'Merci de votre retour', 'Marchandise non dangereuse', 'Ne pas gerber le lot 1', 'Incoterm DAP', 'Pour ce lot uniquement', 'Contact : 77 000 00 00', 'Sauf dimanche', 'Merci pour votre offre']) go(false, `${D}\n${a}`);
  for (const s of [`${D} uniquement`, `Livraison uniquement à Kaolack`, `Lot 1 à Kaolack, lot 2 à Mbour`, `${D}, Sénégal`, `${D}, lots 1 et 2`, `Livraison du lot 1 à Kaolack`]) go(false, s);
  for (const x of [L2, 'Lot 2 : 800 kg, pour la machine rouge uniquement',`${L2}\nPour le lot 2 uniquement.`,'Cordialement\nThis email is intended only for the addressee.', 'Merci de coter les deux lots.', 'Lot 2 - 800 kg uniquement']) go(false, D, { rest: x });
  go(true, D, { rest: 'Pour le lot 2 uniquement.\n'+L2 }); go(false, D, { rest: 'Livraison à Mbour pour le deuxième lot seulement.', others: ['MBOUR'] }); 
  for (const [want, after] of [[false, 'Lot B : 800 kg'], [false, 'Lot A uniquement'], [true, 'Lot B uniquement']] as Array<[boolean, string]>) go(want, after, { segment: `Lot A : 500 kg\n${D}\n${after}`, label: 'Lot A' });
  go(false, D+'\nPour le lot 3 uniquement', { segment: `500 kg SYNTHETIC GOODS xx xxxxx\n${D}\nPour le lot 3 uniquement`, label: 'Quote', position: 3, count: 3 });
});
