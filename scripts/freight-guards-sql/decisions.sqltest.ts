// D1 à D13 et scénarios ajoutés par le GO : contenu refusé, base déclarée, bases vides, reprise humaine, interruptions.
import { assertEquals, assertNotEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { bench, type Bench, Case, closeAll, database, insurance, MEMBER, OWNER, portCharges, type Prepared, refused, type Row, sale, start, uuid } from './banc.ts';

await database('avantd', 0); await database('deci', 2);
const test = (name: string, run: (b: Bench) => Promise<void>, db = 'deci') => Deno.test(name, async () => { const b = await bench(db); try { await run(b); } finally { await closeAll(); } });
const ok = (r: Row, label = '') => assertEquals(r.outcome, 'accepted', `${label} ${JSON.stringify(r).slice(0, 300)}`);
const no = (r: Row, reason: string | null, label = '') => assertEquals([r.outcome, r.reason_code], ['refused', reason], label);
const flip = async (c: Case, b: Bench) => { await c.select(b.admin, false); await c.select(b.admin, true); };
const total = async (c: Case) => (await c.versions()).at(-1)!.total;

test('D1 — Astra : A, puis B bâtie sur A ; offre changée puis rétablie avant la version : aucune version', async b => {
  const c = await Case.create(b.admin, b.server), A = await c.decide([sale(350000)]), B = await c.decide([insurance()]); ok(A.result); ok(B.result); await flip(c, b);
  no(await c.version(B), 'OFFER_CHANGED'); await refused(() => c.version(A), 'PT409', /changed/); await refused(() => c.versionOld(B), 'PT409', /NOT_ACCEPTED/); assertEquals((await c.versions()).length, 1);
});
test('D2 — Astra : A refusée à la relance, B l\'a déjà reprise : aucune version, même par l\'ancienne fonction', async b => {
  const c = await Case.create(b.admin, b.server), A = await c.decide([sale(350000)]), B = await c.decide([insurance()]); await c.select(b.admin, false);
  const again = await c.store(A); assertEquals([again.outcome, again.replay, again.basis_issue], ['accepted', true, 'OFFER_CHANGED'], 'A reste une décision acceptée, mais sa base est signalée'); await c.select(b.admin, true);
  no(await c.version(B), 'OFFER_CHANGED'); await refused(() => c.versionOld(B), 'PT409', /NOT_ACCEPTED/); await refused(() => c.versionOld(A), 'PT409', /changed/); assertEquals((await c.versions()).length, 1);
});
for (const n of ['D1', 'D2']) test(`${n} — témoin sans protection : la version à 408 000 est créée`, async b => {
  const c = await Case.create(b.admin, b.server), A = await c.prepare([sale(350000)]); await c.storeOld(A); const B = await c.prepare([insurance()]); await c.storeOld(B); await flip(c, b); assertEquals((await c.versionOld(B)).snapshot.totals.total_ht, 408000);
}, 'avantd');
test('D3 — témoin positif : offre inchangée, A puis B donnent 408 000', async b => { const c = await Case.create(b.admin, b.server); await c.decide([sale(350000)]); const B = await c.decide([insurance()]); ok(await c.version(B)); assertEquals(await total(c), '408000'); });
test('D3 — A refusée, puis B décidée depuis la base du calcul avec A dans l\'historique : B utilisable', async b => {
  // A est refusée par l'application seule (prix de contrat relu) : la base n'a pas bougé, B reste possible.
  const c = await Case.create(b.admin, b.server), A = await c.prepare([sale(350000)]); no(await b.server.rpc('commercial_store_v2', { ...A.args, p_app_refusal: 'CONTRACT_CHANGED' }), 'CONTRACT_CHANGED');
  const B = await c.decide([insurance()]); ok(B.result); assertEquals(B.args.p_based_on, null); ok(await c.version(B)); assertEquals(await total(c), '58000', 'aucun prix refusé');
});
test('D4 — chaîne de quatre révisions, refus d\'une décision ancienne : seules celles qui la contiennent sont bloquées', async b => {
  const c = await Case.create(b.admin, b.server), chain: Prepared[] = []; for (const a of [portCharges(9000), sale(350000), insurance(), portCharges(10000)]) chain.push(await c.decide([a]));
  const state = async () => await Promise.all(chain.map(p => b.admin.json<string>(`select public._freight_revision_state('${p.args.p_id}')`))); assertEquals(await state(), Array(4).fill('usable'));
  await b.admin.rows(`insert into public.commercial_decision_outcomes(operation_id, case_id, source_version_id, decision_ids, outcome, stage, reason_code, actor) values ('${chain[1].args.p_id}', '${c.id}', '${c.source}', array['${chain[1].args.p_request[0].operation_id}']::uuid[], 'refused', 'save', 'OFFER_CHANGED', '${OWNER}')`);
  assertEquals(await state(), ['usable', 'refused', 'refused', 'refused']); const read = await c.read(); assertEquals([read.freight_decision.usable_id, read.freight_decision.head_state], [chain[0].args.p_id, 'refused']);
  await refused(() => c.versionOld(chain[3]), 'PT409', /NOT_ACCEPTED/); const next = await c.decide([insurance(20000)]); ok(next.result); assertEquals(next.draft.events.map(e => e.operation_id), [chain[0].args.p_request[0].operation_id, next.args.p_request[0].operation_id]); ok(await c.version(next)); assertEquals(await total(c), '29000');
});
test('D5 — A sans issue, B construite sur A : B refusée à l\'enregistrement, A jamais prise pour base', async b => {
  const c = await Case.create(b.admin, b.server), A = await c.prepare([sale(350000)]); await c.storeOld(A); const state = await c.read(); assertEquals([state.head_id, state.freight_decision.usable_id, state.freight_decision.head_state, state.freight_decision.usable_draft], [A.args.p_id, null, 'undetermined', null]);
  const lie = await c.prepare([insurance()], { state: { ...state, freight_decision: { ...state.freight_decision, usable_id: A.args.p_id } } }); no(await c.store(lie), 'HEAD_CHANGED'); assertEquals((await c.version(A)).outcome, 'undetermined'); await refused(() => c.versionOld(A), 'PT409', /NOT_ACCEPTED/);
  const B = await c.decide([insurance()]); ok(B.result); ok(await c.version(B)); assertEquals(await total(c), '58000', 'le prix sans issue n\'est pas repris');
});
test('D6 — ancienne révision demandée en création alors que B existe : conflit, rien d\'inscrit, B reste utilisable', async b => {
  const c = await Case.create(b.admin, b.server), A = await c.decide([sale(350000)]), B = await c.decide([insurance()]), before = await c.outcomes(); await refused(() => c.version(A), 'PT409', /changed/); assertEquals(await c.outcomes(), before, 'une révision plus récente ne refuse pas la précédente'); assertEquals(await b.admin.json<string>(`select public._freight_revision_state('${A.args.p_id}')`), 'usable'); ok(await c.version(B));
});
test('D7 — décisions refusées renvoyées sous un nouvel envoi, seules ou avec d\'autres : refus', async b => {
  const c = await Case.create(b.admin, b.server), A = await c.prepare([sale(350000)]); await c.select(b.admin, false); no(await c.store(A), 'OFFER_CHANGED'); await c.select(b.admin, true); await c.recalculate(); const refusedId = A.args.p_request[0].operation_id;
  no((await c.decide([sale(350000)], { ids: [refusedId] })).result, 'DECISION_REFUSED'); no((await c.decide([insurance(), sale(350000)], { ids: [uuid(), refusedId] })).result, 'DECISION_REFUSED'); assertEquals(await c.revisions(), []);
  const human = await c.decide([sale(350000)]); ok(human.result, 'nouvelle décision humaine au même prix'); ok(await c.version(human)); assertEquals(await total(c), '358000');
});
test('D8 — double envoi d\'une décision déjà acceptée : signalé, sans invalider la première', async b => {
  const c = await Case.create(b.admin, b.server), A = await c.decide([sale(350000)]), id = A.args.p_request[0].operation_id, state = { ...A, args: { ...A.args, p_id: uuid(), p_parent: A.args.p_id } };
  await refused(() => c.store(state), 'PT409', /already recorded/); assertEquals((await c.outcomes()).map(o => o.outcome), ['accepted']); const same = await c.store(A); assertEquals([same.outcome, same.replay], ['accepted', true]);
  await refused(() => c.store({ ...A, args: { ...A.args, p_request: [{ operation_id: id, action: sale(1000) }] } }), '40001', /mismatch/); ok(await c.version(A));
});
test('D9 — contrat choisi dans A, autre ligne dans B, contrat modifié puis rétabli : version refusée, A et B inutilisables', async b => {
  const client = `D9-${uuid().slice(0, 6)}`; await b.admin.rows(`insert into public.pricing_client_overrides(client_code, service_code, pricing_mode, base_price, currency, active) values ('${client}', 'SEA_FREIGHT', 'FIXED', 350000, 'XOF', true)`);
  const c = await Case.create(b.admin, b.server, { client }), override = (await b.admin.json<Row>(`select tariff_lines #> '{1,source,sea_freight,contract}' from public.pricing_runs where id = '${c.run}'`)).override_id;
  const A = await c.decide([sale(350000, { sea_freight: { origin: 'contract', fiscal_reference: 'Avis fictif n° 1', contract: { override_id: override, quantity: 1, unit: 'forfait', reference: 'Contrat fictif 1', validated: true, applicable: true } } })]), B = await c.decide([insurance()]); ok(A.result); ok(B.result);
  for (const price of [340000, 350000]) await b.admin.rows(`update public.pricing_client_overrides set base_price = ${price} where client_code = '${client}'`);
  no(await c.version(B), 'CONTRACT_CHANGED'); const read = await c.read(); assertEquals([read.freight_decision.usable_id, read.freight_decision.usable_draft, read.freight_decision.head_state, read.freight_decision.basis_issue], [null, null, 'refused', 'CONTRACT_CHANGED']);
});
test('Contrat prioritaire introduit après la décision : version refusée ; contrat d\'un autre client ou d\'un autre service : sans effet', async b => {
  const client = `PR-${uuid().slice(0, 6)}`, add = (code: string, service: string, scope: string) => b.admin.rows(`insert into public.pricing_client_overrides(client_code, service_code, pricing_mode, base_price, currency, active, mode_scope) values ('${code}', '${service}', 'FIXED', 340000, 'XOF', true, ${scope})`);
  const c = await Case.create(b.admin, b.server, { client }), A = await c.decide([sale(350000)]); await add(`AUTRE-${client}`, 'SEA_FREIGHT', 'null'); await add(client, 'TRUCKING', 'null'); assertEquals((await c.read()).freight_decision.basis_issue, null); await add(client, 'SEA_FREIGHT', "'SEA'"); no(await c.version(A), 'CONTRACT_CHANGED');
});
test('D10 — base mensongère, décision retirée, montant ou ligne altérés : rejet, rien d\'écrit', async b => {
  const c = await Case.create(b.admin, b.server), other = await Case.create(b.admin, b.server), A = await c.decide([sale(350000)]), foreign = await other.decide([sale(999000)]), P = await c.prepare([insurance()]), before = [await c.revisions(), await c.outcomes()];
  const lie = (change: (args: Row) => void): Prepared => { const args = structuredClone(P.args); change(args); return { args, draft: args.p_draft }; }, attempts: Array<[string, (a: Row) => void, string]> = [
    ['montant hérité modifié', a => { a.p_draft.lines[1].client_amount_xof = 1; }, 'INHERITED'], ['montant de la nouvelle ligne différent de la décision', a => { a.p_draft.lines[2].client_amount_xof = 60000; }, 'AMOUNT'], ['base fiscale différente', a => { a.p_draft.lines[2].amount_basis = 'before_sodatra_vat'; }, 'BASIS'],
    ['ligne retirée en silence', a => { a.p_draft.lines.splice(1, 1); }, 'DRAFT_LINES'], ['ligne ajoutée sans décision', a => { a.p_draft.lines.push({ ...a.p_draft.lines[2], id: 'operator:x' }); }, 'DRAFT_LINES'], ['décision antérieure effacée', a => { a.p_draft.events.splice(0, 1); }, 'DRAFT_HISTORY'],
    ['décision antérieure réécrite', a => { a.p_draft.events[0].action.amount = 1; }, 'DRAFT_HISTORY'], ['auteur falsifié', a => { a.p_draft.events[1].actor_id = MEMBER; }, 'DRAFT_HISTORY'], ['source du calcul altérée', a => { a.p_draft.source_snapshot.raw_lines[0].amount = 1; }, 'DRAFT_HISTORY'], ['libellé hérité changé', a => { a.p_draft.lines[0].label = 'Autre'; }, 'INHERITED'],
    ['preuve d\'achat altérée', a => { a.p_draft.lines[1].sea_freight_sale.cost.amount = 1; }, 'INHERITED'], ['ligne exclue en silence', a => { a.p_draft.lines[1].included = false; }, 'INHERITED'], ['ordre des lignes changé', a => { a.p_draft.lines.reverse(); }, 'ID'], ['statut maquillé', a => { a.p_draft.lines[2].status = 'source'; }, 'STATUS']];
  for (const [name, change, code] of attempts) await refused(() => c.store(lie(change)), '22023', new RegExp(code)).catch(e => { throw new Error(`${name} : ${e.message}`); });
  for (const [name, base] of [['base vide alors que A est valide', null], ['base d\'un autre dossier', foreign.args.p_id], ['base inconnue', uuid()]] as const) no(await c.store(lie(a => { a.p_id = uuid(); a.p_request[0].operation_id = uuid(); a.p_based_on = base; })), 'HEAD_CHANGED', name);
  await refused(() => c.store(lie(a => { a.p_case = other.id; a.p_source = other.source; a.p_based_on = foreign.args.p_id; a.p_parent = foreign.args.p_id; })), 'PT409', /already|changed/).catch(async e => { assertEquals((await other.revisions()).length, 1, e.message); });
  assertEquals(await c.revisions(), before[0]); assertEquals((await c.read()).freight_decision.usable_id, A.args.p_id, 'la décision valide est intacte');
});
test('Base vide : accrochée à une décision valide, elle ne l\'efface jamais ; seule, elle est acceptée', async b => {
  const c = await Case.create(b.admin, b.server), A = await c.decide([sale(350000)]), state = await c.read(), empty = await c.prepare([insurance()], { state: { ...state, head_id: null, freight_decision: { usable_id: null } } }); empty.args.p_parent = A.args.p_id; no(await c.store(empty), 'HEAD_CHANGED'); ok(await c.version(A)); assertEquals(await total(c), '358000');
});
test('Version : montants imprimés différents de la décision, ou total faux : rejet', async b => {
  const c = await Case.create(b.admin, b.server), A = await c.decide([sale(350000)]); for (const change of [(s: Row) => { s.lines[1].amount = 300000; }, (s: Row) => { s.totals.total_ht = 1; }, (s: Row) => { s.lines.pop(); }, (s: Row) => { s.lines[0].label = 'Autre'; }]) { const args = c.versionArgs(A); change(args.p_snapshot); await refused(() => b.server.rpc('commercial_create_version_v2', args), '22023', /does not match its decision/); }
  assertEquals((await c.versions()).length, 1); ok(await c.version(A));
});
test('D11 — connexion coupée avant puis après la validation : rien, puis une seule révision et une seule version', async b => {
  const c = await Case.create(b.admin, b.server), P = await c.prepare([sale(350000)]), one = await b.connect(); await one.rows('begin'); ok(await c.store(P, one)); await one.kill();
  for (let i = 0; i < 100 && (await b.admin.rows(`select 1 from pg_stat_activity where pid = ${one.pid}`)).length; i++) await b.admin.rows('select pg_sleep(0.02)'); assertEquals([await c.revisions(), await c.outcomes()], [[], []], 'révision et issue ensemble, ou aucune');
  const two = await b.connect(); ok(await c.store(P, two)); await two.kill(); const again = await c.store(P); assertEquals([again.outcome, again.replay, (await c.revisions()).length, (await c.outcomes()).length], ['accepted', true, 1, 1]);
  const three = await b.connect(); await three.rows('begin'); ok(await c.version(P, three)); await three.kill(); for (let i = 0; i < 100 && (await b.admin.rows(`select 1 from pg_stat_activity where pid = ${three.pid}`)).length; i++) await b.admin.rows('select pg_sleep(0.02)'); assertEquals((await c.versions()).length, 1);
  ok(await c.version(P)); const replay = await c.version(P); assertEquals([replay.outcome, replay.idempotent, (await c.versions()).length], ['accepted', true, 2]);
});
test('D12 — minuit UTC pendant l\'attente : refus si un contrat commence ou expire, sinon aucun effet', async b => {
  const day = (await b.admin.rows('select public._freight_today()'))[0], tomorrow = (await b.admin.rows('select (public._freight_today() + 1)'))[0], rewrite = (d: string) => b.admin.rows(`create or replace function public._freight_today() returns date language sql volatile set search_path = '' as $f$ select ${d} $f$`);
  try { for (const [set, expected] of [[`'2026-01-01', '${day}'`, 'refused'], [`'${tomorrow}', null`, 'refused'], [`'2026-01-01', null`, 'accepted']]) {
    const client = `D12-${uuid().slice(0, 6)}`; await b.admin.rows(`insert into public.pricing_client_overrides(client_code, service_code, pricing_mode, base_price, currency, active, valid_from, valid_to) values ('${client}', 'SEA_FREIGHT', 'FIXED', 350000, 'XOF', true, ${set})`);
    const c = await Case.create(b.admin, b.server, { client }), A = await c.decide([sale(350000)]), writer = await b.connect('postgres'), creator = await b.connect(); await writer.rows('begin'); await writer.rows(`select 1 from public.freight_offer_revisions where case_id = '${c.id}' for update`);
    const v = await start(b.watch, creator, () => c.version(A, creator)); assertEquals(v.blockedBy, [writer.pid]); await rewrite(`'${tomorrow}'::date`); await writer.rows('commit'); const r = (await v.done).ok!; assertEquals([r.outcome, r.reason_code ?? null], [expected, expected === 'refused' ? 'CONTRACT_CHANGED' : null], set); await rewrite("(clock_timestamp() at time zone 'UTC')::date");
  } } finally { await rewrite("(clock_timestamp() at time zone 'UTC')::date"); }
});
test('D13 — refus à la création : versions, sélection, statut, journal et numéros identiques', async b => {
  const c = await Case.create(b.admin, b.server), A = await c.decide([sale(350000)]); ok(await c.version(A)); const B = await c.decide([sale(360000)]), before = await c.frozen(); await flip(c, b); no(await c.version(B), 'OFFER_CHANGED'); assertEquals(await c.frozen(), before);
  const again = await c.version(B); assertEquals([again.outcome, again.replay], ['refused', true]); assertEquals(await c.frozen(), before); await c.calculate(); assertNotEquals(await c.frozen(), ''); await c.createSource(); assertEquals((await c.versions()).map(v => v.version_number), [1, 2, 3], 'aucun numéro perdu');
});
test('Offre modifiée puis rétablie : la base reste périmée ; nouveau calcul, puis décision au même prix acceptée', async b => {
  const c = await Case.create(b.admin, b.server), A = await c.decide([sale(350000)]); await b.admin.rows(`update public.external_quote_response_facts set proposed_value_number = 400000 where id = '${c.offer}'`); await b.admin.rows(`update public.external_quote_response_facts set proposed_value_number = 300000 where id = '${c.offer}'`);
  assertEquals((await c.read()).freight_decision.basis_issue, 'OFFER_CHANGED'); no((await c.decide([sale(350000)])).result, 'OFFER_CHANGED'); no(await c.version(A), 'OFFER_CHANGED'); await c.recalculate(); const B = await c.decide([sale(350000)]); ok(B.result); assertEquals(B.args.p_based_on, null); ok(await c.version(B)); assertEquals(await total(c), '358000');
});
test('Écriture sans effet sur le fret : aucun nouveau calcul demandé', async b => {
  const c = await Case.create(b.admin, b.server), A = await c.decide([sale(350000)]), before = (await c.basis()).offer_revision;
  for (const sql of [`update public.external_quote_requests set partner_email = 'x@example.invalid', status = 'closed' where id = '${c.request}'`, `update public.external_quote_response_facts set confidence = 0.5 where id = '${c.offer}'`, `update public.external_quote_requests set is_selected = is_selected where id = '${c.request}'`, `insert into public.external_quote_requests(case_id, partner_name, purpose, status) values ('${c.id}', 'Transporteur fictif', 'trucking', 'sent')`]) await b.admin.rows(sql);
  assertEquals((await c.basis()).offer_revision, before); ok(await c.version(A));
});
test('Sélection directe : version périmée, refusée ou écartée interdite ; version antérieure encore à jour permise', async b => {
  const c = await Case.create(b.admin, b.server), A = await c.decide([sale(350000)]), one = (await c.version(A)).version_id, B = await c.decide([sale(360000)]), two = (await c.version(B)).version_id, owner = await b.connect('authenticated', OWNER);
  const select = (id: string) => b.server.rpc('select_quotation_version', { p_version_id: id, p_case_id: c.id }), direct = (id: string, set = 'is_selected = true') => b.server.rows(`update public.quotation_versions set ${set} where id = '${id}'`), chosen = async () => (await c.versions()).filter(v => v.is_selected).map(v => v.id);
  assertEquals(await chosen(), [two]); await select(one); assertEquals(await chosen(), [one], 'même offre, décision acceptée : le choix reste libre'); await select(two);
  const keep = async (run: () => Promise<unknown>, message: RegExp) => { await refused(run, 'PT409', message); assertEquals(await chosen(), [two], 'sélection en cours conservée'); };
  await flip(c, b); await keep(() => select(one), /BASIS_CHANGED: OFFER_CHANGED/); await keep(() => direct(one), /BASIS_CHANGED: OFFER_CHANGED/);
  const C = await c.decide([insurance()]); no(C.result, 'OFFER_CHANGED'); await b.admin.rows(`insert into public.commercial_decision_outcomes(operation_id, case_id, source_version_id, decision_ids, outcome, stage, reason_code, actor) values ('${A.args.p_id}', '${c.id}', '${c.source}', array['${A.args.p_request[0].operation_id}']::uuid[], 'refused', 'create', 'OFFER_CHANGED', '${OWNER}')`);
  await keep(() => select(one), /NOT_ACCEPTED/); await refused(() => owner.rows(`update public.quotation_versions set is_selected = true where id = '${one}'`), 'PT409', /NOT_ACCEPTED/); await refused(() => owner.rows(`update public.quotation_versions set status = 'superseded' where id = '${one}'`), '42501', /requires server/); await b.server.rows(`update public.quotation_versions set status = 'superseded' where id = '${one}'`); await keep(() => direct(one), /WITHDRAWN|NOT_ACCEPTED/); await keep(() => direct(one, "status = 'draft'"), /NOT_ACCEPTED/);
});
test('Dossier sans fret export : décision, version, relance et sélection inchangées, aucune issue inscrite', async b => {
  const c = await Case.create(b.admin, b.server, { freight: false }), A = await c.prepare([insurance()]); assertEquals(await c.read().then(r => 'freight_decision' in r), false); await c.storeOld(A); const made = await c.versionOld(A); assertEquals(made.snapshot.totals.total_ht, 58000); assertEquals((await c.versionOld(A)).idempotent, true);
  await b.server.rpc('select_quotation_version', { p_version_id: c.source, p_case_id: c.id }); await b.server.rpc('select_quotation_version', { p_version_id: made.version_id, p_case_id: c.id }); assertEquals(await c.outcomes(), []); await refused(() => c.store({ ...A, args: { ...A.args, p_id: uuid(), p_based_on: null } }), '22023', /Export freight/);
});
