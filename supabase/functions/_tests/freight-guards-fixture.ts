// Gardes SQL du fret export (B1), simulées en mémoire pour les tests des fonctions. Elles décrivent le contrat attendu :
// compteurs, issues définitives, contenu accepté. Verrous, transactions et droits sont prouvés à part, sur PostgreSQL.
import { hasExportFreight } from '../_shared/export-freight-price.ts';
import type { Row } from './pricing-recipe-fixture.ts';

const pick = (row: Row, keys: string) => keys.split(' ').map(key => row[key] ?? null);
const conflict = (message: string) => ({ code: 'PT409', message });
export class FreightGuards {
  outcomes: Row[] = []; suspended = false;
  private seen: Record<string, { mark: string; revision: number }> = {};
  constructor(private tables: Record<string, Row[]>) {}
  private count(key: string, rows: unknown): number {
    const mark = JSON.stringify(rows), last = this.seen[key];
    if (!last || last.mark !== mark) this.seen[key] = { mark, revision: (last?.revision ?? 0) + 1 };
    return this.seen[key].revision;
  }
  /** Lit les compteurs ; appelé à chaque requête, donc une valeur modifiée puis rétablie compte deux fois. */
  read(client: string | null = null): Row {
    const asked = this.tables.external_quote_requests.filter(r => r.purpose === 'freight_rate'), ids = new Set(asked.map(r => r.id));
    const offer_revision = this.count('offres', [asked.map(r => pick(r, 'id purpose_detail related_lot_index is_selected')),
      this.tables.external_quote_response_facts.filter(f => f.validation_status === 'validated' && ids.has(f.request_id)).map(f => pick(f, 'id request_id fact_key validated_at source_excerpt proposed_value_number proposed_value_text currency'))]);
    const contracts = this.tables.pricing_client_overrides.filter(r => r.service_code === 'SEA_FREIGHT');
    const revision = (code: string) => this.count(`contrat ${code}`, contracts.filter(r => r.client_code === code).map(r => pick(r, 'id pricing_mode base_price min_price currency mode_scope valid_from valid_to active')));
    for (const code of new Set([...contracts.map(r => String(r.client_code)), ...Object.keys(this.seen).filter(k => k.startsWith('contrat ')).map(k => k.slice(8))])) revision(code);
    return { case_id: 'fixture', offer_revision, client_code: client, tariff_revision: client ? revision(client) : null, day: new Date().toISOString().slice(0, 10) };
  }
  issue(basis: Row | null | undefined): string | null {
    if (typeof basis?.offer_revision !== 'number') return 'BASIS_MISSING';
    const now = this.read(basis.client_code);
    return now.offer_revision !== basis.offer_revision ? 'OFFER_CHANGED' : basis.client_code && now.tariff_revision !== basis.tariff_revision ? 'CONTRACT_CHANGED' : null;
  }
  runIssue = (id: unknown) => this.issue(this.tables.pricing_runs.find(r => r.id === id)?.freight_basis);
  /** Erreur rendue par les gardes de table, ou rien. */
  guardRun(run: Row): Row | null {
    const issue = run.status === 'success' && hasExportFreight(run.tariff_lines) ? this.issue(run.freight_basis) : null;
    return issue ? conflict(`EXPORT_FREIGHT_BASIS_CHANGED: ${issue}`) : null;
  }
  guardVersion(runId: unknown): Row | null {
    const run = this.tables.pricing_runs.find(r => r.id === runId); if (!run || !hasExportFreight(run.tariff_lines)) return null;
    return this.suspended ? conflict('EXPORT_FREIGHT_VERSIONS_SUSPENDED') : this.guardRun({ ...run, status: 'success' });
  }
  state(revision: Row | undefined): string | null {
    if (!revision) return null;
    const ids = revision.draft.events.map((e: Row) => e.operation_id), has = (o: Row, id: string) => o.decision_ids.includes(id);
    if (this.outcomes.some(o => o.outcome === 'refused' && (o.operation_id === revision.id || ids.some((id: string) => has(o, id))))) return 'refused';
    const accepted = this.outcomes.filter(o => o.outcome === 'accepted');
    return accepted.some(o => o.operation_id === revision.id) && ids.every((id: string) => accepted.some(o => has(o, id))) ? 'usable' : 'undetermined';
  }
  lastUsable = (revisions: Row[]) => [...revisions].reverse().find(r => this.state(r) === 'usable') ?? null;
  decision(revisions: Row[], runId: unknown): Row {
    const head = revisions.at(-1), usable = this.lastUsable(revisions);
    return { usable_id: usable?.id ?? null, head_state: this.state(head), usable_draft: usable && usable !== head ? usable.draft : null, basis_issue: this.runIssue(runId) };
  }
  /** commercial_store_v2 : { data } ou { error }. */
  store(all: Row[], revisions: Row[], body: Row, runId: unknown): { data?: Row; error?: Row } {
    const ids: string[] = body.p_request.map((e: Row) => e.operation_id), refusedBefore = this.outcomes.find(o => o.operation_id === body.p_id && o.outcome === 'refused');
    if (refusedBefore) return { data: { outcome: 'refused', reason_code: refusedBefore.reason_code, replay: true } };
    const old = all.find(r => r.id === body.p_id);
    if (old) {
      if (JSON.stringify(old.request) !== JSON.stringify(body.p_request)) return { error: { code: '40001', message: 'Operation replay mismatch' } };
      const state = this.state(old);
      return { data: { outcome: state === 'usable' ? 'accepted' : state, replay: true, revision: old, basis_issue: this.runIssue(runId) ?? body.p_app_refusal } };
    }
    const overlaps = (o: Row) => ids.some(id => o.decision_ids.includes(id));
    let issue = this.outcomes.some(o => o.outcome === 'refused' && overlaps(o)) ? 'DECISION_REFUSED' : null;
    if (!issue && this.outcomes.some(overlaps)) return { error: conflict('Decision already recorded') };
    issue ??= (revisions.at(-1)?.id ?? null) !== body.p_parent ? 'HEAD_CHANGED' : body.p_source_hash !== 'h' || body.p_context_hash !== 'c' ? 'SOURCE_CHANGED' : this.runIssue(runId) ?? body.p_app_refusal;
    issue ??= (this.lastUsable(revisions)?.id ?? null) !== body.p_based_on ? 'HEAD_CHANGED' : null;
    const inscribe = (outcome: string) => this.outcomes.push({ operation_id: body.p_id, decision_ids: ids, outcome, stage: 'save', reason_code: issue });
    if (issue) { inscribe('refused'); return { data: { outcome: 'refused', reason_code: issue, replay: false } }; }
    all.push({ id: body.p_id, case_id: body.p_case, source_version_id: body.p_source, parent_id: body.p_parent, revision: revisions.length + 1, request: body.p_request, draft: body.p_draft });
    inscribe('accepted'); return { data: { outcome: 'accepted', replay: false, revision: all.at(-1), basis_issue: null } };
  }
  /** commercial_create_version_v2 : `create` écrit la version, dans la même transaction. */
  version(revisions: Row[], body: Row, runId: unknown, existing: Row | undefined, create: () => Row): { data?: Row; error?: Row } {
    if (existing?.status === 'superseded') return { data: { outcome: 'withdrawn', version_number: existing.version_number } };
    if (existing) return { data: { ...create(), outcome: 'accepted', basis_issue: this.runIssue(runId) ?? body.p_app_refusal } };
    const revision = revisions.find(r => r.id === body.p_revision)!, state = this.state(revision);
    if (revision !== revisions.at(-1)) return { error: conflict('Commercial source or revision changed') };
    if (state !== 'usable') return { data: { outcome: state, replay: true } };
    if (this.suspended) return { error: conflict('EXPORT_FREIGHT_VERSIONS_SUSPENDED') };
    const issue = this.runIssue(runId) ?? body.p_app_refusal;
    if (!issue) return { data: { ...create(), outcome: 'accepted', basis_issue: null } };
    this.outcomes.push({ operation_id: revision.id, decision_ids: revision.draft.events.map((e: Row) => e.operation_id), outcome: 'refused', stage: 'create', reason_code: issue });
    return { data: { outcome: 'refused', reason_code: issue, replay: false } };
  }
}
