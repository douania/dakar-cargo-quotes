// C1 à C3 : toutes les modifications d'offre et de contrat, avant et après la version, sur deux connexions réelles. Chaque attente est constatée dans pg_blocking_pids avant l'étape suivante.
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { bench, type Bench, Case, closeAll, database, type Row, sale, start, uuid } from './banc.ts';

await database('avantm', 0); await database('modif', 2);
const test = (name: string, run: (b: Bench) => Promise<void>, db = 'modif') => Deno.test(name, async () => { const b = await bench(db); try { await run(b); } finally { await closeAll(); } });
const contract = (client: string, extra: Row = {}) => ({ id: uuid(), client_code: client, service_code: 'SEA_FREIGHT', pricing_mode: 'FIXED', base_price: 350000, min_price: 0, currency: 'XOF', mode_scope: null, valid_from: '2026-01-01', valid_to: null, active: true, ...extra });
const insertContract = (c: Row) => `insert into public.pricing_client_overrides select * from jsonb_populate_record(null::public.pricing_client_overrides, '${JSON.stringify({ created_at: '2026-01-01', ...c })}')`;

// Toutes les modifications d'offre ou de contrat que lit l'application.
type Change = [name: string, sql: (c: Case, rate: Row) => string, reason: 'OFFER_CHANGED' | 'CONTRACT_CHANGED', start?: 'sans contrat'];
const fact = (set: string) => (c: Case) => `update public.external_quote_response_facts set ${set} where id = '${c.offer}'`, asked = (set: string) => (c: Case) => `update public.external_quote_requests set ${set} where id = '${c.request}'`, rate = (set: string) => (_: Case, r: Row) => `update public.pricing_client_overrides set ${set} where id = '${r.id}'`;
const changes: Change[] = [
  ['offre désélectionnée', asked('is_selected = false'), 'OFFER_CHANGED'], ['offre ajoutée', c => `insert into public.external_quote_requests(case_id, partner_name, purpose, status) values ('${c.id}', 'Autre partenaire fictif', 'freight_rate', 'sent')`, 'OFFER_CHANGED'],
  ['offre supprimée', c => `delete from public.external_quote_response_facts where id = '${c.offer}'`, 'OFFER_CHANGED'], ['montant', fact('proposed_value_number = 400000'), 'OFFER_CHANGED'], ['devise', fact("currency = 'USD'"), 'OFFER_CHANGED'],
  ['extrait', fact("source_excerpt = 'Fret maritime : 300 000 FCFA par tonne'"), 'OFFER_CHANGED'], ['validation retirée', fact("validation_status = 'rejected'"), 'OFFER_CHANGED'], ['lot', asked('related_lot_index = 1'), 'OFFER_CHANGED'], ['objet de la demande', asked("purpose = 'other'"), 'OFFER_CHANGED'], ['offre déplacée', c => `update public.external_quote_response_facts set fact_key = 'cargo.freight_usd' where id = '${c.offer}'`, 'OFFER_CHANGED'],
  ['contrat plus spécifique ajouté', (c) => insertContract(contract(c.client!, { mode_scope: 'SEA', base_price: 340000 })), 'CONTRACT_CHANGED'], ['premier contrat du client', (c) => insertContract(contract(c.client!)), 'CONTRACT_CHANGED', 'sans contrat'], ['prix du contrat', rate('base_price = 340000'), 'CONTRACT_CHANGED'],
  ['portée du contrat', rate("mode_scope = 'AIR'"), 'CONTRACT_CHANGED'], ['dates du contrat', rate("valid_to = '2026-01-31'"), 'CONTRACT_CHANGED'], ['contrat donné à un autre client', (_, r) => `update public.pricing_client_overrides set client_code = 'AUTRE-${r.id}' where id = '${r.id}'`, 'CONTRACT_CHANGED'], ['contrat désactivé', rate('active = false'), 'CONTRACT_CHANGED'], ['contrat supprimé', (_, r) => `delete from public.pricing_client_overrides where id = '${r.id}'`, 'CONTRACT_CHANGED'],
];
async function ready(b: Bench, without = false) {
  const client = `CLIENT-${uuid().slice(0, 8)}`, r = contract(client); if (!without) await b.admin.rows(insertContract(r));
  const c = await Case.create(b.admin, b.server, { client }); return { c, r, a: await c.decide([sale(350000)]) };
}
for (const [first, list] of [['C1, C3', changes], ['C2, C3', changes]] as const) for (const [name, sql, reason, none] of list) test(`${first} — ${name} ${first.startsWith('C1') ? 'avant' : 'après'} la validation de la version`, async b => {
  const { c, r, a } = await ready(b, none === 'sans contrat'), writer = await b.connect('postgres'), creator = await b.connect(); assertEquals(a.result.outcome, 'accepted');
  if (first.startsWith('C1')) {
    const before = await c.frozen(); await writer.rows('begin'); await writer.rows(sql(c, r));
    const v = await start(b.watch, creator, () => c.version(a, creator)); assertEquals(v.blockedBy, [writer.pid], 'la version attend l\'écriture en cours');
    await writer.rows('commit'); const { ok } = await v.done; assertEquals([ok?.outcome, ok?.reason_code], ['refused', reason]);
    assertEquals(await c.frozen(), before, 'rien d\'écrit hors du refus'); assertEquals((await c.outcomes()).map(o => [o.outcome, o.stage, o.reason_code]), [['accepted', 'save', null], ['refused', 'create', reason]]);
  } else {
    await creator.rows('begin'); assertEquals((await c.version(a, creator)).outcome, 'accepted');
    const w = await start(b.watch, writer, () => writer.rows(sql(c, r))); assertEquals(w.blockedBy, [creator.pid], 'l\'écriture attend la version en cours');
    await creator.rows('commit'); assertEquals((await w.done).error, undefined); const all = await c.versions(); assertEquals(all.map(v => [v.total, v.is_selected]), [['8000', false], ['358000', true]]);
    assertEquals((await c.version(a)).basis_issue, reason, 'une relance signale la base changée'); const next = await c.decide([sale(360000)]); assertEquals([next.result.outcome, next.result.reason_code], ['refused', reason]); assertEquals((await c.versions()).length, 2);
  }
});
test('C1 — témoin : sans la protection, la même alternance crée une version sur l\'ancienne offre', async b => {
  const c = await Case.create(b.admin, b.server), a = await c.prepare([sale(350000)]); await c.storeOld(a); const writer = await b.connect('postgres'), creator = await b.connect();
  await writer.rows('begin'); await c.select(writer, false); const v = await start(b.watch, creator, () => c.versionOld(a, creator)); assertEquals(v.blockedBy, [], 'aucune attente'); await writer.rows('commit'); assertEquals((await v.done).ok?.idempotent, false); assertEquals((await c.versions()).length, 2);
}, 'avantm');
test('C1 — décision enregistrée pendant la modification de l\'offre : refusée, et pour toujours', async b => {
  const c = await Case.create(b.admin, b.server), writer = await b.connect('postgres'), saver = await b.connect(), p = await c.prepare([sale(350000)]);
  await writer.rows('begin'); await c.select(writer, false); const s = await start(b.watch, saver, () => c.store(p, saver)); assertEquals(s.blockedBy, [writer.pid]); await writer.rows('commit');
  assertEquals((await s.done).ok, { outcome: 'refused', reason_code: 'OFFER_CHANGED', replay: false }); await c.select(b.admin, true); assertEquals((await c.store(p)).outcome, 'refused'); assertEquals(await c.revisions(), []);
});
