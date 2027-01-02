// Version SANS décision commerciale : aucun montant de fret export, où qu'il soit écrit et quelle que soit la forme du brouillon.
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { bench, type Bench, Case, closeAll, database, lit, OWNER, type Row, sale, type Sql, type SqlError, uuid } from './banc.ts';

await database('montants', 2);
const test = (name: string, run: (b: Bench) => Promise<void>) => Deno.test(name, async () => { const b = await bench('montants'); try { await run(b); } finally { await closeAll(); } });
const outcome = (run: () => Promise<unknown>) => run().then(() => 'ACCEPTÉE', (e: SqlError) => `${e.code} ${e.message}`);
const FREIGHT = 350000;
/** Chaque forme part d'une version exacte, où le fret est en réserve. `l` : lignes présentées ; `r` : lignes brutes. */
const FORMS: Record<string, (s: Row) => void> = {
  'lignes brutes absentes': s => { s.lines[1].amount = FREIGHT; delete s.raw_lines; },
  'lignes brutes nulles': s => { s.lines[1].amount = FREIGHT; s.raw_lines = null; },
  'lignes brutes vides': s => { s.lines[1].amount = FREIGHT; s.raw_lines = []; },
  'lignes brutes illisibles': s => { s.lines[1].amount = FREIGHT; s.raw_lines = { 0: 'x' }; },
  'lignes brutes sans le fret': s => { s.lines[1].amount = FREIGHT; s.raw_lines = [s.raw_lines[0]]; },
  'fret rebaptisé dans les lignes brutes': s => { s.lines[1].amount = FREIGHT; s.raw_lines[1] = { ...s.raw_lines[0], label: 'Divers' }; },
  'ordre inversé': s => { s.lines = [{ ...s.lines[1], amount: FREIGHT }, s.lines[0]]; },
  'ligne de fret ajoutée à la fin': s => { s.lines.push({ ...s.lines[1], amount: FREIGHT }); },
  'montant écrit en texte': s => { s.lines[1].amount = String(FREIGHT); },
  'montant brut écrit en texte': s => { s.raw_lines[1] = { ...s.raw_lines[1], amount: String(FREIGHT) }; },
  'montant négatif': s => { s.lines[1].amount = -FREIGHT; },
  'prix unitaire seul': s => { s.lines[1].unit_price = FREIGHT; },
  'fret caché dans une autre ligne': s => { s.lines[0].amount = 8000 + FREIGHT; },
  'fret compris dans le total hors taxes': s => { s.totals.total_ht = 8000 + FREIGHT; },
  'fret compris dans le total toutes taxes': s => { s.totals.total_ttc = 8000 + FREIGHT; },
  'fret compris dans le total à payer': s => { s.totals.total_payable = 8000 + FREIGHT; },
  'fret chiffré dans un lot': s => { s.is_multi_lot = true; s.lots = [{ lot_index: 1, label: 'Lot 1', lines: [{ ...s.raw_lines[1], amount: FREIGHT }], totals: { ht: 8000, ttc: 8000 } }]; },
  'fret compris dans le total d\'un lot': s => { s.is_multi_lot = true; s.lots = [{ lot_index: 1, label: 'Lot 1', lines: [], totals: { ht: 8000 + FREIGHT, ttc: 8000 + FREIGHT } }]; },
  'lignes présentées absentes': s => { delete s.lines; s.totals.total_ht = 8000 + FREIGHT; },
};
const insert = (c: Case, snapshot: Row, kind = 'canonical') => `insert into public.quotation_versions(id, case_id, pricing_run_id, version_number, status, source_kind, is_selected, snapshot, created_by) values ('${uuid()}', '${c.id}', '${c.run}', (select coalesce(max(version_number), 0) + 1 from public.quotation_versions where case_id = '${c.id}'), 'draft', '${kind}', false, ${lit(snapshot)}, '${OWNER}') returning id`;
const exact = async (c: Case) => (await c.sourceArgs()).p_snapshot as Row;
/** Calcul de deux lots, écrit comme run-pricing : le fret du second est aussi en réserve. */
const twoLots = async (b: Bench) => {
  const c = await Case.create(b.admin, b.server, { until: 'offre' }), p = await c.pricing(), lots = [1, 2].map(n => ({ lot_index: n, label: `Lot ${n}`, lines: p.lines.map((l: Row) => ({ ...l, lot_index: n })), totals: { ht: 8000, ttc: 8000, currency: 'XOF' } }));
  c.run = await c.insertRun(b.server, { basis: p.basis, lines: lots.flatMap(l => l.lines), outputs: { multi_lot: true, lots } });
  const snapshot: Row = structuredClone(await exact(c)); snapshot.totals = { total_ht: 8000, total_ttc: 8000, currency: 'XOF' }; snapshot.is_multi_lot = true; snapshot.lots = structuredClone(lots);
  for (const l of snapshot.lots) l.lines = l.lines.map((x: Row) => ({ category: x.category, label: x.label, quantity: 1, unit_price: x.amount ?? 0, amount: x.amount ?? 0, currency: 'XOF' })); return { c, snapshot };
};

for (const [who, connect] of [['propriétaire', (b: Bench) => b.connect('authenticated', OWNER)], ['serveur', (b: Bench) => b.connect()]] as Array<[string, (b: Bench) => Promise<Sql>]>) test(`Fret chiffré sans décision, ajout direct, ${who} : refusé sous toutes les formes ; témoin en réserve accepté`, async b => {
  const c = await Case.create(b.admin, b.server, { until: 'calcul' }), on = await connect(b), seen: Row = {};
  for (const [form, change] of Object.entries(FORMS)) { const s = structuredClone(await exact(c)); change(s); seen[form] = await outcome(() => on.rows(insert(c, s))); }
  console.log(`preuve montants, ${who} :`, JSON.stringify(seen)); assertEquals(Object.entries(seen).filter(([, r]) => r === 'ACCEPTÉE').map(([f]) => f), []); assertEquals((await c.versions()).length, 0);
  assertEquals(await outcome(() => on.rows(insert(c, { meta: { pricing_run_id: c.run } }))) === 'ACCEPTÉE', false, 'brouillon sans aucune ligne'); assertEquals(await outcome(async () => on.rows(insert(c, await exact(c)))), 'ACCEPTÉE', 'témoin');
});
test('Fret chiffré sans décision, par la fonction de création : refusé sous toutes les formes ; témoin en réserve accepté', async b => {
  const c = await Case.create(b.admin, b.server, { until: 'calcul' }), seen: Row = {};
  for (const [form, change] of Object.entries(FORMS)) seen[form] = await outcome(async () => b.server.rpc('create_canonical_quotation_version', await c.sourceArgs(c.run, change)));
  const args = await c.sourceArgs(); seen['lignes enregistrées différentes du brouillon'] = await outcome(() => b.server.rpc('create_canonical_quotation_version', { ...args, p_lines: args.p_lines.map((l: Row, i: number) => i === 1 ? { ...l, amount: FREIGHT } : l) }));
  console.log('preuve montants, fonction :', JSON.stringify(seen)); assertEquals(Object.entries(seen).filter(([, r]) => r === 'ACCEPTÉE').map(([f]) => f), []); assertEquals((await c.versions()).length, 0);
  await c.createSource(); assertEquals((await c.versions()).map(v => [v.is_selected, v.total]), [[true, '8000']]);
});
test('Version de fret export déjà créée : son contenu, son calcul et sa nature ne changent plus', async b => {
  const c = await Case.create(b.admin, b.server), seen: Row = {}, priced = structuredClone(await exact(c)); priced.lines[1].amount = FREIGHT; priced.raw_lines = [];
  const other = await Case.create(b.admin, b.server);
  for (const [who, on] of [['propriétaire', await b.connect('authenticated', OWNER)], ['serveur', b.server]] as Array<[string, Sql]>) for (const [what, set] of Object.entries({ contenu: `snapshot = ${lit(priced)}`, calcul: `pricing_run_id = '${other.run}'`, nature: "source_kind = 'scenario'" }))
    seen[`${who} : ${what}`] = await outcome(async () => { const n = await on.rows(`update public.quotation_versions set ${set} where id = '${c.source}' returning id`); if (!n.length) throw Object.assign(new Error('zéro ligne'), { code: 'RLS' }); });
  console.log('preuve contenu :', JSON.stringify(seen)); assertEquals(Object.entries(seen).filter(([, r]) => r === 'ACCEPTÉE').map(([f]) => f), []);
});
test('Deux lots : fret chiffré dans un lot, dans son total ou par un lot ajouté, refusé ; témoin en réserve accepté', async b => {
  const { c, snapshot } = await twoLots(b), seen: Row = {};
  for (const [form, change] of Object.entries({ 'ligne du second lot': s => { s.lots[1].lines[1].amount = FREIGHT; }, 'prix unitaire du second lot': s => { s.lots[1].lines[1].unit_price = FREIGHT; }, 'total du second lot': s => { s.lots[1].totals.ht = 8000 + FREIGHT; }, 'total à payer du second lot': s => { s.lots[1].totals.total_payable = 8000 + FREIGHT; },
    'lot ajouté': s => { s.lots.push({ ...s.lots[1], lot_index: 3 }); }, 'ligne ajoutée à un lot': s => { s.lots[0].lines.push({ ...s.lots[0].lines[1], amount: FREIGHT }); }, 'lots illisibles': s => { s.lots = { 0: s.lots[0] }; } } as Record<string, (s: Row) => void>)) { const s = structuredClone(snapshot); change(s); seen[form] = await outcome(() => b.server.rows(insert(c, s))); }
  console.log('preuve lots :', JSON.stringify(seen)); assertEquals(Object.entries(seen).filter(([, r]) => !r.startsWith('PT409 EXPORT_FREIGHT_PRICE_WITHOUT_DECISION')), []); assertEquals(await outcome(() => b.server.rows(insert(c, snapshot))), 'ACCEPTÉE', 'témoin');
});
test('Lignes enregistrées à part : ajout ou modification d\'un montant de fret refusés, même par le propriétaire', async b => {
  const c = await Case.create(b.admin, b.server), owner = await b.connect('authenticated', OWNER), add = (order: number, amount: number, unit = amount) => `insert into public.quotation_version_lines(quotation_version_id, line_order, service_code, unit_price, amount) values ('${c.source}', ${order}, 'SEA_FREIGHT', ${unit}, ${amount})`;
  for (const on of [owner, b.server]) for (const sql of [add(1, FREIGHT), add(1, 0, FREIGHT), add(9, FREIGHT), add(-1, FREIGHT)]) assertEquals(await outcome(() => on.rows(sql)), 'PT409 EXPORT_FREIGHT_PRICE_WITHOUT_DECISION: STORED_LINE');
  assertEquals(await outcome(() => b.server.rows(`update public.quotation_version_lines set amount = ${FREIGHT} where quotation_version_id = '${c.source}' and line_order = 1`)), 'PT409 EXPORT_FREIGHT_PRICE_WITHOUT_DECISION: STORED_LINE');
  assertEquals(await b.admin.table(`select line_order, coalesce(amount, 0) as amount from public.quotation_version_lines where quotation_version_id = '${c.source}' order by 1`), [{ line_order: 0, amount: 8000 }, { line_order: 1, amount: 0 }]);
});
test('Témoins : un dossier sans fret export et une décision acceptée ne changent pas de règle', async b => {
  const plain = await Case.create(b.admin, b.server, { freight: false }), s = structuredClone(await exact(plain)); s.lines[0].amount = 9000; s.totals.total_ht = 9000; assertEquals(await outcome(() => b.server.rows(insert(plain, s))), 'ACCEPTÉE');
  assertEquals(await outcome(() => b.server.rows(`update public.quotation_versions set snapshot = snapshot || '{"note":1}' where id = '${plain.source}'`)), 'ACCEPTÉE');
  const c = await Case.create(b.admin, b.server), d = await c.decide([sale(FREIGHT)]), v = await c.version(d); assertEquals([v.outcome, (await c.versions()).at(-1)!.total], ['accepted', String(8000 + FREIGHT)]);
});
/** Rattachement : chaque essai part sur un dossier qui n'a AUCUNE version, ou avec un numéro libre. Un doublon de numéro ne prouverait rien. */
test('Rattachement au dossier : une version, son calcul et ses lignes ne passent pas à un autre dossier', async b => {
  const seen: Row = {}, plain = { freight: false, until: 'calcul' as const }, move = async (name: string, on: Sql, sql: string) => { seen[name] = await outcome(async () => { if (!(await on.rows(`${sql} returning id`)).length) throw Object.assign(new Error('zéro ligne'), { code: 'RLS' }); }); };
  const owner = await b.connect('authenticated', OWNER), version = (id: string, to: string, extra = '') => `update public.quotation_versions set case_id = '${to}'${extra} where id = '${id}'`;
  for (const [who, on] of [['propriétaire', owner], ['serveur', b.server]] as Array<[string, Sql]>) {
    const c = await Case.create(b.admin, b.server), empty = await Case.create(b.admin, b.server, { until: 'calcul' }), other = await Case.create(b.admin, b.server, plain), busy = await Case.create(b.admin, b.server), simple = await Case.create(b.admin, b.server, { freight: false });
    await move(`${who} : vers un dossier de fret sans version`, on, version(c.source, empty.id)); await move(`${who} : vers un dossier sans fret`, on, version(c.source, other.id)); await move(`${who} : avec un numéro libre`, on, version(c.source, busy.id, ', version_number = 99, is_selected = false'));
    await move(`${who} : désélectionnée`, on, version(c.source, empty.id, ', is_selected = false')); await move(`${who} : version sans fret vers un dossier de fret`, on, version(simple.source, empty.id));
    for (const [id, home] of [[c.source, c.id], [simple.source, simple.id]]) if ((await b.admin.json<string>(`select case_id from public.quotation_versions where id = '${id}'`)) !== home) seen[`${who} : rattachement final`] = 'ACCEPTÉE';
  }
  const c = await Case.create(b.admin, b.server), empty = await Case.create(b.admin, b.server, { until: 'calcul' }), simple = await Case.create(b.admin, b.server, { freight: false });
  await move('serveur : calcul réussi', b.server, `update public.pricing_runs set case_id = '${empty.id}', run_number = 99 where id = '${c.run}'`); await move('serveur : ligne de fret vers une autre version', b.server, `update public.quotation_version_lines set quotation_version_id = '${simple.source}', line_order = 9 where quotation_version_id = '${c.source}' and line_order = 1`);
  await move('serveur : ligne d\'une autre version vers celle de fret', b.server, `update public.quotation_version_lines set quotation_version_id = '${c.source}' where quotation_version_id = '${simple.source}' and line_order = 0`);
  const d = await Case.create(b.admin, b.server), v = await d.version(await d.decide([sale(FREIGHT)])); await move('serveur : version issue d\'une décision', b.server, version(v.version_id, empty.id));
  console.log('preuve rattachement :', JSON.stringify(seen)); assertEquals(Object.entries(seen).filter(([, r]) => !/^PT409 EXPORT_FREIGHT_(VERSION|RUN|LINE)_CASE_IMMUTABLE$|Immutable commercial version$/.test(r)), []);
  // Témoins : numéros libres et droits suffisants. Une écriture annexe au même dossier reste permise.
  assertEquals(await outcome(() => owner.rows(`update public.quotation_versions set case_id = case_id, is_selected = false where id = '${c.source}'`)), 'ACCEPTÉE'); assertEquals(await outcome(() => b.server.rows(`update public.pricing_runs set case_id = case_id, duration_ms = 7 where id = '${c.run}'`)), 'ACCEPTÉE');
});
