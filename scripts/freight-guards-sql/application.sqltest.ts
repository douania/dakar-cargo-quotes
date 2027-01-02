// Le vrai code de l'application (calcul, version, préparation commerciale) sur le vrai PostgreSQL, à travers PostgREST comme en service.
// PostgREST partage le réseau du conteneur de la base : boucle locale seule, aucun port ouvert. Comptes, jetons et tarifs fictifs.
// ANCIEN_CODE=<dossier d'un commit antérieur> active en plus les essais de retour arrière avec le code de ce commit.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { handlers, type Row } from '../../supabase/functions/_tests/pricing-recipe-fixture.ts';
import { handleCommercialPreparation } from '../../supabase/functions/manage-commercial-preparation/index.ts';
import { applyFile, CONTAINER, database, lit, OWNER, sale, insurance, sleep, Sql, uuid } from './banc.ts';

type Handler = (request: Request) => Promise<Response>;
const HOST = 'https://fixture.invalid', SECRET = `secret-fictif-${uuid()}`, IMAGE = 'public.ecr.aws/supabase/postgrest:v16.5';
const run = async (args: string[], input?: string) => { const p = new Deno.Command('docker', { args, stdin: input === undefined ? 'null' : 'piped', stdout: 'piped', stderr: 'piped' }).spawn(); if (input !== undefined) { const w = p.stdin.getWriter(); await w.write(new TextEncoder().encode(input)); await w.close(); } const r = await p.output(); if (!r.success) throw new Error(new TextDecoder().decode(r.stderr)); return new TextDecoder().decode(r.stdout); };
const b64 = (v: Uint8Array | string) => btoa(typeof v === 'string' ? v : String.fromCharCode(...v)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
async function token(claims: Row) { const head = `${b64('{"alg":"HS256","typ":"JWT"}')}.${b64(JSON.stringify({ ...claims, exp: Math.floor(Date.now() / 1000) + 3600 }))}`, key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); return `${head}.${b64(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(head))))}`; }
const SERVICE = await token({ role: 'service_role' }), ANON = await token({ role: 'anon' }), USER = await token({ role: 'authenticated', sub: OWNER });

/** Connexion HTTP vers PostgREST, dans le réseau du conteneur. */
class Line {
  private process: Deno.ChildProcess; private reader: ReadableStreamDefaultReader<Uint8Array>; private writer: WritableStreamDefaultWriter<Uint8Array>; private buffer = new Uint8Array(); born = Date.now();
  constructor(port: number) { this.process = new Deno.Command('docker', { args: ['exec', '-i', CONTAINER, 'nc', '127.0.0.1', String(port)], stdin: 'piped', stdout: 'piped', stderr: 'null' }).spawn(); this.reader = this.process.stdout.getReader(); this.writer = this.process.stdin.getWriter(); }
  private async more() { const { value, done } = await this.reader.read(); if (done) throw new Error('PostgREST a fermé la connexion'); const all = new Uint8Array(this.buffer.length + value.length); all.set(this.buffer); all.set(value, this.buffer.length); this.buffer = all; }
  private async take(n: number) { while (this.buffer.length < n) await this.more(); const out = this.buffer.slice(0, n); this.buffer = this.buffer.slice(n); return out; }
  private async until(mark: string) { const m = new TextEncoder().encode(mark); for (let i = 0; ; i++) { while (i + m.length > this.buffer.length) await this.more(); if (m.every((b, k) => this.buffer[i + k] === b)) return new TextDecoder().decode(await this.take(i + m.length)).slice(0, -mark.length); } }
  async send(head: string, body: Uint8Array, bare: boolean) {
    await this.writer.write(new TextEncoder().encode(head)); if (body.length) await this.writer.write(body); const [first, ...rest] = (await this.until('\r\n\r\n')).split('\r\n'), status = Number(first.split(' ')[1]), headers = rest.map(h => [h.slice(0, h.indexOf(':')), h.slice(h.indexOf(':') + 1).trim()] as [string, string]), get = (n: string) => headers.find(([k]) => k.toLowerCase() === n)?.[1], parts: Uint8Array[] = [];
    if (!bare && status !== 204) { if (get('transfer-encoding')?.includes('chunked')) for (;;) { const size = parseInt(await this.until('\r\n'), 16); if (!size) { await this.until('\r\n'); break; } parts.push(await this.take(size)); await this.take(2); } else if (get('content-length')) parts.push(await this.take(Number(get('content-length')))); }
    return { status, headers, text: new TextDecoder().decode(new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer())) };
  }
  async close() { try { this.process.kill(); } catch { /* déjà terminé */ } await this.process.status; }
}
class App {
  before: Record<string, () => Promise<unknown>> = {}; after: Record<string, () => Promise<unknown>> = {}; seen: string[] = []; private idle: Line[] = [];
  /** Une connexion neuve par requête, ouverte d'avance ; trop vieille, elle est abandonnée avant tout envoi. */
  private line = async () => { let next = this.idle.shift(); while (next && Date.now() - next.born > 10000) { await next.close(); next = this.idle.shift(); } while (this.idle.length < 4) this.idle.push(new Line(this.port)); return next ?? new Line(this.port); };
  close = async () => { for (const l of this.idle.splice(0)) await l.close(); await this.admin.close(); };
  constructor(public admin: Sql, private port: number, private code: Record<string, Handler>) {}
  /** Transmet la requête à PostgREST ; tout autre hôte est interdit. */
  fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init), url = new URL(request.url); assertEquals(url.origin, HOST, 'hôte externe interdit'); this.seen.push(`${request.method} ${url.pathname}`);
    if (url.pathname === '/auth/v1/user') return Response.json({ id: OWNER, aud: 'authenticated', role: 'authenticated', email: 'operateur@example.invalid' });
    if (url.pathname.startsWith('/functions/v1/')) { const name = url.pathname.split('/').pop()!; assertEquals(name, 'price-service-lines', 'seul service interne attendu'); return await this.code[name](request); }
    const step = async (from: App['before']) => { const key = Object.keys(from).find(k => url.pathname.endsWith(k)); if (key) { const act = from[key]; delete from[key]; await act(); } }; await step(this.before);
    const body = ['GET', 'HEAD'].includes(request.method) ? new Uint8Array() : new Uint8Array(await request.arrayBuffer()), names = ['accept', 'authorization', 'content-type', 'prefer', 'range', 'accept-profile', 'content-profile'], line = await this.line();
    const { status, headers, text } = await line.send(`${request.method} ${url.pathname.replace('/rest/v1', '')}${url.search} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n${[...request.headers].filter(([k]) => names.includes(k)).map(([k, v]) => `${k}: ${v}\r\n`).join('')}Content-Length: ${body.length}\r\n\r\n`, body, request.method === 'HEAD'); await line.close();
    await step(this.after); return new Response([204, 304].includes(status) || request.method === 'HEAD' ? null : text, { status, headers: headers.filter(([k]) => !/^(transfer-encoding|connection|content-length)$/i.test(k)) });
  };
  call = async (name: string, body: Row) => { const r = await this.code[name](new Request(`${HOST}/functions/v1/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${USER}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })), text = await r.text(); return { status: r.status, body: (text ? JSON.parse(text) : {}) as Row }; };
}
const folder = `b1sql_api_${uuid().slice(0, 6)}`, started: string[] = [];
async function open(db: string, port: number, code: Record<string, Handler>): Promise<App> {
  const name = `${folder}_${port}`; started.push(name);
  await run(['run', '-d', '--pull=never', '--name', name, '--label', 'lot=b1-sql-fret', '--network', `container:${CONTAINER}`, '-e', `PGRST_DB_URI=postgres://authenticator@127.0.0.1:5432/${db}`, '-e', 'PGRST_DB_SCHEMAS=public', '-e', 'PGRST_DB_ANON_ROLE=anon', '-e', `PGRST_JWT_SECRET=${SECRET}`, '-e', `PGRST_SERVER_PORT=${port}`, '-e', `PGRST_ADMIN_SERVER_PORT=${port + 100}`, '-e', 'PGRST_SERVER_HOST=127.0.0.1', IMAGE]);
  for (let i = 0; ; i++) { const up = await run(['exec', CONTAINER, 'curl', '-s', '-o', '/dev/null', '-w', '%{http_code}', `http://127.0.0.1:${port + 100}/ready`]).catch(() => ''); if (up === '200') break; if (i > 100) throw new Error(`PostgREST absent : ${await run(['logs', name])}`); await sleep(150); }
  const admin = await Sql.connect(db);
  for (const [code, price] of [['PORT_CHARGES', 8000], ['SEA_FREIGHT', 50000]]) { await admin.rows(`insert into public.pricing_service_catalogue(service_code, service_name, unit_type, pricing_mode, base_price, min_price, currency, active, mode_scope) values ('${code}', 'Fictif ${code}', 'forfait', 'FIXED', ${price}, 0, 'XOF', true, 'SEA')`); await admin.rows(`insert into public.service_quantity_rules(service_key, quantity_basis, default_unit) values ('${code}', 'FLAT', 'forfait')`); }
  return new App(admin, port, code);
}
const closing = async () => { for (const n of started.splice(0)) await run(['rm', '-f', n]); };

/** Dossier fictif d'export : achat 300 000, catalogue 50 000, autres frais 8 000, plus les frais de douane du barème livré par les migrations. */
class File { id = uuid(); request = uuid(); offer = uuid(); state: Row = {}; sent: Row = {};
  constructor(public app: App) {}
  static async create(app: App): Promise<File> {
    const f = new File(app), a = app.admin; await a.rows(`insert into public.quote_cases(id, status, request_type, created_by) values ('${f.id}', 'ACK_READY_FOR_PRICING', 'SEA_FCL_IMPORT', '${OWNER}')`);
    for (const [k, c, v] of [['service.package', 'service', 'EXPORT_SENEGAL'], ['routing.incoterm', 'routing', 'FOB'], ['routing.final_destination', 'routing', 'Dakar'], ['cargo.weight_kg', 'cargo', 25000], ['cargo.description', 'cargo', 'MARCHANDISE FICTIVE'], ['cargo.containers', 'cargo', [{ type: '20DV', quantity: 1 }]]] as Array<[string, string, unknown]>) await a.rows(`insert into public.quote_facts(case_id, fact_key, fact_category, source_type, value_text, value_number, value_json) values ('${f.id}', '${k}', '${c}', 'operator', ${typeof v === 'string' ? lit(v) : 'null'}, ${typeof v === 'number' ? v : 'null'}, ${typeof v === 'object' ? lit(v) : 'null'})`);
    await a.rows(`insert into public.external_quote_requests(id, case_id, partner_name, purpose, purpose_detail, status, is_selected, created_by) values ('${f.request}', '${f.id}', 'Partenaire fictif', 'freight_rate', 'Fret maritime', 'facts_validated', true, '${OWNER}')`); const answer = uuid(); await a.rows(`insert into public.external_quote_responses(id, request_id, case_id, status) values ('${answer}', '${f.request}', '${f.id}', 'analyzed')`);
    await a.rows(`insert into public.external_quote_response_facts(id, response_id, request_id, case_id, fact_key, proposed_value_number, currency, source_excerpt, validation_status, validated_at) values ('${f.offer}', '${answer}', '${f.request}', '${f.id}', 'cargo.freight_cost', 300000, 'XOF', 'Fret maritime, forfait global : 300 000 FCFA', 'validated', now())`); return f;
  }
  select = (v: boolean) => this.app.admin.rows(`update public.external_quote_requests set is_selected = ${v} where id = '${this.request}'`);
  flip = async () => { await this.select(false); await this.select(true); };
  price = async () => { await this.app.admin.rows(`update public.quote_cases set status = 'ACK_READY_FOR_PRICING' where id = '${this.id}'`); return await this.app.call('run-pricing', { case_id: this.id, allow_provisional: false }); };
  source = () => this.app.call('generate-quotation-version', { case_id: this.id });
  async ready() { const r = await this.price(); assertEquals(r.status, 200, JSON.stringify(r.body).slice(0, 600)); const v = await this.source(); assertEquals(v.status, 200, JSON.stringify(v.body).slice(0, 600)); return this; }
  read = async () => { const r = await this.app.call('manage-commercial-preparation', { action: 'read', case_id: this.id }); assertEquals(r.status, 200, JSON.stringify(r.body).slice(0, 600)); return this.state = r.body.data; };
  async save(action: Row) { await this.read(); const line = this.state.draft.lines.find((l: Row) => l.original?.category === 'SEA_FREIGHT')?.id; this.sent = { action: 'save', case_id: this.id, source_version_id: this.state.source_version_id, parent_id: this.state.head_id, source_hash: this.state.source_hash, context_hash: this.state.context_hash, operation_id: uuid(), operations: [{ operation_id: uuid(), action: action.type === 'edit' ? { ...action, line_id: line } : action }] }; return await this.send(); }
  send = () => this.app.call('manage-commercial-preparation', this.sent);
  version = (id = this.sent.operation_id) => this.app.call('generate-quotation-version', { case_id: this.id, commercial_revision_id: id });
  versions = () => this.app.admin.table(`select version_number as n, is_selected as s, snapshot #>> '{totals,total_ht}' as total from public.quotation_versions where case_id = '${this.id}' order by 1`);
}
const BUILD = { ...handlers, 'manage-commercial-preparation': handleCommercialPreparation as Handler };
/** Les fonctions de l'application n'utilisent que ces variables et ce fetch, remplacés le temps d'un essai. */
async function served(app: App, body: () => Promise<void>) {
  const old = globalThis.fetch, keys = { SUPABASE_URL: HOST, SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE, LOVABLE_API_KEY: '' }, saved = Object.keys(keys).map(k => [k, Deno.env.get(k)] as const);
  Object.entries(keys).forEach(([k, v]) => v ? Deno.env.set(k, v) : Deno.env.delete(k)); globalThis.fetch = app.fetch as typeof fetch; const print = [console.log, console.warn, console.error, console.info, console.debug]; console.log = (...x: unknown[]) => { if (String(x[0]).startsWith('preuve')) print[0](...x); }; console.warn = console.error = console.info = console.debug = () => {};
  try { await body(); await sleep(50); } finally { [console.log, console.warn, console.error, console.info, console.debug] = print; globalThis.fetch = old; saved.forEach(([k, v]) => v === undefined ? Deno.env.delete(k) : Deno.env.set(k, v)); }
}
const conflict = (r: { status: number; body: Row }, message?: RegExp) => { assertEquals(r.status, 409, JSON.stringify(r.body).slice(0, 500)); if (message) assert(message.test(JSON.stringify(r.body)), JSON.stringify(r.body).slice(0, 500)); };

Deno.test({ name: 'Application actuelle sur le vrai PostgreSQL', sanitizeOps: false, sanitizeResources: false, fn: async t => {
  const app = await open(await database('appli', 2), 3100, BUILD), step = (name: string, body: () => Promise<void>) => t.step(name, () => served(app, body)); try {
    await step('chaîne complète : calcul, version source, vente 350 000 et assurance 50 000, version augmentée de 400 000 exactement', async () => {
      const f = await (await File.create(app)).ready(); const [saved] = await app.admin.table(`select freight_basis, status from public.pricing_runs where case_id = '${f.id}'`); assertEquals([saved.status, saved.freight_basis.offer_revision, saved.freight_basis.client_code], ['success', 2, null], 'compteurs gardés avec le calcul');
      assertEquals((await f.save(sale(350000))).status, 200); assertEquals((await f.save(insurance())).status, 200); const v = await f.version(), all = await f.versions(), base = Number(all[0].total); assertEquals(v.status, 200); assert(base > 8000); assertEquals([v.body.data?.total_ht ?? v.body.total_ht, ...all.map(x => [x.n, x.s, Number(x.total)])], [base + 400000, [1, false, base], [2, true, base + 400000]]);
      assertEquals((await f.version()).status, 200, 'relance : même version'); assertEquals((await f.versions()).length, 2); assert(app.seen.some(x => x.endsWith('/rpc/commercial_store_v2')) && !app.seen.some(x => /rpc\/commercial_(store|create_version)$/.test(x)), 'seules les fonctions protégées sont appelées');
    });
    await step('D1, D2 (Astra) par les vraies fonctions : A refusée, B bâtie sur A, offre rétablie : aucune version', async () => {
      const f = await (await File.create(app)).ready(); assertEquals((await f.save(sale(350000))).status, 200); const A = f.sent; assertEquals((await f.save(insurance())).status, 200); const B = f.sent; await f.select(false); f.sent = A; conflict(await f.send()); await f.select(true); conflict(await f.version(B.operation_id)); conflict(await f.version(A.operation_id)); assertEquals((await f.versions()).length, 1); conflict(await f.version(B.operation_id), /refusée/);
      assertEquals((await f.price()).status, 200); assertEquals((await f.source()).status, 200); assertEquals((await f.save(sale(350000))).status, 200, 'nouvelle décision humaine au même prix'); assertEquals((await f.version()).status, 200); const all = await f.versions(); assertEquals(Number(all.at(-1)!.total) - Number(all[1].total), 350000);
    });
    await step('offre changée puis rétablie entre les compteurs et les offres lus par le calcul : calcul refusé, aucun calcul réussi', async () => { const f = await File.create(app); app.after['/rpc/freight_revisions_read'] = f.flip; conflict(await f.price()); assertEquals(Object.keys(app.after), []); assertEquals(await app.admin.rows(`select count(*) from public.pricing_runs where case_id = '${f.id}' and status = 'success'`), ['0']); });
    await step('offre changée puis rétablie entre le contrôle et l\'écriture de la version source : aucune version', async () => { const f = await File.create(app); assertEquals((await f.price()).status, 200); app.before['/rpc/create_canonical_quotation_version'] = f.flip; conflict(await f.source()); assertEquals(await f.versions(), []); });
    await step('offre changée puis rétablie juste avant l\'enregistrement, puis juste avant la version : refus inscrit', async () => {
      const f = await (await File.create(app)).ready(); app.before['/rpc/commercial_store_v2'] = f.flip; conflict(await f.save(sale(350000))); conflict(await f.send(), /refusée/); assertEquals((await f.price()).status, 200); assertEquals((await f.source()).status, 200); assertEquals((await f.save(sale(350000))).status, 200); app.before['/rpc/commercial_create_version_v2'] = f.flip; conflict(await f.version()); conflict(await f.version(), /refusée/); assertEquals((await f.versions()).length, 2);
      assertEquals(await app.admin.rows(`select stage || ' ' || outcome from public.commercial_decision_outcomes where case_id = '${f.id}' order by id`), ['save refused', 'save accepted', 'create refused']);
    });
    await step('deux lots : compteurs gardés, offre changée puis rétablie en cours de calcul : aucun calcul réussi', async () => {
      const two = async () => { const f = await File.create(app); for (const i of [1, 2]) await app.admin.rows(`insert into public.quote_request_lines(case_id, line_index, line_label, request_type_hint, segment_text, source_excerpt, meta_json, extracted_facts_json) values ('${f.id}', ${i}, 'Lot ${i}', 'SEA_FCL_EXPORT', 'Lot ${i}', 'Lot ${i}', '{}', ${lit([{ key: 'cargo.weight_kg', value: 12000, valueType: 'number' }, { key: 'cargo.containers', value: [{ type: '20DV', quantity: 1 }], valueType: 'json' }])})`); return f; };
      const runs = (f: File) => app.admin.table(`select status, freight_basis ->> 'offer_revision' as r, inputs_json ->> 'mode' as mode from public.pricing_runs where case_id = '${f.id}' and status = 'success'`); const f = await two(); assertEquals((await f.price()).status, 200); assertEquals(await runs(f), [{ status: 'success', r: '2', mode: 'multi_lot' }]); assertEquals((await f.source()).status, 200);
      const g = await two(); app.after['/rpc/freight_revisions_read'] = g.flip; conflict(await g.price()); assertEquals(await runs(g), []);
    });
    await step('contrat client prioritaire ajouté après la décision : version refusée', async () => {
      const f = await File.create(app), client = `APP-${f.id.slice(0, 6)}`; await app.admin.rows(`insert into public.quote_facts(case_id, fact_key, fact_category, source_type, value_text) values ('${f.id}', 'client.code', 'contacts', 'operator', '${client}')`); await f.ready(); assertEquals(await app.admin.rows(`select freight_basis ->> 'client_code' from public.pricing_runs where case_id = '${f.id}'`), [client]); assertEquals((await f.save(sale(350000))).status, 200);
      await app.admin.rows(`insert into public.pricing_client_overrides(client_code, service_code, pricing_mode, base_price, currency, active) values ('${client}', 'SEA_FREIGHT', 'FIXED', 340000, 'XOF', true)`); conflict(await f.version()); assertEquals((await f.versions()).length, 1);
    });
    await step('réponse perdue après enregistrement : renvoi accepté, une seule révision', async () => { const f = await (await File.create(app)).ready(); assertEquals((await f.save(sale(350000))).status, 200); assertEquals((await f.send()).status, 200); assertEquals(await app.admin.rows(`select count(*) from public.quote_commercial_revisions where case_id = '${f.id}'`), ['1']); });
    await step('suspension de retour arrière : décision valide et à jour, aucune version, message clair, puis reprise', async () => {
      const f = await (await File.create(app)).ready(); assertEquals((await f.save(sale(350000))).status, 200); await applyFile('appli', 'supabase/rollbacks/20261106140000_freight_decision_guards_strict.sql'); conflict(await f.version(), /suspendue/); const g = await File.create(app); assertEquals((await g.price()).status, 200); conflict(await g.source(), /suspendue/); await applyFile('appli', 'supabase/rollbacks/20261106140000_freight_decision_guards_strict_resume.sql'); assertEquals((await f.version()).status, 200);
    });
  } finally { await app.close(); await closing(); }
} });

const OLD = Deno.env.get('ANCIEN_CODE');
Deno.test({ name: 'Retour arrière avec l\'ancien code de l\'application', ignore: !OLD, sanitizeOps: false, sanitizeResources: false, fn: async t => {
  const at = (p: string) => `file:///${OLD!.replaceAll('\\', '/')}/supabase/functions/${p}`, old = (await import(at('_tests/pricing-recipe-fixture.ts'))).handlers as Record<string, Handler>, prepare = (await import(at('manage-commercial-preparation/index.ts'))).handleCommercialPreparation as Handler;
  const db = await database('appli_ancien', 2), now = await open(db, 3110, BUILD), before = new App(now.admin, 3110, { ...old, 'manage-commercial-preparation': prepare }), files: Record<string, File> = {}; const step = (name: string, app: App, body: () => Promise<void>) => t.step(name, () => served(app, body)); try {
    await step('avant : nouveau code, une décision valide et une décision refusée', now, async () => { for (const k of ['valide', 'refusée']) { files[k] = await (await File.create(now)).ready(); assertEquals((await files[k].save(sale(350000))).status, 200); } await files['refusée'].select(false); conflict(await files['refusée'].version()); await files['refusée'].select(true); });
    await t.step('retour arrière appliqué', () => applyFile(db, 'supabase/rollbacks/20261106140000_freight_decision_guards_strict.sql').then(() => {}));
    await step('ancien code : aucune version, ni de la décision valide, ni de la refusée, ni d\'un nouveau calcul', before, async () => {
      for (const f of Object.values(files)) { const r = await before.call('generate-quotation-version', { case_id: f.id, commercial_revision_id: f.sent.operation_id }); assert(r.status >= 400, JSON.stringify(r.body).slice(0, 300)); assertEquals((await f.versions()).length, 1); console.log('preuve ancien code, décision :', r.status, JSON.stringify(r.body).slice(0, 200)); }
      const f = new File(before); Object.assign(f, { id: (await File.create(now)).id }); const p = await f.price(); assertEquals(p.status, 200, JSON.stringify(p.body).slice(0, 500)); assertEquals((await now.admin.table(`select status, freight_basis from public.pricing_runs where case_id = '${f.id}'`)), [{ status: 'success', freight_basis: null }], 'le calcul de l\'ancien code aboutit'); const v = await f.source(); assert(v.status >= 400); assertEquals(await f.versions(), []); console.log('preuve ancien code, version source :', v.status, JSON.stringify(v.body).slice(0, 200)); files.ancien = f;
    });
    await step('reprise : la décision valide resert, la refusée non, le calcul de l\'ancien code doit être refait', now, async () => { await applyFile(db, 'supabase/rollbacks/20261106140000_freight_decision_guards_strict_resume.sql'); assertEquals((await files.valide.version()).status, 200); conflict(await files['refusée'].version()); const f = new File(now); Object.assign(f, { id: files.ancien.id }); conflict(await f.source()); await f.ready(); assertEquals((await f.versions()).length, 1); });
  } finally { await before.close(); await now.close(); await closing(); }
} });
