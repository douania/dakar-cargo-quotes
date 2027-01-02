/**
 * Banc d'essai SQL du fret export (B1) : vraies connexions psql vers une base jetable, données fictives seulement.
 * Base : schéma reconstruit depuis les migrations du dépôt (creer.sh). Conteneur sans réseau : aucun accès au Cloud.
 * Lancement : voir README.md. Les brouillons, prix et versions sont construits par les fonctions de l'application, pas recopiés.
 */
import { composeCommercialSnapshot } from '../../supabase/functions/_shared/commercial-snapshot.ts';
import { type CommercialAction, type CommercialPreparation, prepareCommercialQuote, reviseCommercialPreparation } from '../../supabase/functions/_shared/commercial-preparation.ts';
import { exportFreightLine, type FreightReader, readFreightContract, readFreightOffers, resolveFreightPurchase } from '../../supabase/functions/_shared/export-freight-price.ts';

export type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export const CONTAINER = 'b1sql_freight';
const MIGRATIONS = ['20261106130000_freight_decision_guards', '20261106140000_freight_decision_guards_strict'];
export class SqlError extends Error { constructor(public code: string, message: string) { super(message); } }

// ───────────────────────────── Connexions ─────────────────────────────
const open = new Set<Sql>();
export class Sql {
  private writer: WritableStreamDefaultWriter<Uint8Array>; private buffer = ''; private waiting: Array<{ mark: string; done: (text: string) => void }> = []; private count = 0;
  private process: Deno.ChildProcess; pid = 0;
  private constructor(public database: string) {
    this.process = new Deno.Command('docker', { args: ['exec', '-i', CONTAINER, 'psql', '-X', '-q', '-A', '-t', '-U', 'postgres', '-d', database, '-v', 'ON_ERROR_STOP=0'], stdin: 'piped', stdout: 'piped', stderr: 'null' }).spawn();
    this.writer = this.process.stdin.getWriter(); this.listen(); open.add(this);
  }
  static async connect(database: string): Promise<Sql> { const s = new Sql(database); s.pid = Number((await s.rows('select pg_backend_pid()'))[0]); await s.rows("set statement_timeout = '20s'"); return s; }
  private async listen() {
    const decoder = new TextDecoder();
    for await (const chunk of this.process.stdout) {
      this.buffer += decoder.decode(chunk, { stream: true });
      for (let next = this.waiting[0], at; next && (at = this.buffer.indexOf(next.mark)) >= 0; next = this.waiting[0]) { const text = this.buffer.slice(0, at); this.buffer = this.buffer.slice(at + next.mark.length).replace(/^\n/, ''); this.waiting.shift(); next.done(text); }
    }
    for (const w of this.waiting.splice(0)) w.done('@@E|true|57P01|connexion coupée\n');
  }
  /** Une instruction. Le résultat arrive plus tard si la connexion attend un verrou. */
  async rows(sql: string): Promise<string[]> {
    const mark = `@@F${++this.count}@@`, text = new Promise<string>(done => this.waiting.push({ mark, done }));
    await this.writer.write(new TextEncoder().encode(`${sql}\n;\n\\echo '@@E|':ERROR'|':SQLSTATE'|':LAST_ERROR_MESSAGE\n\\echo ${mark}\n`));
    const out = await text, at = out.lastIndexOf('@@E|'), [, failed, code] = out.slice(at).split('|');
    if (failed === 'true') throw new SqlError(code, out.slice(at).split('|').slice(3).join('|').trim());
    return out.slice(0, at).split('\n').filter(Boolean);
  }
  json = async <T = Row>(sql: string): Promise<T> => JSON.parse((await this.rows(`select to_json(x) from (${sql}) t(x)`))[0] ?? 'null');
  table = async (sql: string): Promise<Row[]> => JSON.parse((await this.rows(`select coalesce(jsonb_agg(t), '[]') from (${sql}) t`))[0]);
  /** Rôle et jeton d'une requête de l'API : comme PostgREST, l'identité est celle du jeton. */
  async as(role: 'postgres' | 'service_role' | 'authenticated' | 'anon', uid?: string): Promise<Sql> {
    await this.rows('reset role'); await this.rows(`select set_config('request.jwt.claims', ${lit(JSON.stringify(role === 'postgres' ? {} : { role, ...(uid ? { sub: uid } : {}) }))}, false)`); if (role !== 'postgres') await this.rows(`set role ${role}`); return this;
  }
  rpc = <T = Row>(name: string, args: Row): Promise<T> => this.json<T>(`select public.${name}(${Object.entries(args).map(([k, v]) => `${k} => ${lit(v)}`).join(', ')})`);
  /** Coupe la connexion comme une panne réseau : le serveur annule ce qui n'était pas validé. */
  async kill() { open.delete(this); try { this.process.kill(); } catch { /* déjà terminé */ } await this.process.status; }
  async close() { open.delete(this); try { await this.writer.close(); } catch { /* déjà fermé */ } await this.process.status; }
}
export const closeAll = async () => { await Promise.all([...open].map(s => s.kill())); };
export const lit = (v: unknown): string => v === null || v === undefined ? 'null' : typeof v === 'number' || typeof v === 'boolean' ? String(v) : typeof v === 'object' ? `$js$${JSON.stringify(v)}$js$::jsonb` : `'${String(v).replaceAll("'", "''")}'`;
export const uuid = () => crypto.randomUUID() as string;

async function docker(args: string[], input?: string): Promise<string> {
  const p = new Deno.Command('docker', { args, stdin: input === undefined ? 'null' : 'piped', stdout: 'piped', stderr: 'piped' }).spawn();
  if (input !== undefined) { const w = p.stdin.getWriter(); await w.write(new TextEncoder().encode(input)); await w.close(); }
  const r = await p.output(), text = new TextDecoder(); if (!r.success) throw new Error(text.decode(r.stderr)); return text.decode(r.stdout);
}
/** Applique un fichier SQL entier, comme lors d'une migration. L'erreur éventuelle est renvoyée telle quelle. */
export const applyText = (database: string, sql: string) => docker(['exec', '-i', CONTAINER, 'psql', '-X', '-q', '-A', '-t', '-U', 'postgres', '-d', database, '-v', 'ON_ERROR_STOP=1'], sql);
export const applyFile = (database: string, path: string) => applyText(database, Deno.readTextFileSync(path));
/** Bases d'essai sans B1 : elles servent de témoin. */
const unprotected = new Set<string>();
export const migration = (n: 1 | 2) => `supabase/migrations/${MIGRATIONS[n - 1]}.sql`;
/** Base neuve copiée du schéma reconstruit, avec zéro, une ou deux migrations de B1. */
export async function database(name: string, level: 0 | 1 | 2): Promise<string> {
  await docker(['exec', CONTAINER, 'psql', '-U', 'supabase_admin', '-d', 'template1', '-q', '-c', `drop database if exists ${name} with (force)`, '-c', `create database ${name} template socle owner postgres`]);
  if (level === 0) unprotected.add(name); else unprotected.delete(name);
  for (let n = 1; n <= level; n++) await applyFile(name, migration(n as 1 | 2));
  const admin = await Sql.connect(name);
  for (const [id, role, banned] of [[OWNER, 'workspace_operator', false], [MEMBER, 'workspace_operator', false], [ADMIN, 'role_admin', false], [SUSPENDED, 'workspace_operator', true], [OUTSIDER, null, false]] as Array<[string, string | null, boolean]>) {
    await admin.rows(`insert into auth.users(id, email, banned_until) values ('${id}', '${id}@example.invalid', ${banned ? "now() + interval '1 year'" : 'null'})`);
    if (role) await admin.rows(`insert into public.app_roles(user_id, role) values ('${id}', '${role}')`);
  }
  await admin.close(); return name;
}
const fixed = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const OWNER = fixed(1), MEMBER = fixed(2), ADMIN = fixed(3), SUSPENDED = fixed(4), OUTSIDER = fixed(5);

// ───────────────────────────── Attentes observées ─────────────────────────────
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
/** Lance une requête et rend la main seulement quand PostgreSQL la déclare bloquée, ou quand elle se termine. */
export async function start<T>(watch: Sql, on: Sql, run: () => Promise<T>): Promise<{ done: Promise<{ ok?: T; error?: SqlError }>; blockedBy: number[] }> {
  let finished = false; const done = run().then(ok => ({ ok }), (error: SqlError) => ({ error })).finally(() => { finished = true; });
  for (let i = 0; i < 400 && !finished; i++) {
    const blockers = await watch.json<number[]>(`select pg_blocking_pids(${on.pid})`); if (blockers.length) return { done, blockedBy: blockers }; await sleep(10);
  }
  return { done, blockedBy: [] };
}
/** Verrous de ligne ou de transaction détenus : table, mode, obtenu ou attendu. */
export const locks = (watch: Sql, pid: number) => watch.table(`select coalesce(relation::regclass::text, locktype) as objet, mode, granted from pg_locks where pid = ${pid} and database is not distinct from coalesce(database, 0) order by 1, 2`);

// ───────────────────────────── Dossier fictif ─────────────────────────────
const reader = (sql: Sql): FreightReader => ({ from: table => ({ select: columns => {
  const filters: string[] = []; const query = { eq: (c: string, v: string) => { filters.push(`${c} = ${lit(v)}`); return query; },
    then: (ok: (v: { data: unknown; error: null }) => unknown, no: (e: unknown) => unknown) => sql.table(`select ${columns} from public.${table} where ${filters.join(' and ')}`).then(data => ({ data, error: null })).then(ok, no) };
  return query as never;
} }) });
const catalogueLine = (category: string, amount: number) => ({ category, label: category === 'SEA_FREIGHT' ? 'Fret maritime' : 'Frais portuaires', amount, currency: 'XOF', type: 'service_package', quantity: 1, unit: 'forfait',
  source: { type: 'catalogue_sodatra', reference: 'P5-export', confidence: 0.95 } });
/** Totaux détaillés d'un calcul, tels que run-pricing les écrit : la version les recopie. */
const OUTPUTS = { totals: { subtotal_before_sodatra_vat: 8000, total_payable: 8000, honoraires_ht: 0, honoraires_tva: 0, honoraires_ttc: 0 } };
export const REASON = 'Justification fictive du banc SQL';
/** Prix de vente avec traitement fiscal documenté : il entre dans le total. */
export const sale = (amount: number | null, extra: Row = {}): Row => ({ type: 'edit', line_id: 'source:1', reason: REASON, amount, basis: amount === null ? 'unknown' : 'taxes_included', ...(amount === null ? {} : { sea_freight: { origin: 'sale_price', fiscal_reference: 'Avis fictif n° 1' } }), ...extra });
export const insurance = (amount = 50000, id = 'operator:assurance'): Row => ({ type: 'add', line_id: id, reason: REASON, label: 'Assurance', kind: 'additional', amount, basis: 'taxes_included', service_key: 'INSURANCE',
  addition_review: { schema_version: 1, source_reference: 'Offre fictive n° 1', scope: 'Lot unique', applicable: true, not_already_included: true } });
export const portCharges = (amount: number): Row => ({ type: 'edit', line_id: 'source:0', reason: REASON, amount, basis: 'taxes_included' });

export interface Prepared { args: Row; draft: CommercialPreparation }
export class Case {
  id = uuid(); request = uuid(); offer = uuid(); run = ''; source = ''; runs = 0;
  /** admin : écritures de préparation. server : appels du serveur. member : écritures directes d'un opérateur admis. */
  constructor(public admin: Sql, public server: Sql, public client: string | null = null) {}
  static async create(admin: Sql, server: Sql, options: { client?: string; freight?: boolean; until?: 'offre' | 'calcul' | 'source' } = {}): Promise<Case> {
    const c = new Case(admin, server, options.client ?? null);
    await admin.rows(`insert into public.quote_cases(id, status, request_type, created_by) values ('${c.id}', 'PRICED_DRAFT', 'SEA_FCL_IMPORT', '${OWNER}')`);
    if (c.client) await admin.rows(`insert into public.quote_facts(case_id, fact_key, fact_category, value_text, source_type) values ('${c.id}', 'client.code', 'contacts', '${c.client}', 'operator')`);
    if (options.freight !== false) await c.addOffer(admin, 300000, c.request, c.offer);
    if (options.until !== 'offre') { await c.calculate({ freight: options.freight !== false }); if (options.until !== 'calcul') await c.createSource(); }
    return c;
  }
  async addOffer(on: Sql, amount: number, request = uuid(), fact = uuid(), selected = true): Promise<string> {
    await on.rows(`insert into public.external_quote_requests(id, case_id, partner_name, purpose, purpose_detail, status, is_selected, created_by) values ('${request}', '${this.id}', 'Partenaire fictif', 'freight_rate', 'Fret maritime', 'facts_validated', ${selected}, '${OWNER}')`);
    const response = uuid(); await on.rows(`insert into public.external_quote_responses(id, request_id, case_id, status) values ('${response}', '${request}', '${this.id}', 'analyzed')`);
    await on.rows(`insert into public.external_quote_response_facts(id, response_id, request_id, case_id, fact_key, proposed_value_number, currency, source_excerpt, validation_status, validated_at) values ('${fact}', '${response}', '${request}', '${this.id}', 'cargo.freight_cost', ${amount}, 'XOF', 'Fret maritime, forfait global : ${amount} FCFA', 'validated', now())`);
    return request;
  }
  select = (on: Sql, value: boolean) => on.rows(`update public.external_quote_requests set is_selected = ${value} where id = '${this.request}'`);
  basis = (on = this.server) => on.rpc('freight_revisions_read', { p_case: this.id, p_client: this.client });
  facts = () => this.admin.table(`select id, fact_key, fact_category, value_text, value_number, value_json, value_date, source_type, confidence, coalesce(is_validated, false) as is_validated from public.quote_facts where case_id = '${this.id}' and is_current`);
  /** Contenu d'un calcul, dans l'ordre de run-pricing : compteurs, puis offres, puis contrat. */
  async pricing(options: { freight?: boolean; legacy?: boolean; basis?: Row | null } = {}): Promise<Row> {
    const freight = options.freight !== false, basis = options.basis !== undefined ? options.basis : freight && !options.legacy && !unprotected.has(this.admin.database) ? await this.basis() : null, lines: unknown[] = [catalogueLine('PORT_CHARGES', 8000)];
    if (freight) { const line = catalogueLine('SEA_FREIGHT', 50000); lines.push(options.legacy ? line : exportFreightLine(line, await resolveFreightPurchase(await readFreightOffers(reader(this.admin), this.id), null), await readFreightContract(reader(this.admin), this.client))); }
    return { basis, lines };
  }
  /** Ajouts de calcul d'un même dossier, l'un après l'autre : voir I5 (même numéro réservé deux fois), défaut antérieur prouvé à part. */
  private static queue = new Map<string, Promise<unknown>>();
  insertRun = (on: Sql, p: Row, status = 'success', id = uuid()): Promise<string> => {
    const mine = (Case.queue.get(this.id) ?? Promise.resolve()).catch(() => {}).then(async () => {
      // Comme run-pricing : numéro réservé d'abord, dans sa propre transaction. Ancien schéma : la colonne freight_basis n'existe pas.
      const number = await on.json<number>(`select public.get_next_pricing_run_number('${this.id}')`), column = p.basis === null ? ['', ''] : [', freight_basis', `, ${lit(p.basis)}`];
      await on.rows(`insert into public.pricing_runs(id, case_id, run_number, inputs_json, facts_snapshot, outputs_json, tariff_lines, total_ht, total_ttc, currency, status, started_at, completed_at, created_by${column[0]})
        values ('${id}', '${this.id}', ${number}, '{}', ${lit(await this.facts())}, ${lit(p.outputs ?? OUTPUTS)}, ${lit(p.lines)}, 8000, 8000, 'XOF', '${status}', clock_timestamp(), clock_timestamp(), '${OWNER}'${column[1]})`);
      return id;
    });
    Case.queue.set(this.id, mine); return mine;
  };
  async calculate(options: { freight?: boolean; legacy?: boolean; basis?: Row | null } = {}): Promise<string> { this.run = await this.insertRun(this.server, await this.pricing(options)); return this.run; }
  async sourceArgs(run = this.run, change: (snapshot: Row) => void = () => {}): Promise<Row> {
    const raw = await this.admin.json<Row[]>(`select tariff_lines from public.pricing_runs where id = '${run}'`), printed = raw.map(l => ({ service_code: l.category, description: l.label, quantity: 1, unit_price: l.amount, amount: l.amount, currency: 'XOF' }));
    const total = raw.reduce((sum, l) => sum + (l.amount ?? 0), 0), snapshot: Row = { meta: { pricing_run_id: run, quoteQualification: { level: 'provisional', reasons: [], firmTotalPolicy: 'excludes_reserved_items' } }, inputs: {}, client: {}, lines: printed, raw_lines: raw, sources: [],
      totals: { currency: 'XOF', total_ht: total, total_ttc: total, subtotal_before_sodatra_vat: total, total_payable: total, honoraires_ht: 0, honoraires_tva: 0, honoraires_ttc: 0 } };
    change(snapshot); return { p_case: this.id, p_run: run, p_actor: OWNER, p_snapshot: snapshot, p_lines: snapshot.lines };
  }
  async createSource(): Promise<Row> { const r = await this.server.rpc('create_canonical_quotation_version', await this.sourceArgs()); this.source = r.version_id; return r; }
  /** Nouveau calcul, puis nouvelle version source. */
  async recalculate() { await this.calculate(); await this.createSource(); }
  read = async (on?: Sql): Promise<Row> => { const s = on ?? await Sql.connect(this.admin.database); if (!on) await s.as('authenticated', OWNER); try { return await s.rpc('commercial_read', { p_case_id: this.id }); } finally { if (!on) await s.close(); } };
  /** Envoi de décisions préparé par les fonctions de l'application, sur la base que l'écran vient de lire. */
  async prepare(actions: Row[], options: { id?: string; ids?: string[]; state?: Row; on?: string | null } = {}): Promise<Prepared> {
    const state = options.state ?? await this.read(), d = state.freight_decision, usable = d ? d.usable_id : state.head_id;
    let draft: CommercialPreparation = (usable === null ? null : usable === state.head_id ? state.draft : d.usable_draft) ?? prepareCommercialQuote(this.id, state.source_version_id, state.snapshot);
    const request = actions.map((action, i) => ({ operation_id: options.ids?.[i] ?? uuid(), action }));
    for (const r of request) draft = reviseCommercialPreparation(draft, r.action as CommercialAction, { expected_revision: draft.revision, operation_id: r.operation_id, actor_id: OWNER, occurred_at: new Date().toISOString() });
    return { draft, args: { p_id: options.id ?? uuid(), p_case: this.id, p_source: state.source_version_id, p_parent: state.head_id, p_based_on: usable, p_actor: OWNER, p_source_hash: state.source_hash, p_context_hash: state.context_hash, p_request: request, p_draft: draft } };
  }
  store = (p: Prepared, on = this.server) => on.rpc('commercial_store_v2', p.args);
  storeOld = (p: Prepared, on = this.server) => { const { p_based_on: _, p_app_refusal: __, ...args } = p.args; return on.rpc('commercial_store', args); };
  /** Décision complète, acceptée ou non. */
  async decide(actions: Row[], options: Parameters<Case['prepare']>[1] = {}): Promise<Prepared & { result: Row; id: string }> { const p = await this.prepare(actions, options); return { ...p, id: p.args.p_id, result: await this.store(p) }; }
  versionArgs = (p: Prepared): Row => ({ p_revision: p.args.p_id, p_actor: OWNER, p_snapshot: composeCommercialSnapshot(p.draft, p.args.p_id) });
  version = (p: Prepared, on = this.server) => on.rpc('commercial_create_version_v2', this.versionArgs(p));
  versionOld = (p: Prepared, on = this.server) => on.rpc('commercial_create_version', this.versionArgs(p));
  versions = () => this.admin.table(`select id, version_number, status, is_selected, commercial_revision_id, snapshot #>> '{totals,total_ht}' as total from public.quotation_versions where case_id = '${this.id}' order by created_at, version_number`);
  outcomes = () => this.admin.table(`select operation_id, outcome, stage, reason_code from public.commercial_decision_outcomes where case_id = '${this.id}' order by id`);
  revisions = () => this.admin.table(`select id, parent_id, revision from public.quote_commercial_revisions where case_id = '${this.id}' order by created_at, revision`);
  /** Tout ce qu'un refus ne doit pas toucher. */
  frozen = () => this.admin.json<string>(`select md5(jsonb_build_object('v', (select jsonb_agg(to_jsonb(v) order by v.id) from public.quotation_versions v where case_id = '${this.id}'), 'l', (select jsonb_agg(to_jsonb(l) order by l.id) from public.quotation_version_lines l join public.quotation_versions v on v.id = l.quotation_version_id where v.case_id = '${this.id}'),
    'c', (select to_jsonb(c) from public.quote_cases c where id = '${this.id}'), 't', (select jsonb_agg(to_jsonb(t) order by t.id) from public.case_timeline_events t where case_id = '${this.id}'))::text)`);
}

// ───────────────────────────── Scénario d'estimation ─────────────────────────────
const SCOPE = { schema_version: 2, transport_mode: 'MARITIME', movement_direction: 'IMPORT', terminal_operation_mode: null,
  cargo_units: [{ unit_ref: 'lot-1', unit_kind: 'CONTAINER', equipment_code: '20dv', packaging: 'unknown', quantity: 1, gross_weight_kg: 12000, chargeable_weight_kg: null, volume_dm3: null, temperature_control_required: false,
    temperature_setpoint_celsius: null, classification_status: 'unknown', destination_ref: null, dangerous_goods: null, required_attachment_status: 'not_required', ownership: 'SOC', un_number: null, imo_class: null, weight_basis: 'per_unit', scenario_basis: 'Lot fictif' }] };
/** Scénario sélectionné et calculé, prêt à produire une sortie. */
export async function scenario(c: Case, lines: unknown[] = [catalogueLine('PORT_CHARGES', 8000)]): Promise<Row> {
  const call = (name: string, args: Row) => c.server.rpc(name, args), key = () => `banc-${uuid()}`, print = 'a'.repeat(64);
  const made = await call('manage_quote_scenario', { p_case_id: c.id, p_operation: 'create', p_actor_user_id: OWNER, p_idempotency_key: key(), p_request_fingerprint: print, p_title: 'Scénario fictif', p_scope_snapshot: SCOPE });
  await call('manage_quote_scenario', { p_case_id: c.id, p_operation: 'select', p_actor_user_id: OWNER, p_idempotency_key: key(), p_request_fingerprint: print, p_scenario_id: made.scenario_id });
  const s = { id: made.scenario_id, hash: made.scope_hash, run: '' }; s.run = (await c.server.rpc('record_quote_scenario_pricing_run', await scenarioRun(c, s, lines))).pricing_run_id; return s;
}
export const scenarioRun = async (c: Case, s: Row, lines: unknown[] = [catalogueLine('PORT_CHARGES', 8000)]): Promise<Row> => ({ p_case_id: c.id, p_scenario_id: s.id, p_expected_scope_hash: s.hash, p_idempotency_key: `banc-${uuid()}`, p_request_fingerprint: 'a'.repeat(64), p_actor_user_id: OWNER,
  p_result: { status: 'success', qualification: 'provisional', blockers: [], scenario_snapshot: SCOPE, inputs_json: {}, facts_snapshot: await c.facts(), assumptions_snapshot: [], overlay_json: [], reservations: [], engine_request: null, engine_response: null, tariff_lines: lines, tariff_sources: [],
    firm_total_ht: 0, firm_total_ttc: 0, indicative_total_ht: 8000, indicative_total_ttc: 8000, currency: 'XOF', duration_ms: 1 } });
export const scenarioOutput = (c: Case, s: Row, on: Sql, key = `banc-${uuid()}`) => on.rpc('create_scenario_quotation_version', { p_case_id: c.id, p_scenario_id: s.id, p_scenario_pricing_run_id: s.run, p_expected_scope_hash: s.hash, p_idempotency_key: key, p_actor_user_id: OWNER });
export const adopt = (c: Case, s: Row, on: Sql) => on.rpc('adopt_operator_quotation_basis', { p_case_id: c.id, p_scenario_id: s.id, p_scenario_pricing_run_id: s.run, p_expected_scope_hash: s.hash, p_idempotency_key: `banc-${uuid()}`, p_actor_user_id: OWNER });

// ───────────────────────────── Vérifications partagées ─────────────────────────────
export async function refused(run: () => Promise<unknown>, code: string, message: RegExp): Promise<void> {
  try { await run(); } catch (e) { if (e instanceof SqlError && e.code === code && message.test(e.message)) return; throw e; }
  throw new Error(`refus attendu : ${code} ${message}`);
}
export interface Bench { db: string; admin: Sql; server: Sql; watch: Sql; connect: (role?: 'service_role' | 'authenticated' | 'anon' | 'postgres', uid?: string) => Promise<Sql> }
/** Ouvre une base d'essai le temps d'un test ; les connexions sont fermées même en cas d'échec. */
export async function bench(db: string): Promise<Bench> {
  const connect: Bench['connect'] = async (role = 'service_role', uid) => await (await Sql.connect(db)).as(role, uid);
  return { db, admin: await Sql.connect(db), watch: await Sql.connect(db), server: await connect(), connect };
}

// ───────────────────────────── Fins de calcul ─────────────────────────────
/** Termine un calcul comme le fait chaque chemin du serveur. */
export type Ending = 'ajout direct' | 'mise à jour directe' | 'lots' | 'groupes PAD' | 'poids PAD';
export const ENDINGS: Ending[] = ['ajout direct', 'mise à jour directe', 'lots', 'groupes PAD', 'poids PAD'];
export async function finish(c: Case, how: Ending, p: Row, on: Sql): Promise<string> {
  if (how === 'ajout direct') return await c.insertRun(on, p);
  const run = await c.insertRun(on, { basis: p.basis, lines: null }, 'running');
  if (how === 'mise à jour directe') { await on.rows(`update public.pricing_runs set status = 'success', tariff_lines = ${lit(p.lines)} where id = '${run}' and status = 'running'`); return run; }
  const p_result = { status: 'success', engine_request: {}, engine_response: {}, outputs_json: {}, tariff_lines: p.lines, total_ht: 8000, total_ttc: 8000, currency: 'XOF', tariff_sources: [], completed_at: new Date().toISOString(), duration_ms: 1 }, base = { p_case_id: c.id, p_run_id: run, p_result };
  if (how === 'lots') { const x = await on.rpc('read_lot_confirmation_context', { p_case_id: c.id }); await on.rpc('complete_lot_pricing', { ...base, p_context_hash: x.context_hash, p_pad_heads: x.pad_heads, p_lot_heads: x.heads, p_weight_head_id: x.weight_head_id }); return run; }
  const x = await on.rpc('read_pad_group_context', { p_case_id: c.id });
  await on.rpc(how === 'groupes PAD' ? 'complete_pad_group_pricing' : 'complete_pad_weight_pricing', { ...base, p_context_hash: x.context_hash, p_heads: x.heads, ...(how === 'poids PAD' ? { p_weight_head_id: null } : {}) }); return run;
}
export const importFreight = { ...catalogueLine('SEA_FREIGHT', 50000), source: { type: 'rate_card', reference: 'Tarif import fictif', confidence: 0.9 } };
