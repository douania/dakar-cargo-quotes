import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QuotationVersionCard } from '../QuotationVersionCard';
import { SendQuotationPanel } from '../SendQuotationPanel';
import { PricingResultPanel } from '../PricingResultPanel';
import { useCockpitState } from '@/hooks/useCockpitState';
import {syntheticCustoms} from '../../../../supabase/functions/_tests/customs-basis-fixture';
import {customsBasisSnapshot} from '../../../../supabase/functions/_shared/customs-basis';

const pricingMock = vi.hoisted(() => ({
  pricingRun: {
    id: 'run-new', run_number: 2, created_at: '2026-09-18T12:00:00Z', completed_at: '2026-09-18T12:00:00Z',
    total_ht: 2000000, total_ttc: 2100000, currency: 'XOF', tariff_lines: [] as Record<string, unknown>[],
    tariff_sources: [] as Record<string, unknown>[], outputs_json: {} as Record<string, unknown>,
  },
  versions: [{ version_number: 1, pricing_run_id: 'run-old' }] as Record<string, unknown>[],
}));

vi.mock('@/hooks/usePricingResultData', () => ({
  usePricingResultData: () => ({
    pricingRun: pricingMock.pricingRun,
    versions: pricingMock.versions, isLoading: false, refetchVersions: async () => {},
  }),
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn(),
    auth: { getUser: vi.fn() },
    functions: { invoke: vi.fn() },
  },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as unknown as { ResizeObserver: typeof ResizeObserverStub }).ResizeObserver =
  (globalThis as unknown as { ResizeObserver?: typeof ResizeObserverStub }).ResizeObserver ?? ResizeObserverStub;

type Row = Record<string, unknown>;
type DbResult<T> = { data: T | null; error: { message: string } | null };
interface FixtureBuilder extends PromiseLike<DbResult<Row[]>> {
  select: (columns?: string) => FixtureBuilder;
  eq: (column: string, value: unknown) => FixtureBuilder;
  neq: (column: string, value: unknown) => FixtureBuilder;
  in: (column: string, values: unknown[]) => FixtureBuilder;
  order: (column: string, options: { ascending: boolean }) => FixtureBuilder;
  limit: (count: number) => FixtureBuilder;
  maybeSingle: () => Promise<DbResult<Row>>;
  single: () => Promise<DbResult<Row>>;
  update: (patch: Row) => FixtureBuilder;
}

const fromMock = vi.mocked(supabase.from);
const rpcMock = vi.mocked(supabase.rpc);
const getUserMock = vi.mocked(supabase.auth.getUser);
const invokeMock = vi.mocked(supabase.functions.invoke);
const toastError = vi.mocked(toast.error);
const toastSuccess = vi.mocked(toast.success);
const updateSpy = vi.fn();

let db: Record<string, Row[]>;
let forceRpcError: string | null = null;
let rpcGate: ReturnType<typeof createDeferred> | null = null;
let refetchGate: ReturnType<typeof createDeferred> | null = null;
let forceNextRead: string | null = null;
let forceResolvedError: { table: string; kind?: 'single' | 'list' } | null = null;
let throwAfterCommit = false;
let versionListGate: (ReturnType<typeof createDeferred> & { caseId: string }) | null = null;

function createDeferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => { resolve = res; });
  return { promise, resolve };
}

function snapshot(totalHt: number): Row {
  return { totals: { total_ht: totalHt, currency: 'XOF' }, lines: [{ description: 'ligne' }], raw_lines: [], meta: {} };
}

function seedTwoVersions(caseId: string) {
  db.quotation_versions.push(
    { id: caseId + '-v1', case_id: caseId, version_number: 1, status: 'approved', is_selected: true,
      snapshot: snapshot(1000000), created_at: '2026-08-01T08:00:00Z', created_by: null },
    { id: caseId + '-v2', case_id: caseId, version_number: 2, status: 'draft', is_selected: false,
      snapshot: snapshot(2000000), created_at: '2026-08-02T08:00:00Z', created_by: null },
  );
  db.quote_cases.push({ id: caseId, status: 'QUOTED_VERSIONED' });
}

function seedDraft(versionId: string, overrides: Row) {
  overrides = overrides || {};
  db.email_drafts.push(Object.assign({
    id: 'draft-' + versionId, quotation_version_id: versionId, subject: 'Devis ' + versionId,
    to_addresses: ['client@example.com'], status: 'draft', sent_at: null,
    body_text: 'Corps ' + versionId, body_html: null, ai_generated: false,
    created_at: '2026-08-01T09:00:00Z',
  }, overrides));
}

function createTableBuilder(table: string): FixtureBuilder {
  let rows: Row[] = (db[table] || []).slice();
  let limitN: number | null = null;
  let scopedCase: unknown;

  const finalize = () => (limitN != null ? rows.slice(0, limitN) : rows);

  const maybeGate = async (kind: 'single' | 'list') => {
    if (table === 'quote_cases' && refetchGate) {
      await refetchGate.promise;
    }
    if (kind === 'list' && table === 'quotation_versions' && versionListGate?.caseId === scopedCase) {
      await versionListGate.promise;
    }
    if (forceNextRead === table) {
      forceNextRead = null;
      throw new Error('Network fixture down: ' + table);
    }
    if (forceResolvedError?.table === table && (!forceResolvedError.kind || forceResolvedError.kind === kind)) {
      forceResolvedError = null;
      return { message: 'Supabase fixture read error: ' + table };
    }
    return null;
  };
  const single = async (): Promise<DbResult<Row>> => {
    const error = await maybeGate('single');
    return { data: error ? null : finalize()[0] ?? null, error };
  };
  const builder: FixtureBuilder = {
    select: (columns?: string) => {
      if (table === 'quotation_versions' && columns?.includes('quotation_documents(')) {
        rows = rows.map(row => ({ ...row, quotation_documents: db.quotation_documents.filter(doc => doc.quotation_version_id === row.id) }));
      }
      return builder;
    },
    eq: (col, val) => { if (col === 'case_id') scopedCase = val; rows = rows.filter(r => r[col] === val); return builder; },
    neq: (col, val) => { rows = rows.filter(r => r[col] !== val); return builder; },
    in: (col, vals) => { rows = rows.filter(r => vals.includes(r[col])); return builder; },
    order: (col, opts) => {
      rows.sort((a, b) => String(a[col]).localeCompare(String(b[col])) * (opts.ascending ? 1 : -1));
      return builder;
    },
    limit: (n) => { limitN = n; return builder; },
    maybeSingle: single,
    single,
    then: (resolve, reject) => maybeGate('list')
      .then(error => ({ data: error ? null : finalize(), error }))
      .then(resolve, reject),
    update: (patch) => { updateSpy(table, patch); return builder; },
  };
  return builder;
}

function renderPair(caseId: string, client?: QueryClient) {
  const queryClient = client || new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <div data-testid={'card-' + caseId}><QuotationVersionCard caseId={caseId} /></div>
      <div data-testid={'panel-' + caseId}><SendQuotationPanel caseId={caseId} /></div>
    </QueryClientProvider>,
  );
  return {
    ...utils,
    client: queryClient,
    card: () => within(screen.getByTestId('card-' + caseId)),
    panel: () => within(screen.getByTestId('panel-' + caseId)),
  };
}

function QuoteSummaryProbe({caseId}:{caseId:string}) {
  const {data}=useCockpitState(caseId);
  const totals=data?.selectedVersionSnapshot?.totals as Record<string,unknown>|undefined;
  return <output data-testid={'summary-'+caseId}>Version v{data?.selectedVersionNumber} : {String(totals?.total_ht??'')}</output>;
}

for(const lostResponse of [false,true])it(`selection updates the real cockpit quote summary and preserves another case (${lostResponse?'lost acknowledgement':'success'})`,async()=>{
 seedTwoVersions('case-a');seedTwoVersions('case-b');throwAfterCommit=lostResponse;
 const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
 render(<QueryClientProvider client={client}><QuotationVersionCard caseId="case-a" /><QuoteSummaryProbe caseId="case-a" /><QuoteSummaryProbe caseId="case-b" /></QueryClientProvider>);
 await waitFor(()=>expect(screen.getByTestId('summary-case-a')).toHaveTextContent('Version v1 : 1000000'));
 await waitFor(()=>expect(screen.getByTestId('summary-case-b')).toHaveTextContent('Version v1 : 1000000'));
 const other=client.getQueryState(['cockpit-state','case-b']);
 await userEvent.click(await screen.findByRole('button',{name:'Sélectionner'}));
 await waitFor(()=>expect(screen.getByTestId('summary-case-a')).toHaveTextContent('Version v2 : 2000000'));
 expect(screen.getByTestId('summary-case-b')).toHaveTextContent('Version v1 : 1000000');
 expect(client.getQueryState(['cockpit-state','case-b'])).toEqual(other);
 expect(db.quotation_versions).toHaveLength(4);expect(invokeMock).not.toHaveBeenCalled();expect(updateSpy).not.toHaveBeenCalled();client.clear();
});

function amountPattern(n: number) {
  return new RegExp(n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.'));
}

it('a pending first draft read cannot restore the old version after selection',async()=>{
 seedTwoVersions('case-a');seedDraft('case-a-v1',{});seedDraft('case-a-v2',{});
 const gate=createDeferred();refetchGate=gate;const pair=renderPair('case-a');
 await waitFor(()=>expect(pair.client.getQueryState(['send-quotation-data','case-a'])?.fetchStatus).toBe('fetching'));
 expect(pair.client.getQueryData(['send-quotation-data','case-a'])).toBeUndefined();
 fireEvent.click(await pair.card().findByRole('button',{name:'Sélectionner'}));
 await waitFor(()=>expect(db.quotation_versions.find(v=>v.id==='case-a-v2')?.is_selected).toBe(true));
 await act(async()=>{refetchGate=null;gate.resolve();});
 await pair.panel().findByDisplayValue('Corps case-a-v2');
 expect(pair.panel().queryByDisplayValue('Corps case-a-v1')).not.toBeInTheDocument();
 expect(pair.client.getQueryData<{selectedVersion:{id:string}}>(['send-quotation-data','case-a'])?.selectedVersion.id).toBe('case-a-v2');
 expect(invokeMock).not.toHaveBeenCalled();expect(updateSpy).not.toHaveBeenCalled();pair.client.clear();
});

function CaseStatusProbe({ caseId }: { caseId: string }) {
  const { data } = useQuery({
    queryKey: ['case-view', caseId],
    queryFn: async () => ({ status: db.quote_cases.find(row => row.id === caseId)?.status }),
  });
  return <output data-testid={'status-' + caseId}>{String(data?.status ?? '')}</output>;
}

function CockpitPdfProbe({ caseId }: { caseId: string }) {
  const { data } = useQuery({ queryKey: ['cockpit-state', caseId], staleTime: Infinity, queryFn: async () => {
    const selected = db.quotation_versions.find(row => row.case_id === caseId && row.is_selected);
    return db.quotation_documents.some(row => row.quotation_version_id === selected?.id && row.document_type === 'pdf');
  } });
  return <output data-testid={'cockpit-pdf-' + caseId}>{data ? 'PDF présent' : 'PDF absent'}</output>;
}

describe('L1 refresh after PDF export and sent marking', () => {
  it('reads the pinned estimated customs proof on an old firm snapshot without rewriting it',async()=>{
    seedTwoVersions('case-a');const f=syntheticCustoms();
    const source=db.quotation_versions[0].snapshot as Row;
    source.customs_basis=customsBasisSnapshot(f.record,f.context);source.meta={quoteQualification:{level:'firm',reasons:[],firmTotalPolicy:'all_included'}};
    const original=JSON.stringify(db.quotation_versions);const pair=renderPair('case-a');
    expect(await pair.card().findByText('Provisoire')).toBeTruthy();expect(pair.card().getByText('Ferme')).toBeTruthy();
    expect(JSON.stringify(db.quotation_versions)).toBe(original);expect(updateSpy).not.toHaveBeenCalled();
  });
  it('detects the generated PDF in the mounted send panel without reloading', async () => {
    seedTwoVersions('case-a');
    seedDraft('case-a-v1', {});
    const pair = renderPair('case-a');
    render(<QueryClientProvider client={pair.client}><CockpitPdfProbe caseId="case-a" /><CockpitPdfProbe caseId="case-b" /></QueryClientProvider>);
    await screen.findByText('PDF absent', { selector: '[data-testid="cockpit-pdf-case-a"]' });
    await waitFor(() => expect(pair.client.getQueryData(['cockpit-state', 'case-b'])).toBe(false));
    const otherCockpit = pair.client.getQueryState(['cockpit-state', 'case-b']);
    await pair.panel().findByText('PDF non détecté côté interface');
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    invokeMock.mockImplementation(async () => {
      db.quotation_documents.push({ id: 'pdf-a', quotation_version_id: 'case-a-v1', document_type: 'pdf', file_path: 'synthetic.pdf', created_at: '2026-09-30' });
      return { data: { ok: true, data: { url: 'https://example.test/synthetic.pdf' } }, error: null };
    });
    await userEvent.click(pair.card().getAllByRole('button', { name: 'Générer le PDF' })[1]);
    await pair.panel().findByText('PDF détecté côté interface');
    await waitFor(() => expect(screen.getByTestId('cockpit-pdf-case-a')).toHaveTextContent('PDF présent'));
    expect(pair.client.getQueryState(['cockpit-state', 'case-b'])).toEqual(otherCockpit);
    expect(invokeMock).toHaveBeenCalledWith('export-quotation-version-pdf', { body: { version_id: 'case-a-v1' } });
    expect(open).not.toHaveBeenCalled();
    expect(pair.card().getByRole('button', { name: 'Télécharger le PDF' })).toBeInTheDocument();
    open.mockRestore();
  });

  it('refreshes the mounted case status after marking sent and leaves other cases cached', async () => {
    seedTwoVersions('case-a');
    seedTwoVersions('case-b');
    seedDraft('case-a-v1', {});
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    render(<QueryClientProvider client={client}>
      <SendQuotationPanel caseId="case-a" />
      <CaseStatusProbe caseId="case-a" /><CaseStatusProbe caseId="case-b" />
    </QueryClientProvider>);
    await screen.findByDisplayValue('Corps case-a-v1');
    invokeMock.mockImplementation(async () => {
      db.quote_cases = db.quote_cases.map(row => row.id === 'case-a' ? { ...row, status: 'SENT' } : row);
      db.email_drafts[0] = { ...db.email_drafts[0], status: 'sent', sent_at: '2026-09-30T12:00:00Z' };
      return { data: { ok: true }, error: null };
    });
    const otherState = client.getQueryState(['case-view', 'case-b']);
    await userEvent.click(screen.getByRole('button', { name: 'Marquer comme envoyé' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirmer le marquage' }));
    await waitFor(() => expect(screen.getByTestId('status-case-a')).toHaveTextContent('SENT'));
    expect(screen.getByTestId('status-case-b')).toHaveTextContent('QUOTED_VERSIONED');
    expect(client.getQueryState(['case-view', 'case-b'])).toEqual(otherState);
    client.clear();
  });
});

describe('existing version PDF download', () => {
  function seedPdf() {
    seedTwoVersions('case-a');
    db.quotation_documents.push({ id: 'pdf-a', quotation_version_id: 'case-a-v2', document_type: 'pdf' });
  }

  it('finds a persisted PDF after mounting and requests a fresh attachment on each keyboard/click action', async () => {
    seedPdf();
    const before = JSON.stringify(db);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const clicked: Array<{ href: string; download: string; target: string }> = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ href: this.href, download: this.download, target: this.target });
    });
    invokeMock.mockResolvedValue({ data: { ok: true, data: { idempotent: true, delivery: 'attachment', url: 'https://example.test/existing.pdf?request=1' } }, error: null });
    const pair = renderPair('case-a');
    const button = await pair.card().findByRole('button', { name: 'Télécharger le PDF' });
    expect(invokeMock).not.toHaveBeenCalled();
    button.focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(clicked).toHaveLength(1));
    invokeMock.mockResolvedValue({ data: { ok: true, data: { idempotent: true, delivery: 'attachment', url: 'https://example.test/existing.pdf?request=2' } }, error: null });
    await userEvent.click(pair.card().getByRole('button', { name: 'Télécharger le PDF' }));
    await waitFor(() => expect(clicked).toHaveLength(2));
    expect(invokeMock).toHaveBeenNthCalledWith(1, 'export-quotation-version-pdf', { body: { version_id: 'case-a-v2', download_existing: true } });
    expect(invokeMock).toHaveBeenNthCalledWith(2, 'export-quotation-version-pdf', { body: { version_id: 'case-a-v2', download_existing: true } });
    expect(clicked.map(item => item.href)).toEqual(['https://example.test/existing.pdf?request=1', 'https://example.test/existing.pdf?request=2']);
    expect(clicked.every(item => item.download === 'devis-v2.pdf' && item.target === '')).toBe(true);
    expect(open).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
    expect(JSON.stringify(db)).toBe(before);
    click.mockRestore(); open.mockRestore(); pair.client.clear();
  });

  it.each([
    { data: { ok: true, data: { url: 'https://example.test/old-server.pdf' } }, error: null },
    { data: { ok: true, data: { idempotent: false, delivery: 'attachment', url: 'https://example.test/new.pdf' } }, error: null },
    { data: { ok: true, data: { idempotent: true, delivery: 'attachment', url: 'javascript:void(0)' } }, error: null },
    { data: null, error: { message: 'Access denied' } },
  ])('fails closed without opening, generating or leaking an unavailable download %#', async response => {
    seedPdf();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    invokeMock.mockResolvedValue(response);
    const pair = renderPair('case-a');
    await userEvent.click(await pair.card().findByRole('button', { name: 'Télécharger le PDF' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Téléchargement indisponible', expect.any(Object)));
    expect(click).not.toHaveBeenCalled(); expect(open).not.toHaveBeenCalled();
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith('export-quotation-version-pdf', { body: { version_id: 'case-a-v2', download_existing: true } });
    expect(pair.card().getByRole('button', { name: 'Télécharger le PDF' })).toBeEnabled();
    click.mockRestore(); open.mockRestore(); pair.client.clear();
  });

  it('blocks duplicate actions and discards the response after leaving the dossier', async () => {
    seedPdf();
    seedTwoVersions('case-b');
    const gate = createDeferred();
    invokeMock.mockImplementation(async () => {
      await gate.promise;
      return { data: { ok: true, data: { idempotent: true, delivery: 'attachment', url: 'https://example.test/case-a.pdf' } }, error: null };
    });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = (caseId: string) => <QueryClientProvider client={client}><QuotationVersionCard caseId={caseId} /></QueryClientProvider>;
    const view = render(tree('case-a'));
    const button = await screen.findByRole('button', { name: 'Télécharger le PDF' });
    fireEvent.click(button); fireEvent.click(button);
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Téléchargement…' })).toBeDisabled();
    view.rerender(tree('case-b'));
    await screen.findAllByRole('button', { name: 'Générer le PDF' });
    await act(async () => { gate.resolve(); await gate.promise; });
    expect(click).not.toHaveBeenCalled(); expect(toastSuccess).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
    click.mockRestore(); client.clear();
  });
});

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(pricingMock.pricingRun, {
    id: 'run-new', run_number: 2, total_ht: 2000000, total_ttc: 2100000,
    tariff_lines: [], tariff_sources: [], outputs_json: {},
  });
  pricingMock.versions = [{ version_number: 1, pricing_run_id: 'run-old' }];
  db = {
    quotation_versions: [], quote_cases: [], email_drafts: [], quotation_documents: [],
    external_quote_requests: [], external_quote_response_facts: [], client_gap_requests: [],
  };
  forceRpcError = null;
  rpcGate = null;
  refetchGate = null;
  forceNextRead = null;
  forceResolvedError = null;
  throwAfterCommit = false;
  versionListGate = null;
  updateSpy.mockReset();

  fromMock.mockImplementation(createTableBuilder as unknown as typeof supabase.from);
  getUserMock.mockResolvedValue({ data: { user: { id: 'operator-1' } }, error: null } as Awaited<ReturnType<typeof supabase.auth.getUser>>);
  rpcMock.mockImplementation((async (fn: string, args: Record<string, unknown>) => {
    if (fn !== 'select_quotation_version') return { data: null, error: null };
    if (rpcGate) await rpcGate.promise;
    if (forceRpcError) {
      const message = forceRpcError;
      forceRpcError = null;
      return { data: null, error: new Error(message) };
    }
    db.quotation_versions = db.quotation_versions.map((v) => (
      v.case_id === args.p_case_id ? Object.assign({}, v, { is_selected: v.id === args.p_version_id }) : v
    ));
    if (throwAfterCommit) throw new Error('Response lost after commit');
    return { data: null, error: null };
  }) as unknown as typeof supabase.rpc);
});

describe('lot 3 operator presentation', () => {
  it('shows four pricing tiles and counts unique OFFICIAL references', () => {
    pricingMock.pricingRun.tariff_lines = [
      { amount: 100, source: { type: 'OFFICIAL' } },
      { amount: null, category: 'Surestaries', source: { type: 'TO_CONFIRM' } },
      { amount: 0, source: { type: 'business_rule' } },
    ];
    pricingMock.pricingRun.tariff_sources = [
      { type: 'OFFICIAL', reference: 'Barème PAD' },
      { type: 'OFFICIAL', reference: 'Barème PAD' },
      { type: 'OFFICIAL', reference: 'Barème DPW' },
      { type: 'VALIDATED_INTERNAL', reference: 'Interne' },
    ];
    render(<QueryClientProvider client={new QueryClient()}><PricingResultPanel caseId="case-a" /></QueryClientProvider>);
    const summary = screen.getByLabelText('Synthèse du calcul du devis');
    // One line to confirm: the payable total is qualified (GO CTO 2026-09-26), never presented as complete.
    expect(within(summary).getByText('Total à payer provisoire')).toBeVisible();
    expect(within(summary).getByText('Hors 1 poste à confirmer')).toBeVisible();
    expect(within(summary).getByText('Total des lignes')).toBeVisible();
    expect(within(summary).getByText('Lignes')).toBeVisible();
    expect(within(summary).getByText('À confirmer')).toBeVisible();
    expect(screen.getByText('2 barèmes officiels cités')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Détail des lignes ▸' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('disables version creation when the current pricing run is already versioned', () => {
    pricingMock.versions = [{ version_number: 2, pricing_run_id: 'run-new' }];
    render(<QueryClientProvider client={new QueryClient()}><PricingResultPanel caseId="case-a" /></QueryClientProvider>);
    const button = screen.getByRole('button', { name: 'Créer la version v3' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('title', 'Le calcul n° 2 est déjà versionné');
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('marks a missing recipient as an error and keeps manual sending disabled', async () => {
    seedTwoVersions('case-a');
    seedDraft('case-a-v1', { to_addresses: [] });
    const pair = renderPair('case-a');
    const recipient = await pair.panel().findByPlaceholderText('email@client.com');
    expect(recipient).toHaveAttribute('aria-invalid', 'true');
    expect(pair.panel().getByText('Destinataire requis avant le marquage comme envoyé.')).toHaveAttribute('role', 'alert');
    expect(pair.panel().getByRole('button', { name: 'Marquer comme envoyé' })).toBeDisabled();
    expect(pair.panel().getByText('Envoi manuel hors application. Débloqué dès que le destinataire est renseigné.')).toBeVisible();
    expect(invokeMock).not.toHaveBeenCalled();
  });
});

afterEach(() => {
  cleanup();
});

describe('QuotationVersionCard <-> SendQuotationPanel selection sync', () => {
  it('garde une version refusée ou remplacée lisible, sans permettre de la sélectionner', async () => {
    seedTwoVersions('case-a'); db.quotation_versions.find(row => row.id === 'case-a-v2')!.status = 'superseded';
    const pair = renderPair('case-a');
    expect(await pair.card().findByText('Version v2')).toBeVisible();
    expect(pair.card().getByText('Remplacée')).toBeVisible();
    expect(pair.card().queryByRole('button', { name: 'Sélectionner' })).not.toBeInTheDocument();
  });
  it('qualifies a partial selected version in both the panel and manual-send confirmation', async () => {
    seedTwoVersions('case-a'); seedDraft('case-a-v1', {});
    const selected = db.quotation_versions.find(row => row.id === 'case-a-v1')!;
    selected.snapshot = { totals: { total_ht: 1000000, total_payable: 1100000, subtotal_before_sodatra_vat: 1000000, currency: 'XOF' },
      raw_lines: [{ description: 'Transport test', source: 'TO_CONFIRM', amount: null }], meta: { quoteQualification: { level: 'provisional', firmTotalPolicy: 'excludes_reserved_items', reasons: [] } } };
    const pair = renderPair('case-a');
    expect(await pair.panel().findByText('Total partiel — hors postes réservés')).toBeVisible();
    await userEvent.click(pair.panel().getByRole('button', { name: 'Marquer comme envoyé' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Total partiel — hors postes réservés');
    expect(screen.getByRole('alertdialog')).toHaveTextContent(amountPattern(1100000));
    expect(invokeMock).not.toHaveBeenCalled();
  });
  it('reports the saved preparation and unsaved edits, then clears them for a different version', async () => {
    seedTwoVersions('case-a');seedDraft('case-a-v1', {});
    const report=vi.fn();
    const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
    render(<QueryClientProvider client={client}><SendQuotationPanel caseId="case-a" onPreparationChange={report} /></QueryClientProvider>);
    await screen.findByDisplayValue('Corps case-a-v1');
    await waitFor(()=>expect(report).toHaveBeenLastCalledWith(expect.objectContaining({
      caseId:'case-a',versionId:'case-a-v1',loading:false,error:false,recipient:'client@example.com',hasMessage:true,unsaved:false,
    })));
    fireEvent.change(screen.getByPlaceholderText('email@client.com'),{target:{value:'unsaved@example.com'}});
    await waitFor(()=>expect(report).toHaveBeenLastCalledWith(expect.objectContaining({recipient:'client@example.com',unsaved:true})));
    refetchGate=createDeferred();
    void client.invalidateQueries({queryKey:['send-quotation-data','case-a']});
    await waitFor(()=>expect(report).toHaveBeenLastCalledWith(expect.objectContaining({loading:true})));
    db.quotation_versions.forEach(v=>{v.is_selected=v.id==='case-a-v2';});
    await act(async()=>{refetchGate?.resolve();});
    // First refresh may have captured v1 before the gate: explicitly refresh the selected v2.
    refetchGate=null;await act(async()=>{await client.invalidateQueries({queryKey:['send-quotation-data','case-a']});});
    await waitFor(()=>expect(report).toHaveBeenLastCalledWith(expect.objectContaining({
      versionId:'case-a-v2',loading:false,hasDraft:false,recipient:'',subject:'',hasMessage:false,unsaved:false,
    })));
    expect(updateSpy).not.toHaveBeenCalled();expect(invokeMock).not.toHaveBeenCalled();client.clear();
  });

  it.each([[false, false], [true, false], [false, true]])('creation lost response=%s / refresh failure=%s never enables stale draft', async (lostResponse, refreshFailure) => {
    seedTwoVersions('case-a');
    seedDraft('case-a-v1', {});
    const gate = createDeferred();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    invokeMock.mockImplementation((async () => {
      await gate.promise;
      db.quotation_versions.forEach(v => { v.is_selected = v.id === 'case-a-v2'; });
      return { data: { version_number: 2, lines_count: 0, total_ht: 2000000, currency: 'XOF' },
        error: lostResponse ? new Error('Response lost after commit') : null };
    }) as typeof supabase.functions.invoke);
    render(<QueryClientProvider client={client}>
      <PricingResultPanel caseId="case-a" />
      <SendQuotationPanel caseId="case-a" />
    </QueryClientProvider>);
    await screen.findByDisplayValue('Devis case-a-v1');
    fireEvent.click(screen.getByRole('button', { name: /Créer la version v2/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer et créer' }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('generate-quotation-version', {
      body: { case_id: 'case-a', pricing_run_id: 'run-new' },
    }));
    expect(screen.getByRole('button', { name: 'Enregistrer le brouillon' })).toBeDisabled();
    refetchGate = createDeferred();
    if (refreshFailure) forceResolvedError = { table: 'quote_cases', kind: 'single' };
    await act(async () => { gate.resolve(); });
    await waitFor(() => expect(client.getQueryState(['send-quotation-data', 'case-a'])?.fetchStatus).toBe('fetching'));
    expect(screen.getByRole('button', { name: 'Enregistrer le brouillon' })).toBeDisabled();
    await act(async () => { refetchGate!.resolve(); });
    if (refreshFailure) {
      await waitFor(() => expect(client.getQueryState(['send-quotation-data', 'case-a'])?.status).toBe('error'));
      expect(screen.getByRole('button', { name: 'Enregistrer le brouillon' })).toBeDisabled();
    } else {
      await screen.findByRole('button', { name: 'Générer un brouillon' });
      expect(screen.queryByDisplayValue('Devis case-a-v1')).not.toBeInTheDocument();
      expect(client.getQueryData<{ selectedVersion: { id: string } }>(['send-quotation-data', 'case-a'])?.selectedVersion.id).toBe('case-a-v2');
    }
    expect(updateSpy).not.toHaveBeenCalled();
    client.clear();
  });
  it('v1 -> v2 -> v1 round trip stays aligned without a reload, preserves drafts, and triggers zero implicit actions', async () => {
    seedTwoVersions('case-a');
    seedDraft('case-a-v1', {});
    seedDraft('case-a-v2', {});
    const user = userEvent.setup();
    const pair = renderPair('case-a');
    const card = pair.card;
    const panel = pair.panel;

    expect(await panel().findByText('v1')).toBeInTheDocument();
    expect(card().getAllByRole('button', { name: 'Générer le PDF' })).toHaveLength(2);
    expect(panel().getByText(amountPattern(1000000))).toBeInTheDocument();
    expect(panel().getByDisplayValue('Corps case-a-v1')).toBeInTheDocument();

    await user.click(card().getByRole('button', { name: 'Sélectionner' }));

    await waitFor(() => expect(panel().getByText('v2')).toBeInTheDocument());
    expect(panel().getByText(amountPattern(2000000))).toBeInTheDocument();
    expect(panel().getByDisplayValue('Corps case-a-v2')).toBeInTheDocument();
    expect(card().getByRole('button', { name: 'Sélectionner' })).toBeInTheDocument();

    await user.click(card().getByRole('button', { name: 'Sélectionner' }));

    await waitFor(() => expect(panel().getByText('v1')).toBeInTheDocument());
    expect(panel().getByText(amountPattern(1000000))).toBeInTheDocument();
    expect(panel().getByDisplayValue('Corps case-a-v1')).toBeInTheDocument();

    expect(db.quotation_versions).toHaveLength(2);
    const v1row = db.quotation_versions.filter((v) => v.id === 'case-a-v1')[0];
    const v2row = db.quotation_versions.filter((v) => v.id === 'case-a-v2')[0];
    expect(v1row.snapshot).toEqual(snapshot(1000000));
    expect(v2row.snapshot).toEqual(snapshot(2000000));
    expect(db.email_drafts).toHaveLength(2);

    expect(invokeMock).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
    expect(toastSuccess).toHaveBeenCalledWith('Version sélectionnée');
    expect(toastError).not.toHaveBeenCalled();
  });

  it('selecting a version without a draft never leaks the previous draft text and discards an unsaved edit', async () => {
    seedTwoVersions('case-a');
    seedDraft('case-a-v1', {});
    const user = userEvent.setup();
    const pair = renderPair('case-a');
    const card = pair.card;
    const panel = pair.panel;

    await panel().findByDisplayValue('Corps case-a-v1');
    const bodyField = panel().getByPlaceholderText('Corps du message...');
    await user.clear(bodyField);
    await user.type(bodyField, 'Texte non enregistre v1');
    expect(panel().getByDisplayValue('Texte non enregistre v1')).toBeInTheDocument();

    await user.click(card().getByRole('button', { name: 'Sélectionner' }));

    await waitFor(() => expect(panel().getByText('v2')).toBeInTheDocument());
    expect(panel().queryByDisplayValue('Texte non enregistre v1')).toBeNull();
    expect(panel().queryByText('Corps case-a-v1')).toBeNull();
    expect(panel().queryByPlaceholderText('Corps du message...')).toBeNull();
    expect(panel().getByRole('button', { name: /Générer un brouillon/ })).toBeInTheDocument();
    expect(updateSpy).not.toHaveBeenCalled();
    expect(invokeMock).not.toHaveBeenCalled();
  });
});

describe('QuotationVersionCard <-> SendQuotationPanel selection sync: concurrency and failures', () => {
  it('blocks card and panel actions for the whole selection + refetch window, then unblocks once settled', async () => {
    seedTwoVersions('case-a');
    seedDraft('case-a-v1', {});
    seedDraft('case-a-v2', {});
    const user = userEvent.setup();
    const pair = renderPair('case-a');
    const card = pair.card;
    const panel = pair.panel;

    await panel().findByDisplayValue('Corps case-a-v1');
    refetchGate = createDeferred();
    await user.click(card().getByRole('button', { name: 'Sélectionner' }));

    await waitFor(() => expect(panel().getByText(/Actualisation de la version sélectionnée en cours/i)).toBeInTheDocument());
    expect(card().getByRole('button', { name: 'Sélectionner' })).toBeDisabled();
    expect(panel().getByRole('button', { name: /Marquer comme envoyé/i })).toBeDisabled();
    expect(panel().getByRole('button', { name: /Enregistrer le brouillon/i })).toBeDisabled();
    expect(panel().getByText('v1')).toBeInTheDocument();

    refetchGate.resolve();

    await waitFor(() => expect(panel().queryByText(/Actualisation de la version sélectionnée en cours/i)).toBeNull());
    await waitFor(() => expect(panel().getByText('v2')).toBeInTheDocument());
    expect(panel().getByRole('button', { name: /Marquer comme envoyé/i })).toBeEnabled();
  });

  it('a failed RPC keeps everything on the previous version with no partial state', async () => {
    seedTwoVersions('case-a');
    seedDraft('case-a-v1', {});
    seedDraft('case-a-v2', {});
    forceRpcError = 'RPC boom';
    const user = userEvent.setup();
    const pair = renderPair('case-a');
    const card = pair.card;
    const panel = pair.panel;

    await panel().findByDisplayValue('Corps case-a-v1');
    await user.click(card().getByRole('button', { name: 'Sélectionner' }));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Erreur lors de la sélection', expect.objectContaining({ description: expect.stringContaining('resynchronisé') })));
    expect(panel().getByText('v1')).toBeInTheDocument();
    expect(panel().getByDisplayValue('Corps case-a-v1')).toBeInTheDocument();
    const v1row = db.quotation_versions.filter((v) => v.id === 'case-a-v1')[0];
    const v2row = db.quotation_versions.filter((v) => v.id === 'case-a-v2')[0];
    expect(v1row.is_selected).toBe(true);
    expect(v2row.is_selected).toBe(false);
    expect(card().getByRole('button', { name: 'Sélectionner' })).toBeEnabled();
    expect(invokeMock).not.toHaveBeenCalled();
  });
});

describe('QuotationVersionCard <-> SendQuotationPanel selection sync: refresh failure and double click', () => {
  it('fails closed when the post-selection refresh fails, blocking actions until a retry succeeds', async () => {
    seedTwoVersions('case-a');
    seedDraft('case-a-v1', {});
    seedDraft('case-a-v2', {});
    const user = userEvent.setup();
    const pair = renderPair('case-a');
    const card = pair.card;
    const panel = pair.panel;

    await panel().findByDisplayValue('Corps case-a-v1');
    forceNextRead = 'quote_cases';
    await user.click(card().getByRole('button', { name: 'Sélectionner' }));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith(
      'Erreur lors de la sélection',
      { description: 'La sélection a peut-être été enregistrée mais l\'actualisation a échoué. Réessayez.' },
    ));
    const v2row = db.quotation_versions.filter((v) => v.id === 'case-a-v2')[0];
    expect(v2row.is_selected).toBe(true);
    expect(panel().getByText('v1')).toBeInTheDocument();
    expect(panel().getByText(/Impossible d.actualiser les données du devis/i)).toBeInTheDocument();
    expect(panel().getByRole('button', { name: /Marquer comme envoyé/i })).toBeDisabled();
    expect(panel().getByRole('button', { name: /Enregistrer le brouillon/i })).toBeDisabled();

    toastError.mockClear();
    await user.click(panel().getByRole('button', { name: 'Réessayer le brouillon' }));

    await waitFor(() => expect(panel().getByText('v2')).toBeInTheDocument());
    expect(panel().queryByText(/Impossible d.actualiser les données du devis/i)).toBeNull();
    expect(panel().getByRole('button', { name: /Marquer comme envoyé/i })).toBeEnabled();
  });

  it('a double click on the same version only fires one RPC call', async () => {
    seedTwoVersions('case-a');
    seedDraft('case-a-v1', {});
    rpcGate = createDeferred();
    const user = userEvent.setup();
    const pair = renderPair('case-a');
    const card = pair.card;

    const selectButton = await card().findByRole('button', { name: 'Sélectionner' });
    await user.dblClick(selectButton);
    expect(rpcMock).toHaveBeenCalledTimes(1);

    rpcGate.resolve();
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Version sélectionnée'));
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });
});

describe('QuotationVersionCard <-> SendQuotationPanel selection sync: case isolation', () => {
  it('keeps case isolation: a slow selection in one case never blocks or leaks into another case', async () => {
    seedTwoVersions('case-a');
    seedDraft('case-a-v1', {});
    seedDraft('case-a-v2', {});
    seedTwoVersions('case-b');
    seedDraft('case-b-v1', {});
    const user = userEvent.setup();
    const a = renderPair('case-a');
    const b = renderPair('case-b', a.client);

    await a.panel().findByDisplayValue('Corps case-a-v1');
    await b.panel().findByDisplayValue('Corps case-b-v1');
    refetchGate = createDeferred();

    await user.click(a.card().getByRole('button', { name: 'Sélectionner' }));
    await waitFor(() => expect(a.panel().getByText(/Actualisation de la version sélectionnée en cours/i)).toBeInTheDocument());

    expect(b.card().getByRole('button', { name: 'Sélectionner' })).toBeEnabled();
    expect(b.panel().queryByText(/Actualisation de la version sélectionnée en cours/i)).toBeNull();
    expect(b.panel().getByRole('button', { name: /Marquer comme envoyé/i })).toBeEnabled();
    expect(b.panel().getByText('v1')).toBeInTheDocument();

    refetchGate.resolve();
    await waitFor(() => expect(a.panel().getByText('v2')).toBeInTheDocument());
    expect(b.panel().getByText('v1')).toBeInTheDocument();
    expect(b.card().getAllByText('Sélectionnée')).toHaveLength(1);
  });
});

describe('selection synchronization review regressions', () => {
  it.each(['quotation_versions', 'quote_cases', 'email_drafts'])('fails closed on resolved Supabase error from %s', async (table) => {
    seedTwoVersions('case-a');
    seedDraft('case-a-v1', {});
    seedDraft('case-a-v2', {});
    const pair = renderPair('case-a');
    await pair.panel().findByDisplayValue('Corps case-a-v1');
    forceResolvedError = { table, kind: 'single' };
    await userEvent.click(pair.card().getByRole('button', { name: 'Sélectionner' }));
    await pair.panel().findByText(/Impossible d.actualiser les données du devis/);
    expect(pair.panel().getByRole('button', { name: /Enregistrer le brouillon/ })).toBeDisabled();
    expect(pair.panel().getByRole('button', { name: /Marquer comme envoyé/ })).toBeDisabled();
    expect(pair.panel().getByText('v1')).toBeInTheDocument();
    expect(db.quotation_versions.find(v => v.id === 'case-a-v2')?.is_selected).toBe(true);
    expect(invokeMock).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('does not display a stale selected card or claim success if its own list read fails', async () => {
    seedTwoVersions('case-a');
    seedDraft('case-a-v1', {});
    const pair = renderPair('case-a');
    await pair.panel().findByDisplayValue('Corps case-a-v1');
    forceResolvedError = { table: 'quotation_versions', kind: 'list' };
    await userEvent.click(pair.card().getByRole('button', { name: 'Sélectionner' }));
    await pair.card().findByRole('alert');
    expect(pair.card().queryByText('Sélectionnée')).toBeNull();
    await pair.panel().findByText('v2');
    expect(toastSuccess).not.toHaveBeenCalled();
    await userEvent.click(pair.card().getByRole('button', { name: 'Réessayer les versions' }));
    await pair.card().findByText('Sélectionnée');
    expect(pair.panel().getByText('v2')).toBeInTheDocument();
  });

  it('resynchronizes the real selection after an RPC commits then throws a network exception', async () => {
    seedTwoVersions('case-a');
    seedDraft('case-a-v1', {});
    seedDraft('case-a-v2', {});
    const pair = renderPair('case-a');
    await pair.panel().findByDisplayValue('Corps case-a-v1');
    throwAfterCommit = true;
    await userEvent.click(pair.card().getByRole('button', { name: 'Sélectionner' }));
    await pair.panel().findByDisplayValue('Corps case-a-v2');
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Erreur lors de la sélection', expect.objectContaining({ description: expect.stringContaining('resynchronisé') })));
    expect(pair.panel().getByText('v2')).toBeInTheDocument();
    expect(pair.panel().getByRole('button', { name: /Enregistrer le brouillon/ })).toBeEnabled();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('keeps actions locked if both the RPC response and the subsequent refresh fail', async () => {
    seedTwoVersions('case-a');
    seedDraft('case-a-v1', {});
    const pair = renderPair('case-a');
    await pair.panel().findByDisplayValue('Corps case-a-v1');
    throwAfterCommit = true;
    forceResolvedError = { table: 'quote_cases', kind: 'single' };
    await userEvent.click(pair.card().getByRole('button', { name: 'Sélectionner' }));
    await pair.panel().findByText(/Impossible d.actualiser les données du devis/);
    expect(pair.panel().getByRole('button', { name: /Enregistrer le brouillon/ })).toBeDisabled();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('isolates a rerender to case B from a late RPC and version read for case A', async () => {
    seedTwoVersions('case-a');
    seedTwoVersions('case-b');
    seedDraft('case-a-v1', {});
    seedDraft('case-b-v1', {});
    const pair = renderPair('case-a');
    await pair.panel().findByDisplayValue('Corps case-a-v1');
    rpcGate = createDeferred();
    versionListGate = { ...createDeferred(), caseId: 'case-a' };
    await userEvent.click(pair.card().getByRole('button', { name: 'Sélectionner' }));
    pair.rerender(<QueryClientProvider client={pair.client}>
      <QuotationVersionCard caseId="case-b" />
      <SendQuotationPanel caseId="case-b" />
    </QueryClientProvider>);
    await screen.findByDisplayValue('Corps case-b-v1');
    await act(async () => { rpcGate?.resolve(); });
    await act(async () => { versionListGate?.resolve(); });
    await waitFor(() => expect(pair.client.isMutating()).toBe(0));
    expect(screen.getByDisplayValue('Corps case-b-v1')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Corps case-a-v1')).toBeNull();
    expect(db.quotation_versions.find(v => v.id === 'case-b-v1')?.is_selected).toBe(true);
    expect(db.quotation_versions.find(v => v.id === 'case-a-v2')?.is_selected).toBe(true);
    expect(screen.getAllByText('Sélectionnée')).toHaveLength(1);
  });

  it('refreshes an inactive cached panel before it mounts again', async () => {
    seedTwoVersions('case-a');
    seedDraft('case-a-v1', {});
    seedDraft('case-a-v2', {});
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity, refetchOnMount:false } } });
    const pair = renderPair('case-a', client);
    await pair.panel().findByDisplayValue('Corps case-a-v1');
    pair.rerender(<QueryClientProvider client={client}><QuotationVersionCard caseId="case-a" /></QueryClientProvider>);
    await userEvent.click(await screen.findByRole('button', { name: 'Sélectionner' }));
    await waitFor(() => expect(client.isMutating()).toBe(0));
    expect(client.getQueryData<{selectedVersion:{id:string}}>(['send-quotation-data','case-a'])?.selectedVersion.id).toBe('case-a-v2');
    pair.rerender(<QueryClientProvider client={client}><SendQuotationPanel caseId="case-a" /></QueryClientProvider>);
    await screen.findByDisplayValue('Corps case-a-v2');
    expect(screen.getByText('v2')).toBeInTheDocument();
    client.clear();
  });

  it('blocks an already-open confirmation during selection and closes it when the version changes', async () => {
    seedTwoVersions('case-a');
    seedDraft('case-a-v1', {});
    seedDraft('case-a-v2', {});
    const pair = renderPair('case-a');
    await pair.panel().findByDisplayValue('Corps case-a-v1');
    const select = pair.card().getByRole('button', { name: 'Sélectionner' });
    await userEvent.click(pair.panel().getByRole('button', { name: /Marquer comme envoyé/ }));
    rpcGate = createDeferred();
    fireEvent.click(select);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Confirmer le marquage' })).toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer le marquage' }));
    expect(invokeMock).not.toHaveBeenCalled();
    await act(async () => { rpcGate?.resolve(); });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await pair.panel().findByDisplayValue('Corps case-a-v2');
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('drops unsaved v1 edits without writing them into an existing v2 draft', async () => {
    seedTwoVersions('case-a');
    seedDraft('case-a-v1', {});
    seedDraft('case-a-v2', {});
    const before = JSON.stringify(db.email_drafts);
    const pair = renderPair('case-a');
    await pair.panel().findByDisplayValue('Corps case-a-v1');
    fireEvent.change(pair.panel().getByPlaceholderText('Corps du message...'), { target: { value: 'UNSAVED V1' } });
    await userEvent.click(pair.card().getByRole('button', { name: 'Sélectionner' }));
    await pair.panel().findByDisplayValue('Corps case-a-v2');
    expect(pair.panel().queryByDisplayValue('UNSAVED V1')).toBeNull();
    expect(JSON.stringify(db.email_drafts)).toBe(before);
    expect(updateSpy).not.toHaveBeenCalled();
  });
});
