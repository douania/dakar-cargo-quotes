/** Achat du fret maritime export, réservé à l'opérateur : jamais repris dans un document destiné au client. */
import { type FreightPurchase, type FreightSale, type FreightUnit } from '../../../supabase/functions/_shared/export-freight-price';

const number = (value: number) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 }).format(value);
const amountIn = (value: number, currency: string | null) => `${number(value)} ${currency === 'XOF' ? 'FCFA' : currency ?? '(devise non établie)'}`;
const units: Record<FreightUnit, string> = { total: 'montant total', container: 'par conteneur', teu: 'par EVP', kg: 'par kg', tonne: 'par tonne', m3: 'par m³', freight_ton: 'par tonne ou m³, au plus élevé', unit: 'par unité', unspecified: 'unité non précisée par le partenaire' };
const origins: Record<FreightSale['origin'], string> = { sale_price: 'prix de vente décidé', cost_price: 'vente au prix coûtant', contract: 'tarif contractuel du client' };

export function FreightPurchaseSummary({ purchase, sale }: { purchase: FreightPurchase; sale?: FreightSale }) {
  const { catalogue, contract } = purchase;
  return <div className="space-y-1 text-xs" aria-label="Achat du fret, information interne">
    <p className="font-medium">Achat (interne) : {purchase.amount === null ? 'non établi' : `${amountIn(purchase.amount, purchase.currency)}, ${units[purchase.unit]}`}</p>
    {purchase.note && <p>{purchase.note}</p>}
    {purchase.coverage === 'case' && purchase.lot_index !== null && <p>Offre valable pour tout le dossier : à ne compter qu’une fois.</p>}
    {catalogue && <p>Catalogue, pour comparaison : {amountIn(catalogue.amount, catalogue.currency)}.{' '}
      {catalogue.gap_xof === null ? `Écart non calculable${catalogue.gap_reason ? ` : ${catalogue.gap_reason}` : ''}.` : `Écart achat – catalogue : ${number(catalogue.gap_xof)} FCFA.`}</p>}
    {contract && <p>Tarif contractuel relevé : {amountIn(contract.base_price, contract.currency)}{contract.pricing_mode === 'UNIT_RATE' ? ' par unité' : ' au forfait'}. À attester avant de le retenir.</p>}
    {sale && <p>Vente : {origins[sale.origin]}. {sale.margin_xof === null ? 'Marge non calculable.' : `Marge : ${number(sale.margin_xof)} FCFA${sale.margin_rate === null ? '' : ` (${number(sale.margin_rate * 100)} %)`}.`}</p>}
  </div>;
}
