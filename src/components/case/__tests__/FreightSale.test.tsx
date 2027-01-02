import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { CommercialPreparationPanel } from '../CommercialPreparationPanel';
import { CommercialPreparationWorkspace } from '../CommercialPreparationWorkspace';
import { PricingResultPanel } from '@/components/puzzle/PricingResultPanel';
import { prepareCommercialQuote } from '@/lib/commercialPreparation';
import { exportFreightLine, type FreightPurchase } from '../../../../supabase/functions/_shared/export-freight-price';

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), run: null as Record<string, unknown> | null }));
vi.mock('@/integrations/supabase/client', () => {
  const builder: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'neq', 'in', 'order', 'limit']) builder[m] = () => builder;
  builder.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null });
  return { supabase: { from: () => builder, rpc: vi.fn(), functions: { invoke: mocks.invoke } } };
});
vi.mock('@/features/auth', () => ({ useAuth: () => ({ user: { id: 'fixture-user' } }) }));
vi.mock('@/hooks/usePricingResultData', () => ({ usePricingResultData: () => ({ pricingRun: mocks.run, versions: [], isLoading: false, refetchVersions: async () => {} }) }));
class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
globalThis.ResizeObserver = ResizeObserverStub;
Element.prototype.scrollIntoView = vi.fn(); Element.prototype.hasPointerCapture = () => false;
Element.prototype.setPointerCapture = () => {}; Element.prototype.releasePointerCapture = () => {};
afterEach(() => { cleanup(); mocks.invoke.mockReset(); });

const reason = 'Décision opérateur pour ce dossier fictif seulement';
const purchase = (changes: Partial<FreightPurchase> = {}): FreightPurchase => ({ schema_version: 1, status: 'known', lot_index: null, coverage: 'case', request_id: 'req', fact_id: 'fact',
  amount: 300000, currency: 'XOF', unit: 'total', validated_at: null, note: null, fingerprint: 'f', catalogue: null, contract: null, ...changes });
const contract = { override_id: 'ovr', client_code: 'CLIENT', pricing_mode: 'UNIT_RATE' as const, base_price: 350000, min_price: 0, currency: 'XOF', mode_scope: 'SEA', valid_from: null, valid_to: null };
const line = (p: FreightPurchase, c: typeof contract | null = null) => exportFreightLine({ category: 'SEA_FREIGHT', label: 'Fret maritime', amount: 50000, currency: 'XOF', unit: 'forfait', source: { type: 'catalogue_sodatra' } }, p, c);
const draft = (p: FreightPurchase, c: typeof contract | null = null) => prepareCommercialQuote('case', 'version', { totals: { currency: 'XOF' }, raw_lines: [line(p, c)] });
async function select(label: string, option: string) {
  fireEvent.keyDown(screen.getByLabelText(label), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('option', { name: option }));
}
const open = (p: FreightPurchase, c: typeof contract | null = null) => {
  const changed = vi.fn();
  render(<CommercialPreparationPanel initial={draft(p, c)} actorId="operator" onDraftChanged={changed}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Modifier Fret maritime' }));
  return changed;
};
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const keep = () => fireEvent.click(screen.getByRole('button', { name: 'Retenir dans la préparation' }));

describe('fret maritime export — écran opérateur', () => {
  it("affiche l'achat et l'écart avec le catalogue, sans prix de vente ni base présélectionnés", () => {
    render(<CommercialPreparationPanel initial={draft(purchase())} actorId="operator"/>);
    const cells = within(screen.getByRole('button', { name: 'Modifier Fret maritime' }).closest('tr')!);
    expect(cells.getByText(/Achat \(interne\) : 300\s000 FCFA, montant total/)).toBeInTheDocument();
    expect(cells.getByText(/Écart achat – catalogue : 250\s000 FCFA/)).toBeInTheDocument();
    expect(cells.getByText('Base à préciser')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Modifier Fret maritime' }));
    expect(screen.getByLabelText(/Montant client en FCFA/)).toHaveValue('');
    expect(screen.queryByRole('button', { name: /Reprendre explicitement/ })).not.toBeInTheDocument();
  });
  it("exige l'origine du prix, montre la marge et garde la fiscalité à préciser", async () => {
    const changed = open(purchase());
    type(/Montant client en FCFA/, '350000'); type(/Justification et source/, reason);
    expect(screen.getByText(/Marge : 50\s000 FCFA/)).toBeInTheDocument();
    keep(); expect(screen.getByRole('alert')).toHaveTextContent(/Origine/); expect(changed).not.toHaveBeenCalled();
    await select('Origine du prix de vente', 'Prix de vente décidé'); keep();
    expect(changed.mock.calls[0][0].lines[0]).toMatchObject({ client_amount_xof: 350000, amount_basis: 'unknown', sea_freight_sale: { origin: 'sale_price', margin_xof: 50000, fiscal_reference: null } });
  });
  it.each([
    [{ currency: null, note: "Devise de l'achat non établie." }, /Écart non calculable : la devise de l'achat n'est pas établie/, /devise non établie/],
    [{ unit: 'm3' as const }, /Écart non calculable : l'offre est un prix unitaire/, /par m³/],
  ])("dit pourquoi l'écart n'est pas calculable (%#)", (changes, reasonShown, amountShown) => {
    render(<CommercialPreparationPanel initial={draft(purchase(changes))} actorId="operator"/>);
    const cells = within(screen.getByRole('button', { name: 'Modifier Fret maritime' }).closest('tr')!);
    expect(cells.getByText(reasonShown)).toBeInTheDocument(); expect(cells.getByText(amountShown)).toBeInTheDocument();
    expect(cells.queryByText(/Écart achat – catalogue/)).not.toBeInTheDocument();
  });
  it('offre à plusieurs montants : aucun prix retenu, même avec une origine choisie', async () => {
    const changed = open(purchase({ status: 'ambiguous', amount: null, currency: null, unit: 'unspecified', note: "L'offre contient plusieurs montants." }));
    type(/Montant client en FCFA/, '50000'); type(/Justification et source/, reason); await select('Origine du prix de vente', 'Prix de vente décidé');
    fireEvent.click(screen.getByRole('checkbox', { name: /sans que l’application puisse vérifier/ })); keep();
    expect(screen.getByRole('alert')).toHaveTextContent(/plusieurs montants/); expect(changed).not.toHaveBeenCalled();
  });
  it('rubrique ajoutée à côté du fret : nature obligatoire, fret renommé refusé, assurance acceptée', async () => {
    const changed = vi.fn(); render(<CommercialPreparationPanel initial={draft(purchase())} actorId="operator" onDraftChanged={changed}/>);
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une rubrique' }));
    type('Libellé de la rubrique', 'Transport maritime Dakar - Abidjan'); type(/Montant client en FCFA/, '50000'); await select('Base du montant client', 'Taxes comprises'); type(/Justification et source/, reason);
    type('Référence de source du complément', 'Offre fictive 1'); type('Périmètre du complément', 'Lot unique');
    fireEvent.click(screen.getByRole('checkbox', { name: /s’applique à cette/ })); fireEvent.click(screen.getByRole('checkbox', { name: /pas déjà comprise/ }));
    keep(); expect(screen.getByRole('alert')).toHaveTextContent(/prestation concernée/);
    await select('Prestation concernée', 'Assurance'); keep(); expect(screen.getByRole('alert')).toHaveTextContent(/fret maritime, qui a déjà sa ligne/); expect(changed).not.toHaveBeenCalled();
    type('Libellé de la rubrique', 'Assurance du fret maritime'); keep();
    expect(changed.mock.calls[0][0].lines[1]).toMatchObject({ label: 'Assurance du fret maritime', service_key: 'INSURANCE', client_amount_xof: 50000 });
  });
  it('offre groupée : montant refusé, réserve sans montant acceptée, lien avec le fret affiché', async () => {
    const changed = vi.fn(); render(<CommercialPreparationPanel initial={draft(purchase())} actorId="operator" onDraftChanged={changed}/>);
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une rubrique' }));
    type('Libellé de la rubrique', 'Prestation Abidjan'); type(/Montant client en FCFA/, '50000'); await select('Base du montant client', 'Taxes comprises'); type(/Justification et source/, reason);
    type('Référence de source du complément', 'Offre fictive 1'); type('Périmètre du complément', 'Lot unique');
    fireEvent.click(screen.getByRole('checkbox', { name: /s’applique à cette/ })); fireEvent.click(screen.getByRole('checkbox', { name: /pas déjà comprise/ }));
    await select('Prestation concernée', 'Autre prestation, distincte du fret'); keep(); expect(screen.getByRole('alert')).toHaveTextContent(/On ne sait pas/);
    await select('Lien avec le fret maritime', 'Comprend aussi le prix du fret'); keep(); expect(screen.getByRole('alert')).toHaveTextContent(/ventilation/); expect(changed).not.toHaveBeenCalled();
    type(/Montant client en FCFA/, ''); keep();
    expect(changed.mock.calls[0][0].lines[1]).toMatchObject({ freight_relation: 'includes_freight', client_amount_xof: null, status: 'to_confirm' });
    expect(screen.getByText(/Lien avec le fret maritime : Comprend aussi/)).toBeInTheDocument();
  });
  it('bloque une vente sous le coût avec une alerte visible', async () => {
    const changed = open(purchase());
    type(/Montant client en FCFA/, '250000'); type(/Justification et source/, reason);
    expect(screen.getByText(/Vente sous le coût d’achat : bloquée/)).toBeInTheDocument();
    await select('Origine du prix de vente', 'Prix de vente décidé'); keep();
    expect(screen.getByRole('alert')).toHaveTextContent(/sous le coût/); expect(changed).not.toHaveBeenCalled();
  });
  it('achat en dollars : aucune marge, confirmation volontaire exigée', async () => {
    const changed = open(purchase({ amount: 1200, currency: 'USD' }));
    type(/Montant client en FCFA/, '900000'); type(/Justification et source/, reason);
    await select('Origine du prix de vente', 'Prix de vente décidé'); keep();
    expect(screen.getByRole('alert')).toHaveTextContent(/non calculable/); expect(changed).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox', { name: /sans que l’application puisse vérifier/ })); keep();
    expect(changed.mock.calls[0][0].lines[0].sea_freight_sale).toMatchObject({ comparison: 'unavailable', margin_xof: null });
  });
  it('tarif contractuel : retenu seulement avec référence, quantité, unité et attestations', async () => {
    const changed = open(purchase(), contract);
    type(/Montant client en FCFA/, '700000'); type(/Justification et source/, reason);
    await select('Origine du prix de vente', 'Tarif contractuel du client'); keep();
    expect(screen.getByRole('alert')).toHaveTextContent(/Référence/);
    type('Référence du contrat', 'Contrat fictif 1'); type('Quantité facturée au contrat', '2'); type('Unité du contrat', 'conteneur'); keep();
    expect(screen.getByRole('alert')).toHaveTextContent(/attester/);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ce contrat est validé.' })); fireEvent.click(screen.getByRole('checkbox', { name: /Il s’applique à ce client/ })); keep();
    expect(changed.mock.calls[0][0].lines[0].sea_freight_sale).toMatchObject({ origin: 'contract', contract: { override_id: 'ovr', quantity: 2, unit: 'conteneur' } });
  });
  it('offre changée depuis le calcul : message visible, décisions et version bloquées', async () => {
    mocks.invoke.mockResolvedValue({ data: { ok: true, data: { available: true, source_version_id: 'v', source_hash: 's', context_hash: 'c', head_id: 'h', draft: draft(purchase()), air: null, can_write: true, case_status: 'PRICED_DRAFT',
      sea_freight_check: { current: false, message: 'Offre changée : relancez le calcul.' } } }, error: null });
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><CommercialPreparationWorkspace caseId="stale-freight" onVersionCreated={vi.fn()}/></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByRole('alert')).toHaveTextContent('relancez le calcul');
    for (const name of ['Modifier Fret maritime', 'Créer la version avec ces décisions', 'Enregistrer les décisions']) expect(screen.getByRole('button', { name })).toBeDisabled();
  });
  const served = (extra: Record<string, unknown>) => ({ available: true, source_version_id: 'v', source_hash: 's', context_hash: 'c', head_id: 'h', draft: draft(purchase()), air: null, can_write: true, case_status: 'PRICED_DRAFT', sea_freight_check: { current: true, message: null }, ...extra });
  const open_ = (caseId: string) => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><CommercialPreparationWorkspace caseId={caseId} onVersionCreated={vi.fn()}/></MemoryRouter></QueryClientProvider>);
  it('décision refusée ou non confirmée : message visible, version bloquée, nouvelle décision possible', async () => {
    mocks.invoke.mockResolvedValue({ data: { ok: true, data: served({ decision_check: { usable: false, message: 'Cette décision a été refusée : prenez une nouvelle décision.' } }) }, error: null }); open_('refused-decision');
    expect(await screen.findByRole('alert')).toHaveTextContent('a été refusée');
    expect(screen.getByRole('button', { name: 'Créer la version avec ces décisions' })).toBeDisabled(); expect(screen.getByRole('button', { name: 'Modifier Fret maritime' })).toBeEnabled();
  });
  it("refus du serveur : l'enregistrement suivant est une nouvelle opération, pas la relance de l'opération refusée", async () => {
    const sent: string[] = [];
    mocks.invoke.mockImplementation(async (_name: string, { body }: { body: Record<string, unknown> }) => {
      if (body.action === 'read') return { data: { ok: true, data: served({ decision_check: { usable: true, message: null } }) }, error: null };
      sent.push(String(body.operation_id)); return { data: null, error: { context: { json: async () => ({ error: { code: sent.length < 3 ? 'VALIDATION_FAILED' : 'CONFLICT_INVALID_STATE', message: `Essai ${sent.length}` } }) } } };
    });
    open_('refused-operation'); fireEvent.click(await screen.findByRole('button', { name: 'Modifier Fret maritime' }));
    type(/Montant client en FCFA/, '350000'); type(/Justification et source/, reason); await select('Origine du prix de vente', 'Prix de vente décidé'); keep();
    for (let i = 1; i <= 4; i++) { fireEvent.click(screen.getByRole('button', { name: 'Enregistrer les décisions' })); await screen.findByText(`Essai ${i}`); }
    expect([sent[1] === sent[0], sent[2] === sent[0], sent[3] === sent[0]]).toEqual([true, true, false]);
  });
  it("résultat du calcul : l'achat est visible en interne, l'offre globale n'est chiffrée que sur un lot", () => {
    const lots = [purchase({ lot_index: 1 }), purchase({ lot_index: 2, amount: null, note: "Offre globale au dossier, déjà indiquée sur un autre lot : à ne compter qu'une fois." })]
      .map((p, i) => ({ ...(line(p) as Record<string, unknown>), lot_index: i + 1 }));
    const totals = { ht: 0, ttc: 0, currency: 'XOF' };
    mocks.run = { id: 'run', run_number: 1, created_at: '2026-12-26T12:00:00Z', completed_at: '2026-12-26T12:00:00Z', total_ht: 0, total_ttc: 0, currency: 'XOF', tariff_lines: lots, tariff_sources: [],
      outputs_json: { multi_lot: true, lines: lots, lots: lots.map((l, i) => ({ lot_index: i + 1, label: `Lot ${i + 1}`, lines: [l], totals })), totals } };
    render(<QueryClientProvider client={new QueryClient()}><PricingResultPanel caseId="case"/></QueryClientProvider>);
    for (const button of screen.getAllByRole('button').filter(b => /Lot [12]/.test(b.textContent ?? '') && b.getAttribute('aria-expanded') !== 'true')) fireEvent.click(button);
    expect(screen.getAllByText(/Achat \(interne\) : 300\s000 FCFA/)).toHaveLength(1);
    expect(screen.getByText(/à ne compter qu'une fois/)).toBeInTheDocument();
  });
});
