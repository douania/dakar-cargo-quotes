import { deliveryZoneMetadata, deliveryZoneWarnings, type ZoneCatalogSource } from "../_shared/delivery-zone-resolution.ts";
import { loadCustomsBasis, assertCustomsRequest, type CustomsBasisSnapshot } from '../_shared/customs-basis.ts';
import { partialDestinationDdpEligible } from "../_shared/partial-destination-quote.ts";
import { readOverridesFromFacts, resolveEffectiveServiceKeys } from "../_shared/service-scope.ts";
import { knownHsTaxProfile, equivalentHsTaxation, type HsTaxEquivalence } from "../_shared/hs-tax-profile.ts";
import { confirmedXofAmount, isTariffInForce, reserveForeignCurrencyLine, reserveLine, selectCurrentCarrierCharges, selectCurrentTariff } from "../_shared/billable-amount.ts";
import { priceCarrierCharge } from "../_shared/carrier-charge-pricing.ts";
import { detectTransitCountry, TRANSIT_COUNTRIES } from "../_shared/transit-destination.ts";
import { assertScenarioDthcFamily, scenarioDthcFamilyConflict, scenarioDthcFamilyNote, type ScenarioDthcFamily } from "../_shared/scenario-dthc-family.ts";
import { requireUser } from "../_shared/auth.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { createSupabaseClient } from "../_shared/supabase.ts";
import { logRuntimeEvent, getCorrelationId } from "../_shared/runtime.ts";
import {
  isLocalTransportDebours,
  withLocalTransportDebours,
  type LocalTransportDeboursAccounting,
} from "../_shared/local-transport-debours.ts";
import {
  deriveCargoWeightPerContainerKg,
  LOCAL_TRANSPORT_EVIDENCE_WHITELIST,
  resolveOfficialLocalTransportRate,
} from "../_shared/local-transport-destination.ts";
import { normalizeDpwDthcFamily, resolveContainerProfile, resolveDpwDthcTariff } from "../_shared/dpw-dthc-tariff.ts";
import { assertImoGoodsPlan, type ImoGoodsPricingPlan } from "../_shared/imo-goods-recognition.ts";
import { assertScenarioCargoContext, type ScenarioCargoContext } from "../_shared/scenario-cargo.ts";
import { estimateUnlistedContainerTransport } from "../_shared/local-transport-estimate.ts";
import { resolveStayGroup, calculateStayTiers, assessDpwStorageFranchise, isCurrentStayTariff } from "../_shared/container-stay-estimate.ts";
import { estimateStorageByTonne, STORAGE_POLICY } from "../_shared/storage-rate-estimate.ts";
import { storageStayInformation, demurrageStayInformation, unknownCarrierStayInformation, stayInformationText, type StayInformation } from "../_shared/stay-information.ts";
import {
  resolveDemurrageEquipment,
  resolveDemurragePendingProvenance,
  selectDemurrageRate,
  type DemurrageRateSelection,
} from "./demurrage-selection.ts";
import {
  INCOTERMS_MATRIX,
  EVP_CONVERSION,
  DELIVERY_ZONES,
  identifyZone,
  getEVPMultiplier,
  checkExceptionalTransport,
  calculateCAF,
  calculateHistoricalMatchScore,
  SOURCE_CONFIDENCE,
  normalizeIncoterm,
  type IncotermRule,
  type ZoneConfig,
  type DataSourceType,
  type QuotationLineSource,
} from "../_shared/quotation-rules.ts";

// Provider aliases — centralised to avoid hardcoded mismatches (DPW vs DP_WORLD)
const DPW_PROVIDERS = ['DPW', 'DP_WORLD'];
const BLOCKED_PORT_TAX_IMPORT_WARNING = 'PORT_TAX IMPORT blocked: use DROIT_PASSAGE / PAD_DROIT_PASSAGE canonical PAD handling; no amount generated from invoice label.';
const LEGACY_DDU_AS_DAP_WARNING = 'Incoterm legacy DDU traité comme DAP pour le pricing. Droits/taxes import non inclus sauf scope DDP explicite.';

function isLegacyDduAsDap(rawIncoterm: string | null | undefined, normalizedIncoterm: string | null): boolean {
  return String(rawIncoterm ?? '').trim().toUpperCase() === 'DDU' && normalizedIncoterm === 'DAP';
}

// Zone mapping: common city names → tariff zone labels in local_transport_rates
const ZONE_MAPPING: Record<string, string> = {
  'dakar': 'FORFAIT ZONE 1',
  'plateau': 'FORFAIT ZONE 1',
  'medina': 'FORFAIT ZONE 1',
  'almadies': 'FORFAIT ZONE 1',
  'pikine': 'FORFAIT ZONE 1',
  'guediawaye': 'FORFAIT ZONE 1',
  'rufisque': 'FORFAIT ZONE 1',
  'keur massar': 'FORFAIT ZONE 1',
  'parcelles': 'FORFAIT ZONE 1',
  'diamniadio': 'FORFAIT ZONE 1',
  'pout': 'FORFAIT ZONE 2',
  'seikhotane': 'FORFAIT ZONE 2',
  'sebikhotane': 'FORFAIT ZONE 2',
};

// Container type mapping: size prefix → exact DB value in local_transport_rates
const CONTAINER_TYPE_MAPPING: Record<string, string> = {
  '20': "20' Dry",
  '40': "40' Dry",
};

const normalize = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').trim();

// =====================================================
// DB-BACKED LOADERS (M1.3 — replace hardcoded rules)
// =====================================================

/** Load incoterms from DB, fallback to hardcoded INCOTERMS_MATRIX */
async function loadIncotermsFromDB(supabase: any): Promise<Record<string, IncotermRule>> {
  try {
    const { data, error } = await supabase
      .from('incoterms_reference')
      .select('*')
      .order('code');
    
    if (error || !data || data.length === 0) {
      console.log('[M1.3] incoterms_reference query failed or empty, using hardcoded fallback');
      return INCOTERMS_MATRIX;
    }
    
    const matrix: Record<string, IncotermRule> = {};
    for (const row of data) {
      const cafMethod = (row.caf_calculation_method || '').toUpperCase();
      const isFobBased = cafMethod.includes('FOB') || cafMethod.includes('F&I');
      
      matrix[row.code] = {
        code: row.code,
        group: row.group_name as 'E' | 'F' | 'C' | 'D',
        sellerPays: {
          origin: row.seller_pays_export_customs ?? true,
          freight: row.seller_pays_transport ?? false,
          insurance: row.seller_pays_insurance ?? false,
          import: !row.buyer_pays_import_customs,
          destination: row.seller_pays_unloading ?? false,
        },
        cafMethod: isFobBased ? 'FOB_PLUS_FREIGHT' : 'INVOICE_VALUE',
        description: row.name_fr || row.name_en,
      };
    }
    
    console.log(`[M1.3] Loaded ${Object.keys(matrix).length} incoterms from DB`);
    return matrix;
  } catch (e) {
    console.error('[M1.3] Error loading incoterms from DB:', e);
    return INCOTERMS_MATRIX;
  }
}

/** Load delivery zones from DB, fallback to hardcoded DELIVERY_ZONES */
async function loadDeliveryZonesFromDB(supabase: any): Promise<{ zones: Record<string, ZoneConfig>; source: ZoneCatalogSource }> {
  try {
    const { data, error } = await supabase
      .from('delivery_zones')
      .select('*')
      .eq('is_active', true);
    
    if (error || !data || data.length === 0) {
      console.log('[M1.3] delivery_zones query failed or empty, using hardcoded fallback');
      return { zones: DELIVERY_ZONES, source: "static_fallback" };
    }
    
    const zones: Record<string, ZoneConfig> = {};
    for (const row of data) {
      zones[row.zone_code] = {
        code: row.zone_code,
        name: row.zone_name,
        multiplier: parseFloat(row.multiplier),
        distanceKm: row.distance_from_port_km,
        additionalDays: row.additional_days || 0,
        requiresSpecialPermit: row.requires_special_permit || false,
        examples: row.example_cities || [],
      };
    }
    
    console.log(`[M1.3] Loaded ${Object.keys(zones).length} delivery zones from DB`);
    return { zones, source: "delivery_zones" };
  } catch (e) {
    console.error('[M1.3] Error loading delivery zones from DB:', e);
    return { zones: DELIVERY_ZONES, source: "static_fallback" };
  }
}

/** Fetch operational costs for exceptional transport (M1.3.4) */
async function fetchExceptionalTransportCosts(
  supabase: any,
  exceptionalReasons: string[]
): Promise<QuotationLine[]> {
  const lines: QuotationLine[] = [];
  
  try {
    const { data: costs } = await supabase
      .from('operational_costs_senegal')
      .select('*')
      .eq('is_active', true)
      .in('cost_type', ['fee', 'tax']);
    
    if (!costs || costs.length === 0) return lines;
    
    // Check if weight exceeded → escort + authorization
    const hasWeightIssue = exceptionalReasons.some(r => r.toLowerCase().includes('poids'));
    const hasSizeIssue = exceptionalReasons.some(r => r.toLowerCase().includes('largeur') || r.toLowerCase().includes('longueur') || r.toLowerCase().includes('hauteur'));
    
    if (hasWeightIssue || hasSizeIssue) {
      // Find escort costs (FEE002-004)
      const escortCosts = costs.filter((c: any) => c.cost_id.startsWith('FEE00') && c.cost_id !== 'FEE001' && c.cost_id !== 'FEE005');
      if (escortCosts.length > 0) {
        // Use 1st category by default
        const escort = escortCosts[0];
        lines.push({
          id: `exceptional_escort_${lines.length}`,
          bloc: 'operationnel',
          category: 'Transport Exceptionnel',
          description: escort.name_fr,
          amount: null,
          currency: 'FCFA',
          source: {
            type: 'TO_CONFIRM',
            reference: escort.source || 'operational_costs_senegal',
            confidence: 0.7,
          },
          notes: `Fourchette: ${escort.min_amount?.toLocaleString() || '?'} - ${escort.max_amount?.toLocaleString() || '?'} FCFA. ${escort.condition_text || ''}`,
          isEditable: true,
        });
      }
      
      // Authorization
      const authCost = costs.find((c: any) => c.cost_id === 'FEE005');
      if (authCost) {
        lines.push({
          id: `exceptional_auth_${lines.length}`,
          bloc: 'operationnel',
          category: 'Transport Exceptionnel',
          description: authCost.name_fr,
          amount: null,
          currency: 'FCFA',
          source: {
            type: 'TO_CONFIRM',
            reference: authCost.source || 'operational_costs_senegal',
            confidence: 0.7,
          },
          notes: `Fourchette: ${authCost.min_amount?.toLocaleString() || '?'} - ${authCost.max_amount?.toLocaleString() || '?'} FCFA. ${authCost.condition_text || ''}`,
          isEditable: true,
        });
      }
    }
  } catch (e) {
    console.error('[M1.3] Error fetching exceptional transport costs:', e);
  }
  
  return lines;
}

// =====================================================
// M3.1 — HISTORICAL SUGGESTIONS (consultative only)
// =====================================================

const HISTORICAL_TIMEOUT_MS = 2000;
const FN_NAME = 'quotation-engine';

interface HistoricalSuggestions {
  suggested_lines: Array<{
    bloc: string;
    category: string;
    description: string;
    suggested_amount: number;
    currency: string;
    confidence: number;
    based_on: number;
  }>;
  based_on_quotations: number;
}

const EMPTY_SUGGESTIONS: HistoricalSuggestions = { suggested_lines: [], based_on_quotations: 0 };

async function fetchHistoricalSuggestions(
  supabaseUrl: string,
  serviceKey: string,
  request: QuotationRequest,
  correlationId: string,
  serviceClient: any,
): Promise<HistoricalSuggestions> {
  const startMs = Date.now();
  try {
    const transitCountry = detectTransitCountry(request.finalDestination);

    const historicalInput = {
      destination_country: transitCountry || "SN",
      final_destination: request.finalDestination,
      incoterm: request.incoterm,
      transport_mode: request.transportMode,
      cargo_description: request.cargoDescription,
      total_weight_kg: (request.cargoWeight || 0) * 1000,
      hs_code: request.hsCode,
      carrier: request.carrier || request.shippingLine,
      container_types: request.containers?.map(c => c.type) || (request.containerType ? [request.containerType] : undefined),
      limit: 3,
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HISTORICAL_TIMEOUT_MS);

    const resp = await fetch(`${supabaseUrl}/functions/v1/suggest-historical-lines`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${serviceKey}`,
      },
      body: JSON.stringify(historicalInput),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }

    const json = await resp.json();
    const result: HistoricalSuggestions = json.data ?? json ?? EMPTY_SUGGESTIONS;

    await logRuntimeEvent(serviceClient, {
      correlationId,
      functionName: FN_NAME,
      op: 'historical_suggestions',
      status: 'ok',
      httpStatus: 200,
      durationMs: Date.now() - startMs,
      meta: {
        suggestions_count: result.suggested_lines?.length ?? 0,
        based_on_quotations: result.based_on_quotations ?? 0,
      },
    });

    return result;
  } catch (err) {
    await logRuntimeEvent(serviceClient, {
      correlationId,
      functionName: FN_NAME,
      op: 'historical_suggestions',
      status: 'retryable_error',
      errorCode: 'UPSTREAM_DB_ERROR',
      httpStatus: 0,
      durationMs: Date.now() - startMs,
      meta: { error: String(err).substring(0, 200) },
    });
    return EMPTY_SUGGESTIONS;
  }
}

// corsHeaders imported from _shared/cors.ts

// =====================================================
// EXCHANGE RATE RESOLVER (centralized, cached per invocation)
// =====================================================
const _rateCache = new Map<string, number>();

async function resolveExchangeRate(
  supabase: any, currency: string
): Promise<number> {
  const cur = currency.trim().toUpperCase();
  if (_rateCache.has(cur)) return _rateCache.get(cur)!;

  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from('exchange_rates')
    .select('rate_to_xof')
    .eq('currency_code', cur)
    .lte('valid_from', now)
    .gte('valid_until', now)
    .order('valid_from', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!data || error) {
    throw new Error(`Exchange rate for ${cur} expired or missing`);
  }
  const rate = Number(data.rate_to_xof);
  _rateCache.set(cur, rate);
  return rate;
}

// =====================================================
// TYPES
// =====================================================
interface ContainerInfo {
  unit_ref?: string;
  coc_soc?: string;
  type: string;
  quantity: number;
  cocSoc?: 'COC' | 'SOC';
  weight?: number;
  notes?: string;
}

interface QuotationRequest {
  customsBasisRef?: {caseId:string;id:string};
  scenarioStay?: { basis: unknown; movement_direction?: string; destination_country?: string; discharge_port?: string; terminal_mode?: unknown };
  scenarioLocalTransport?: { basis: unknown; movement_direction?: string; destination_country?: string; discharge_port?: string };
  // Opt-in réservé au calcul isolé v2 ; aucune relaxation du devis canonique.
  scenarioPricingMode?: 'DAP_SERVICES_ONLY';
  scenarioCargoContext?: ScenarioCargoContext;
  // Lot 2.2 bis (F11) : famille DPW du dossier ou du scénario, avec son origine ; jamais dthcFamily.
  scenarioDthcFamily?: ScenarioDthcFamily;
  imoGoodsPlan?: ImoGoodsPricingPlan;
  // Paramètres de la demande
  originPort?: string;
  destinationPort?: string;
  finalDestination: string;
  transportMode: 'maritime' | 'aerien' | 'routier';
  incoterm: string;
  
  // Cargo
  cargoType: string;
  cargoDescription?: string;
  // DTHC-3 : famille DPW fournie par l'opérateur (fact pricing.dthc_family), passe-plat de run-pricing
  dthcFamily?: string | null;
  // TRUCKING-22T : poids marchandise par conteneur en kg (fact cargo.weight_per_container_kg), passe-plat de run-pricing
  weightPerContainerKg?: number | null;
  // MULTI-LOT-TERMINAL-1 (GO CTO 2026-09-26, option B) : posé par la seule préparation multi-lot
  // de run-pricing. Poids par conteneur explicite uniquement (jamais total ÷ boîtes) ; poids d'un
  // 20' inconnu ⇒ Transport à confirmer ; tarif à la tonne sans poids du lot ⇒ ligne à confirmer.
  lotWeightStrict?: boolean;
  cargoValue?: number;
  cargoCurrency?: string;
  cargoWeight?: number; // en tonnes
  
  // Conteneurs - Support multi-conteneurs
  containers?: ContainerInfo[];
  containerType?: string; // Legacy
  containerCount?: number; // Legacy
  
  // Carrier / Shipping Line
  carrier?: string;
  shippingLine?: string;
  
  // Breakbulk / Conventionnel
  weightTonnes?: number;
  volumeM3?: number;
  pieces?: number;
  
  // Dimensions (pour OOG)
  dimensions?: {
    length?: number;
    width?: number;
    height?: number;
  };
  
  // Options spéciales
  isIMO?: boolean;
  imoClass?: string;
  isReefer?: boolean;
  reeferTemp?: number;
  isHazmat?: boolean;
  isTransit?: boolean;
  
  // Code HS pour calcul droits
  hsCode?: string;
  hsEstimate?: { enabled: boolean; exemptionsReviewed: boolean; caseId: string };
  
  // Régime douanier pour exonérations conditionnelles
  regimeCode?: string;
  
  // P0 CAF strict: fret réel
  freightAmount?: number;
  freightCurrency?: string;
  
  // Detail articles avec valeurs EXW pour répartition proportionnelle CAF
  articlesDetail?: Array<{
    hs_code: string;
    value: number;
    currency: string;
    description?: string;
  }>;
  // Lot 2.2 bis (T6) : code HS décidé par l'opérateur alors que le détail d'article est seulement documentaire.
  hsCodeOperatorDecision?: boolean;
  
  // Client info
  clientCompany?: string;
  // Lot 1.2 — code client propagé depuis quote_facts (passe-plat).
  // Sera consommé en Lot 2 pour l'isolation des tarifs client-spécifiques
  // (ex. transport Aksa) au point d'injection L1701.
  clientCode?: string;
  
  // Services demandés
  includeCustomsClearance?: boolean;
  includeLocalTransport?: boolean;
  includeInsurance?: boolean;
}

interface QuotationLine {
  id: string;
  bloc: 'operationnel' | 'honoraires' | 'debours' | 'border' | 'terminal';
  category: string;
  description: string;
  amount: number | null;
  currency: string;
  unit?: string;
  quantity?: number | null;
  unitPrice?: number | null;
  source: QuotationLineSource & { firm_eligible?: boolean; note?: string; technical_reason?: string; reserve_code?: string };
  notes?: string;
  stay_information?: StayInformation;
  isEditable: boolean;
  containerType?: string;
  accounting?: LocalTransportDeboursAccounting;
}

interface QuotationResult {
  success: boolean;
  lines: QuotationLine[];
  totals: {
    operationnel: number;
    honoraires: number;
    debours: number;
    border: number;
    terminal: number;
    local_transport_debours_ttc: number;
    dap: number;
    ddp: number;
  };
  metadata: {
    original_incoterm?: string | null;
    normalized_incoterm?: string;
    incoterm: IncotermInfo;
    zone: ZoneInfo;
    exceptional: ExceptionalInfo;
    caf: CAFInfo;
    isTransit: boolean;
    transitCountry?: string;
  };
  warnings: string[];
}

interface IncotermInfo {
  code: string;
  group: string;
  description: string;
  sellerPays: Record<string, boolean>;
}

interface ZoneInfo {
  code: string;
  name: string;
  multiplier: number;
  distanceKm: number;
  country?: string;
}

interface ExceptionalInfo {
  isExceptional: boolean;
  reasons: string[];
}

interface CAFInfo {
  value: number;
  method: string;
}

// =====================================================
// TRANSIT DESTINATION DETECTION
// =====================================================
function isTransitDestination(destination: string): boolean {
  return detectTransitCountry(destination) !== null;
}

// =====================================================
// MALI INTELLIGENT TRANSPORT CALCULATION
// =====================================================

interface MaliTransportCalculation {
  baseAmount: number;
  fuelSurcharge: number | null;
  securitySurcharge: number;
  totalAmount: number;
  distanceKm: number;
  transitDays: number;
  securityLevel: string;
  alerts: Array<{ title: string; level: string }>;
  breakdown: Array<{ description: string; calculation: string }>;
  zone: any;
}

async function fetchMaliZone(
  supabase: any,
  destination: string
): Promise<any | null> {
  // Try exact match first
  const { data: exactMatch } = await supabase
    .from('mali_transport_zones')
    .select('*')
    .ilike('zone_name', destination.trim())
    .eq('is_accessible', true)
    .limit(1);
  
  if (exactMatch && exactMatch.length > 0) {
    return exactMatch[0];
  }
  
  // Try partial match
  const destParts = destination.toUpperCase().split(/[\s,-]+/);
  for (const part of destParts) {
    if (part.length < 3) continue;
    const { data } = await supabase
      .from('mali_transport_zones')
      .select('*')
      .ilike('zone_name', `%${part}%`)
      .eq('is_accessible', true)
      .limit(1);
    
    if (data && data.length > 0) {
      return data[0];
    }
  }
  
  return null;
}

async function fetchTransportFormula(
  supabase: any,
  corridor: string,
  containerType: string
): Promise<any | null> {
  // Normalize container type (40HC -> 40HC, 40'HC -> 40HC)
  const normalizedType = containerType.replace(/['\s]/g, '').toUpperCase().slice(0, 4);
  
  const { data } = await supabase
    .from('transport_rate_formula')
    .select('*')
    .eq('corridor', corridor)
    .eq('is_active', true)
    .or(`container_type.eq.${normalizedType},container_type.eq.${normalizedType.slice(0, 2)}DV,container_type.eq.${normalizedType.slice(0, 2)}HC`);
  
  // Lot 2.2 bis (T8) : formule en vigueur et non ambiguë, sinon le transport reste à confirmer.
  const exact = (data || []).filter((d: any) => d.container_type === normalizedType);
  return currentTariff(exact.length > 0 ? exact : data || [],
    (d) => [d.base_rate_per_km, d.fixed_costs, d.fuel_reference_price].map((v) => v == null ? null : Number(v))).tariff;
}

async function fetchLatestFuelPrice(
  supabase: any,
  country: string
): Promise<number | null> {
  const { data } = await supabase
    .from('fuel_price_tracking')
    .select('price_per_liter')
    .eq('country', country.toUpperCase())
    .eq('fuel_type', 'DIESEL')
    .order('recorded_date', { ascending: false })
    .limit(1);
  
  if (data && data.length > 0) {
    const price = parseFloat(data[0].price_per_liter);
    if (price > 0) return price;
  }
  
  // Lot 2.2 bis (T4) : aucun prix relevé ⇒ inconnu, jamais un prix codé en dur.
  return null;
}

async function fetchActiveSecurityAlerts(
  supabase: any,
  country: string,
  zoneName: string
): Promise<Array<{ title: string; level: string; action: string }>> {
  const { data } = await supabase
    .from('security_alerts')
    .select('title, alert_level, recommended_action')
    .eq('country', country.toUpperCase())
    .eq('is_active', true)
    .or(`affected_zones.cs.{"${zoneName}"},affected_zones.is.null`);
  
  if (data && data.length > 0) {
    return data.map((a: any) => ({
      title: a.title,
      level: a.alert_level,
      action: a.recommended_action
    }));
  }
  
  return [];
}

async function calculateMaliTransport(
  supabase: any,
  destination: string,
  containerType: string,
  quantity: number = 1
): Promise<MaliTransportCalculation | null> {
  console.log(`[Mali Transport] Calculating for ${destination}, ${containerType} x${quantity}`);
  
  // 1. Find the zone
  const zone = await fetchMaliZone(supabase, destination);
  if (!zone) {
    console.log(`[Mali Transport] Zone not found for ${destination}`);
    return null;
  }
  
  console.log(`[Mali Transport] Found zone: ${zone.zone_name}, ${zone.distance_from_dakar_km}km, security=${zone.security_level}`);
  
  // 2. Get transport formula
  const formula = await fetchTransportFormula(supabase, 'DAKAR_MALI', containerType);
  if (!formula) {
    console.log(`[Mali Transport] No formula found for ${containerType}`);
    return null;
  }
  
  console.log(`[Mali Transport] Formula: ${formula.base_rate_per_km}/km + ${formula.fixed_costs} fixed`);
  
  // 3. Calculate base amount
  const baseAmount = (zone.distance_from_dakar_km * parseFloat(formula.base_rate_per_km)) + parseFloat(formula.fixed_costs || 0);
  
  // 4. Calculate fuel surcharge if current price > reference
  // Lot 2.2 bis (T4) : sans prix de référence ou sans prix relevé, la surcharge est inconnue, pas nulle.
  const refFuelPrice = parseFloat(formula.fuel_reference_price);
  const currentFuelPrice = await fetchLatestFuelPrice(supabase, 'MALI');
  const fuelKnown = refFuelPrice > 0 && currentFuelPrice !== null;
  const fuelDelta = fuelKnown ? (currentFuelPrice! - refFuelPrice) / refFuelPrice : 0;
  // Fuel represents ~40% of transport cost
  const fuelSurcharge = fuelDelta > 0 ? Math.round(baseAmount * fuelDelta * 0.4) : 0;
  
  // 5. Calculate security surcharge
  const securityPercent = zone.security_surcharge_percent || 0;
  const securitySurcharge = Math.round(baseAmount * (securityPercent / 100));
  
  // 6. Get active alerts
  const alerts = await fetchActiveSecurityAlerts(supabase, 'MALI', zone.zone_name);
  
  // 7. Total per container
  const totalPerContainer = baseAmount + fuelSurcharge + securitySurcharge;
  const totalAmount = Math.round(totalPerContainer * quantity);
  
  console.log(`[Mali Transport] Result: base=${baseAmount}, fuel=${fuelSurcharge}, security=${securitySurcharge}, total=${totalAmount}`);
  
  return {
    baseAmount: Math.round(baseAmount * quantity),
    fuelSurcharge: fuelKnown ? fuelSurcharge * quantity : null,
    securitySurcharge: securitySurcharge * quantity,
    totalAmount,
    distanceKm: zone.distance_from_dakar_km,
    transitDays: parseFloat(zone.estimated_transit_days) || 3,
    securityLevel: zone.security_level,
    alerts: alerts.map(a => ({ title: a.title, level: a.level })),
    zone,
    breakdown: [
      { 
        description: 'Transport base', 
        calculation: `${zone.distance_from_dakar_km}km × ${formula.base_rate_per_km} + ${formula.fixed_costs} fixe` 
      },
      { 
        description: 'Surcharge carburant', 
        calculation: fuelSurcharge > 0 ? `+${(fuelDelta * 100).toFixed(0)}% (${currentFuelPrice} vs ${refFuelPrice} ref)` : 'N/A' 
      },
      { 
        description: 'Surcharge sécurité', 
        calculation: securityPercent > 0 ? `+${securityPercent}% (niveau ${zone.security_level})` : 'N/A' 
      }
    ]
  };
}

// Lieu comparé en entier : « Mali » seul ne rapproche jamais deux villes.
const maliPlaceKey = (value: unknown): string =>
  normalize(String(value ?? '')).split(/[^a-z0-9]+/).filter((word) => word && word !== 'mali').join(' ');

/** Information non chiffrante : même ville et même gabarit, sans aucun montant. */
async function findHistoricalMaliTransportDate(
  supabase: any,
  destination: string,
  containerType: string
): Promise<string | null> {
  const { data } = await supabase
    .from('learned_knowledge')
    .select('*')
    .eq('category', 'tarif')
    .eq('is_validated', true)
    .or('name.ilike.%Transport%Mali%,name.ilike.%Inland%Mali%,description.ilike.%Mali%')
    .order('created_at', { ascending: false })
    .limit(20);

  const place = maliPlaceKey(destination);
  const containerPrefix = containerType.replace(/['\s]/g, '').slice(0, 2);
  if (!place) return null;
  for (const entry of data || []) {
    const entryData = entry.data || {};
    const entryContainer = String(entryData.container_type || entryData.containerType || '');
    if (maliPlaceKey(entryData.destination) === place && entryContainer.includes(containerPrefix)) {
      return entry.created_at;
    }
  }
  return null;
}

// =====================================================
// THD CATEGORY DETERMINATION (M1.4.3 — DB-backed)
// =====================================================
interface TariffCategoryRule {
  category_code: string;
  category_name: string;
  match_patterns: string[];
  priority: number;
  carrier: string;
}

async function loadTariffCategoryRules(supabase: any): Promise<TariffCategoryRule[]> {
  const { data, error } = await supabase
    .from('tariff_category_rules')
    .select('category_code, category_name, match_patterns, priority, carrier')
    .eq('is_active', true)
    .order('priority', { ascending: true });

  if (error || !data || data.length === 0) {
    console.warn('tariff_category_rules: DB vide ou erreur, fallback regex');
    return [];
  }
  return data;
}

function determineTariffCategory(
  cargoDescription: string,
  rules: TariffCategoryRule[]
): string {
  // DB-backed matching (M1.4.3)
  if (rules.length > 0) {
    const desc = cargoDescription.toLowerCase();
    for (const rule of rules) {
      if (rule.match_patterns.length === 0) continue; // default rule (T02)
      const matched = rule.match_patterns.some(p => desc.includes(p.toLowerCase()));
      if (matched) return rule.category_code;
    }
    // Return default rule if exists
    const defaultRule = rules.find(r => r.match_patterns.length === 0);
    if (defaultRule) return defaultRule.category_code;
  }

  // @deprecated M1.4.3 — fallback regex (graceful degradation)
  const desc = cargoDescription.toLowerCase();
  if (desc.match(/power plant|generator|transformer|vehicle|truck|tractor|machine|equipment|genset|engine/)) return 'T09';
  if (desc.match(/drink|beverage|chemical|accessory|part|pump|valve/)) return 'T01';
  if (desc.match(/cereal|wheat|rice|cement|fertilizer|flour/)) return 'T05';
  if (desc.match(/steel|iron|metal|metallurg|pipe|tube|beam/)) return 'T14';
  if (desc.match(/textile|fabric|building material|cotton|tile|brick/)) return 'T07';
  if (desc.match(/mixed|general|various|divers/)) return 'T12';
  return 'T02';
}

// =====================================================
// FONCTIONS PRINCIPALES
// =====================================================

// STRUCTURAL_PATCH_ALLOWED (GO utilisateur 24/12/2026, lot 2.2 bis, T8) : tarif en vigueur ou motif explicite.
const currentTariff = (rows: any[], terms?: (row: any) => unknown) => selectCurrentTariff(rows, new Date().toISOString().slice(0, 10), terms);

/** Poste connu mais sans montant applicable : visible, sans montant, jamais omis ni mis à zéro. */
function unresolvedTariffLine(
  line: Pick<QuotationLine, 'id' | 'bloc' | 'category' | 'description'> & Partial<QuotationLine>, code: string, reason: string,
): QuotationLine {
  return {
    currency: 'FCFA', isEditable: true, ...line, amount: null,
    source: { type: 'TO_CONFIRM', reference: code, confidence: 0 },
    notes: `${reason} — montant à confirmer.`,
  };
}

async function fetchOfficialTariffs(
  supabase: any,
  params: {
    provider?: string;
    providers?: string[];
    category?: string;
    operationType?: string;
    classification?: string;
    cargoType?: string;
  }
): Promise<any[]> {
  // [Lot 1 — Provenance whitelist] Ne consommer que les tarifs officiels
  // ou validés en interne. Voir docs/MASTER_CONTEXT.md §gouvernance tarifaire.
  let query = supabase
    .from('port_tariffs')
    .select('*')
    .eq('is_active', true)
    .in('evidence_level', ['official', 'validated_internal']);
  
  if (params.providers && params.providers.length > 0) {
    query = query.in('provider', params.providers);
  } else if (params.provider) {
    query = query.eq('provider', params.provider);
  }
  if (params.category) query = query.eq('category', params.category);
  if (params.operationType) query = query.eq('operation_type', params.operationType);
  if (params.classification) query = query.ilike('classification', `%${params.classification}%`);
  if (params.cargoType) query = query.eq('cargo_type', params.cargoType);
  
  const { data, error } = await query;
  
  if (error) {
    // Lot 2.2 bis (T5) : une lecture en échec n'est pas une grille vide.
    console.error('Erreur fetch tarifs officiels:', error);
    throw new Error('TARIFF_READ_FAILED: port_tariffs');
  }
  
  return data || [];
}

async function fetchCarrierCharges(
  supabase: any,
  carrier?: string,
  operationType: 'IMPORT' | 'EXPORT' | 'TRANSIT' = 'IMPORT'
): Promise<any[]> {
  // [Lot 1 — Provenance whitelist] Idem port_tariffs.
  let query = supabase
    .from('carrier_billing_templates')
    .select('*')
    .eq('is_active', true)
    .eq('operation_type', operationType)
    .in('evidence_level', ['official', 'validated_internal']);
  
  if (carrier) {
    // Fetch both specific carrier and GENERIC templates
    query = query.or(`carrier.eq.${carrier.toUpperCase()},carrier.eq.GENERIC`);
  } else {
    query = query.eq('carrier', 'GENERIC');
  }
  
  const { data, error } = await query;
  
  if (error) {
    console.error('Erreur fetch carrier charges:', error);
    throw new Error('TARIFF_READ_FAILED: carrier_billing_templates');
  }
  
  return data || [];
}

function normalizeCarrierPortChargeText(value: unknown): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

function containsTokenAwarePhrase(text: string, phrase: string): boolean {
  const phraseTokens = phrase.match(/[A-Z0-9]+/g);

  if (!phraseTokens?.length) {
    return false;
  }

  const escapedTokens = phraseTokens.map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp(`(^|[^A-Z0-9])${escapedTokens.join('[^A-Z0-9]+')}(?=$|[^A-Z0-9])`);

  return pattern.test(text);
}

function isAmbiguousCarrierPortCharge(charge: any): boolean {
  const carrier = normalizeCarrierPortChargeText(charge?.carrier);
  const code = normalizeCarrierPortChargeText(charge?.charge_code);
  const name = normalizeCarrierPortChargeText(charge?.charge_name);
  const notes = normalizeCarrierPortChargeText(charge?.notes);
  const evidenceLevel = normalizeCarrierPortChargeText(charge?.evidence_level);
  const calculationMethod = normalizeCarrierPortChargeText(charge?.calculation_method);
  const defaultAmount = Number(charge?.default_amount);
  const labelText = `${name} ${notes}`;

  if (
    carrier === 'HAPAG_LLOYD' &&
    code === 'TXI' &&
    ['OFFICIAL', 'VALIDATED_INTERNAL'].includes(evidenceLevel) &&
    calculationMethod === 'PER_BL' &&
    defaultAmount === 25000
  ) {
    return false;
  }

  if ([
    'TXI',
    'XPV_20',
    'XPV_40',
    'PSX_20',
    'PSX_40',
    'PCD',
    'PORT_TAX',
    'PORT_DUES',
    'PORT_CHARGES',
  ].includes(code)) {
    return true;
  }

  const ambiguousPortLabels = [
    'PORT TAX',
    'PORT DUES',
    'PORT CHARGES',
    'TAX IMPORT',
    'TAXE PORT',
    'TAXES PORT',
    'TAXE DE PORT',
    'DROIT PASSAGE',
    'DROITS DE PASSAGE',
    'TAXE PORTUAIRE',
    'TAXES PORTUAIRES',
    'REDEVANCE PORTUAIRE',
    'REDEVANCES PORTUAIRES',
    'PAD_DROIT_PASSAGE',
  ];

  if (ambiguousPortLabels.some((label) => containsTokenAwarePhrase(name, label))) {
    return true;
  }

  return code === 'COLL' && ambiguousPortLabels.some((label) => containsTokenAwarePhrase(labelText, label));
}

/**
 * CARRIER_FEES_RUNTIME_SAFETY (Patch A) — pure decision helper.
 *
 * Decides whether a carrier_billing_templates charge may produce a firm auto-counted
 * amount, or must be surfaced as an editable TO_CONFIRM line (amount=null, excluded
 * from totals). It does NOT implement the PAD/commission engine, EUR conversion,
 * per-carrier commissions or weight-based pricing — those belong to a later Patch B.
 *
 * Safe-direction rules:
 *  - DG/IMO-labelled charge while the dossier is not declared DG/IMO -> TO_CONFIRM.
 *  - Foreign currency (anything other than XOF/FCFA/CFA, incl. EUR & USD) -> TO_CONFIRM.
 *  - PERCENTAGE -> TO_CONFIRM (never a flat amount).
 *  - PER_TONNE -> TO_CONFIRM (not contracted in V1).
 *  - Firm only when evidence is official/validated_internal, not variable, default_amount > 0.
 *  - PER_CONTAINER is treated as an alias of PER_CNT.
 *  - Any other / unknown method -> TO_CONFIRM (no more silent flat fallback).
 */
function evaluateCarrierChargeSafety(
  charge: any,
  metrics: { totalCnt: number; cnt20: number; cnt40: number; totalEVP: number; isIMO: boolean; isHazmat: boolean },
): { status: 'FIRM'; amount: number } | { status: 'TO_CONFIRM'; note: string; foreignCurrency?: boolean } {
  const method = normalizeCarrierPortChargeText(charge?.calculation_method);
  const currencyRaw = charge?.currency;
  const currency = normalizeCarrierPortChargeText(currencyRaw);
  const evidence = normalizeCarrierPortChargeText(charge?.evidence_level);
  const code = normalizeCarrierPortChargeText(charge?.charge_code);
  const name = normalizeCarrierPortChargeText(charge?.charge_name);
  const defaultAmount = Number(charge?.default_amount);
  const isVariable = charge?.is_variable === true;
  const codeLabel = charge?.charge_code ?? 'UNKNOWN';

  const toConfirm = (
    note: string,
  ): { status: 'TO_CONFIRM'; note: string } => ({ status: 'TO_CONFIRM', note });

  // Rule 5 — DG/IMO handling applicability (firm only when dossier is declared DG/IMO).
  const dgTokenPattern = /(^|[^A-Z0-9])(DG|DANGEROUS|HAZMAT|IMO|IMDG)(?=$|[^A-Z0-9])/;
  const looksDG = dgTokenPattern.test(code) || dgTokenPattern.test(name);
  if (looksDG && metrics.isIMO !== true && metrics.isHazmat !== true) {
    return toConfirm(
      `Carrier charge DG/IMO non confirmé: applicabilité dangerous/IMO à confirmer (dossier non déclaré DG/IMO). charge_code=${codeLabel}`,
    );
  }

  // Rule 1 — Foreign currency (Patch A: EUR & USD both TO_CONFIRM, no conversion here).
  if (!['XOF', 'FCFA', 'CFA'].includes(currency)) {
    return {
      ...toConfirm(
        `Carrier charge devise étrangère (${currencyRaw ?? 'inconnue'}): conversion/validation requise avant montant ferme. charge_code=${codeLabel}`,
      ),
      foreignCurrency: currencyRaw !== null && currencyRaw !== undefined,
    };
  }

  // Rule 3 — PERCENTAGE never becomes a flat amount.
  if (method === 'PERCENTAGE') {
    return toConfirm(
      `Carrier charge PERCENTAGE: base de calcul requise, ne peut pas devenir un montant forfaitaire. charge_code=${codeLabel}`,
    );
  }

  // Rule 4 — PER_TONNE not contracted in V1 (no dossier weight used in Patch A).
  if (method === 'PER_TONNE') {
    return toConfirm(
      `Carrier charge PER_TONNE non contractualisée en V1: montant à confirmer. charge_code=${codeLabel}`,
    );
  }

  // Shared firm-amount safety guards.
  if (!['OFFICIAL', 'VALIDATED_INTERNAL'].includes(evidence)) {
    return toConfirm(
      `Carrier charge preuve insuffisante (official/validated_internal requis): montant à confirmer. charge_code=${codeLabel}`,
    );
  }
  if (isVariable) {
    return toConfirm(
      `Carrier charge marquée variable: montant à confirmer. charge_code=${codeLabel}`,
    );
  }
  if (!(defaultAmount > 0)) {
    return toConfirm(
      `Carrier charge montant par défaut absent ou nul: montant à confirmer. charge_code=${codeLabel}`,
    );
  }

  // Rule 2 — PER_CONTAINER treated as alias of PER_CNT.
  if (method === 'PER_CNT' || method === 'PER_CONTAINER') {
    if (code.includes('_20') || code.includes('20')) {
      return { status: 'FIRM', amount: defaultAmount * metrics.cnt20 };
    }
    if (code.includes('_40') || code.includes('40')) {
      return { status: 'FIRM', amount: defaultAmount * metrics.cnt40 };
    }
    return { status: 'FIRM', amount: defaultAmount * metrics.totalCnt };
  }
  if (method === 'PER_TEU') {
    return { status: 'FIRM', amount: defaultAmount * metrics.totalEVP };
  }
  if (method === 'PER_BL') {
    return { status: 'FIRM', amount: defaultAmount };
  }

  // Unknown / unsafe method — no longer auto-counted as a flat amount.
  return toConfirm(
    `Carrier charge méthode non reconnue (${charge?.calculation_method ?? 'inconnue'}): montant à confirmer. charge_code=${codeLabel}`,
  );
}

async function fetchBorderClearingRates(
  supabase: any,
  country: string,
  corridor?: string
): Promise<any[]> {
  let query = supabase
    .from('border_clearing_rates')
    .select('*')
    .eq('country', country.toUpperCase())
    .eq('is_active', true);
  
  if (corridor) {
    query = query.eq('corridor', corridor);
  }
  
  const { data, error } = await query;
  
  if (error) {
    console.error('Erreur fetch border clearing rates:', error);
    throw new Error('TARIFF_READ_FAILED: border_clearing_rates');
  }
  
  return data || [];
}

async function fetchDestinationTerminalRates(
  supabase: any,
  country: string,
  terminal?: string
): Promise<any[]> {
  let query = supabase
    .from('destination_terminal_rates')
    .select('*')
    .eq('country', country.toUpperCase())
    .eq('is_active', true);
  
  if (terminal) {
    query = query.eq('terminal_name', terminal);
  }
  
  const { data, error } = await query;
  
  if (error) {
    console.error('Erreur fetch destination terminal rates:', error);
    throw new Error('TARIFF_READ_FAILED: destination_terminal_rates');
  }
  
  return data || [];
}

async function fetchCarrierTHD(
  supabase: any,
  carrier: string,
  tariffCategory: string,
  operationType: 'IMPORT' | 'EXPORT' | 'TRANSIT'
): Promise<{ rate: number; classification: string } | null> {
  const { data } = await supabase
    .from('port_tariffs')
    .select('amount, classification')
    .eq('provider', carrier.toUpperCase())
    .eq('category', operationType === 'EXPORT' ? 'THO' : 'THD')
    .eq('operation_type', operationType === 'TRANSIT' ? 'IMPORT' : operationType)
    .ilike('classification', `${tariffCategory}%`)
    .limit(1);
  
  if (data && data.length > 0) {
    return { rate: data[0].amount, classification: data[0].classification };
  }
  return null;
}

async function fetchHistoricalTariffs(
  supabase: any,
  criteria: {
    destination: string;
    cargoType: string;
    transportMode?: string;
    maxAgeDays?: number;
  }
): Promise<any[]> {
  const maxAge = criteria.maxAgeDays || 180;
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - maxAge);
  
  const { data, error } = await supabase
    .from('learned_knowledge')
    .select('*')
    .eq('category', 'tarif')
    .eq('is_validated', true)
    .gte('created_at', cutoffDate.toISOString())
    .order('created_at', { ascending: false })
    .limit(50);
  
  if (error) {
    console.error('Erreur fetch tarifs historiques:', error);
    return [];
  }
  
  return data || [];
}

async function fetchSecuritySurcharge(
  supabase: any,
  destination: string
): Promise<{ amount20ft: number; amount40ft: number } | null> {
  const { data } = await supabase
    .from('learned_knowledge')
    .select('data')
    .eq('category', 'surcharge')
    .eq('is_validated', true)
    .ilike('name', '%Sécurité%Mali%')
    .limit(1);
  
  if (data && data.length > 0 && data[0].data) {
    return {
      amount20ft: data[0].data.montant_20ft || 0,
      amount40ft: data[0].data.montant_40ft || 0
    };
  }
  return null;
}

async function fetchQuotationHistory(
  supabase: any,
  criteria: {
    destination: string;
    cargoType: string;
    limit?: number;
  }
): Promise<any[]> {
  const { data, error } = await supabase
    .from('quotation_history')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(criteria.limit || 20);
  
  if (error) {
    console.error('Erreur fetch quotation history:', error);
    return [];
  }
  
  // Filtrer et scorer les résultats
  return (data || []).filter((q: any) => {
    const destMatch = q.route_destination?.toLowerCase().includes(criteria.destination.toLowerCase()) ||
                      criteria.destination.toLowerCase().includes(q.route_destination?.toLowerCase() || '');
    const cargoMatch = q.cargo_type?.toLowerCase().includes(criteria.cargoType.toLowerCase());
    return destMatch || cargoMatch;
  });
}

async function matchHistoricalTariff(
  supabase: any,
  historicalTariffs: any[],
  criteria: {
    destination: string;
    cargoType: string;
    transportMode: string;
    serviceName: string;
  }
): Promise<{ tariff: any; score: number; warnings: string[] } | null> {
  let bestMatch: { tariff: any; score: number; warnings: string[] } | null = null;
  
  for (const tariff of historicalTariffs) {
    const data = tariff.data || {};
    
    // Vérifier si le service correspond
    const tariffService = data.service?.toLowerCase() || tariff.name?.toLowerCase() || '';
    if (!tariffService.includes(criteria.serviceName.toLowerCase()) &&
        !criteria.serviceName.toLowerCase().includes(tariffService)) {
      continue;
    }
    
    // Calculer le score
    const matchResult = calculateHistoricalMatchScore(
      {
        destination: criteria.destination,
        cargoType: criteria.cargoType,
        transportMode: criteria.transportMode,
        maxAgeDays: 180
      },
      {
        destination: data.destination || tariff.description || '',
        cargoType: data.cargo_type || 'general',
        transportMode: data.transport_mode,
        createdAt: tariff.created_at
      }
    );
    
    if (matchResult.isValidMatch && (!bestMatch || matchResult.totalScore > bestMatch.score)) {
      bestMatch = {
        tariff: { ...tariff, matchedAmount: data.montant || data.amount },
        score: matchResult.totalScore,
        warnings: matchResult.warnings
      };
    }
  }
  
  // Incrémenter usage_count si un match est trouvé
  if (bestMatch) {
    try {
      await supabase
        .from('learned_knowledge')
        .update({ 
          usage_count: (bestMatch.tariff.usage_count || 0) + 1,
          last_used_at: new Date().toISOString()
        })
        .eq('id', bestMatch.tariff.id);
      
      console.log(`Incremented usage_count for learned_knowledge ${bestMatch.tariff.id}`);
    } catch (updateError) {
      console.error('Failed to increment usage_count:', updateError);
    }
  }
  
  return bestMatch;
}

// =====================================================
// MAIN QUOTATION LINE GENERATION
// =====================================================

function isScenarioServicesOnly(request: QuotationRequest): boolean {
  if (request.scenarioPricingMode === undefined) return false;
  if (request.scenarioPricingMode !== 'DAP_SERVICES_ONLY' ||
    String(request.incoterm).trim().toUpperCase() !== 'DAP' ||
    request.transportMode !== 'maritime' || !request.scenarioCargoContext) {
    throw new Error('SCENARIO_PRICING_MODE_INVALID');
  }
  assertScenarioCargoContext(request.scenarioCargoContext, request.containers || []);
  return true;
}

export async function generateQuotationLines(
  supabase: any,
  request: QuotationRequest,
  customsBasis: CustomsBasisSnapshot | null = null,
  /** Lot 2.2 bis (T4) : la valeur 1 posée par le handler remplace une valeur inconnue. */
  cargoValueUnknown = false
): Promise<{ lines: QuotationLine[]; warnings: string[]; dutyBreakdown: any[]; cargoValueFCFA: number | null }> {
  const lines: QuotationLine[] = [];
  const warnings: string[] = [];
  const servicesOnly = isScenarioServicesOnly(request);
  const goodsPlan = request.imoGoodsPlan;
  const scenarioPlan = request.scenarioCargoContext
    ? assertScenarioCargoContext(request.scenarioCargoContext, request.containers || []) : null;
  const scenarioFamily = assertScenarioDthcFamily(request.scenarioDthcFamily);
  if (scenarioFamily && !scenarioPlan) throw new Error('SCENARIO_CARGO_CONTEXT_CONFLICT');
  if (scenarioPlan && (goodsPlan || request.transportMode !== 'maritime' || request.dthcFamily ||
    request.isIMO !== undefined || request.isHazmat !== undefined || request.imoClass !== undefined ||
    request.weightTonnes !== undefined || request.weightPerContainerKg !== undefined ||
    (request.cargoWeight !== undefined && request.cargoWeight !== scenarioPlan.cargoWeight))) {
    throw new Error('SCENARIO_CARGO_CONTEXT_CONFLICT');
  }
  if (scenarioPlan) request = { ...request, cargoWeight: scenarioPlan.cargoWeight };
  if (scenarioPlan) warnings.push('Simulation par groupes : hypothèses opérateur, pas de déclaration client. Montants indicatifs ; réserves DG propres à chaque lot.');
  if (servicesOnly) warnings.push('Estimation des prestations DAP uniquement : droits et taxes douaniers et calcul CAF exclus. Les postes non chiffrés ne sont pas gratuits.');
  if (goodsPlan) {
    assertImoGoodsPlan(goodsPlan, request.containers || []);
    const family = normalizeDpwDthcFamily(request.dthcFamily);
    if (request.transportMode !== 'maritime' ||
      (family && family !== 'DANGEROUS' && goodsPlan.rows.some(r => r.dangerous)) ||
      (family === 'DANGEROUS' && goodsPlan.rows.some(r => !r.dangerous))) throw new Error('IMO_GOODS_PLAN_CONFLICT');
    if (goodsPlan.mixed) warnings.push('Chargement mixte : frais DG armateur et honoraires conditionnés au danger à confirmer ; aucune application au dossier entier.');
  }
  const normalizedIncoterm = normalizeIncoterm(request.incoterm) ?? 'CIF';

  if (isLegacyDduAsDap(request.incoterm, normalizedIncoterm)) {
    warnings.push(LEGACY_DDU_AS_DAP_WARNING);
  }
  
  // =====================================================
  // 0. LOAD DB-BACKED RULES (M1.3)
  // =====================================================
  const [, tariffCategoryRules] = await Promise.all([
    loadDeliveryZonesFromDB(supabase),
    loadTariffCategoryRules(supabase),
  ]);
  
  // =====================================================
  // 1. DETERMINE CONTEXT
  // =====================================================
  
  const transitCountry = detectTransitCountry(request.finalDestination);
  const isTransit = request.isTransit || transitCountry !== null;
  const effectiveOperationType = isTransit ? 'TRANSIT' : 'IMPORT';
  
  console.log(`Quotation context: isTransit=${isTransit}, transitCountry=${transitCountry}, operationType=${effectiveOperationType}`);
  
  // Build containers array from legacy or new format
  // LCL fix: never create phantom containers when none are specified
  const containers: ContainerInfo[] = request.containers?.length 
    ? request.containers 
    : request.containerType && Number(request.containerCount) > 0
      ? [{ type: request.containerType, quantity: Number(request.containerCount) }]
      : [];
  if (!containers.length && request.containerType) {
    // Lot 2.2 bis (T2) : nombre de conteneurs inconnu, jamais supposé égal à 1.
    lines.push(unresolvedTariffLine({
      id: 'container_quantity_missing', bloc: 'operationnel', category: 'Conteneurs',
      description: `Prestations par conteneur ${request.containerType}`, containerType: request.containerType,
    }, 'CONTAINER_QUANTITY_MISSING', 'Nombre de conteneurs non renseigné'));
  }
  
  // Total weight from request
  const totalWeightTonnes = request.cargoWeight || request.weightTonnes || 0;
  
  // Carrier detection
  const carrier = request.carrier || request.shippingLine;
  
  // =====================================================
  // 2. FETCH ALL NECESSARY DATA
  // =====================================================
  
  // THC Tariffs - with correct operation type
  const thcTariffs = await fetchOfficialTariffs(supabase, {
    providers: DPW_PROVIDERS,
    category: 'THC',
    operationType: effectiveOperationType
  });
  
  // PAD Tariffs (Redevances)
  const padTariffs = await fetchOfficialTariffs(supabase, {
    provider: 'PAD',
    operationType: effectiveOperationType
  });
  
  // DPW additional tariffs (Relevage, etc.)
  const dpwAdditionalTariffs = await fetchOfficialTariffs(supabase, {
    providers: DPW_PROVIDERS,
    operationType: effectiveOperationType
  });
  
  // Carrier charges (for transit)
  const carrierCharges = await fetchCarrierCharges(supabase, carrier, effectiveOperationType as any);
  
  // Historical tariffs for transport
  const historicalTariffs = await fetchHistoricalTariffs(supabase, {
    destination: request.finalDestination,
    cargoType: request.cargoType,
    transportMode: request.transportMode
  });
  
  // Border and terminal rates for transit destinations
  let borderRates: any[] = [];
  let terminalRates: any[] = [];
  
  if (transitCountry === 'MALI') {
    borderRates = await fetchBorderClearingRates(supabase, 'MALI', 'KIDIRA_DIBOLI');
    terminalRates = await fetchDestinationTerminalRates(supabase, 'MALI');
  }
  
  // Security surcharge for Mali
  let securitySurcharge: { amount20ft: number; amount40ft: number } | null = null;
  if (transitCountry === 'MALI') {
    securitySurcharge = await fetchSecuritySurcharge(supabase, request.finalDestination);
  }
  
  // =====================================================
  // 3. BLOC OPÉRATIONNEL - THC PER CONTAINER TYPE
  // =====================================================
  
  for (const [containerIndex, container] of containers.entries()) {
    const goods = goodsPlan?.rows.find(r => r.containerIndex === containerIndex);
    const scenarioGoods = scenarioPlan?.rows.find(r => r.unitRef === container.unit_ref);
    const goodsNote = scenarioGoods
      ? `Scénario lot ${scenarioGoods.unitRef} — ${scenarioGoods.basis}. Danger : ${scenarioGoods.dangerous === null ? 'inconnu' : scenarioGoods.dangerous ? 'hypothèse DG' : 'hypothèse non DG'}. ${scenarioGoods.classification.message}`
      : goods ? `Groupe ${goods.ordinal}, e-mail ${goods.sourceEmailId}, ${goods.unNumber ?? 'non dangereux déclaré'}${goods.imoClass ? `, classe ${goods.imoClass} dérivée BAM` : ''}.` : '';
    const is40 = container.type.toUpperCase().includes('40');
    const cargoType = is40 ? 'CONTENEUR_40' : 'CONTENEUR_20';

    // DTHC-1 (exception FROZEN limitée à ce bloc) : le premier-match sur
    // cargo_type CONTENEUR_20/40 servait la ligne Transbordement à 75 000 FCFA.
    // La sélection passe par le même résolveur fail-closed que price-service-lines,
    // qui rend un montant DÉJÀ multiplié par les EVP — pas de getEVPMultiplier ici.
    // Estimate only: price the documented ordinary basis without declaring this
    // group non-DG. A separate unresolved supplement keeps the uncertainty visible.
    const familyConflict = scenarioFamily && scenarioGoods ? scenarioDthcFamilyConflict(scenarioFamily, container.type, scenarioGoods.dangerous) : null;
    const unknownDangerBase = servicesOnly && scenarioGoods?.dangerous === null && !familyConflict &&
      normalizeDpwDthcFamily(request.dthcFamily) !== 'DANGEROUS';
    // Lot 2.2 bis (F11) : l'hypothèse STANDARD ne vaut qu'en l'absence de famille connue.
    const standardFamilyAssumption = !scenarioFamily && servicesOnly && scenarioGoods && scenarioGoods.dangerous !== true &&
      !normalizeDpwDthcFamily(request.dthcFamily) && resolveContainerProfile(container.type)?.equipment === 'DRY';
    const dthc = familyConflict
      ? { status: 'TO_CONFIRM' as const, code: 'SCENARIO_DTHC_FAMILY_CONFLICT', reason: scenarioFamily!.family,
          message: `${scenarioDthcFamilyNote(scenarioFamily!)} Elle ne s'applique plus : ${familyConflict}. Manutention à confirmer.` }
      : scenarioGoods?.dangerous === null && !unknownDangerBase
      ? { status: 'TO_CONFIRM' as const, code: 'SCENARIO_DG_UNKNOWN', reason: 'SCENARIO_DG_UNKNOWN', message: 'Danger du lot inconnu ; aucun tarif ordinaire présumé.' }
      : resolveDpwDthcTariff(thcTariffs, {
      scope: effectiveOperationType === 'IMPORT' ? 'import' : String(effectiveOperationType).toLowerCase(),
      containers: [{ type: container.type, quantity: container.quantity }],
      // A global description containing IMO must not reclassify a non-DG group.
      cargoDescription: goods || scenarioGoods ? undefined : request.cargoDescription,
      // DTHC-3 : famille opérateur prioritaire ; null => inférence inchangée (fail-closed)
      family: scenarioFamily?.family ?? normalizeDpwDthcFamily(request.dthcFamily) ??
        (standardFamilyAssumption ? 'STANDARD' : null),
      isDangerous: scenarioGoods ? scenarioGoods.dangerous === true : goods ? goods.dangerous : request.isIMO === true || request.isHazmat === true,
      asOfDate: new Date().toISOString().split('T')[0],
    });

    if (dthc.status === 'RESOLVED') {
      lines.push({
        id: `thc_${container.type.toLowerCase()}_${lines.length}`,
        bloc: 'operationnel',
        category: 'Terminal (DPW)',
        description: `THC ${effectiveOperationType} ${container.type}${unknownDangerBase ? ' — base hors supplément IMO' : ''}`,
        amount: dthc.amount,
        currency: 'FCFA',
        unit: 'EVP',
        quantity: dthc.evpQuantity,
        containerType: container.type,
        ...(goods || scenarioGoods ? { notes: `${goodsNote}${unknownDangerBase ? ` Base indicative famille ${dthc.family} ; le caractère non dangereux n’est pas confirmé. Supplément IMO éventuel non compris.` : standardFamilyAssumption ? ' Famille STANDARD retenue comme hypothèse d’estimation, non comme classification confirmée.' : ''}${scenarioFamily ? ` ${scenarioDthcFamilyNote(scenarioFamily)}` : ''}` } : {}),
        source: {
          type: unknownDangerBase || standardFamilyAssumption || scenarioFamily?.origin === 'DOSSIER_FACT' ? 'CALCULATED' : 'OFFICIAL',
          reference: dthc.tariff.source_document || 'DP World Dakar 2025',
          confidence: 1.0,
          validUntil: dthc.tariff.expiry_date ?? undefined
        },
        isEditable: false
      });
      if (unknownDangerBase) {
        lines.push({
          id: `thc_imo_pending_${scenarioGoods!.unitRef}`,
          bloc: 'operationnel', category: 'Terminal (DPW)',
          description: `Supplément IMO éventuel — ${scenarioGoods!.unitRef}`,
          amount: null, currency: 'FCFA', containerType: container.type,
          source: { type: 'TO_CONFIRM', reference: 'SCENARIO_DG_UNKNOWN', confidence: 0 },
          notes: `${goodsNote} La base est chiffrée séparément ; supplément non inclus, ni supposé nul.`,
          isEditable: false,
        });
      }
    } else {
      // No normative THC found — flag for human confirmation
      lines.push({
        id: `thc_${container.type.toLowerCase()}_${lines.length}`,
        bloc: 'operationnel',
        category: 'Terminal (DPW)',
        description: `THC ${effectiveOperationType} ${container.type}`,
        amount: null,
        currency: 'FCFA',
        containerType: container.type,
        source: {
          type: 'TO_CONFIRM',
          reference: `${dthc.code}/${dthc.reason}`,
          confidence: 0
        },
        notes: `${goodsNote}${goodsNote ? ' ' : ''}${dthc.message} Confirmation humaine requise auprès de DPW.`,
        isEditable: true
      });
      warnings.push(`THC ${container.type} non résolu (${dthc.reason}) — à confirmer avec DPW`);
    }

    // Relevage for transit
    if (isTransit) {
      const { tariff: relevageTariff, reason: relevageReason } = currentTariff(dpwAdditionalTariffs.filter(t =>
        t.category === 'RELEVAGE' && t.cargo_type === cargoType
      ));
      if (relevageReason) {
        lines.push(unresolvedTariffLine({ id: `relevage_${container.type.toLowerCase()}_${lines.length}`, bloc: 'operationnel',
          category: 'Terminal (DPW)', description: `Relevage ${container.type}`, containerType: container.type }, 'TARIFF_NOT_APPLICABLE', relevageReason));
      }
      if (relevageTariff) {
        lines.push({
          id: `relevage_${container.type.toLowerCase()}_${lines.length}`,
          bloc: 'operationnel',
          category: 'Terminal (DPW)',
          description: `Relevage ${container.type}`,
          amount: relevageTariff.amount * container.quantity,
          currency: 'FCFA',
          containerType: container.type,
          source: {
            type: 'OFFICIAL',
            reference: relevageTariff.source_document || 'DPW Transit Tariff',
            confidence: 0.95
          },
          isEditable: false
        });
      }
    }
    
    // PAD Redevance Variable
    const { tariff: redevanceTariff, reason: redevanceReason } = currentTariff(padTariffs.filter(t =>
      t.category === 'REDEVANCE_VARIABLE' && t.cargo_type === cargoType
    ));
    if (redevanceReason) {
      lines.push(unresolvedTariffLine({ id: `redevance_${container.type.toLowerCase()}_${lines.length}`, bloc: 'operationnel',
        category: 'Port (PAD)', description: `Redevance Variable ${container.type}`, containerType: container.type }, 'TARIFF_NOT_APPLICABLE', redevanceReason));
    }
    if (redevanceTariff) {
      lines.push({
        id: `redevance_${container.type.toLowerCase()}_${lines.length}`,
        bloc: 'operationnel',
        category: 'Port (PAD)',
        description: `Redevance Variable ${container.type}`,
        amount: redevanceTariff.amount * container.quantity,
        currency: 'FCFA',
        containerType: container.type,
        source: {
          type: 'OFFICIAL',
          reference: redevanceTariff.source_document || 'PAD Tariff',
          confidence: 0.95
        },
        isEditable: false
      });
    }
    
    // Port Tax
    const portTaxRows = padTariffs.filter(t =>
      t.category === 'PORT_TAX' && t.cargo_type === cargoType
    );
    if (portTaxRows.length > 0 && effectiveOperationType === 'IMPORT') {
      warnings.push(BLOCKED_PORT_TAX_IMPORT_WARNING);
      continue;
    }
    const { tariff: portTaxTariff, reason: portTaxReason } = currentTariff(portTaxRows);
    if (portTaxReason) {
      lines.push(unresolvedTariffLine({ id: `port_tax_${container.type.toLowerCase()}_${lines.length}`, bloc: 'operationnel',
        category: 'Port (PAD)', description: `Port Tax ${container.type}`, containerType: container.type }, 'TARIFF_NOT_APPLICABLE', portTaxReason));
    }
    if (portTaxTariff) {
      lines.push({
        id: `port_tax_${container.type.toLowerCase()}_${lines.length}`,
        bloc: 'operationnel',
        category: 'Port (PAD)',
        description: `Port Tax ${container.type}`,
        amount: portTaxTariff.amount * container.quantity,
        currency: 'FCFA',
        containerType: container.type,
        source: {
          type: 'OFFICIAL',
          reference: portTaxTariff.source_document || 'PAD Tariff',
          confidence: 0.95
        },
        isEditable: false
      });
    }
  }
  
  // =====================================================
  // 4. CARRIER CHARGES (Transit + Import when carrier known)
  // =====================================================
  
  if (carrierCharges.length > 0) {
    // Lot 2.2 bis (T8) : par frais, seule la version en vigueur compte, une seule fois.
    for (const { charge, reason } of selectCurrentCarrierCharges(carrierCharges, new Date().toISOString().slice(0, 10))) {
      if (reason && !isAmbiguousCarrierPortCharge(charge)) {
        lines.push(unresolvedTariffLine({ id: `carrier_${String(charge.charge_code || 'unknown').toLowerCase()}_to_confirm_${lines.length}`,
          bloc: 'operationnel', category: 'Compagnie Maritime', description: charge.charge_name || charge.charge_code || 'Carrier charge to confirm',
          currency: charge.currency ?? 'XOF' }, 'TARIFF_NOT_APPLICABLE', reason));
        continue;
      }
      if (isAmbiguousCarrierPortCharge(charge)) {
        // STRUCTURAL_PATCH_ALLOWED: block ambiguous carrier port labels from auto-counting beside PAD_DROIT_PASSAGE.
        const blockMessage = [
          'Carrier charge blocked from auto-count to prevent PAD_DROIT_PASSAGE double counting',
          `carrier=${charge.carrier || carrier || 'UNKNOWN'}`,
          `charge_code=${charge.charge_code || 'UNKNOWN'}`,
          `charge_name=${charge.charge_name || 'UNKNOWN'}`,
          `operation_type=${charge.operation_type || effectiveOperationType}`,
        ].join(' | ');

        lines.push({
          id: `carrier_${String(charge.charge_code || 'unknown').toLowerCase()}_blocked_${lines.length}`,
          bloc: 'operationnel',
          category: 'Compagnie Maritime',
          description: charge.charge_name || charge.charge_code || 'Carrier charge to confirm',
          amount: null,
          currency: charge.currency ?? 'XOF',
          source: {
            type: 'TO_CONFIRM',
            reference: blockMessage,
            confidence: 0
          },
          notes: blockMessage,
          isEditable: true
        });
        warnings.push(blockMessage);
        continue;
      }

      // CARRIER_FEES_RUNTIME_SAFETY (Patch A): only auto-count carrier charges whose
      // method, currency and applicability are safe. Unsafe charges become an editable
      // TO_CONFIRM line with amount=null, which is naturally excluded from totals.
      const totalCnt = containers.reduce((s, c) => s + c.quantity, 0);
      const cnt20 = containers.filter(c => !c.type.includes('40')).reduce((s, c) => s + c.quantity, 0);
      const cnt40 = containers.filter(c => c.type.includes('40')).reduce((s, c) => s + c.quantity, 0);
      const totalEVP = containers.reduce((s, c) => s + (getEVPMultiplier(c.type) * c.quantity), 0);

      const safety = evaluateCarrierChargeSafety(charge, {
        totalCnt,
        cnt20,
        cnt40,
        totalEVP,
        // A mixed shipment cannot establish a dossier-wide DG surcharge basis.
        isIMO: scenarioPlan ? scenarioPlan.rows.every(r => r.dangerous === true) : goodsPlan ? goodsPlan.rows.every(r => r.dangerous) : request.isIMO === true,
        isHazmat: scenarioPlan ? scenarioPlan.rows.every(r => r.dangerous === true) : goodsPlan ? goodsPlan.rows.every(r => r.dangerous) : request.isHazmat === true,
      });

      if (safety.status === 'TO_CONFIRM') {
        const label = charge.charge_name || charge.charge_code || 'Carrier charge to confirm';
        // Lot 2.2 bis (F13) : devise étrangère — quantité selon la méthode du tarif, total dans la devise d'origine.
        const sizeCode = String(charge.charge_code ?? '');
        const foreign = safety.foreignCurrency ? priceCarrierCharge(charge, !/^PER_CNT$|^PER_CONTAINER$/i.test(String(charge.calculation_method ?? '').trim()) ? containers
          : containers.filter(c => sizeCode.includes('20') ? !c.type.includes('40') : sizeCode.includes('40') ? c.type.includes('40') : true),
          { firmEvidence: new Set(['official', 'validated_internal']) }) : null;
        lines.push({
          id: `carrier_${String(charge.charge_code || 'unknown').toLowerCase()}_to_confirm_${lines.length}`,
          bloc: 'operationnel',
          category: 'Compagnie Maritime',
          description: foreign ? `${label} — À confirmer : ${foreign.reason}` : label,
          amount: foreign?.amount ?? null,
          currency: foreign?.currency ?? charge.currency ?? 'XOF',
          ...(foreign ? { quantity: foreign.quantity, unitPrice: foreign.unitPrice, ...(foreign.unit ? { unit: foreign.unit } : {}) } : {}),
          source: {
            type: 'TO_CONFIRM',
            reference: safety.note,
            confidence: 0,
            ...(foreign ? { note: foreign.reason ?? undefined, technical_reason: foreign.technicalReason ?? undefined, reserve_code: foreign.reserveCode ?? undefined } : {})
          },
          notes: safety.note,
          isEditable: true
        });
        warnings.push(safety.note);
        continue;
      }

      const amount = safety.amount;

      if (amount > 0) {
        lines.push({
          id: `carrier_${charge.charge_code.toLowerCase()}_${lines.length}`,
          bloc: 'operationnel',
          category: 'Compagnie Maritime',
          description: charge.charge_name,
          amount: amount,
          currency: charge.currency ?? 'XOF',
          source: {
            type: 'OFFICIAL',
            reference: `${charge.carrier} - ${charge.notes || 'Carrier Billing Template'}`,
            confidence: 0.9
          },
          isEditable: false
        });
      }
    }
  }
  
  // =====================================================
  // 5. TRANSPORT LOCAL (with Mali intelligent calculation)
  // =====================================================
  
  if (request.includeLocalTransport !== false) {
    // ===== MALI INTELLIGENT TRANSPORT =====
    if (transitCountry === 'MALI') {
      for (const container of containers) {
        // Try intelligent Mali calculation first
        const maliTransport = await calculateMaliTransport(
          supabase,
          request.finalDestination,
          container.type,
          container.quantity
        );
        
        if (maliTransport) {
          // Main transport line
          lines.push({
            id: `transport_mali_${container.type.toLowerCase()}_${lines.length}`,
            bloc: 'operationnel',
            category: 'Transport Mali',
            description: `Transport ${container.type} Dakar → ${request.finalDestination} (${maliTransport.distanceKm}km)`,
            amount: maliTransport.baseAmount,
            currency: 'FCFA',
            containerType: container.type,
            source: {
              type: 'CALCULATED',
              reference: `Formule: ${maliTransport.distanceKm}km × tarif/km + fixe`,
              confidence: 0.9
            },
            notes: `Transit ~${maliTransport.transitDays}j | A/R inclus`,
            isEditable: true
          });
          
          // Fuel surcharge if applicable
          if (maliTransport.fuelSurcharge === null) {
            lines.push(unresolvedTariffLine({
              id: `fuel_surcharge_mali_${container.type.toLowerCase()}_${lines.length}`, bloc: 'operationnel', category: 'Transport Mali',
              description: `Surcharge Carburant Mali ${container.type}`, containerType: container.type,
            }, 'FUEL_PRICE_UNKNOWN', 'Prix du carburant actuel ou de référence non renseigné'));
          } else if (maliTransport.fuelSurcharge > 0) {
            lines.push({
              id: `fuel_surcharge_mali_${container.type.toLowerCase()}_${lines.length}`,
              bloc: 'operationnel',
              category: 'Transport Mali',
              description: `Surcharge Carburant Mali ${container.type}`,
              amount: maliTransport.fuelSurcharge,
              currency: 'FCFA',
              containerType: container.type,
              source: {
                type: 'CALCULATED',
                reference: maliTransport.breakdown.find(b => b.description.includes('carburant'))?.calculation || 'Prix carburant actuel',
                confidence: 0.85
              },
              notes: 'Ajustement prix carburant Mali',
              isEditable: true
            });
          }
          
          // Security surcharge based on zone level
          if (maliTransport.securitySurcharge > 0) {
            lines.push({
              id: `security_surcharge_mali_${container.type.toLowerCase()}_${lines.length}`,
              bloc: 'operationnel',
              category: 'Transport Mali',
              description: `Surcharge Sécurité Mali ${container.type} (${maliTransport.securityLevel})`,
              amount: maliTransport.securitySurcharge,
              currency: 'FCFA',
              containerType: container.type,
              source: {
                type: 'CALCULATED',
                reference: `Zone ${maliTransport.zone.zone_name} - Niveau ${maliTransport.securityLevel}`,
                confidence: 0.85
              },
              notes: maliTransport.alerts.length > 0 
                ? `⚠️ ${maliTransport.alerts[0].title}` 
                : 'Situation sécuritaire à surveiller',
              isEditable: true
            });
          }
          
          // Add warning if critical security
          if (maliTransport.securityLevel === 'CRITICAL') {
            warnings.push(`⚠️ ATTENTION: ${request.finalDestination} est en zone CRITIQUE - Transport déconseillé ou très risqué`);
          } else if (maliTransport.securityLevel === 'HIGH') {
            warnings.push(`⚠️ Vigilance: ${request.finalDestination} en zone HIGH - Prévoir mesures de sécurité`);
          }
          
          // Add active alerts to warnings
          for (const alert of maliTransport.alerts) {
            if (alert.level === 'CRITICAL') {
              warnings.push(`🚨 ${alert.title}`);
            }
          }
          
        } else {
          // Exception FROZEN (GO utilisateur du 24/12/2026) limitée à ce bloc : comme hors
          // Mali (P0-D-3), l'historique informe mais ne produit plus aucun montant.
          const historicalDate = await findHistoricalMaliTransportDate(
            supabase,
            request.finalDestination,
            container.type
          );
          const historicalHint = historicalDate
            ? ` Information non chiffrante : un historique existe pour cette ville (${new Date(historicalDate).toLocaleDateString('fr-FR')}) — non retenu comme tarif.`
            : '';
          // No normative data — flag for human confirmation (no invented amount)
          lines.push({
            id: `transport_mali_est_${container.type.toLowerCase()}_${lines.length}`,
            bloc: 'operationnel',
            category: 'Transport Mali',
            description: `Transport ${container.type} → ${request.finalDestination}`,
            amount: null,
            currency: 'FCFA',
            containerType: container.type,
            source: {
              type: 'TO_CONFIRM',
              reference: 'Aucune donnée normative — zone non référencée',
              confidence: 0
            },
            notes: `Aucune donnée normative — confirmation humaine requise. Contacter transporteur.${historicalHint}`,
            isEditable: true
          });
          warnings.push(`Transport Mali: aucune donnée normative pour ${request.finalDestination} — à confirmer`);
        }
      }
      
    } else {
      // ===== NON-MALI TRANSPORT =====
      // ─── STRUCTURAL_PATCH_ALLOWED (lot P0-D-3) ───────────────────────────
      // Portée : ce seul bloc de résolution du transport local. Le reste du
      // moteur reste FROZEN. L'ancien enchaînement « historique d'abord, sinon
      // ilike('%terme%').limit(1) » pouvait servir arbitrairement le tarif
      // d'une autre destination. Il est remplacé par la résolution pure, exacte
      // et fail-closed partagée avec price-service-lines :
      //   * le barème validé exact passe AVANT toute donnée historique ;
      //   * une destination inconnue / non couverte / ambiguë donne
      //     TO_CONFIRM avec un montant null — l'historique n'y produit plus
      //     aucun montant ferme, il ne subsiste qu'en information non chiffrante.
      // ZONE_MAPPING / CONTAINER_TYPE_MAPPING / normalize() (mapping par
      // sous-chaîne, non déterministe) ne sont plus consommés par ce chemin.
      const localTransportAsOf = new Date().toISOString().split('T')[0];
      const { data: officialLocalRates } = await supabase
        .from('local_transport_rates')
        .select('*')
        .eq('is_active', true)
        .in('evidence_level', [...LOCAL_TRANSPORT_EVIDENCE_WHITELIST]);

      // Scenario-only opt-in. Complete, UNFILTERED catalog proves absence;
      // inactive/expired rows must not be bypassed by the fallback.
      const transportBasis = request.scenarioLocalTransport;
      const kmEligible = servicesOnly && scenarioPlan && transportBasis && request.isTransit !== true &&
        request.isReefer !== true && transportBasis.movement_direction === 'IMPORT' &&
        ['SN', 'SENEGAL', 'SÉNÉGAL'].includes(String(transportBasis.destination_country).trim().toUpperCase()) &&
        ['DAKAR', 'DAKAR PORT', 'PORT DE DAKAR', 'DKR', 'SNDKR'].includes(String(transportBasis.discharge_port).trim().toUpperCase());
      const kmCatalog = kmEligible ? await supabase.from('local_transport_rates')
        .select('*', { count: 'exact' }).limit(2001) : null;
      const kmCatalogComplete = !!kmCatalog && !kmCatalog.error && kmCatalog.count !== null &&
        kmCatalog.count <= 2000 && kmCatalog.count === kmCatalog.data?.length;

      // TRUCKING-22T : poids marchandise par boîte — fait explicite, sinon poids
      // total ÷ nombre de boîtes si un seul type canonique — jamais inventé.
      // Le résolveur ajoute la tare de référence et sert le tarif 40' au-delà
      // de 22 t ; poids inconnu ⇒ tarif 20' avec mention.
      const cargoWeightPerContainerKg = request.lotWeightStrict === true
        ? deriveCargoWeightPerContainerKg({ explicitPerContainerKg: request.weightPerContainerKg })
        : deriveCargoWeightPerContainerKg({
          explicitPerContainerKg: request.weightPerContainerKg,
          totalCargoWeightKg: typeof request.cargoWeight === 'number' ? request.cargoWeight * 1000 : null,
          containers: containers.map((c) => ({ type: c.type, quantity: c.quantity })),
        });

      for (const container of containers) {
        const localTransport = resolveOfficialLocalTransportRate(officialLocalRates ?? [], {
          destination: request.finalDestination,
          containerType: container.type,
          clientCode: request.clientCode ?? null,
          asOfDate: localTransportAsOf,
          cargoWeightPerContainerKg: scenarioPlan ? scenarioPlan.rows.find(r => r.unitRef === container.unit_ref)?.weightPerContainerKg ?? null : cargoWeightPerContainerKg,
          unknownWeightToConfirm: request.lotWeightStrict === true,
        });

        if (localTransport.status === 'RESOLVED') {
          const weightRuleSuffix = localTransport.weight.rule === 'OVER_THRESHOLD_40_RATE'
            ? " — tarif 40' (> 22 t)"
            : '';
          lines.push(withLocalTransportDebours({
            id: `transport_${container.type.toLowerCase()}_${lines.length}`,
            bloc: 'operationnel' as const,
            category: 'Transport',
            description: `Transport ${container.type} → ${localTransport.canonicalDestination}${weightRuleSuffix}`,
            ...(localTransport.weight.note ? { notes: localTransport.weight.note } : {}),
            amount: localTransport.amount * container.quantity,
            currency: localTransport.rate.rate_currency ?? localTransport.currency,
            containerType: container.type,
            source: {
              type: 'OFFICIAL' as const,
              reference: localTransport.rate.source_document || 'Grille transport local validée',
              confidence: localTransport.rate.evidence_level === 'official' ? 0.95 : 0.85,
            },
            isEditable: true
          }));
          continue;
        }

        const kmEstimate = kmEligible ? estimateUnlistedContainerTransport(kmCatalog?.data ?? [], {
          basis: transportBasis.basis, destination: request.finalDestination,
          unit: request.scenarioCargoContext!.cargo_units.find(u => u.unit_ref === container.unit_ref) ?? {},
          clientCode: request.clientCode, asOfDate: localTransportAsOf, catalogComplete: kmCatalogComplete,
        }) : null;
        if (kmEstimate?.line) {
          lines.push(kmEstimate.line);
          warnings.push(kmEstimate.line.notes);
          continue;
        }

        // Pas de tarif exact ni estimation admissible : historique non chiffrant.
        const transportMatch = await matchHistoricalTariff(supabase, historicalTariffs, {
          destination: request.finalDestination,
          cargoType: request.cargoType,
          transportMode: 'routier',
          serviceName: 'transport'
        });
        const historicalHint = transportMatch
          ? ` Information non chiffrante : un historique existe (${transportMatch.tariff.data?.destination || request.finalDestination}, score ${Math.round(transportMatch.score)}) — non retenu comme tarif.`
          : '';

        lines.push({
          id: `transport_${container.type.toLowerCase()}_${lines.length}`,
          bloc: 'operationnel',
          category: 'Transport',
          description: `Transport ${container.type} → ${request.finalDestination}`,
          amount: null,
          currency: 'FCFA',
          containerType: container.type,
          source: {
            type: 'TO_CONFIRM',
            reference: `${localTransport.code} — ${localTransport.reason}`,
            confidence: 0
          },
          notes: localTransport.reason === 'WEIGHT_PER_CONTAINER_UNKNOWN' ? localTransport.message : `${localTransport.message} ${kmEstimate?.reason ?? (transportBasis ? 'Estimation kilométrique hors périmètre : import Sénégal via Dakar et scénario DAP requis.' : 'Aucune hypothèse de distance et de qualification transport liée : préparer le transport hors barème, vérifier les lots puis lier cette hypothèse au scénario.')} ${historicalHint}`,
          isEditable: true
        });
        warnings.push(`Transport ${container.type} → ${request.finalDestination}: ${localTransport.message} (${localTransport.reason})`);
      }
      // ─── fin STRUCTURAL_PATCH_ALLOWED ────────────────────────────────────
    }
  }
  
  // =====================================================
  // 6. BORDER CLEARING (Mali)
  // =====================================================
  
  if (transitCountry === 'MALI' && borderRates.length > 0) {
    for (const code of new Set(borderRates.map((r) => r.charge_code))) {
      const versions = borderRates.filter((r) => r.charge_code === code);
      const { tariff, reason } = currentTariff(versions, (r) => [r.amount_20ft, r.amount_40ft].map((v) => v == null ? null : Number(v)));
      const rate = tariff ?? versions[0];
      let amount = 0;
      let unresolved = reason;
      
      for (const container of tariff ? containers : []) {
        const is40 = container.type.toUpperCase().includes('40');
        // Lot 2.2 bis (T4) : le prix 20' n'est jamais servi à la place d'un prix 40' inconnu.
        const rateAmount = is40 ? rate.amount_40ft : rate.amount_20ft;
        if (rateAmount == null) unresolved = `Tarif ${is40 ? "40'" : "20'"} non renseigné`;
        else amount += Number(rateAmount) * container.quantity;
      }
      
      if (unresolved) {
        lines.push(unresolvedTariffLine({ id: `border_${rate.charge_code.toLowerCase()}_${lines.length}`, bloc: 'border',
          category: 'Frontière Mali', description: rate.charge_name, currency: rate.currency ?? 'XOF' }, 'TARIFF_NOT_APPLICABLE', unresolved));
      } else if (amount > 0) {
        lines.push({
          id: `border_${rate.charge_code.toLowerCase()}_${lines.length}`,
          bloc: 'border',
          category: 'Frontière Mali',
          description: rate.charge_name,
          amount: amount,
          currency: rate.currency ?? 'XOF',
          source: {
            type: 'OFFICIAL',
            reference: rate.source_document || 'Border Clearing Rates',
            confidence: 0.9
          },
          notes: rate.notes,
          isEditable: true
        });
      }
    }
  }
  
  // =====================================================
  // 7. DESTINATION TERMINAL (Mali - Kati/CMC/EMASE)
  // =====================================================
  
  if (transitCountry === 'MALI' && terminalRates.length > 0) {
    const terminalKey = (r: any) => `${r.terminal_name}|${r.charge_code}`;
    for (const key of new Set(terminalRates.map(terminalKey))) {
      const versions = terminalRates.filter((r) => terminalKey(r) === key);
      const { tariff, reason } = currentTariff(versions, (r) =>
        [r.calculation_method, r.rate_per_tonne, r.rate_per_truck, r.rate_fixed, r.rate_per_cnt].map((v) => v == null ? null : String(v)));
      const rate = tariff ?? versions[0];
      let amount = 0;
      let unresolved = reason;
      const totalCnt = containers.reduce((s, c) => s + c.quantity, 0);
      const apply = (unitRate: unknown, quantity: number) => {
        if (unitRate == null) unresolved ??= 'Tarif sans montant renseigné';
        else amount = Number(unitRate) * quantity;
      };
      
      switch (rate.calculation_method) {
        case 'PER_TONNE': apply(rate.rate_per_tonne, totalWeightTonnes); break;
        case 'PER_TRUCK': apply(rate.rate_per_truck, totalCnt); break;
        case 'FIXED': apply(rate.rate_fixed, 1); break;
        case 'PER_CNT': apply(rate.rate_per_cnt, totalCnt); break;
        default: unresolved ??= 'Méthode de calcul inconnue';
      }
      
      if (unresolved) {
        lines.push(unresolvedTariffLine({ id: `terminal_${rate.charge_code.toLowerCase()}_${lines.length}`, bloc: 'terminal',
          category: 'Terminal Mali', description: rate.charge_name, currency: rate.currency ?? 'XOF' }, 'TARIFF_NOT_APPLICABLE', unresolved));
      } else if (amount > 0) {
        lines.push({
          id: `terminal_${rate.charge_code.toLowerCase()}_${lines.length}`,
          bloc: 'terminal',
          category: 'Terminal Mali',
          description: rate.charge_name,
          amount: Math.round(amount),
          currency: rate.currency ?? 'XOF',
          source: {
            type: 'OFFICIAL',
            reference: rate.source_document || 'Destination Terminal Rates',
            confidence: 0.85
          },
          notes: rate.notes,
          isEditable: true
        });
      } else if (rate.calculation_method === 'PER_TONNE' && rate.rate_per_tonne && !(totalWeightTonnes > 0)) {
        // Sans poids (propre au lot en multi-lot), la prestation à la tonne reste visible, sans montant.
        lines.push({
          id: `terminal_${rate.charge_code.toLowerCase()}_${lines.length}`,
          bloc: 'terminal',
          category: 'Terminal Mali',
          description: rate.charge_name,
          amount: null,
          currency: rate.currency ?? 'XOF',
          source: { type: 'TO_CONFIRM', reference: request.lotWeightStrict === true ? 'POIDS_DU_LOT_INCONNU' : 'POIDS_INCONNU', confidence: 0 },
          notes: request.lotWeightStrict === true
            ? 'Tarif à la tonne : poids propre du lot inconnu — montant à confirmer (aucun poids du dossier repris).'
            : 'Tarif à la tonne : poids inconnu — montant à confirmer.',
          isEditable: true
        });
      }
    }
  }
  
  // =====================================================
  // 8. BLOC HONORAIRES — retiré (HONORAIRES-1, GO CTO 2026-09-09)
  // =====================================================
  // Les honoraires internes (frais d'agence, honoraires de dédouanement) ont
  // une source unique paramétrable par l'administrateur : `pricing_rate_cards`
  // (source `internal`), servie par price-service-lines sur les clés AGENCY et
  // CUSTOMS_DAKAR du package, puis classée honoraires (TVA SODATRA) par
  // run-pricing. Le moteur n'émet plus aucune ligne `bloc: 'honoraires'` ;
  // `sodatra_fee_rules` et le repli codé en dur ne sont plus lus.
  
  // =====================================================
  // 8d. TRANSPORT EXCEPTIONNEL (M1.3.4: from operational_costs_senegal)
  // =====================================================
  
  {
    const exceptional = request.dimensions ? checkExceptionalTransport(request.dimensions) : { isExceptional: false, reasons: [] };
    if (exceptional.isExceptional) {
      const exceptionalLines = await fetchExceptionalTransportCosts(supabase, exceptional.reasons);
      lines.push(...exceptionalLines);
      for (const reason of exceptional.reasons) {
        warnings.push(`⚠️ Transport exceptionnel: ${reason}`);
      }
    }
  }
  
  // =====================================================
  // 8b. FRANCHISE MAGASINAGE (warehouse_franchise + holidays_pad)
  // =====================================================
  
  if (request.transportMode === 'aerien') {
    lines.push({
      id: 'warehouse_franchise', bloc: 'operationnel', category: 'Magasinage',
      description: 'Magasinage aéroportuaire - à confirmer', amount: null, currency: 'FCFA',
      source: { type: 'TO_CONFIRM', reference: 'AIR_STORAGE_BASIS_REQUIRED', confidence: 0 },
      notes: 'Bases du magasinage aéroportuaire à confirmer ; aucune gratuité présumée.', isEditable: true,
    });
  } else {
    // Determine cargo_type for franchise lookup based on actual DB values (FCL, BREAKBULK, VEHICLE_*, etc.)
    const cargoTypeUpper = (request.cargoType || '').toUpperCase();
    let franchiseCargoType = 'FCL'; // default for containers
    if (cargoTypeUpper.includes('VEHIC') || cargoTypeUpper.includes('RORO')) {
      franchiseCargoType = 'VEHICLE';
    } else if (cargoTypeUpper.includes('BREAK') || cargoTypeUpper.includes('CONVENT')) {
      franchiseCargoType = 'BREAKBULK';
    } else if (cargoTypeUpper.includes('VRAC') || cargoTypeUpper.includes('EMPTY')) {
      franchiseCargoType = 'EMPTY';
    }
    
    const containerTypeForFranchise = containers.length > 0 ? containers[0].type : null;
    
    let franchiseQuery = supabase
      .from('warehouse_franchise')
      .select('*')
      .eq('is_active', true)
      .ilike('cargo_type', `%${franchiseCargoType}%`);
    
    if (containerTypeForFranchise) {
      const is40 = containerTypeForFranchise.toUpperCase().includes('40');
      franchiseQuery = franchiseQuery.or(`container_type.is.null,container_type.ilike.%${is40 ? '40' : '20'}%`);
    }
    
    // Lot 2.2 bis (T8) : franchise en vigueur et sans ambiguïté, plus la première ligne venue.
    const { data: franchiseRows } = await franchiseQuery;
    const franchiseDay = new Date().toISOString().slice(0, 10);
    const inForceFranchises = (franchiseRows || []).filter((f: any) => isTariffInForce(f, franchiseDay));
    const franchiseType = String(containerTypeForFranchise ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const sameType = inForceFranchises.filter((f: any) => String(f.container_type ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '') === franchiseType);
    const specialEquipment = request.isReefer === true || resolveContainerProfile(containerTypeForFranchise)?.equipment === 'REEFER';
    const sameCargo = inForceFranchises.filter((f: any) => f.cargo_type === franchiseCargoType);
    const franchiseCandidates = franchiseType && sameType.length > 0 ? sameType
      : !specialEquipment && sameCargo.length > 0 ? sameCargo : inForceFranchises;
    const franchiseTerms = new Set(franchiseCandidates.map((f: any) => `${f.free_days}|${f.rate_per_day}|${f.rate_unit}`));
    const franchiseData = franchiseTerms.size === 1 ? franchiseCandidates : [];
    const franchiseIssue = franchiseTerms.size > 1 ? 'Plusieurs franchises différentes en vigueur'
      : franchiseRows?.length ? 'Franchise enregistrée hors période de validité' : null;
    
    // Fetch holidays in the next 30 days
    const today = new Date();
    const in30Days = new Date(today);
    in30Days.setDate(in30Days.getDate() + 30);
    
    const { data: holidays } = await supabase
      .from('holidays_pad')
      .select('holiday_date, name_fr')
      .or(`holiday_date.gte.${today.toISOString().split('T')[0]},is_recurring.eq.true`)
      .lte('holiday_date', in30Days.toISOString().split('T')[0]);
    
    const holidayCount = holidays?.length || 0;
    const holidayNote = holidayCount > 0 
      ? ` | ${holidayCount} jour(s) férié(s) PAD dans les 30j — franchise effective peut être réduite`
      : '';
    
    if (scenarioPlan) {
      const stay = request.scenarioStay;
      const asOf = new Date().toISOString().slice(0, 10);
      const eligible = servicesOnly && !isTransit && stay?.movement_direction === 'IMPORT' && stay.destination_country === 'SN' &&
        ['dakar', 'dakar port', 'port de dakar', 'sndkr', 'sn dkr'].includes(normalize(stay.discharge_port || '')) &&
        (stay.terminal_mode == null || stay.terminal_mode === 'LOLO');
      const { data: storageRows, error: storageError } = eligible
        ? await supabase.from('warehouse_franchise').select('*').eq('is_active', true)
        : { data: null, error: null };
      for (const unit of request.scenarioCargoContext!.cargo_units) {
        const matched = resolveStayGroup(stay?.basis, unit, asOf);
        let result = eligible && matched.group && !storageError && Array.isArray(storageRows)
          ? assessDpwStorageFranchise(storageRows, matched.group, unit, asOf)
          : { amount: null, reason: matched.reason || 'Franchise import Dakar : périmètre ou catalogue à vérifier.' };
        // Explicit scenario-only code. Reuse the existing dry/DPW/franchise guards,
        // never substitute unproven warehouse_franchise daily prices or a global weight.
        if (eligible && matched.group?.storage_p1_code && matched.group.storage_days !== null &&
          matched.group.storage_days > 10 && !storageError && Array.isArray(storageRows) &&
          assessDpwStorageFranchise(storageRows, { ...matched.group, storage_days: 10 }, unit, asOf).amount === 0) {
          const kg = typeof unit.gross_weight_kg === 'number' && ['per_unit', 'total'].includes(String(unit.weight_basis))
            ? unit.gross_weight_kg * (unit.weight_basis === 'per_unit' ? matched.group.quantity : 1) : NaN;
          result = estimateStorageByTonne(matched.group.storage_p1_code, matched.group.provider, kg, matched.group.storage_days, 10);
        }
        const franchiseVerified = !!(eligible && matched.group && !storageError && Array.isArray(storageRows) &&
          assessDpwStorageFranchise(storageRows, { ...matched.group, storage_days: 10 }, unit, asOf).amount === 0);
        const exampleKg = typeof unit.gross_weight_kg === 'number' && ['per_unit', 'total'].includes(String(unit.weight_basis))
          ? unit.gross_weight_kg * (unit.weight_basis === 'per_unit' ? (typeof unit.quantity === 'number' ? unit.quantity : NaN) : 1) : NaN;
        const stayInfo = storageStayInformation(matched.group, exampleKg, franchiseVerified,
          !stay?.basis ? 'Aucune hypothèse de séjour liée à ce scénario : terminal, désignation et durées à renseigner.' : result.reason);
        lines.push({ id: `warehouse_franchise_${unit.unit_ref}`, bloc: 'operationnel', category: 'Magasinage',
          description: `Magasinage — lot ${unit.unit_ref}${result.amount === 0 ? ' — sortie supposée dans la franchise' : result.amount !== null ? ' — estimation sous hypothèses' : ' — à confirmer'}`,
          amount: result.amount, currency: 'FCFA',
          source: { type: result.amount !== null ? 'CALCULATED' : 'TO_CONFIRM',
            reference: result.amount === 0 ? 'SCENARIO_DPW_STORAGE_FRANCHISE_V1' : result.amount !== null ? STORAGE_POLICY : 'SCENARIO_GROUP_STORAGE_CONFIRMATION', confidence: 0.5,
            firm_eligible: false },
          stay_information: stayInfo,
          notes: stayInformationText(stayInfo), isEditable: true });
      }
    } else if (franchiseData.length > 0) {
      const franchise = franchiseData[0];
      lines.push({
        id: 'warehouse_franchise',
        bloc: 'operationnel',
        category: 'Magasinage',
        description: `${goodsPlan ? 'Hors groupes IMO — ' : ''}Franchise magasinage: ${franchise.free_days} jours (tarif: ${franchise.rate_per_day} ${franchise.rate_unit} après franchise)`,
        amount: 0,
        currency: 'FCFA',
        source: {
          type: 'OFFICIAL',
          reference: franchise.source_document || `${franchise.provider} — Franchise ${franchiseCargoType}`,
          confidence: 1.0
        },
        notes: `Franchise ${franchise.free_days}j ${franchise.cargo_type} — zone ${franchise.storage_zone || 'ordinaire'}${holidayNote}`,
        isEditable: false
      });
    } else {
      lines.push({
        id: 'warehouse_franchise',
        bloc: 'operationnel',
        category: 'Magasinage',
        description: 'Franchise magasinage',
        amount: null,
        currency: 'FCFA',
        source: {
          type: 'TO_CONFIRM',
          reference: franchiseIssue ?? 'Aucune donnée de franchise en base',
          confidence: 0
        },
        notes: `${franchiseIssue ?? 'Aucune règle de franchise trouvée'} pour ${franchiseCargoType} — confirmation requise${holidayNote}`,
        isEditable: true
      });
    }
  }
  
  // =====================================================
  // 8c. SURESTARIES (demurrage_rates)
  // =====================================================
  
  const demurrageGroups = servicesOnly
    ? containers.filter(c => c.coc_soc === 'COC').map(c => [c])
    : (request.cargoType?.toLowerCase().includes('conteneur') || containers.length > 0) ? [containers] : [];
  if (servicesOnly && containers.some(c => c.coc_soc === 'SOC')) {
    warnings.push('Scénario SOC : surestaries armateur exclues pour ces lots seulement ; magasinage et autres frais de séjour restent distincts, non supposés gratuits.');
  }
  for (const demurrageContainers of demurrageGroups) {
    const demurrageGroup = servicesOnly ? demurrageContainers[0].unit_ref : undefined;
    const detectedCarrier = typeof carrier === 'string' && carrier.trim() ? carrier.trim() : null;

    // [FAIL-CLOSED surestaries] Le couple armateur/type ISO doit être exact.
    // Aucun défaut 20DV, rapprochement par taille, sous-chaîne ou premier résultat.
    const equipment = resolveDemurrageEquipment(demurrageContainers);
    let demSelection: DemurrageRateSelection = {
      row: null,
      matchKind: null,
      reason: equipment.reason || (!detectedCarrier
        ? 'Armateur non détecté — sélection d’un barème de surestaries interdite'
        : null),
    };

    if (equipment.containerType && detectedCarrier) {
      const { data: demurrageData } = await supabase
        .from('demurrage_rates')
        .select('*')
        .eq('is_active', true)
        .eq('container_type', equipment.containerType)
        .order('carrier', { ascending: true })
        .limit(100);

      // Lot 2.2 bis (T8) : hors scénario (qui contrôle déjà les dates), un barème périmé ou futur n'est pas proposé.
      const demurrageDay = new Date().toISOString().slice(0, 10);
      const usable = servicesOnly ? demurrageData : (demurrageData || []).filter((r: any) => isTariffInForce(r, demurrageDay));
      demSelection = selectDemurrageRate(usable, detectedCarrier, equipment.containerType);
      if (!demSelection.row && demurrageData?.length && selectDemurrageRate(demurrageData, detectedCarrier, equipment.containerType).row) {
        demSelection = { ...demSelection, reason: `Barème de surestaries ${detectedCarrier} / ${equipment.containerType} hors période de validité` };
      }
    }

    if (demSelection.row) {
      const bestMatch = demSelection.row;
      const demCarrierLabel = bestMatch.carrier;

      // ===== TIERS RESOLUTION: tiers réels d'abord, fallback legacy ensuite =====
      // [LOT3-A] Provenance filter: exclude observed/to_confirm tiers (e.g. 2 MSC invoice tiers).
      const { data: tiersRows } = await supabase
        .from('demurrage_tiers')
        .select('tier_order, day_from, day_to, rate_per_day, currency, evidence_level, source_document')
        .eq('demurrage_rate_id', bestMatch.id)
        .in('evidence_level', ['official', 'validated_internal'])
        .order('tier_order', { ascending: true });

      const tiers = tiersRows || [];
      const freeDays = bestMatch.free_days_import;
      let stayAmount: number | null = null;
      let stayNote = '';
      let stayInfo: StayInformation | undefined;
      if (servicesOnly && demurrageGroup) {
        const stay = request.scenarioStay;
        const asOf = new Date().toISOString().slice(0, 10);
        const unit = request.scenarioCargoContext!.cargo_units.find(u => u.unit_ref === demurrageGroup)!;
        const matched = resolveStayGroup(stay?.basis, unit, asOf);
        const currentRate = isCurrentStayTariff(bestMatch, asOf);
        const informationalScope = !isTransit && stay?.movement_direction === 'IMPORT' && stay.destination_country === 'SN' &&
          ['dakar', 'dakar port', 'port de dakar', 'sndkr', 'sn dkr'].includes(normalize(stay.discharge_port || '')) &&
          currentRate && unit.dangerous_goods === false && unit.temperature_control_required === false;
        if (matched.group && matched.group.demurrage_days !== null && !isTransit && stay?.movement_direction === 'IMPORT' && stay.destination_country === 'SN' &&
          ['dakar', 'dakar port', 'port de dakar', 'sndkr', 'sn dkr'].includes(normalize(stay.discharge_port || '')) &&
          currentRate && unit.dangerous_goods === false && unit.temperature_control_required === false) {
          const result = calculateStayTiers(tiers, freeDays, matched.group.demurrage_days, matched.group.quantity);
          stayAmount = result.amount;
          const detail = result.breakdown.map(p => `J${p.from}–${p.to} : ${p.days}j × ${p.rate} XOF × ${matched.group!.quantity} TC = ${p.amount} XOF`).join(' ; ');
          stayNote = result.reason || `Estimation ${matched.group.quantity} TC, séjour armateur ${matched.group.demurrage_days}j franchise comprise (${freeDays}j). ${detail || 'Séjour supposé dans la franchise.'} Détention après sortie et TVA fournisseur éventuelle non chiffrées séparément ; ce montant n’est pas un coût complet.`;
        } else stayNote = matched.reason || 'Périmètre import Dakar, validité tarif ou conditions spécifiques du lot à vérifier.';
        stayInfo = demurrageStayInformation(tiers, freeDays, typeof unit.quantity === 'number' ? unit.quantity : NaN, informationalScope,
          !stay?.basis ? 'Durée armateur non renseignée : relier une hypothèse de séjour pour chiffrer le poste.' : stayNote);
      }

      let demDescription: string;
      let demCurrency: string;
      let demSourceType: DataSourceType;
      let demSourceRef: string;
      let demConfidence: number;
      let demNotes: string;

      if (tiers.length > 0) {
        // Tiers réels trouvés → description dynamique depuis les paliers officiels
        const paliersDesc = tiers.map((t: { day_from: number; day_to: number | null; rate_per_day: number; currency: string }) => {
          const range = t.day_to ? `J${t.day_from}-${t.day_to}` : `J${t.day_from}+`;
          return `${range}: ${t.rate_per_day.toLocaleString()} ${t.currency}/j`;
        }).join(' | ');

        demDescription = `Surestaries ${demCarrierLabel} (franchise ${freeDays}j) — ${paliersDesc}`;
        demCurrency = tiers[0].currency;

        // Le barème peut être officiel, mais le montant reste inconnu tant que
        // la durée réelle de séjour n'est pas fournie. La ligne doit donc rester
        // TO_CONFIRM et ne jamais devenir un faux zéro ferme dans le devis/PDF.
        const evidenceLevel = tiers[0].evidence_level || 'to_confirm';
        const pendingProvenance = resolveDemurragePendingProvenance(evidenceLevel);
        demSourceType = pendingProvenance.type;
        demSourceRef = tiers[0].source_document || bestMatch.source_document || `${bestMatch.carrier} Demurrage Schedule`;
        demConfidence = pendingProvenance.confidence;
        demNotes = `Barème ${evidenceLevel} (${tiers.length} palier(s)). Montant à confirmer selon le temps réel de séjour.`;

        console.log(`[quotation-engine §8c] demurrage TIERS carrier=${bestMatch.carrier} match=${demSelection.matchKind} tiers=${tiers.length} currency=${demCurrency} evidence=${evidenceLevel}`);
      } else {
        // Fallback legacy — colonnes day_1_7_rate, day_8_14_rate, day_15_plus_rate
        // NOTE: Ce fallback est un filet de compatibilité, pas une vérité métier.
        const paliers = [
          `Jours 1-7: ${bestMatch.day_1_7_rate} ${bestMatch.currency}/jour`,
          `Jours 8-14: ${bestMatch.day_8_14_rate} ${bestMatch.currency}/jour`,
          `Jour 15+: ${bestMatch.day_15_plus_rate} ${bestMatch.currency}/jour`
        ].join(' | ');

        demDescription = `Surestaries ${demCarrierLabel} (franchise ${freeDays}j, puis ${bestMatch.day_1_7_rate} ${bestMatch.currency}/jour)`;
        demCurrency = bestMatch.currency || 'USD'; // Fallback legacy — pas une vérité métier
        demSourceType = 'TO_CONFIRM';
        demSourceRef = bestMatch.source_document || `${bestMatch.carrier} Demurrage Schedule`;
        demConfidence = 0.7;
        demNotes = `Toujours à confirmer (dépend du temps réel). Paliers legacy: ${paliers}`;

        console.log(`[quotation-engine §8c] demurrage LEGACY FALLBACK carrier=${bestMatch.carrier} match=${demSelection.matchKind} tiers=0 currency=${demCurrency}`);
      }

      lines.push({
        id: demurrageGroup ? `demurrage_estimate_${demurrageGroup}` : 'demurrage_estimate',
        bloc: 'operationnel',
        category: 'Surestaries',
        description: `${demDescription}${demurrageGroup ? ` — lot COC ${demurrageGroup}` : ''}`,
        amount: stayAmount,
        currency: demCurrency,
        source: {
          type: stayAmount === null ? demSourceType : 'CALCULATED',
          reference: demSourceRef,
          confidence: stayAmount === null ? demConfidence : 0.5,
          ...(servicesOnly ? { firm_eligible: false } : {})
        },
        ...(stayInfo ? { stay_information: stayInfo } : {}),
        notes: stayInfo ? stayInformationText(stayInfo) : stayNote ? `${stayNote}${stayAmount === null ? ` ${demNotes}` : ' Sous hypothèse liée, montant non ferme.'}` : demNotes,
        isEditable: true
      });
    } else {
      // [FAIL-CLOSED surestaries] Sélection refusée (taille/armateur inconnus ou
      // ambigus, ou aucune donnée) → ligne TO_CONFIRM explicite, jamais un barème arbitraire.
      const failClosedReason = demSelection.reason || 'Aucune donnée de surestaries en base';
      // GO global restitution séjour : documentary references ONLY. The selected
      // rate, TO_CONFIRM source and null amount remain unchanged, including totals.
      const referenceInfo = servicesOnly && demurrageGroup && !detectedCarrier ? unknownCarrierStayInformation({
        carrier: detectedCarrier, equipment: equipment.containerType,
        unit: request.scenarioCargoContext?.cargo_units.find(u => u.unit_ref === demurrageGroup),
        movement_direction: request.scenarioStay?.movement_direction,
        destination_country: ['SN', 'SENEGAL', 'SÉNÉGAL'].includes(String(request.scenarioStay?.destination_country).trim().toUpperCase())
          ? 'SN' : request.scenarioStay?.destination_country,
        // The runner may carry the explicit discharge port only in transport context.
        // Use it solely for this documentary comparison, and only for matching import SN.
        discharge_port: request.scenarioStay?.discharge_port ?? (
          request.scenarioLocalTransport?.movement_direction === 'IMPORT' &&
          ['SN', 'SENEGAL', 'SÉNÉGAL'].includes(String(request.scenarioLocalTransport?.destination_country).trim().toUpperCase())
            ? request.scenarioLocalTransport?.discharge_port : undefined),
        terminal_mode: request.scenarioStay?.terminal_mode, is_transit: isTransit,
        as_of: new Date().toISOString().slice(0, 10),
      }) : null;
      console.log(`[quotation-engine §8c] demurrage FAIL-CLOSED reason="${failClosedReason}"`);
      lines.push({
        id: demurrageGroup ? `demurrage_estimate_${demurrageGroup}` : 'demurrage_estimate',
        bloc: 'operationnel',
        category: 'Surestaries',
        description: `Surestaries armateur${demurrageGroup ? ` — lot COC ${demurrageGroup}` : ''}`,
        amount: null,
        currency: 'USD',
        source: {
          type: 'TO_CONFIRM',
          reference: failClosedReason,
          confidence: 0
        },
        ...(referenceInfo ? { stay_information: referenceInfo } : {}),
        notes: referenceInfo ? `${failClosedReason}\n${stayInformationText(referenceInfo)}` : `${failClosedReason} — contacter l'armateur pour la grille de surestaries.`,
        isEditable: true
      });
    }
  }
  
  // =====================================================
  // 9. BLOC DÉBOURS - DROITS ET TAXES (Only for non-transit)
  // =====================================================
  // Duty breakdown array — note de détail par article
  const dutyBreakdown: any[] = [];
  let cargoValueFCFA: number | null = servicesOnly ? null : 0;

  if (!isTransit && !servicesOnly) {
    // Conversion devise sécurisée (EUR uniquement — parité fixe BCEAO)
    const rawCurrency = (request.cargoCurrency || 'XOF').toUpperCase();

    if (rawCurrency === 'XOF' || rawCurrency === 'FCFA' || rawCurrency === 'CFA') {
      cargoValueFCFA = request.cargoValue!;
    } else {
      const rate = await resolveExchangeRate(supabase, rawCurrency);
      cargoValueFCFA = request.cargoValue! * rate;
    }

    // P0 CAF strict: conversion fret réel en FCFA (si fourni)
    let freightFCFA: number | undefined = undefined;
    if (!customsBasis && request.freightAmount && request.freightAmount > 0) {
      const freightCur = String(request.freightCurrency ?? 'XOF').trim().toUpperCase();
      if (freightCur === 'XOF' || freightCur === 'FCFA' || freightCur === 'CFA') {
        freightFCFA = request.freightAmount;
      } else {
        const rate = await resolveExchangeRate(supabase, freightCur);
        freightFCFA = request.freightAmount * rate;
      }
    }

    // Calcul CAF
    const caf = customsBasis ? {cafValue:customsBasis.decision.caf_xof,method:'OPERATOR_VALIDATED_CAF'} : calculateCAF({
      incoterm: normalizedIncoterm,
      invoiceValue: cargoValueFCFA,
      freightAmount: freightFCFA,
      insuranceRate: 0.0015
    });


    // Si code HS fourni, calculer les droits
    if (request.hsCode) {
      // Support multiple HS codes
      const hsCodes = request.hsCode.split(/[,;]/).map((c: string) => c.trim()).filter(Boolean);
      
      // --- Proportional CAF distribution based on articlesDetail EXW values ---
      // M3.4.1: Currency conversion helper
      async function convertArticleValueToFCFA(value: number, currency: string): Promise<number> {
        const cur = (currency || 'XOF').trim().toUpperCase();
        if (cur === 'XOF' || cur === 'FCFA' || cur === 'CFA') return value;
        const rate = await resolveExchangeRate(supabase, cur);
        return value * rate;
      }

      let cafDistribution: number[] = [];
      let distributionMethod: 'proportional' | 'equal' = 'equal';
      
      const digits = (value: unknown) => String(value ?? '').replace(/\D/g, '');
      const tariffCode = (rows: any[] | null) => digits(rows?.[0]?.code_normalized ?? rows?.[0]?.code);

      // HS-NORMALIZATION Phase A: exact match first, then SH6 unique-candidate fallback (no arbitrary
      // first-match). Same resolution for the general codes and for the detailed articles.
      const resolveHsRows = async (hsCode: string): Promise<any[] | null> => {
        const normalized = digits(hsCode);
        if (!normalized) return null;
        const { data: exactMatch, error: exactError } = await supabase
          .from('hs_codes')
          .select('*')
          .or(`code.eq.${hsCode},code_normalized.eq.${normalized}`)
          .limit(1);
        if (exactError) throw new Error(`TARIFF_READ_FAILED: hs_codes (${exactError.message})`);
        if (exactMatch && exactMatch.length > 0) return exactMatch;
        if (normalized.length < 6 || normalized.length >= 10) return null;
        const { data: sh6Matches, count: sh6Count, error: sh6Error } = await supabase
          .from('hs_codes')
          .select('*', { count: 'exact' })
          .like('code_normalized', `${normalized.substring(0, 6)}%`)
          .limit(2);
        if (sh6Error) throw new Error(`TARIFF_READ_FAILED: hs_codes (${sh6Error.message})`);
        // Single SH6 candidate → resolution only if every digit available on both sides agrees: 11111199
        // never takes the rate of 1111111111. Several, none or contradictory → missingCodes (B4/T6).
        const candidate = sh6Matches && sh6Count === 1 ? tariffCode(sh6Matches) : '';
        return candidate && (candidate.startsWith(normalized) || normalized.startsWith(candidate)) ? sh6Matches : null;
      };

      // STRUCTURAL_PATCH_ALLOWED (GO utilisateur 24/12/2026, lot 2.2 bis, B4/T6) : dès le premier article
      // détaillé, son code doit désigner la même ligne du barème qu'un code chiffré. Un code absent,
      // différent ou ambigu laisse l'article hors du calcul, donc le total sans montant.
      const matchedCodes = new Map<number, string>();
      const uncodedArticles: NonNullable<QuotationRequest['articlesDetail']> = [];
      const details = customsBasis ? [] : request.articlesDetail ?? [];
      let documentaryCodeNote = '';
      for (const [index, art] of details.entries()) {
        const code = digits(art.hs_code);
        let match = code ? hsCodes.find((h) => digits(h) === code) : undefined;
        const articleTariff = code && !match ? tariffCode(await resolveHsRows(code)) : '';
        if (articleTariff) {
          for (const h of hsCodes) if (tariffCode(await resolveHsRows(h)) === articleTariff) { match = h; break; }
        }
        // Une décision humaine sur le code du seul article l'emporte sur le document, et reste visible.
        if (!match && code && request.hsCodeOperatorDecision === true && details.length === 1 && hsCodes.length === 1) {
          match = hsCodes[0];
          documentaryCodeNote = `. Code HS retenu par décision de l'opérateur ; le document indique ${art.hs_code}`;
        }
        if (match) matchedCodes.set(index, digits(match)); else uncodedArticles.push(art);
      }

      if (request.articlesDetail && request.articlesDetail.length >= 2) {
        // Build a map of HS code → EXW value from articlesDetail (M3.4.1: converted to FCFA)
        const detailMap = new Map<string, number>();
        for (const [index, art] of request.articlesDetail.entries()) {
          const normKey = matchedCodes.get(index) ?? digits(art.hs_code);
          const valueFCFA = await convertArticleValueToFCFA(art.value, art.currency);
          detailMap.set(normKey, (detailMap.get(normKey) || 0) + valueFCFA);
        }
        
        // M3.4.1: totalEXW from converted detailMap, not raw request
        const totalEXW = Array.from(detailMap.values()).reduce((sum, v) => sum + v, 0);
        
        if (totalEXW > 0) {
          // M3.4.1: Coverage guard — check how many HS are covered
          const coveredCount = hsCodes.filter(h => {
            const hsNorm = h.replace(/\D/g, '');
            return (detailMap.get(hsNorm) || 0) > 0;
          }).length;

          if (coveredCount !== hsCodes.length) {
            // Incomplete coverage → fallback equal
            console.log(`[Engine] Incomplete coverage: ${coveredCount}/${hsCodes.length} — equal distribution`);
            cafDistribution = hsCodes.map(() => caf.cafValue / hsCodes.length);
            distributionMethod = 'equal';
          } else {
            // Proportional distribution
            let distributedSum = 0;
            for (let i = 0; i < hsCodes.length; i++) {
              const hsNorm = hsCodes[i].replace(/\D/g, '');
              const exwValue = detailMap.get(hsNorm) || 0;
              if (i === hsCodes.length - 1 && uncodedArticles.length === 0) {
                cafDistribution.push(caf.cafValue - distributedSum);
              } else {
                const ratio = exwValue / totalEXW;
                const cafArticle = Math.round(caf.cafValue * ratio);
                cafDistribution.push(cafArticle);
                distributedSum += cafArticle;
              }
            }
            distributionMethod = 'proportional';
            console.log(`[Engine] Proportional CAF: totalEXW=${totalEXW}, distribution=${cafDistribution.join(',')}`);
          }
        }
      }
      
      // Fallback: equal distribution if nothing was computed
      if (cafDistribution.length === 0 || cafDistribution.length !== hsCodes.length) {
        cafDistribution = hsCodes.map(() => caf.cafValue / hsCodes.length);
        distributionMethod = 'equal';
      }

      let totalAllDuties = 0;
      const missingCodes: string[] = [];
      const unknownTaxCodes: string[] = [];
      let hsEquivalence: HsTaxEquivalence | undefined;
      let regimeEvidence: Record<string, unknown> | null = null;

      // --- Regime flags: load from customs_regimes if regimeCode provided ---
      let regimeFlags = { dd:true, stx:true, rs:true, tin:true, tva:true, cosec:true, pcs:true, pcc:true, tpast:true, ta:true };
      let regimeName: string | null = null;
      let regimeUnknown = false;
      let isPromadExemptByRegime = false;

      if (request.regimeCode) {
        const { data: regime, error: regimeErr } = await supabase
          .from("customs_regimes")
          .select("*")
          .eq("code", request.regimeCode)
          .eq("is_active", true)
          .maybeSingle();

        // Lot 2.2 bis (T5) : une lecture en échec n'est pas un régime sans exonération.
        if (regimeErr) throw new Error(`TARIFF_READ_FAILED: customs_regimes (${regimeErr.message})`);

        if (regime) {
          regimeEvidence = regime;
          regimeFlags = {
            dd: regime.dd ?? true, stx: regime.stx ?? true, rs: regime.rs ?? true,
            tin: regime.tin ?? true, tva: regime.tva ?? true, cosec: regime.cosec ?? true,
            pcs: regime.pcs ?? true, pcc: regime.pcc ?? true, tpast: regime.tpast ?? true,
            ta: regime.ta ?? true,
          };
          regimeName = regime.name || null;
          isPromadExemptByRegime = regime.hors_promad === true;
          console.log(`[regime] Loaded ${request.regimeCode}: ${regimeName}, flags=`, regimeFlags, { hors_promad: isPromadExemptByRegime });
        } else {
          regimeUnknown = true;
          console.warn(`[regime] Code "${request.regimeCode}" not found or inactive — no exoneration applied`);
        }
      }

      // PROMAD rate — loaded once before article loop
      // Lot 2.2 bis (T4) : taux absent, invalide ou hors période = inconnu, distinct d'un vrai taux nul.
      let promadRate = 0;
      let promadUnknown = true;
      {
        const { data: promadRow, error: promadError } = await supabase
          .from('tax_rates')
          .select('rate, effective_date')
          .eq('code', 'PROMAD')
          .eq('is_active', true)
          .maybeSingle();
        if (promadError) throw new Error(`TARIFF_READ_FAILED: tax_rates (${promadError.message})`);
        const rate = promadRow?.rate == null ? NaN : Number(promadRow.rate);
        if (Number.isFinite(rate) && isTariffInForce(promadRow, new Date().toISOString().slice(0, 10))) { promadRate = rate; promadUnknown = false; }
      }
      let promadMissing = false;

      let hsEstimateScopeAllowed = false;
      if (request.hsEstimate?.enabled && request.hsEstimate.caseId && request.transportMode === 'aerien' &&
        normalizedIncoterm === 'DDP' && hsCodes.length === 1 && !request.containers?.length && !request.articlesDetail?.length) {
        const [caseRead, scopeRead, lotRead, factsRead] = await Promise.all([
          supabase.from('quote_cases').select('request_type').eq('id', request.hsEstimate.caseId).maybeSingle(),
          supabase.from('case_timeline_events').select('actor_type,event_data').eq('case_id', request.hsEstimate.caseId)
            .eq('event_type','service_scope_v1').order('created_at',{ ascending:false }).limit(1).maybeSingle(),
          supabase.from('quote_request_lines').select('id',{ count:'exact', head:true }).eq('case_id', request.hsEstimate.caseId),
          supabase.from('quote_facts').select('fact_key,value_text,value_json').eq('case_id', request.hsEstimate.caseId).eq('is_current',true),
        ]);
        if (!caseRead.error && !scopeRead.error && !lotRead.error && !factsRead.error) {
          const packageKey = factsRead.data?.find((f: { fact_key: string }) => f.fact_key === 'service.package')?.value_text ?? '';
          hsEstimateScopeAllowed = partialDestinationDdpEligible({ allowProvisional:true, packageKey,
            requestType:caseRead.data?.request_type ?? '', lotCount:lotRead.count, scopeEvent:scopeRead.data,
            serviceKeys:resolveEffectiveServiceKeys(packageKey,readOverridesFromFacts(factsRead.data ?? [])) });
        }
      }
      for (const [idx, currentHsCode] of hsCodes.entries()) {
        const cafForArticle = cafDistribution[idx];
        const hsNormalized = currentHsCode.replace(/\D/g, '');

        // STRUCTURAL_PATCH_ALLOWED — see docs/MASTER_CONTEXT.md
        let hsData: any[] | null = null;

        if (customsBasis) {
          const evidence = customsBasis.assessment.evidence as {eligible?:boolean;common_profile?:Record<string,unknown>;profile?:Record<string,unknown>};
          if (evidence.eligible === true) { hsEquivalence = evidence as HsTaxEquivalence; hsData = [evidence.common_profile]; }
          else hsData = [evidence.profile];
        } else if (!request.hsEstimate?.enabled) {
          hsData = await resolveHsRows(currentHsCode);
        }

        // STRUCTURAL_PATCH_ALLOWED (GO 2026-10-15): compare sourced fiscal profiles,
        // never select an arbitrary national HS and never change the formulas below.
        if (hsEstimateScopeAllowed && request.hsEstimate?.enabled && hsCodes.length === 1 && /^(?:\d{6}|\d{8})$/.test(hsNormalized)) {
          const { data: candidates, count, error } = await supabase.from('hs_codes')
            .select('*', { count: 'exact' }).like('code_normalized', `${hsNormalized.slice(0, 6)}%`).order('code_normalized').limit(101);
          if (!error) hsEquivalence = equivalentHsTaxation(candidates || [], count, {
            sourceDigits: hsNormalized, allowEstimate: true, cargoValue: request.cargoValue,
            currency: request.cargoCurrency, regimeCode: request.regimeCode, regime: regimeEvidence,
            exemptionsReviewed: request.hsEstimate.exemptionsReviewed, transportMode: request.transportMode,
          });
          if (hsEquivalence?.eligible) hsData = [hsEquivalence.common_profile];
        }
        if (hsData && hsData.length > 0 && !knownHsTaxProfile(hsData[0])) {
          unknownTaxCodes.push(currentHsCode);
          warnings.push(`Fiscalité inconnue pour ${currentHsCode} : droits et taxes réservés, jamais assimilés à zéro.`);
          continue;
        }
        if (hsData && hsData.length > 0) {
          const hs = hsData[0];
          // Calculate all taxes with original formulas (untouched)
          let ddAmount = cafForArticle * ((hs.dd || 0) / 100);
          let rsAmount = cafForArticle * ((hs.rs || 0) / 100);
          let surtaxeAmount = cafForArticle * ((hs.surtaxe || 0) / 100);
          let tinAmount = cafForArticle * ((hs.tin || 0) / 100);
          const tciAmount = cafForArticle * ((hs.t_conj || 0) / 100);
          let pcsAmount = cafForArticle * ((hs.pcs || 0) / 100);
          let pccAmount = cafForArticle * ((hs.pcc || 0) / 100);
          let cosecAmount = cafForArticle * ((hs.cosec || 0) / 100);

          // PROMAD — exemptions produit (riz, blé, orge, pharma) + exemption régime
          const isPromadExemptByProduct =
            hsNormalized.startsWith('1006') ||
            hsNormalized.startsWith('1001') ||
            hsNormalized.startsWith('1003') ||
            hsNormalized.startsWith('30');
          // isPromadExemptByRegime already set at regime load level
          const promadExempt = isPromadExemptByProduct || isPromadExemptByRegime;
          if (promadUnknown && !promadExempt) promadMissing = true;
          const promadAmount = Math.round(
            promadExempt ? 0 : cafForArticle * (promadRate / 100)
          );

          // Apply regime flags AFTER calculation (CTO: never rewrite formulas)
          if (!regimeFlags.dd) ddAmount = 0;
          if (!regimeFlags.rs) rsAmount = 0;
          if (!regimeFlags.stx) surtaxeAmount = 0;
          if (!regimeFlags.tin) tinAmount = 0;
          if (!regimeFlags.pcs) pcsAmount = 0;
          if (!regimeFlags.pcc) pccAmount = 0;
          if (!regimeFlags.cosec) cosecAmount = 0;

          const baseVAT = cafForArticle + ddAmount + surtaxeAmount + rsAmount + tinAmount + tciAmount;
          // PROMAD excluded from VAT base intentionally (parafiscal, same as COSEC/PCS)
          let tvaAmount = baseVAT * ((hs.tva || 0) / 100);
          if (!regimeFlags.tva) tvaAmount = 0;

          const articleDuties = ddAmount + rsAmount + surtaxeAmount + tinAmount + tciAmount + pcsAmount + pccAmount + cosecAmount + promadAmount + tvaAmount;
          totalAllDuties += articleDuties;

          // Find description from articlesDetail if available
          const articleDesc = request.articlesDetail?.find((a, i) => (matchedCodes.get(i) ?? digits(a.hs_code)) === hsNormalized)?.description;

          const regimeNote = request.regimeCode && !regimeUnknown
            ? `Régime ${request.regimeCode}` : undefined;

          dutyBreakdown.push({
            article_index: idx + 1,
            hs_code: currentHsCode,
            ...(hsEquivalence?.eligible ? { classification_status: "to_confirm", validated_hs_code: null, hs_tax_equivalence: hsEquivalence } : {}),
            description: articleDesc || undefined,
            caf: Math.round(cafForArticle),
            dd_rate: hs.dd || 0, dd_amount: Math.round(ddAmount),
            surtaxe_rate: hs.surtaxe || 0, surtaxe_amount: Math.round(surtaxeAmount),
            rs_rate: hs.rs || 0, rs_amount: Math.round(rsAmount),
            tin_rate: hs.tin || 0, tin_amount: Math.round(tinAmount),
            tci_rate: hs.t_conj || 0, tci_amount: Math.round(tciAmount),
            pcs_rate: hs.pcs || 0, pcs_amount: Math.round(pcsAmount),
            pcc_rate: hs.pcc || 0, pcc_amount: Math.round(pccAmount),
            cosec_rate: hs.cosec || 0, cosec_amount: Math.round(cosecAmount),
            promad_rate: promadRate, promad_amount: promadAmount,
            promad_exonerated: promadExempt,
            promad_exoneration_reason: isPromadExemptByProduct ? 'HS_EXEMPT' : isPromadExemptByRegime ? 'REGIME_EXEMPT' : null,
            base_tva: Math.round(baseVAT),
            tva_rate: hs.tva || 0, tva_amount: Math.round(tvaAmount),
            total_duties: Math.round(articleDuties),
            regime_applied: request.regimeCode || null,
            regime_note: regimeNote,
            dd_exonerated: !regimeFlags.dd,
            rs_exonerated: !regimeFlags.rs,
            tva_exonerated: !regimeFlags.tva,
          });
        } else {
          missingCodes.push(currentHsCode);
          warnings.push(`Code HS ${currentHsCode} non trouvé (article ${idx + 1}) - Droits à calculer manuellement`);
        }
      }

      // Unknown article taxation makes the complete customs amount unknown, not a partial sum.
      if (unknownTaxCodes.length || cargoValueUnknown) { dutyBreakdown.length = 0; totalAllDuties = 0; }
      // STRUCTURAL_PATCH_ALLOWED (GO utilisateur 24/12/2026, lot 2.2 bis, T6) : tout article ou taux
      // manquant laisse le total douanier sans montant ; le sous-total connu reste une information.
      const gaps = [
        ...missingCodes.map((code) => `code HS ${code} non trouvé`),
        ...unknownTaxCodes.map((code) => `fiscalité inconnue pour le code HS ${code}`),
        ...uncodedArticles.map((art, i) => `article « ${art.description || `sans désignation ${i + 1}`} » sans code HS chiffré${art.hs_code ? ` (code ${art.hs_code} absent, ambigu ou différent du code retenu)` : ''}`),
        ...(promadMissing ? ['taux PROMAD en vigueur inconnu'] : []),
        ...(cargoValueUnknown ? ['valeur de la marchandise non renseignée'] : []),
      ];
      const missingArticlesNote = `Éléments manquants : ${gaps.join(' ; ')}.`;
      if (gaps.length > 0 && dutyBreakdown.length > 0) {
        lines.push({
          id: 'duties_total',
          bloc: 'debours',
          category: 'Droits & Taxes',
          description: `Droits et taxes incomplets (${dutyBreakdown.length} article${dutyBreakdown.length > 1 ? 's' : ''} calculé${dutyBreakdown.length > 1 ? 's' : ''})`,
          amount: null,
          currency: 'FCFA',
          source: { type: 'TO_CONFIRM', reference: missingArticlesNote, confidence: 0, reserve_code: 'CUSTOMS_ARTICLES_MISSING', note: missingArticlesNote } as QuotationLine['source'],
          notes: `${missingArticlesNote} Sous-total partiel des éléments connus : ${Math.round(totalAllDuties).toLocaleString('fr-FR')} FCFA, non retenu dans le total.`,
          isEditable: true
        });
        warnings.push(`Droits et taxes incomplets : ${gaps.join(' ; ')}.`);
      } else if (dutyBreakdown.length > 0) {
        const cafNote = (distributionMethod === 'proportional'
          ? `Répartition proportionnelle aux valeurs EXW (${hsCodes.length} articles, total CAF: ${Math.round(caf.cafValue).toLocaleString()} FCFA, devise source: ${rawCurrency})`
          : hsCodes.length > 1
            ? `Répartition équitable CAF/${hsCodes.length} (valeurs EXW non disponibles, total: ${Math.round(caf.cafValue).toLocaleString()} FCFA, devise source: ${rawCurrency})`
            : `Base CAF: ${Math.round(caf.cafValue).toLocaleString()} FCFA (devise source: ${rawCurrency})`) + documentaryCodeNote;

        lines.push({
          id: 'duties_total',
          bloc: 'debours',
          category: 'Droits & Taxes',
          description: `Droits et taxes (${hsCodes.length} article${hsCodes.length > 1 ? 's' : ''}: ${hsCodes.join(', ')})`,
          amount: Math.round(totalAllDuties),
          currency: 'FCFA',
          source: {
            ...(hsEquivalence?.eligible ? { firm_eligible: false, hs_tax_equivalence: hsEquivalence } : {}),
            type: 'CALCULATED',
            reference: `TEC UEMOA — ${hsCodes.length} code(s) HS traité(s)`,
            confidence: 0.95
          },
          notes: hsEquivalence?.eligible ? `${cafNote}. Classement HS à confirmer ; candidats ${hsEquivalence.candidate_codes.join(", ")}. Estimation non ferme par équivalence fiscale prouvée.` : cafNote,
          isEditable: true
        });
        if (regimeUnknown) {
          // Régime demandé mais introuvable : l'exonération est inconnue, le montant n'est qu'indicatif.
          lines.push(reserveLine(lines.pop()!, 'CUSTOMS_REGIME_UNKNOWN',
            `Régime douanier ${request.regimeCode} introuvable ou inactif : aucune exonération appliquée, montant indicatif exclu du total.`));
        }
      } else {
        // All HS codes were missing
        lines.push({
          id: 'duties_total',
          bloc: 'debours',
          category: 'Droits & Taxes',
          description: 'Droits et taxes douaniers',
          amount: null,
          currency: 'FCFA',
          source: {
            type: 'TO_CONFIRM',
            reference: unknownTaxCodes.length ? `Fiscalité inconnue : ${unknownTaxCodes.join(", ")}` : missingCodes.length ? `Code(s) HS ${request.hsCode} non trouvé(s)` : 'Valeur marchandise non renseignée',
            confidence: 0,
            reserve_code: 'CUSTOMS_ARTICLES_MISSING', note: missingArticlesNote,
          } as QuotationLine['source'],
          notes: `${missingCodes.length || unknownTaxCodes.length ? 'Code(s) HS à vérifier pour calcul des droits. ' : ''}${missingArticlesNote}`,
          isEditable: true
        });
      }
    } else {
      // No HS code — no invented estimate, flag for human confirmation
      lines.push({
        id: 'duties_estimate',
        bloc: 'debours',
        category: 'Droits & Taxes',
        description: 'Droits et taxes douaniers',
        amount: null,
        currency: 'FCFA',
        source: {
          type: 'TO_CONFIRM',
          reference: 'Aucune donnée normative — code HS requis',
          confidence: 0
        },
        notes: 'Aucune donnée normative — fournir le code HS pour calcul exact des droits.',
        isEditable: true
      });
    }
  } // end if (!isTransit)
  
  // Lot 2.2 bis (T3) : aucune ligne en devise étrangère ne rejoint un total en FCFA.
  return { lines: lines.map(reserveForeignCurrencyLine), warnings, dutyBreakdown, cargoValueFCFA };
}

// =====================================================
// HANDLER PRINCIPAL
// =====================================================
export async function handleRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }
  
  try {
    // Phase S0: Auth guard
    const auth = await requireUser(req);
    if (auth instanceof Response) return auth;

    const supabase = createSupabaseClient();
    _rateCache.clear();
    const body = await req.json();
    
    const { action, params } = body;
    
    switch (action) {
      case 'generate': {
        const request = params as QuotationRequest;
        const customsBasis = request.customsBasisRef ? await loadCustomsBasis(supabase,auth.user.id,request.customsBasisRef.caseId,request.customsBasisRef.id) : null;
        if(customsBasis)assertCustomsRequest(customsBasis,request as unknown as Record<string,unknown>);
        const originalIncoterm = String(request.incoterm ?? '').trim().toUpperCase();
        const normalizedIncoterm = normalizeIncoterm(request.incoterm) ?? 'CIF';
        const servicesOnly = isScenarioServicesOnly(request);
        // Lot 1.2: preuve de réception clientCode (passe-plat, non consommé en Lot 1.2)
        console.log(`[LOT1.2][quotation-engine] received clientCode=${JSON.stringify(request.clientCode)}`);
        const earlyWarnings: string[] = [];
        
        // Validation minimale
        if (!request.finalDestination) {
          return new Response(
            JSON.stringify({ success: false, error: 'Destination finale requise' }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
          );
        }
        
        const cargoValueUnknown = !servicesOnly && !customsBasis && !(Number(request.cargoValue) > 0);
        if (!servicesOnly && (!request.cargoValue || request.cargoValue <= 0)) {
          const isDDP = normalizedIncoterm === "DDP";
          request.cargoValue = 1;
          if (isDDP) {
            earlyWarnings.push(
              "⚠️ CRITIQUE: Valeur marchandise absente en DDP — droits et taxes non calculés. Renseignez cargo.value."
            );
          } else {
            earlyWarnings.push("Valeur marchandise non spécifiée — calculs CAF/assurance approximatifs");
          }
        }
        
        // Générer les lignes de cotation
        const { lines, warnings: engineWarnings, dutyBreakdown, cargoValueFCFA } = await generateQuotationLines(supabase, request, customsBasis, cargoValueUnknown);
        const warnings = [...earlyWarnings, ...engineWarnings];
        
        // M3.1 — Fetch historical suggestions (non-blocking, consultative)
        const correlationId = getCorrelationId(req);
        const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
        const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
        const historicalSuggestions = servicesOnly ? [] : await fetchHistoricalSuggestions(
          supabaseUrl, serviceKey, request, correlationId, supabase
        );

        // Calculer les totaux
        const localTransportDeboursTtc = lines
          .filter(l => isLocalTransportDebours(l))
          .reduce((sum, line) => sum + confirmedXofAmount(line), 0);
        // Lot 2.2 bis (T3, T4) : seuls les montants confirmés en FCFA entrent dans les totaux.
        const blocTotal = (bloc: QuotationLine['bloc']) => lines
          .filter(l => l.bloc === bloc && !isLocalTransportDebours(l)).reduce((s, l) => s + confirmedXofAmount(l), 0);
        const totals = {
          operationnel: blocTotal('operationnel'),
          honoraires: blocTotal('honoraires'),
          debours: blocTotal('debours'),
          border: blocTotal('border'),
          terminal: blocTotal('terminal'),
          local_transport_debours_ttc: localTransportDeboursTtc,
          dap: 0,
          ddp: servicesOnly ? null : 0
        };
        
        totals.dap = totals.operationnel + totals.honoraires + totals.border + totals.terminal + totals.local_transport_debours_ttc;
        totals.ddp = servicesOnly ? null : totals.dap + totals.debours;
        
        // Métadonnées — use DB-backed rules for consistency
        const dbIncotermsMeta = await loadIncotermsFromDB(supabase);
        const dbZonesMeta = await loadDeliveryZonesFromDB(supabase);
        const incotermRule = dbIncotermsMeta[normalizedIncoterm];
        const transitCountry = detectTransitCountry(request.finalDestination);
        const zoneMetadata = deliveryZoneMetadata(request.finalDestination, dbZonesMeta.zones, dbZonesMeta.source, transitCountry);
        warnings.push(...deliveryZoneWarnings(zoneMetadata.zone_resolution.status));
        const exceptional = request.dimensions ? checkExceptionalTransport(request.dimensions) : { isExceptional: false, reasons: [] };
        // P0 CAF strict: recalcul freightFCFA pour metadata (resolution DB centralisee)
        let freightFCFA: number | undefined = undefined;
        if (!customsBasis && !servicesOnly && request.freightAmount && request.freightAmount > 0) {
          const freightCur = String(request.freightCurrency ?? 'XOF').trim().toUpperCase();
          if (freightCur === 'XOF' || freightCur === 'FCFA' || freightCur === 'CFA') {
            freightFCFA = request.freightAmount;
          } else {
            const rate = await resolveExchangeRate(supabase, freightCur);
            freightFCFA = request.freightAmount * rate;
          }
        }
        const caf = servicesOnly || cargoValueUnknown ? null : customsBasis ? {cafValue:customsBasis.decision.caf_xof,method:'OPERATOR_VALIDATED_CAF'} : calculateCAF({
          incoterm: normalizedIncoterm,
          invoiceValue: cargoValueFCFA || request.cargoValue!,
          freightAmount: freightFCFA,
        });
        
        // P0 fix: recalcul regimeName pour metadata via requête ciblée (pas de dépendance à generateQuotationLines)
        let regimeMeta: { name: string | null } | null = null;
        if (!servicesOnly && request.regimeCode) {
          const { data: regime } = await supabase
            .from("customs_regimes")
            .select("code,name")
            .eq("code", request.regimeCode)
            .maybeSingle();
          regimeMeta = regime ? { name: regime.name || null } : null;
        }

        if(customsBasis && JSON.stringify(await loadCustomsBasis(supabase,auth.user.id,customsBasis.case_id,customsBasis.id))!==JSON.stringify(customsBasis)) throw new Error('Bases douanières modifiées pendant le calcul');
        const result = {
          ...(customsBasis ? {customs_basis:customsBasis} : {}),
          success: true,
          lines,
          totals,
          duty_breakdown: dutyBreakdown,
          metadata: {
            original_incoterm: originalIncoterm || null,
            normalized_incoterm: normalizedIncoterm,
            incoterm: {
              code: incotermRule?.code || normalizedIncoterm || 'N/A',
              group: incotermRule?.group || 'N/A',
              description: incotermRule?.description || '',
              sellerPays: incotermRule?.sellerPays || {}
            },
            ...zoneMetadata,
            exceptional,
            ...(servicesOnly ? { estimate_mode: 'DAP_SERVICES_ONLY', totals_scope: 'PRICED_SERVICES_ONLY', duties_excluded: true } : {}),
            ...(request.scenarioDthcFamily ? { scenario_dthc_family: request.scenarioDthcFamily.family } : {}),
            caf: caf ? {
              value: caf.cafValue,
              method: caf.method
            } : null,
            isTransit: transitCountry !== null,
            transitCountry: transitCountry || undefined,
            regime_applied: servicesOnly ? null : request.regimeCode || null,
            regime_name: regimeMeta?.name || null,
            regime_unknown: !servicesOnly && regimeMeta === null && !!request.regimeCode,
          },
          warnings,
          historical_suggestions: historicalSuggestions,
        };
        
        return new Response(
          JSON.stringify(result),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      
      case 'get_rules': {
        // Retourner les règles métier pour affichage/debug
        return new Response(
          JSON.stringify({
            success: true,
            rules: {
              incoterms: Object.keys(INCOTERMS_MATRIX),
              evpConversion: EVP_CONVERSION,
              zones: Object.keys(DELIVERY_ZONES).map(k => ({
                code: k,
                name: DELIVERY_ZONES[k].name,
                multiplier: DELIVERY_ZONES[k].multiplier
              })),
              transitCountries: TRANSIT_COUNTRIES
            }
          }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      
      case 'validate_request': {
        const request = params as Partial<QuotationRequest>;
        const issues: string[] = [];
        
        if (!request.finalDestination) issues.push('Destination finale manquante');
        if (!isScenarioServicesOnly(request as QuotationRequest) && (!request.cargoValue || request.cargoValue <= 0)) issues.push('Valeur marchandise invalide');
        if (!request.incoterm) issues.push('Incoterm non spécifié');
        if (!request.transportMode) issues.push('Mode de transport non spécifié');
        
        if (request.containerType && !EVP_CONVERSION[request.containerType.toUpperCase()]) {
          issues.push(`Type conteneur inconnu: ${request.containerType}`);
        }
        
        if (request.incoterm && !INCOTERMS_MATRIX[normalizeIncoterm(request.incoterm) ?? request.incoterm.toUpperCase()]) {
          issues.push(`Incoterm inconnu: ${request.incoterm}`);
        }
        
        return new Response(
          JSON.stringify({
            success: issues.length === 0,
            isValid: issues.length === 0,
            issues,
            isTransit: request.finalDestination ? isTransitDestination(request.finalDestination) : false,
            transitCountry: request.finalDestination ? detectTransitCountry(request.finalDestination) : null
          }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      
      default:
        return new Response(
          JSON.stringify({ success: false, error: `Action inconnue: ${action}` }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
        );
    }
  } catch (error) {
    console.error('Quotation engine error:', error);
    return new Response(
      JSON.stringify({ 
        success: false, 
        error: error instanceof Error ? error.message : 'Erreur interne' 
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    );
  }
}
if (Deno.env.get("QUOTATION_ENGINE_DISABLE_SERVE") !== "1") Deno.serve(handleRequest);
