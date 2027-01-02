import { createClient } from 'jsr:@supabase/supabase-js@2';
import type { AuthResult } from './auth.ts';
import { assertAdditionsDistinctFromFreight, prepareCommercialQuote, reviseCommercialPreparation, type CommercialAction, type CommercialPreparation } from './commercial-preparation.ts';
import { composeCommercialSnapshot } from './commercial-snapshot.ts';
import { assertFreightContractsCurrent, assertFreightOfferCurrent, FREIGHT_REFUSALS, freightPurchaseOf, hasExportFreight, isLegacyExportFreight, type FreightReader } from './export-freight-price.ts';
import { respondOk } from './runtime.ts';

export const commercialUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
export function commercialClients(auth: AuthResult) {
  const url=Deno.env.get('SUPABASE_URL')!;
  return {user:createClient(url,Deno.env.get('SUPABASE_ANON_KEY')!,{auth:{persistSession:false},global:{headers:{Authorization:`Bearer ${auth.token}`}}}),
    service:createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}})};
}
export function commercialError(error: {code?: string;message?: string} | null): never {
  const message=error?.message ?? 'Commercial operation unavailable';
  throw Object.assign(new Error(message),{status:error?.code==='42501'?403:['40001','PT409'].includes(error?.code??'')?409:400});
}
type ServiceClient = ReturnType<typeof commercialClients>['service'];
const sourceLines = (draft: CommercialPreparation) => draft.source_snapshot.raw_lines;
const isConflict = (error: unknown): error is Error => error instanceof Error && (error as Error & {status?:number}).status===409;
const refusal=(message: string)=>Object.assign(new Error(message),{status:409});
// ───────────────────────────── Décision portant sur du fret export ─────────────────────────────
/**
 * La garantie est dans la base : commercial_store_v2 et commercial_create_version_v2 comparent les compteurs d'offre et de
 * contrat dans la transaction, puis inscrivent une issue définitive. Ici, l'application relit l'offre et le contrat avec sa
 * règle de prix. Son constat ne peut que durcir le résultat : il est transmis à la base, qui inscrit le refus.
 */
interface Mismatch { code: 'OFFER_CHANGED'|'CONTRACT_CHANGED'|'BASIS_MISSING'; message: string }
async function basisMismatch(service: ServiceClient,caseId: string,draft: CommercialPreparation): Promise<Mismatch|null> {
  const reader=service as unknown as FreightReader;
  const verdict=async(code: Mismatch['code'],check: ()=>Promise<void>)=>{ try { await check(); return null; } catch(error) { if(!isConflict(error)) throw error; return {code,message:error.message}; } };
  const lines=sourceLines(draft),legacy=(Array.isArray(lines)?lines:[]).some(line=>isLegacyExportFreight(line));
  return await verdict(legacy?'BASIS_MISSING':'OFFER_CHANGED',()=>assertFreightOfferCurrent(reader,caseId,lines))
    ?? await verdict('CONTRACT_CHANGED',()=>assertFreightContractsCurrent(reader,draft.lines.filter(line=>line.included).map(line=>line.sea_freight_sale)));
}
const REFUSED_DECISION='Cette décision a été refusée parce que sa base a changé. Le retour de l\'offre d\'origine ne la rétablit pas : relisez la base et prenez une nouvelle décision.';
const PENDING_DECISION='L\'enregistrement de cette décision n\'a pas été confirmé : relisez la base et prenez une nouvelle décision.';
/** Réponse des fonctions SQL. Un refus est une réponse, pas une erreur : une erreur aurait annulé son inscription. */
interface Outcome { outcome:'accepted'|'refused'|'undetermined'|'withdrawn';reason_code?:string|null;replay?:boolean;basis_issue?:string|null;revision?:unknown }
/** Un refus déjà inscrit rappelle qu'il est définitif ; un refus nouveau donne son motif. */
function assertDecided(result: Outcome,mismatch: Mismatch|null) {
  if(result.outcome==='accepted') return;
  if(result.outcome!=='refused') throw refusal(PENDING_DECISION);
  if(result.replay||result.reason_code==='DECISION_REFUSED') throw refusal(REFUSED_DECISION);
  throw refusal(mismatch&&mismatch.code===result.reason_code?mismatch.message:FREIGHT_REFUSALS[String(result.reason_code)]??REFUSED_DECISION);
}
export async function readCommercial(auth: AuthResult,caseId: string) {
  const {user,service}=commercialClients(auth);
  const result=await user.rpc('commercial_read',{p_case_id:caseId});
  if(result.error) commercialError(result.error);
  if(!result.data?.available) return result.data;
  const {freight_decision:decision,...state}=result.data;
  const fresh=()=>prepareCommercialQuote(caseId,state.source_version_id,state.snapshot);
  let draft: CommercialPreparation=state.draft ?? fresh(),decision_check: {usable:boolean;message:string|null}|null=null,based_on: string|null=state.head_id;
  const freight=hasExportFreight(sourceLines(draft));
  // Sans cette réponse, la protection de la base est absente : rien ne dit quelle décision est utilisable.
  if(freight&&!decision) throw Object.assign(new Error('Suivi des décisions de fret export indisponible : aucune décision ne peut être lue ni prise.'),{status:503});
  // Décision refusée ou non confirmée : elle reste à l'historique, mais n'est ni affichée comme décidée, ni reprise dans la suivante.
  if(freight) {
    based_on=decision.usable_id; if(based_on!==state.head_id) draft=decision.usable_draft ?? fresh();
    if(state.head_id) decision_check=decision.head_state==='usable'?{usable:true,message:null}:{usable:false,message:decision.head_state==='refused'?REFUSED_DECISION:PENDING_DECISION};
  }
  let air=null;
  if(draft.lines.some(line=>line.supplier&&!freightPurchaseOf(line.original))) {
    const r=await user.rpc('air_tariff_read',{p_case_id:caseId});
    if(r.error) commercialError(r.error);
    air=r.data;
  }
  // L'accès au dossier vient d'être vérifié par commercial_read ; cette relecture ne renvoie que son verdict.
  let sea_freight_check: {current:boolean;message:string|null}|null=null;
  if(freight) {
    const message=(await basisMismatch(service,caseId,draft))?.message??(decision.basis_issue?FREIGHT_REFUSALS[decision.basis_issue]??REFUSED_DECISION:null);
    sea_freight_check={current:message===null,message};
  }
  return {...state,draft,based_on,air,sea_freight_check,decision_check};
}
interface CommercialSaveRequest {
 case_id:string;source_version_id:string;operation_id:string;parent_id:string|null;source_hash:string;context_hash:string;
 operations:Array<{operation_id:string;action:CommercialAction}>;
}
export async function saveCommercial(auth: AuthResult,body: CommercialSaveRequest) {
  const {service}=commercialClients(auth);
  if(!commercialUuid(body.case_id)||!commercialUuid(body.source_version_id)||!commercialUuid(body.operation_id)
    || (body.parent_id!==null&&!commercialUuid(body.parent_id)) || !Array.isArray(body.operations) || !body.operations.length || body.operations.length>100
    || body.operations.some(e=>!commercialUuid(e.operation_id)||!e.action||typeof e.action.reason!=='string')) throw new Error('Commercial request invalid');
  const guard=await service.rpc('commercial_actor_guard',{p_actor:auth.user.id,p_case:body.case_id});
  if(guard.error) commercialError(guard.error);
  const existing=await service.from('quote_commercial_revisions').select('*').eq('id',body.operation_id).maybeSingle();
  if(existing.error) commercialError(existing.error);
  if(existing.data&&existing.data.case_id!==body.case_id) throw refusal('Cette opération appartient à un autre dossier.');
  let draft: CommercialPreparation=existing.data?.draft,mismatch: Mismatch|null=null,based_on: string|null=null;
  const args=()=>({p_id:body.operation_id,p_case:body.case_id,p_source:body.source_version_id,p_parent:body.parent_id,
    p_actor:auth.user.id,p_source_hash:body.source_hash,p_context_hash:body.context_hash,p_request:body.operations,p_draft:draft});
  const storeFreight=async()=>{
    const saved=await service.rpc('commercial_store_v2',{...args(),p_based_on:based_on,p_app_refusal:mismatch?.code??null});
    if(saved.error) commercialError(saved.error);
    const result=saved.data as Outcome; assertDecided(result,mismatch);
    // Relance d'une décision déjà acceptée : elle reste acceptée, mais sa base ne permet plus de version.
    if(result.basis_issue) throw refusal(mismatch?.message??FREIGHT_REFUSALS[result.basis_issue]??REFUSED_DECISION);
    return result.revision;
  };
  if(!existing.data) {
    const state=await readCommercial(auth,body.case_id);
    if(!state?.available) commercialError({code:'40001',message:'Source ou révision modifiée ; actualisez après avoir conservé votre saisie.'});
    draft=state.draft; based_on=state.based_on;
    const freight=hasExportFreight(sourceLines(draft));
    if(state.source_version_id!==body.source_version_id||state.head_id!==body.parent_id||state.source_hash!==body.source_hash||state.context_hash!==body.context_hash) {
      // Dossier modifié entre-temps : la base inscrit le refus, sauf si cette opération y est en réalité déjà enregistrée.
      if(freight) await storeFreight();
      commercialError({code:'40001',message:'Source ou révision modifiée ; actualisez après avoir conservé votre saisie.'});
    }
    if(freight&&(mismatch=await basisMismatch(service,body.case_id,draft))) return await storeFreight();
    if(draft.events.length+body.operations.length>1000) throw new Error('Historique maximal atteint ; nouvelle base requise');
    const seen=new Set<string>();
    for(const operation of body.operations) {
      if(seen.has(operation.operation_id)||draft.events.some(e=>e.operation_id===operation.operation_id)) throw new Error('Identifiant de décision déjà utilisé');
      seen.add(operation.operation_id);
      draft=reviseCommercialPreparation(draft,operation.action as CommercialAction,{expected_revision:draft.revision,operation_id:operation.operation_id,
        actor_id:auth.user.id,occurred_at:new Date().toISOString(),air:state.air,air_case_id:body.case_id});
    }
    // Validate a usable immutable client snapshot before accepting the revision.
    composeCommercialSnapshot(draft,body.operation_id);
  }
  if(hasExportFreight(sourceLines(draft))) { mismatch=await basisMismatch(service,body.case_id,draft); return await storeFreight(); }
  const saved=await service.rpc('commercial_store',args());
  if(saved.error) commercialError(saved.error);
  return saved.data;
}
/** Statut d'une version écartée avant les gardes SQL : son contenu reste intact et lisible, elle ne redevient jamais un succès. */
export const REFUSED_VERSION_STATUS='superseded';
/**
 * Relecture d'une version déjà créée. Une version refusée le reste, même si l'offre d'origine revient ;
 * une version dont la base a changé reste consultable, mais n'est plus annoncée comme une création réussie.
 */
export async function assertReplayable(version: {status?:string|null;version_number:number},check: ()=>Promise<void>) {
  if(version.status===REFUSED_VERSION_STATUS) throw refusal(`La version v${version.version_number} a été refusée ou remplacée : elle reste consultable, mais ne peut plus être utilisée. Reprenez la décision ou le calcul.`);
  try { await check(); }
  catch(error) { if(!isConflict(error)) throw error; throw refusal(`La version v${version.version_number} existe déjà et reste consultable, mais sa base a changé. ${error.message}`); }
}
/** Messages des gardes SQL posées sur les versions et les calculs. */
export const freightGuardMessage=(message: string|undefined): string|null=>{
  const found=/EXPORT_FREIGHT_(VERSIONS_SUSPENDED|DECISION_NOT_ACCEPTED|VERSION_WITHDRAWN|BASIS_CHANGED|PRICE_WITHOUT_DECISION)(?:: (\w+))?/.exec(message??'');
  if(!found) return null;
  if(found[1]==='BASIS_CHANGED') return FREIGHT_REFUSALS[found[2]]??REFUSED_DECISION;
  return found[1]==='VERSIONS_SUSPENDED'?'Création de versions de fret export suspendue pendant une opération technique. Aucune version n\'a été créée ; les versions existantes restent consultables.'
    :found[1]==='PRICE_WITHOUT_DECISION'?'Prix de vente du fret sans décision enregistrée : aucune version n\'a été créée.':REFUSED_DECISION;
};
export async function generateCommercialVersion(auth: AuthResult,caseId: unknown,revisionId: unknown,correlationId: string): Promise<Response> {
  if(!commercialUuid(caseId)||!commercialUuid(revisionId)) throw new Error('Révision commerciale requise');
  const {service}=commercialClients(auth);
  const guard=await service.rpc('commercial_actor_guard',{p_actor:auth.user.id,p_case:caseId});
  if(guard.error) commercialError(guard.error);
  const read=await service.from('quote_commercial_revisions').select('id,case_id,draft').eq('id',revisionId).eq('case_id',caseId).single();
  if(read.error||!read.data) commercialError(read.error);
  const draft: CommercialPreparation=read.data.draft,freight=hasExportFreight(sourceLines(draft));
  const prior=await service.from('quotation_versions').select('id').eq('commercial_revision_id',revisionId).eq('case_id',caseId).maybeSingle();
  if(prior.error) commercialError(prior.error);
  // Une version déjà créée reste ce qu'elle est ; une nouvelle ne compte jamais deux fois le fret.
  if(!prior.data) assertAdditionsDistinctFromFreight(draft);
  const mismatch=freight?await basisMismatch(service,caseId,draft):null;
  const base={p_revision:revisionId,p_actor:auth.user.id,p_snapshot:composeCommercialSnapshot(draft,revisionId)};
  const result=freight?await service.rpc('commercial_create_version_v2',{...base,p_app_refusal:mismatch?.code??null}):await service.rpc('commercial_create_version',base);
  if(result.error) { const message=freightGuardMessage(result.error.message); if(message) throw refusal(message); commercialError(result.error); }
  const value=result.data;
  if(freight) {
    if(value.outcome==='withdrawn') throw refusal(`La version v${value.version_number} a été refusée : elle reste consultable, mais ne peut plus être utilisée. Prenez une nouvelle décision.`);
    assertDecided(value,mismatch);
    if(value.basis_issue) throw refusal(`La version v${value.version_number} existe déjà et reste consultable, mais sa base a changé. ${mismatch?.message??FREIGHT_REFUSALS[value.basis_issue]??REFUSED_DECISION}`);
  }
  return respondOk({version_id:value.version_id,version_number:value.version_number,idempotent:value.idempotent,snapshot:value.snapshot,status_after:value.status_after,
    case_id:caseId,commercial_revision_id:revisionId,total_ht:value.snapshot.totals.total_ht,total_ttc:value.snapshot.totals.total_ttc,currency:'XOF'},correlationId);
}
