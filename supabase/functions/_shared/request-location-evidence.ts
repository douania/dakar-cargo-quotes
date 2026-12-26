import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { decodeEmailQuoteView, splitEmailQuoteContext } from './email-quote-context.ts';
import { sourceSha256 } from './email-fact-revisions.ts';
import { ambiguousAirportRoles } from './thread-intent-location-reservations.ts';
import {normalizeContainerInventory,inspectContainerText} from './container-designation.ts';
import {cityWithCountry,deliveryCityName} from './lot-destination.ts';

/** Both replacement and clearing retain the exact old rows before the existing RPC. */
export async function replaceRequestLinesWithEvidence(client:SupabaseClient,args:{
 caseId:string;actorId:string;lines:unknown[];proposedLines:unknown[];mode:string;
}) {
 const previous=await client.from('quote_request_lines').select('*',{count:'exact'}).eq('case_id',args.caseId);
 if(previous.error || !Array.isArray(previous.data) || previous.count!==previous.data.length)throw new Error('Previous line evidence unavailable or incomplete');
 const retained=await client.from('case_timeline_events').insert({case_id:args.caseId,event_type:'case_reasoning_v1',actor_type:'system',actor_user_id:args.actorId,
  event_data:{kind:'quote_line_location_review',version:1,mode:args.mode,previous_lines:previous.data || [],proposed_lines:args.proposedLines}});
 if(retained.error)throw new Error('Request line evidence could not be retained');
 return await client.rpc('replace_quote_request_lines',{p_case_id:args.caseId,p_lines:args.lines});
}

export interface LocationSource {id:string;kind:'email'|'attachment'|'document';text:string;sourceHash?:string;emailId?:string|null;contextExcerpt?:string;}
export interface LocationClaim {
 key:string;value:unknown;sourceExcerpt?:string;sourceEmailId?:string;sourceAttachmentId?:string;
 sourceType?:string;validated?:boolean;
}
export interface LocationProof {
 key:string;rawValue:unknown;excerpt:string;role:string;status:'accepted'|'rejected';reason:string;
 sources:Array<{id:string;kind:LocationSource['kind'];sha256:string}>;
 locationId:string|null;locationType:string|null;
}
// Evidence comparison view only: decode valid UTF8 byte sequences retained as
// Latin-1 codepoints by legacy mail ingestion. Raw source and its hash stay intact.
const evidenceText=(value:string)=>value.replace(/[\u00c2-\u00f4][\u0080-\u00bf]+/g,bytes=>{
 try{return new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(bytes,c=>c.charCodeAt(0)));}catch{return bytes;}
}).normalize('NFC');
const normalize=(value:string)=>evidenceText(value).toUpperCase().replace(/\s+/g,' ').trim();
const regexLiteral=(value:string)=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const countryText=(value:string)=>normalize(value).normalize('NFD').replace(/\p{M}/gu,'');
// One explicitly labelled address line only. A city mentioned in a street or
// signature is not the final city; country and terminal position must agree.
const addressBlocks=(value:string)=>[...value.matchAll(/(?:^|\n)[ \t]*(?:delivery address|delivery adress|adresse de livraison)[ \t]*:[ \t]*(?:\r?\n[ \t]*)?([^\r\n]+)/gi)];
async function explicitAddressCity(client:SupabaseClient,value:string,excerpt:string,sources:LocationSource[]):Promise<string|null>{
 const proposed=addressBlocks(excerpt);
 if(proposed.length>1||/\b(?:pickup|billing|collection)\s+address\b/i.test(excerpt))return null;
 // Bind a whole address line, never a city substring, to one exact labelled
 // context in one source. Repeated lines or competing delivery blocks are ambiguous.
 const blocks=sources.flatMap(s=>addressBlocks(s.text).filter(block=>s.contextExcerpt===undefined||normalize(s.contextExcerpt).includes(normalize(block[0]))).map(block=>({source:s,block})));
 if(blocks.length!==1)return null;
 const {source,block}=blocks[0];
 const complete=proposed.length===1&&normalize(block[0])===normalize(proposed[0][0]);
 const bare=proposed.length===0&&normalize(block[1])===normalize(excerpt)&&
  source.text.split(/\r?\n/).filter(line=>normalize(line)===normalize(excerpt)).length===1;
 if(!complete&&!bare)return null;
 const line=block[1];
 if(/\b(?:or|ou|not|never|via|transshipment)\b|\bn['’]est\s+pas\b/i.test(line))return null;
 const {data,error,count}=await client.from('location_aliases')
  .select('locations_reference!inner(id,canonical_name,location_type,is_active,country_code,country_name)',{count:'exact'})
  .eq('normalized_alias',normalize(value)).eq('locations_reference.is_active',true);
 if(error||!Array.isArray(data))throw new Error('Location reference unavailable: '+(error?.message || 'invalid response'));
 if(count!==data.length)throw new Error('Location reference incomplete');
 const refs=data.flatMap(r=>Array.isArray(r.locations_reference)?r.locations_reference:[r.locations_reference]);
 if(refs.some(r=>!r?.is_active||typeof r.country_code!=='string'||!r.country_code.trim()||typeof r.country_name!=='string'||!r.country_name.trim()))return null;
 const countries=new Set(refs.map(r=>r.country_code).filter(Boolean));
 if(countries.size!==1)return null;
 const countryNames=[...new Set(refs.flatMap(r=>[r.country_name,r.country_code]).filter((v):v is string=>typeof v==='string'&&!!v))];
 if(!countryNames.length)return null;
 const tail=new RegExp('(?:(?:^|[,–-]\\s*)(?:BP\\s*)?|\\bBP\\s*)'+regexLiteral(countryText(value))+
  '(?:\\s*[,–-]\\s*|\\s+)(?:'+countryNames.map(n=>regexLiteral(countryText(n))).join('|')+')'+
  '(?:\\s*[/,–-]?\\s*\\d{3,10})?\\s*$','i');
 return tail.test(countryText(line))?block[0].replace(/^\n/,''):null;
}
/** Recover a bounded raw line span from the already proven comparison view.
 * Do not rewrite bytes or pass model Unicode into the raw-excerpt revision guard. */
function rawLocationExcerpt(text:string,excerpt:string):string|null{
 const target=normalize(excerpt),at=target?normalize(text).indexOf(target):-1;if(at<0)return null;
 // Two linear passes, no quadratic line-window search on large documents.
 // Each comparison grapheme retains its original raw boundaries.
 let offset=0,start:number|undefined,space=true;
 for(const chunk of text.matchAll(/(?:[\u00c2-\u00f4][\u0080-\u00bf]+|[^\s])\p{M}*|\s+/gu)){
  let part=evidenceText(chunk[0]).toUpperCase();
  if(/^\s+$/.test(part)){if(space)continue;part=' ';space=true;}else space=false;
  const next=offset+part.length;
  if(start===undefined&&at<next)start=chunk.index;
  if(start!==undefined&&at+target.length<=next){
   const raw=text.slice(start,chunk.index+chunk[0].length);
   return raw.length<=2000&&normalize(raw)===target?raw:null;
  }
  offset=next;
 }
 return null;
}

/** Bind every independently proven declaration; the established ordered writer
 * decides between emails. No fallback to an unbound fact after a binding refusal.
 * Manual documents retain journal provenance, never a fabricated email FK. */
export async function bindAcceptedLocationProof<T extends LocationClaim>(claim:T,proof:LocationProof,sources:LocationSource[]):Promise<Array<T & LocationClaim>>{
 if(proof.status!=='accepted'||proof.key!==claim.key||proof.rawValue!==claim.value)return [];
 if(manual(claim))return [claim];
 if(!proof.sources.length||new Set(proof.sources.map(s=>s.kind+':'+s.id)).size!==proof.sources.length)return [];
 const bound:Array<T & LocationClaim>=[];
 for(const reference of proof.sources){
  const matches=sources.filter(s=>s.id===reference.id&&s.kind===reference.kind);
  if(matches.length!==1)return [];
  const source=matches[0],excerpt=rawLocationExcerpt(source.text,proof.excerpt);
  if(!excerpt||reference.sha256!==(source.sourceHash || await sourceSha256(source.text)))return [];
  if(claim.sourceAttachmentId&&claim.sourceAttachmentId!==source.id)return [];
  if(claim.sourceEmailId&&claim.sourceEmailId!==(source.kind==='email'?source.id:source.emailId))return [];
  if(source.kind==='attachment'&&!source.emailId)return [];
  bound.push({...claim,sourceEmailId:source.kind==='email'?source.id:source.kind==='attachment'?source.emailId!:undefined,
   sourceAttachmentId:source.kind==='attachment'?source.id:undefined,sourceExcerpt:excerpt});
 }
 return bound;
}

/** Known source ambiguity is an operator decision, independently of AI recall.
 * Only a current protected choice or a proven current explicit role resolves it.
 * A code alone, an old automatic assertion, or a role for another code cannot. */
export function unresolvedAirportRoles(sources:LocationSource[],proofs:LocationProof[],current:Array<Record<string,unknown>>):string[]{
 const codes=[...new Set(sources.flatMap(s=>ambiguousAirportRoles(s.text).map(r=>r.code)))];
 return codes.filter(code=>{
  const roles=current.filter(f=>f.is_current!==false&&['routing.origin_airport','routing.destination_airport'].includes(String(f.fact_key))&&
   normalize(String(f.value_text || ''))===code&&(f.is_validated===true||['operator','manual_input','operator_correction'].includes(String(f.source_type))||
    proofs.some(p=>p.status==='accepted'&&p.reason==='explicit_transport_role'&&p.key===f.fact_key&&normalize(String(p.rawValue))===code&&
     !!f.source_excerpt&&normalize(String(f.source_excerpt)).includes(normalize(p.excerpt))&&
     p.sources.some(s=>s.kind==='email'?s.id===f.source_email_id:s.kind==='attachment'&&s.id===f.source_attachment_id))))
   .map(f=>String(f.fact_key));
  return new Set(roles).size!==1;
 });
}

export const locationOwnText=(raw:string)=>splitEmailQuoteContext(decodeEmailQuoteView(raw,x=>x)).ownText;
export const isLocationKey=(key:string)=>/^routing\.(?:origin_port|destination_port|origin_airport|destination_airport|destination_city|final_destination)$/.test(key);
const portKey=(key:string)=>/_(?:port|airport)$/.test(key);
const manual=(claim:LocationClaim)=>claim.validated===true||['operator','manual_input','operator_correction'].includes(claim.sourceType || '');

/** Type and transport role are independent. A maritime stop after "via" is not a POD. */
export async function assessLocationClaim(client:SupabaseClient,claim:LocationClaim,sources:LocationSource[]):Promise<LocationProof>{
 const value=typeof claim.value==='string'?claim.value.trim():'';
 const excerpt=(claim.sourceExcerpt || '').trim();
 const matches=sources.filter(s=>(claim.sourceAttachmentId?s.kind!=='email'&&s.id===claim.sourceAttachmentId&&(!claim.sourceEmailId||s.emailId===claim.sourceEmailId):
  !claim.sourceEmailId||s.kind==='email'&&s.id===claim.sourceEmailId)&&excerpt&&normalize(s.text).includes(normalize(excerpt)));
 const proof:LocationProof={key:claim.key,rawValue:claim.value,excerpt,role:'unknown',status:'rejected',reason:'source_not_proven',
  sources:await Promise.all(matches.map(async s=>({id:s.id,kind:s.kind,sha256:s.sourceHash || await sourceSha256(s.text)}))),
  locationId:null,locationType:null};
 if(!value)return {...proof,reason:'empty_location'};
 if(!manual(claim)&&(!matches.length||!normalize(excerpt).includes(normalize(value))))return proof;
 if(!portKey(claim.key)){
  const delivery=/(?:place of delivery|final destination|delivery destination|destination finale|lieu de livraison)\s*:\s*([^\n;]+)/gi;
  const own=excerpt;
  const declared=[...own.matchAll(delivery)].some(m=>normalize(m[1].split(/\s+via\s+/i)[0].split(',')[0])===normalize(value));
  const address=!manual(claim)&&!declared?await explicitAddressCity(client,value,excerpt,matches):null;
  return {...proof,excerpt:address??proof.excerpt,role:'final_delivery_city',status:manual(claim)||declared||address?'accepted':'rejected',reason:manual(claim)?'operator_decision':declared?'explicit_final_delivery':address?'explicit_delivery_address':'delivery_role_not_proven'};
 }
 if(/\b(?:via|transshipment|transhipment|transbordement|or|ou)\b|[;/\n]/i.test(value))return {...proof,reason:'composite_location'};
 const {data,error}=await client.from('location_aliases')
  .select('locations_reference!inner(id,canonical_name,location_type,is_active,country_code,country_name)')
  .eq('normalized_alias',normalize(value)).eq('locations_reference.is_active',true);
 if(error||!Array.isArray(data))throw new Error('Location reference unavailable: '+(error?.message || 'invalid response'));
 const locations=data.flatMap(row=>Array.isArray(row.locations_reference)?row.locations_reference:[row.locations_reference])
  .filter(r=>r?.is_active);
 const unique=new Map(locations.map(r=>[r.id || r.canonical_name,r]));
 if(unique.size!==1)return {...proof,reason:unique.size?'ambiguous_location':'unknown_location'};
 const location=[...unique.values()][0],expected=claim.key.endsWith('_airport')?'air':'sea';
 proof.locationId=location.id??null;proof.locationType=location.location_type;
 if(location.location_type!==expected)return {...proof,reason:'location_type_mismatch'};
 const origin=claim.key.includes('origin_');
 const role=expected==='sea'?(origin?'port_of_loading':'port_of_discharge'):(origin?'departure_airport':'arrival_airport');
 if(manual(claim))return {...proof,role,status:'accepted',reason:'operator_decision'};
 // A shipping field is an arrival role only when it names an AIRPORT.
 // It does not supply an inland city, a shipment direction or a service package.
 if(expected==='air'&&!origin){
  const field=/(?:^|[\n;])\s*(?:[-•]\s*)?(Ship\s+to\s*:\s*([^\n;]+))/gi;
  const shown=[...excerpt.matchAll(field)];
  const contexts=matches.map(s=>s.text);
  const declared=contexts.flatMap(text=>[...text.matchAll(field)].map(m=>({m,text})));
  const uncertain=/[?/]|\b(?:or|ou|and|et|no|not|never|if|whether|possible|possibly|maybe|perhaps|tentative|proposed|transshipment|transhipment|transbordement|may|might|could|should|unless|unconfirmed|pending|TBC|TBD)\b|\b(?:to\s+be\s+confirmed|subject\s+to)\b|\bn['’]est\s+pas\b/i;
  // Include unlabelled continuations/reservations, stopping at the next field
  // or blank line. A short model excerpt cannot hide "or ADD" / "not confirmed".
  const fieldBlock=(text:string,m:RegExpMatchArray)=>{
   const start=m.index!+m[0].indexOf(m[1]);let end=start+m[1].length;
   for(const part of text.slice(end).matchAll(/([;\n])([^;\n]*)/g)){
    if(!part[2].trim()||/^\s*(?:[-•]\s*)?[\p{L}][\p{L}\p{N} _/()-]{0,60}\s*:/u.test(part[2]))break;
    end=start+m[1].length+part.index!+part[0].length;
   }
   return text.slice(start,end);
  };
  const airport=new RegExp('^'+regexLiteral(value)+'\\s+airport(?:\\s|$|[,.()])','i');
  const sameAirport=new RegExp('^'+regexLiteral(value)+'(?:$|[,\\s])','i');
  const otherArrival=contexts.flatMap(text=>[...text.matchAll(/(?:^|[\n;])\s*(?:[-•]\s*)?((?:Arrival airport|Destination airport|Airport of arrival|Airport of destination)\s*[:=-]?\s*([^\n;]+))/gi)].map(m=>({m,text})));
  const conflicting=otherArrival.some(({m,text})=>!sameAirport.test(m[2].trim())||uncertain.test(fieldBlock(text,m)));
  const bound=declared.length===1?fieldBlock(declared[0].text,declared[0].m):'';
  if(shown.length===1&&declared.length===1&&airport.test(shown[0][2].trim())&&!uncertain.test(bound)&&!conflicting&&
    normalize(declared[0].m[1]).startsWith(normalize(shown[0][1]))){
   return {...proof,role,status:'accepted',reason:'explicit_transport_role',excerpt:declared[0].m[1]};
  }
 }
 const context=excerpt;
 const prefix=expected==='sea'?(origin?'(?:POL|Port of loading|Loading port|Port d.embarquement)':'(?:POD|Port of discharge|Discharge port|Port de d.chargement)'):
  (origin?'(?:Departure airport|Origin airport|Airport of departure)':'(?:Arrival airport|Destination airport|Airport of arrival|Airport of destination)');
 const clauses=[...context.matchAll(new RegExp('\\b'+prefix+'\\s*[:=-]?\\s*([^\\n;]+)','gi'))];
 const affirmative=(label:string)=>!/[/]|\b(?:or|ou|and|et|not|never|transshipment|transhipment|transbordement)\b|\bn['’]est\s+pas\b/i.test(label);
 const boundClauses=matches.flatMap(s=>[...s.text.matchAll(new RegExp('(?:^|[\\n;])\\s*(?:[-•]\\s*)?'+prefix+'\\s*[:=-]?\\s*([^\\n;]+)','gi'))]);
 const match=clauses.find(m=>{
  const label=normalize(m[1]),name=normalize(value);
  return (label===name||label.startsWith(name+',')||label.startsWith(name+' '))&&
    affirmative(m[0])&&boundClauses.some(bound=>affirmative(bound[0])&&normalize(bound[0]).includes(normalize(m[0])));
 });
 if(match&&clauses.length===1)return {...proof,role,status:'accepted',reason:'explicit_transport_role',excerpt:match[0]};
 // AOD is used ambiguously by existing mail prompts (departure/destination).
 // Keep the sourced airport proposal and reserve its role for the operator.
 const aod=new RegExp('(?:^|[\\n;])\\s*AOD\\s*:\\s*'+regexLiteral(value)+'\\s*(?=$|[\\n;])','i');
 if(expected==='air'&&aod.test(excerpt))return {...proof,reason:'ambiguous_airport_role'};
 const other=/\b(?:transshipment|transhipment|transbordement)\b/i.test(excerpt)?'ocean_transshipment':/\bvia\b/i.test(excerpt)?'sea_gateway_unspecified':'unknown';
 return {...proof,role:other,reason:'transport_role_not_proven'};
}

export async function validateLineLocations(client:SupabaseClient, facts:Array<Record<string,unknown>>, sources:LocationSource[], excerpt:string){
 const accepted:Array<Record<string,unknown>>=[],proofs:LocationProof[]=[];
 const lineSources=excerpt.trim()?sources.filter(s=>normalize(s.text).includes(normalize(excerpt))):[];
 for(const fact of facts){
  if(typeof fact.key!=='string'||!isLocationKey(fact.key)){accepted.push(fact);continue;}
  const fieldExcerpt=typeof fact.sourceExcerpt==='string'?fact.sourceExcerpt:excerpt;
  const withinLine=!!excerpt.trim()&&normalize(excerpt).includes(normalize(fieldExcerpt));
  // A lot cannot borrow the role label from another lot in the same source.
  const scopedSources=withinLine?lineSources.map(s=>({...s,contextExcerpt:excerpt})):[];
  let assessed=await assessLocationClaim(client,{key:fact.key,value:fact.value,sourceExcerpt:fieldExcerpt},scopedSources);
  // Lot 2.2 bis (F10): "Thiès, Sénégal" names one city and its country. The city alone goes through
  // the same proof; the raw proposal stays in the evidence and nothing else is relaxed.
  const named=assessed.reason==='delivery_role_not_proven'?cityWithCountry(fact.value):null;
  if(named){
   const city=await assessLocationClaim(client,{key:fact.key,value:named.city,sourceExcerpt:fieldExcerpt},scopedSources);
   if(city.status==='accepted')assessed={...city,rawValue:fact.value};
  }
  const proof:LocationProof=withinLine?assessed:{...assessed,status:'rejected',reason:'outside_line_evidence'};
  proofs.push(proof);
  if(proof.status==='accepted')accepted.push({...fact,...(named?{value:deliveryCityName(fact.value)}:{}),location_evidence:proof});
 }
 return {facts:accepted,proofs};
}

/** Read only, before a run/status change. Historical lines and canonical facts
 * pass the same type/role checks after the established lot merge. */
export async function pricingLocationPreflight(client:SupabaseClient,caseId:string,requestType:string,
 merge:(global:Record<string,unknown>[],lot:Record<string,unknown>[])=>Record<string,unknown>[],threadId?:string|null):Promise<string[]>{
 const lineRead=await client.from('quote_request_lines').select('*',{count:'exact'}).eq('case_id',caseId);
 if(lineRead.error||!Array.isArray(lineRead.data)||lineRead.count!==lineRead.data.length)throw new Error('Pricing route collection unavailable or incomplete');
 const lines=lineRead.data as Record<string,unknown>[];
 if(/AIR/.test(requestType)&&!(lines.length>=2&&lines.some(l=>/SEA/.test(String(l.request_type_hint || '')))))return [];
 const factRead=await client.from('quote_facts').select('*',{count:'exact'}).eq('case_id',caseId).eq('is_current',true)
  .in('fact_key',['routing.origin_port','routing.destination_port','routing.origin_airport','routing.destination_airport','routing.destination_city','routing.final_destination','cargo.containers']);
 if(factRead.error||!Array.isArray(factRead.data)||factRead.count!==factRead.data.length)throw new Error('Pricing route collection unavailable or incomplete');
 const globals=factRead.data as Record<string,unknown>[];
 const problems:string[]=[];
 async function sourcesFor(id:string,kind:LocationSource['kind']):Promise<LocationSource[]>{
  const table=kind==='email'?'emails':kind==='document'?'case_documents':'email_attachments';
  const {data,error}=await client.from(table).select('*').eq('id',id).maybeSingle();
  if(error||!data)throw new Error('Pricing route source unavailable');
  if(threadId!==undefined&&kind==='email'&&data.thread_ref!==threadId)throw new Error('Pricing route source belongs to another thread');
  if(kind==='email'&&(!data.from_address||/@sodatra\.(?:sn|com)$/i.test(String(data.from_address).trim())))throw new Error('Pricing route inbound source not proven');
  if(kind==='document'&&data.case_id!==caseId)throw new Error('Pricing route document belongs to another case');
  if(kind==='document'&&['quotation_draft','quotation_sent','internal_note','devis','proforma_sent'].includes(data.document_type))throw new Error('Pricing route internal document is not a client source');
  if(kind==='attachment'){
   const parent=await client.from('emails').select('thread_ref,from_address').eq('id',data.email_id).maybeSingle();
   if(parent.error||!parent.data||(threadId!==undefined&&parent.data.thread_ref!==threadId))throw new Error('Pricing route attachment belongs to another thread');
   if(!parent.data.from_address||/@sodatra\.(?:sn|com)$/i.test(String(parent.data.from_address).trim()))throw new Error('Pricing route inbound source not proven');
  }
  return [{id,kind,emailId:kind==='attachment'?data.email_id:null,text:kind==='email'?locationOwnText(String(data.body_text || '')):String(data.extracted_text || data.extracted_data?.text_content || ''),
   sourceHash:await sourceSha256(kind==='email'?String(data.body_text || ''):String(data.extracted_text || data.extracted_data?.text_content || ''))}];
 }
 const targets=lines.length>=2?lines:[null];
 for(const line of targets){
  const own=line&&Array.isArray(line.extracted_facts_json)?line.extracted_facts_json as Record<string,unknown>[]:[];
  const rawValidation=line&&line.meta_json&&typeof line.meta_json==='object'&&!Array.isArray(line.meta_json)?(line.meta_json as Record<string,unknown>).routing_validation:null;
  if(Array.isArray(rawValidation)&&rawValidation.some(p=>p?.status==='rejected'))problems.push('LOT_'+line!.line_index+':rejected_location_proposal');
  const effective=line?merge(globals,own):globals;
  for(const fact of effective){
   const key=String(fact.fact_key || '');
   if(key==='cargo.containers'){
    let value=fact.value_json??fact.value_text;
    if(typeof value==='string'){const text=value;try{value=JSON.parse(text);}catch{const parsed=inspectContainerText(text,true);value=parsed.issues.length?null:parsed.containers;}}
    const inventory=normalizeContainerInventory(value);
    if(inventory.status!=='valid')problems.push((line?'LOT_'+line.line_index+':':'')+key+':'+inventory.reason);
    continue;
   }
   if(!/_(port|airport)$/.test(key))continue;
   const override=own.find(f=>f.key===key);
   const saved=override?.location_evidence as LocationProof|undefined;
   const sources:LocationSource[]=[];
   if(saved?.sources?.length)for(const s of saved.sources){
    const loaded=await sourcesFor(s.id,s.kind);
    if(loaded[0].sourceHash!==s.sha256)throw new Error('Pricing route source changed');
    sources.push(...loaded);
   }
   else if(fact.source_attachment_id)sources.push(...await sourcesFor(String(fact.source_attachment_id),'attachment'));
   else if(fact.source_email_id)sources.push(...await sourcesFor(String(fact.source_email_id),'email'));
   if(override){
    const lineExcerpt=String(line?.source_excerpt || line?.segment_text || ''),fieldExcerpt=saved?.excerpt || String(override.sourceExcerpt || '');
    if(!lineExcerpt.trim()||!fieldExcerpt.trim()||!normalize(lineExcerpt).includes(normalize(fieldExcerpt))||!sources.some(s=>normalize(s.text).includes(normalize(lineExcerpt)))){
     problems.push('LOT_'+line!.line_index+':'+key+':outside_line_evidence');continue;
    }
   }
   const proof=await assessLocationClaim(client,{key,value:fact.value_text??fact.value_json,sourceExcerpt:saved?.excerpt || String(fact.source_excerpt || ''),
    sourceType:override?'ai_extraction':String(fact.source_type || ''),validated:!override&&fact.is_validated===true},sources);
   if(proof.status!=='accepted')problems.push((line?'LOT_'+line.line_index+':':'')+key+':'+proof.reason);
  }
 }
 return [...new Set(problems)];
}
