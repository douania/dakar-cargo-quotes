// C4 à C12, H1 à H5, I1, I4, I5 : deux ou trois connexions réelles. Chaque attente est constatée dans pg_blocking_pids avant l'étape suivante.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { bench, type Bench, Case, closeAll, database, insurance, locks, OWNER, refused, type Row, sale, scenario, scenarioOutput, scenarioRun, SqlError, start, uuid } from './banc.ts';

await database('avant', 0); await database('conc', 2);
const test = (name: string, run: (b: Bench) => Promise<void>, db = 'conc') => Deno.test(name, async () => { const b = await bench(db); try { await run(b); } finally { await closeAll(); } });
const ready = async (b: Bench) => { const c = await Case.create(b.admin, b.server); return { c, a: await c.decide([sale(350000)]) }; };

test('C4, H2 — ajout d\'une offre pendant une version : attend le dossier sans tenir le compteur', async b => {
  const { c, a } = await ready(b), creator = await b.connect(), writer = await b.connect('postgres');
  const order = await b.admin.table("select tgname, (tgtype & 1) = 1 as par_ligne, tgisinternal from pg_trigger where tgrelid = 'public.external_quote_requests'::regclass and (tgtype & 4) = 4 and (tgtype & 2) = 0 order by tgname"); console.log('preuve H2, déclencheurs après ajout :', JSON.stringify(order));
  await creator.rows('begin'); await creator.rows(`select 1 from public.quote_cases where id = '${c.id}' for update`);
  const w = await start(b.watch, writer, () => c.addOffer(writer, 280000, uuid(), uuid(), false)); assertEquals(w.blockedBy, [creator.pid]); const held = await locks(b.watch, writer.pid);
  assert(!held.some(l => l.objet === 'freight_offer_revisions'), `compteur tenu : ${JSON.stringify(held)}`); assertEquals((await c.version(a, creator)).outcome, 'accepted', 'la version passe sans interblocage'); await creator.rows('commit'); assertEquals((await w.done).error, undefined);
});
test('C5 — B enregistrée pendant A : bâtie sur A si A est validée, jamais sinon', async b => {
  for (const end of ['commit', 'rollback']) {
    const c = await Case.create(b.admin, b.server), one = await b.connect(), two = await b.connect(), A = await c.prepare([sale(350000)]), B = await c.prepare([insurance()]); // lus avant A : la lecture attend aussi le dossier
    await one.rows('begin'); await c.store(A, one); const s = await start(b.watch, two, () => c.store(B, two)); assertEquals(s.blockedBy, [one.pid]); await one.rows(end);
    const { ok } = await s.done;
    if (end === 'commit') { assertEquals([ok?.outcome, ok?.reason_code], ['refused', 'HEAD_CHANGED'], 'B ne savait rien de A : rien n\'est repris en silence'); const again = await c.decide([insurance()]); assertEquals(again.args.p_based_on, A.args.p_id); assertEquals((await c.version(again)).snapshot.totals.total_ht, 408000); }
    else { assertEquals(ok?.outcome, 'accepted'); assertEquals((await c.revisions()).map(r => r.parent_id), [null]); assertEquals((await c.version(B)).snapshot.totals.total_ht, 58000, 'le prix annulé n\'apparaît nulle part'); }
  }
});
test('C6, H3 — deux écritures croisées sur deux dossiers : aucun interblocage', async b => {
  const x = await Case.create(b.admin, b.server, { until: 'offre' }), y = await Case.create(b.admin, b.server, { until: 'offre' }), one = await b.connect('postgres'), two = await b.connect('postgres');
  for (let i = 0; i < 25; i++) await Promise.all([[one, x, y], [two, y, x]].map(([s, p, q], k) => (s as typeof one).rows(`insert into public.external_quote_requests(case_id, partner_name, purpose, status) select c, 'Fictif', 'freight_rate', 'sent' from unnest(array['${(p as Case).id}', '${(q as Case).id}']::uuid[]) with ordinality t(c, o) order by o ${k ? 'desc' : 'asc'}`)));
  for (const c of [x, y]) assertEquals((await c.basis()).offer_revision, 52, 'deux écritures de préparation, puis une par requête');
});
test('C7, H1 — témoin : une transaction volontaire à deux requêtes croisées peut s\'interbloquer ; l\'application n\'en fait pas', async b => {
  const x = await Case.create(b.admin, b.server, { until: 'offre' }), y = await Case.create(b.admin, b.server, { until: 'offre' }), one = await b.connect('postgres'), two = await b.connect('postgres');
  await one.rows('begin'); await two.rows('begin'); await x.select(one, false); await y.select(two, false); const w = await start(b.watch, one, () => y.select(one, false)); assertEquals(w.blockedBy, [two.pid]);
  const second = await x.select(two, false).then(() => null, (e: SqlError) => e), first = (await w.done).error; await one.rows('rollback'); await two.rows('rollback'); assertEquals([second?.code, first?.code].filter(Boolean), ['40P01']);
});
test('C8, H5 — calcul terminé pendant une création : attente, puis conflit sans rien inscrire', async b => {
  const { c, a } = await ready(b), pricer = await b.connect(), creator = await b.connect(), p = await c.pricing(), running = await c.insertRun(b.server, { basis: p.basis, lines: null }, 'running');
  await pricer.rows('begin'); await pricer.rows(`update public.pricing_runs set status = 'success', tariff_lines = $j$${JSON.stringify(p.lines)}$j$ where id = '${running}'`);
  const v = await start(b.watch, creator, () => c.version(a, creator)); console.log('preuve H5, attente de la version :', JSON.stringify(v.blockedBy)); await pricer.rows('commit'); const end = await v.done;
  if (v.blockedBy.length) assertEquals(end.error?.code, 'PT409'); else assertEquals(end.ok?.outcome, 'accepted', 'la version précède la fin du calcul dans l\'ordre de validation');
  assert(end.error?.code !== '40P01'); assertEquals((await c.outcomes()).filter(o => o.outcome === 'refused'), []); await refused(() => c.prepare([sale(360000)]), 'PT409', /changed/);
});
test('C8 — ordre inverse : la fin du calcul attend la version, puis aboutit', async b => {
  const { c, a } = await ready(b), pricer = await b.connect(), creator = await b.connect(), p = await c.pricing(), running = await c.insertRun(b.server, { basis: p.basis, lines: null }, 'running');
  await creator.rows('begin'); assertEquals((await c.version(a, creator)).outcome, 'accepted'); const w = await start(b.watch, pricer, () => pricer.rows(`update public.pricing_runs set status = 'success', tariff_lines = $j$${JSON.stringify(p.lines)}$j$ where id = '${running}'`)); await creator.rows('commit'); assertEquals((await w.done).error, undefined);
});
test('C8 — offre modifiée pendant la fin du calcul : calcul refusé, jamais réussi', async b => {
  const c = await Case.create(b.admin, b.server, { until: 'offre' }), writer = await b.connect('postgres'), pricer = await b.connect(), p = await c.pricing(); await writer.rows('begin'); await c.select(writer, false);
  const w = await start(b.watch, pricer, () => c.insertRun(pricer, p)); assertEquals(w.blockedBy, [writer.pid]); await writer.rows('commit'); const { error } = await w.done; assertEquals([error?.code, error?.message.includes('EXPORT_FREIGHT_BASIS_CHANGED: OFFER_CHANGED')], ['PT409', true]);
});
/** Scénario arrêté au moment où il demande le dossier, puis version qui demande le verrou du scénario. */
async function scenarioAgainst(b: Bench, kind: 'commerciale' | 'canonique' | 'ancienne') {
  const c = await Case.create(b.admin, b.server, { freight: false }), s = await scenario(c), version = await b.connect(), output = await b.connect();
  const a = await c.prepare([insurance()]); if (kind === 'commerciale') await c.storeOld(a); else await c.calculate({ freight: false }); const args = kind === 'commerciale' ? null : await c.sourceArgs();
  await version.rows('begin'); await version.rows(`select 1 from public.quote_cases where id = '${c.id}' for update`);
  const o = await start(b.watch, output, () => scenarioOutput(c, s, output)); assertEquals(o.blockedBy, [version.pid]);
  const created = await (kind === 'commerciale' ? c.versionOld(a, version) : version.rpc('create_canonical_quotation_version', args!)).then(() => null, (e: SqlError) => e); if (!created) await version.rows('commit'); else await version.rows('rollback');
  const codes = [created?.code, (await o.done).error?.code].filter(Boolean); return { c, codes };
}
for (const kind of ['commerciale', 'canonique'] as const) {
  test(`C9 — I1 avant correction, version ${kind} : interblocage à chaque essai`, async b => { for (let i = 0; i < 3; i++) assertEquals((await scenarioAgainst(b, kind)).codes, ['40P01']); }, 'avant');
  test(`C10 — I1 après correction, version ${kind} : aucun interblocage, deux sorties`, async b => { for (let i = 0; i < 3; i++) { const { c, codes } = await scenarioAgainst(b, kind); assertEquals(codes, []); const all = await c.versions(); assertEquals([all.filter(v => v.version_number < 0).length, all.filter(v => v.version_number > 0).length, all.filter(v => v.is_selected).length], [1, 2, 1]); } });
}
/** Décision arrêtée entre le dossier et qv_select_, pendant que la version déjà sélectionnée est choisie de nouveau. */
async function selectionAgainst(b: Bench) {
  const c = await Case.create(b.admin, b.server, { freight: false }), a = await c.prepare([insurance()]), saver = await b.connect(), chooser = await b.connect(); await saver.rows('begin'); await saver.rows(`select 1 from public.quote_cases where id = '${c.id}' for update`);
  const w = await start(b.watch, chooser, () => chooser.rpc('select_quotation_version', { p_version_id: c.source, p_case_id: c.id })); assertEquals(w.blockedBy, [saver.pid]); const saved = await c.storeOld(a, saver).then(() => null, (e: SqlError) => e); await saver.rows(saved ? 'rollback' : 'commit');
  return { c, codes: [saved?.code, (await w.done).error?.code].filter(Boolean) };
}
test('I4 avant correction — version déjà sélectionnée choisie pendant une décision : interblocage à chaque essai', async b => { for (let i = 0; i < 3; i++) assertEquals((await selectionAgainst(b)).codes, ['40P01']); }, 'avant');
test('I4 après correction — même alternance : décision et sélection aboutissent', async b => { for (let i = 0; i < 3; i++) { const { c, codes } = await selectionAgainst(b); assertEquals(codes, []); assertEquals([(await c.revisions()).length, (await c.versions()).filter(v => v.is_selected).length], [1, 1]); } });
for (const db of ['avant', 'conc']) test(`I5, limite antérieure non corrigée — même numéro de calcul réservé deux fois, base ${db === 'avant' ? 'sans' : 'avec'} B1 : un calcul échoue proprement, l'autre aboutit`, async b => {
  const c = await Case.create(b.admin, b.server, { freight: false, until: 'calcul' }), one = await b.connect(), two = await b.connect(), number = async (s: typeof one) => await s.json<number>(`select public.get_next_pricing_run_number('${c.id}')`), n = await number(one); assertEquals(await number(two), n, 'le verrou est relâché entre la réservation et l\'ajout');
  const add = (s: typeof one, status: string) => s.rows(`insert into public.pricing_runs(case_id, run_number, status, inputs_json, facts_snapshot, started_at, created_by) values ('${c.id}', ${n}, '${status}', '{}', '[]', now(), '${OWNER}')`); await two.rows('begin'); await two.rows(`select 1 from public.quote_cases where id = '${c.id}' for update`);
  const w = await start(b.watch, one, () => add(one, 'running')); assertEquals(w.blockedBy, [two.pid]); const second = await add(two, 'success').then(() => null, (e: SqlError) => e); await two.rows(second ? 'rollback' : 'commit'); assertEquals([second?.code, (await w.done).error?.code].filter(Boolean), ['40P01']);
  assertEquals((await b.admin.rows(`select count(*) from public.pricing_runs where case_id = '${c.id}' and run_number = ${n}`)), ['1']);
}, db);
test('C10 — ordre inverse : la version attend le scénario, puis aboutit', async b => {
  const c = await Case.create(b.admin, b.server), s = await scenario(c), a = await c.decide([sale(350000)]), output = await b.connect(), version = await b.connect();
  await output.rows('begin'); await scenarioOutput(c, s, output); const v = await start(b.watch, version, () => c.version(a, version)); assertEquals(v.blockedBy, [output.pid]); await output.rows('commit'); assertEquals((await v.done).ok?.outcome, 'accepted');
});
test('C11 — calcul de scénario, sortie de scénario et version en file sur le même dossier : aucun interblocage', async b => {
  for (let i = 0; i < 4; i++) {
    const c = await Case.create(b.admin, b.server), s = await scenario(c), a = await c.decide([sale(350000)]), hold = await b.connect(), jobs = await Promise.all([b.connect(), b.connect(), b.connect()]), again = await scenarioRun(c, s);
    await hold.rows('begin'); await hold.rows(`select 1 from public.quote_cases where id = '${c.id}' for update`);
    const work = [() => c.version(a, jobs[0]), () => scenarioOutput(c, s, jobs[1]), () => jobs[2].rpc('record_quote_scenario_pricing_run', again)], order = [[0, 1, 2], [1, 0, 2], [2, 0, 1], [1, 2, 0]][i], waiting = [];
    for (const k of order) { const w = await start(b.watch, jobs[k], work[k] as () => Promise<Row>); assert(w.blockedBy.length, `file ${k}`); waiting.push(w.done); }
    await hold.rows('commit'); const errors = (await Promise.all(waiting)).map(r => r.error?.code).filter(Boolean); assert(!errors.includes('40P01'), errors.join()); assertEquals((await c.versions()).filter(v => v.is_selected).map(v => v.total), ['358000']);
  }
});
test('C12 — même envoi et même version demandés deux fois en même temps : une révision, une acceptation, une version', async b => {
  for (let i = 0; i < 5; i++) {
    const c = await Case.create(b.admin, b.server), one = await b.connect(), two = await b.connect(), p = await c.prepare([sale(350000)]);
    assertEquals((await Promise.all([c.store(p, one), c.store(p, two)])).map(r => [r.outcome, r.replay]).sort(), [['accepted', false], ['accepted', true]]); assertEquals([(await c.revisions()).length, (await c.outcomes()).length], [1, 1]);
    const made = await Promise.all([c.version(p, one), c.version(p, two)]); assertEquals(made.map(r => r.idempotent).sort(), [false, true]); assertEquals(made[0].version_id, made[1].version_id); assertEquals((await c.versions()).length, 2);
  }
});
test('C12 — version source demandée deux fois en même temps : une seule', async b => {
  const c = await Case.create(b.admin, b.server, { until: 'calcul' }), one = await b.connect(), two = await b.connect(), args = await c.sourceArgs();
  assertEquals((await Promise.all([one, two].map(s => s.rpc('create_canonical_quotation_version', args)))).map(r => r.idempotent).sort(), [false, true]); assertEquals((await c.versions()).length, 1);
});
