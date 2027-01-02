// Mise en service : définition relevée en ligne le 02/01/2027, puis suspension posée dans la transaction de la migration 1.
import { assert, assertEquals, assertNotEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { applyFile, applyText, bench, type Bench, Case, closeAll, database, insurance, migration, refused, start, uuid } from './banc.ts';
import { prepare } from './preparer.ts';

const ROLLBACK = 'supabase/rollbacks/20261106140000_freight_decision_guards_strict.sql', SELECT = "'public.select_quotation_version(uuid,uuid)'::regprocedure";
const GIT = '2b42f4fe913d6bb056641465ff7c6e0c', ONLINE = '10a344acf8aa30c7d73b4d074311d7f6', FINAL = '0d927910888efbbe4fd1f7c6b0a54f0a';
const test = (name: string, run: (b: Bench) => Promise<void>) => Deno.test(name, async () => { const b = await bench(await database(`mes_${uuid().slice(0, 8)}`, 0)); try { await run(b); } finally { await closeAll(); } });
const print = async (b: Bench) => (await b.admin.rows(`select md5(replace(pg_get_functiondef(${SELECT}), chr(13), ''))`))[0];
/** Réécrit la fonction avec un seul passage changé ; échoue si ce passage est absent. */
const rewrite = async (b: Bench, from: string, to: string) => { const before = await print(b); await b.admin.rows(`do $x$ begin execute replace(pg_get_functiondef(${SELECT}), ${from}, ${to}); end $x$`); assertNotEquals(await print(b), before); };
const online = async (b: Bench) => { await rewrite(b, "'scénario'", "'sc' || chr(65533) || 'nario'"); assertEquals(await print(b), ONLINE, 'définition relevée en ligne'); };
const fails = async (run: () => Promise<unknown>, message: RegExp) => { const e = await run().then(() => null, (x: Error) => x); assert(e && message.test(e.message), `échec attendu ${message} : ${e?.message}`); };
const gate = (b: Bench) => b.admin.table('select mode, suspended from public.freight_version_gate');
const ledger = (b: Bench) => b.admin.rows("select version from supabase_migrations.schema_migrations where version like '202611061_0000' order by 1");
const added = (b: Bench) => b.admin.rows("select to_regclass('public.freight_version_gate') is not null or exists (select 1 from pg_trigger where tgname like 'freight%') or exists (select 1 from information_schema.columns where table_name = 'pricing_runs' and column_name = 'freight_basis')");
/** Calcul de fret export de l'ancien code : montant ferme, aucune base, aucune décision. */
const legacy = async (b: Bench) => { const c = await Case.create(b.admin, b.server, { until: 'offre' }), p = await c.pricing({ legacy: true }); c.run = await c.insertRun(b.server, { basis: null, lines: p.lines }); return c; };

test('Définition de Git : migration appliquée', async b => { assertEquals(await print(b), GIT); await applyFile(b.db, migration(1)); assertEquals(await print(b), FINAL); });
test('Définition en ligne, accent détérioré : migration appliquée, accent réparé, même résultat que Git', async b => {
  await online(b); await applyFile(b.db, migration(1)); assertEquals(await print(b), FINAL); await applyFile(b.db, migration(2)); assertEquals(await gate(b), [{ mode: 'strict', suspended: false }]);
});
for (const [name, damaged] of [['à partir de Git', false], ['à partir de la définition en ligne', true]] as const) test(`Définition inconnue ${name} : refus, rien ne change`, async b => {
  if (damaged) await online(b); await rewrite(b, "'qv_select_'", "'qv_autre_'"); const before = await print(b); await fails(() => applyFile(b.db, migration(1)), /Unexpected version selection definition/); assertEquals([await print(b), await added(b)], [before, ['f']]);
});
test('Accent détérioré autrement que le relevé : refus', async b => { await rewrite(b, "'scénario'", "'sc?nario'"); assertNotEquals(await print(b), ONLINE); await fails(() => applyFile(b.db, migration(1)), /Unexpected version selection definition/); assertEquals(await added(b), ['f']); });

test('Témoin : sans suspension, l\'ancien code crée une version de fret export entre les deux migrations', async b => { await applyFile(b.db, migration(1)); await (await legacy(b)).createSource(); });
test('Suspension sans intervalle : une version demandée pendant la migration attend, puis est refusée ; les autres dossiers passent', async b => {
  await online(b); const c = await legacy(b), d = await Case.create(b.admin, b.server, { freight: false, until: 'calcul' }), args = [await c.sourceArgs(), await d.sourceArgs()];
  const operator = await b.connect('postgres'), other = await b.connect(), sql = prepare(1); await operator.rows(sql.slice(0, sql.lastIndexOf('COMMIT;'))); // tout est exécuté, rien n'est encore validé
  const freight = await start(b.watch, b.server, () => b.server.rpc('create_canonical_quotation_version', args[0])), ordinary = await start(b.watch, other, () => other.rpc('create_canonical_quotation_version', args[1]));
  assertEquals([freight.blockedBy.includes(operator.pid), ordinary.blockedBy.length > 0], [true, true]); await operator.rows('commit');
  const [f, o] = [await freight.done, await ordinary.done]; assertEquals([f.error?.code, /SUSPENDED/.test(f.error?.message ?? ''), o.error], ['PT409', true, undefined]); assertEquals([(await c.versions()).length, (await d.versions()).length], [0, 1]);
  assertEquals([await gate(b), await ledger(b), await print(b)], [[{ mode: 'refusals', suspended: true }], ['20261106130000'], FINAL]);
});
test('Parcours complet : suspension, autres dossiers inchangés, migration 2 qui la lève, registre fidèle', async b => {
  await online(b); await applyText(b.db, prepare(1)); const c = await legacy(b); await refused(() => c.createSource(), 'PT409', /SUSPENDED/);
  const d = await Case.create(b.admin, b.server, { freight: false }), A = await d.prepare([insurance()]); await d.storeOld(A); await d.versionOld(A); assertEquals((await d.versions()).length, 2, 'ancien code, hors fret export');
  await applyText(b.db, prepare(2)); assertEquals([await gate(b), await ledger(b)], [[{ mode: 'strict', suspended: false }], ['20261106130000', '20261106140000']]); await refused(() => c.createSource(), 'PT409', /EXPORT_FREIGHT/);
  for (const n of [1, 2] as const) assertEquals(await b.admin.json<string>(`select statements[1] from supabase_migrations.schema_migrations where version = '202611061${n + 2}0000'`), Deno.readTextFileSync(migration(n)).replaceAll('\r\n', '\n'));
  await fails(() => applyText(b.db, prepare(1)), /already exists/); assertEquals(await gate(b), [{ mode: 'strict', suspended: false }]);
});
test('Retour arrière après la seule migration 1 : suspendu, puis l\'ancien code reste bloqué', async b => { await applyText(b.db, prepare(1)); await applyFile(b.db, ROLLBACK); assertEquals(await gate(b), [{ mode: 'strict', suspended: true }]); const c = await legacy(b); await refused(() => c.createSource(), 'PT409', /SUSPENDED/); });
test('Texte altéré pendant la transmission, ou registre déjà rempli : tout est annulé', async b => {
  for (const text of [prepare(1).replaceAll('é', '\uFFFD'), prepare(1).replaceAll('é', '?')]) { await fails(() => applyText(b.db, text), /Texte altéré|Texte alt|Unexpected/); assertEquals([await added(b), await ledger(b)], [['f'], []]); }
  await b.admin.rows("insert into supabase_migrations.schema_migrations(version) values ('20261106130000')"); await fails(() => applyText(b.db, prepare(1)), /duplicate key/); assertEquals([await added(b), await print(b)], [['f'], GIT]);
});
test('Table occupée : la migration abandonne après 5 secondes, rien ne change', async b => {
  const busy = await b.connect('postgres'); await busy.rows('begin'); await busy.rows('lock table public.pricing_runs in access share mode'); await fails(() => applyText(b.db, prepare(1)), /lock timeout/); await busy.rows('rollback'); assertEquals([await added(b), await ledger(b)], [['f'], []]);
});
