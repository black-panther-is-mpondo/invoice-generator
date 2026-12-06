import Dexie from 'dexie';
import type {ZodType} from 'zod';
import type { IndexableType } from 'dexie';
import { BACKUP_RECORD_LIMIT } from '../../application/backup';
import { aggregateMoney, postedAmount } from '../../domain/money';
import { recurringBatch } from '../../domain/recurring';
import { calculateStages } from '../../domain/staged-project';
import { canonicalJson } from './core';
import { decode, failure, storedDomain } from './database';
import { normalizedName, directoryUpgrades } from './directory';
import { checkDocumentOwner, checkReceiptInputs, checkReceiptLinks, findReceipt, findReversal } from './documents';
import { equal, invoiceDocument, invoiceLines, invoiceObligation, liveAllocation, periodObligation, projectContext } from './graph';
import type { GraphQuery, GraphReader } from './graph-reader';
import { scheduleOf } from './recurrence';
import { schemas, stores } from './schema';
import type { Row, Store } from './schema';

export type Snapshot = {[K in Store]:Row<K>[]};
export const tableNames=Object.keys(stores) as Store[];
export const recordTables=tableNames.filter(k=>k!=='document_blobs');
export function emptySnapshot():Snapshot {
  return Object.fromEntries(tableNames.map(k=>[k,[]])) as Snapshot;
}
const declarations={...stores,...directoryUpgrades[0]!.stores};
function keyOf(row:unknown,index:string):IndexableType|undefined{
  const fields=index.startsWith('[')?index.slice(1,-1).split('+'):[index];
  const values=fields.map(field=>field.split('.').reduce<unknown>((value,part)=>
    value&&typeof value==='object'?(value as Record<string,unknown>)[part]:undefined,row));
  if(values.some(value=>typeof value!=='string'&&typeof value!=='number'))return undefined;
  return (fields.length===1?values[0]:values) as IndexableType;
}
function entries<K extends Store>(snapshot:Snapshot,table:K):Row<K>[] {
  return snapshot[table];
}

export function decodeRecords(raw:Record<string,unknown>):Snapshot{
  const snapshot=emptySnapshot();
  let count=0;
  if(Object.keys(raw).length!==recordTables.length)failure('validation','backup record collections');
  for(const table of recordTables){
    const rows=raw[table];
    if(!Array.isArray(rows))failure('validation','backup table '+table);
    count+=rows.length;
    if(count>BACKUP_RECORD_LIMIT)failure('validation','backup record limit');
    // Decode each row through the same schema as the live adapter.
    const target=snapshot[table] as Row<Store>[];
    for(const row of rows)target.push(decode(schemas[table] as ZodType<Row<Store>>,row,'backup '+table));
  }
  return snapshot;
}

/** Read-only index emulation for the specific queries used by existing
 * graph validators; no temporary IndexedDB or writes before review. */
export function snapshotReader(snapshot:Snapshot):GraphReader{
  const maps=new Map<Store,Map<string,Row<Store>>>();
  const indexes=new Map<string,{key:IndexableType;row:Row<Store>}[]>();
  for(const table of tableNames){
    const rows=entries(snapshot,table);
    const byId=new Map<string,Row<Store>>();
    for(const row of rows){
      if(byId.has(row.id))failure('conflict','duplicate backup primary key');
      byId.set(row.id,row);
    }
    maps.set(table,byId);
    for(const spec of declarations[table].split(',').slice(1)){
      const unique=spec.startsWith('&');
      const index=spec.replace(/^&/,'');
      const values=rows.flatMap(row=>{const key=keyOf(row,index);return key===undefined?[]:[{key,row}];});
      values.sort((a,b)=>Dexie.cmp(a.key,b.key)||Dexie.cmp(a.row.id,b.row.id));
      if(unique&&values.some((entry,i)=>i>0&&Dexie.cmp(entry.key,values[i-1]!.key)===0))failure('conflict','duplicate backup index '+table);
      indexes.set(table+':'+index,values);
    }
  }
  function owned<K extends Exclude<Store,'businesses'>>(table:K,raw:unknown,businessId:string):Row<K>{
    if(!raw)failure('not_found','backup '+table);
    const row=raw as Row<K>;
    if(row.businessId!==businessId)failure('scope_mismatch','backup '+table);
    return row;
  }
  function query<K extends Store>(table:K,index:string,lower:IndexableType,upper:IndexableType,incLower:boolean,incUpper:boolean):GraphQuery<Row<K>>{
    const values=indexes.get(table+':'+index);
    if(!values)failure('validation','unknown snapshot index');
    let start=0,end=values.length;
    while(start<end){const middle=(start+end)>>>1;const cmp=Dexie.cmp(values[middle]!.key,lower);
      if(cmp<0||(!incLower&&cmp===0))start=middle+1;else end=middle;}
    let limit=Number.MAX_SAFE_INTEGER;
    function result(){
      const rows:Row<K>[]=[];
      for(let i=start;i<values!.length&&rows.length<limit;i++){
        const entry=values![i]!;
        const cmp=Dexie.cmp(entry.key,upper);if(cmp>0||(!incUpper&&cmp===0))break;
        rows.push(entry.row as Row<K>);
      }
      return rows;
    }
    return {limit(count){limit=count;return this;},async toArray(){return result();},async first(){limit=1;return result()[0];}};
  }
  return {
    owned,
    async getOwned(table,id,businessId){return owned(table,maps.get(table)?.get(id),businessId);},
    rows(table){return {where(index){return {
      equals(value){return query(table,index,value,value,true,true);},
      between(lower,upper,incLower=true,incUpper=false){return query(table,index,lower,upper,incLower,incUpper);},
    };}};},
  };
}

export function sequenceKey(row:{kind:string;year:number}){return row.kind+':'+row.year;}

export async function validateSnapshot(snapshot:Snapshot){
  if(snapshot.businesses.length!==1||snapshot.settings.length!==1)failure('validation','one active business required');
  const business=snapshot.businesses[0]!;
  const settings=snapshot.settings[0]!;
  if(business.activeKey!=='active'||business.archivedAt||settings.businessId!==business.id)failure('validation','backup business scope');
  const db=snapshotReader(snapshot);
  const businessId=business.id;
  for(const table of tableNames){
    if(table==='businesses')continue;
    for(const row of snapshot[table])if(row.businessId!==businessId)failure('scope_mismatch','backup '+table);
  }
  async function logo(id:string|undefined){if(id&&(await db.getOwned('documents',id,businessId)).kind!=='logo')failure('corrupt_record','backup logo reference');}
  await logo(business.logoId);
  for(const table of ['customers','services'] as const){
    for(const row of snapshot[table]){
      if(row.visibility!==(row.archivedAt?'archived':'active')||row.searchName!==normalizedName(row.name))
        failure('corrupt_record','backup directory index');
    }
  }
  const sequences=new Map(snapshot.document_sequences.map(row=>[sequenceKey(row),row]));
  const blobs=new Map(snapshot.document_blobs.map(row=>[row.id,row]));
  for(const document of snapshot.documents){
    await checkDocumentOwner(db,document);
    const blob=blobs.get(document.id);
    if(document.artifact==='original'){
      if(!blob||blob.blob.size!==document.byteLength||blob.blob.type!==document.mime)failure('corrupt_record','backup original');
      blobs.delete(document.id);
    }else if(blob)failure('corrupt_record','unexpected backup original');
    if(document.kind!=='logo'){
      const sequence=sequences.get(sequenceKey({kind:document.kind,year:document.year!}));
      if(!sequence||(!sequence.exhausted&&sequence.next!<=document.sequence!))failure('corrupt_record','backup sequence high-water');
    }
  }
  if(blobs.size)failure('corrupt_record','orphan backup blob');
  for(const project of snapshot.projects){
    await db.getOwned('customers',project.customerId,businessId);
    await projectContext(db,project);
  }
  for(const plan of snapshot.recurring_plans){
    await db.getOwned('customers',plan.customerId,businessId);
    const schedule=scheduleOf(plan);
    let index=0;
    const materialised=new Set(snapshot.billing_periods.filter(row=>row.planId===plan.id).map(row=>row.index));
    // Verify every eligible index already traversed by reconciliation.
    while(index<plan.nextIndex){
      const cutoff=plan.schedule.end??'9999-12-31';
      const batch=storedDomain(()=>recurringBatch(schedule,cutoff,index));
      for(const period of batch.periods)if(period.index<plan.nextIndex&&!materialised.has(period.index))failure('corrupt_record','missing reconciled period');
      if(batch.cursor<=index)break;
      index=batch.cursor;
    }
  }
  for(const period of snapshot.billing_periods)await periodObligation(db,period);
  for(const receipt of snapshot.receipts){
    const payment=await db.getOwned('payments',receipt.paymentId,businessId);
    if(payment.kind==='reversal'||(await findReceipt(db,payment))?.receipt.id!==receipt.id)failure('corrupt_record','backup receipt relationship');
  }
  for(const invoice of snapshot.invoices){
    await db.getOwned('customers',invoice.customerId,businessId);
    await invoiceLines(db,invoice);
    if(invoice.duplicatedFromId){if(invoice.duplicatedFromId===invoice.id)failure('corrupt_record','self duplicate');await db.getOwned('invoices',invoice.duplicatedFromId,businessId);}
    if(invoice.origin.kind==='deposit'||invoice.origin.kind==='final'){
      const project=await db.getOwned('projects',invoice.origin.projectId,businessId);
      if(project.customerId!==invoice.customerId||invoice.total!==project.terms[invoice.origin.kind])failure('corrupt_record','backup stage amount');
      equal(project.terms.currency,invoice.currency,'backup stage currency');
      if(invoice.payload?.stage){
        const stage=invoice.payload.stage;
        equal(calculateStages(invoice.currency,stage.agreedTotal,stage.depositPercent),project.terms,'backup frozen stage');
        if(stage.description!==project.description)failure('corrupt_record','backup stage description');
        if(stage.stage==='final'){
          const deposit=await db.getOwned('invoices',stage.depositInvoiceId!,businessId);
          if(deposit.stage!=='deposit'||deposit.projectId!==project.id||deposit.payload?.identifier!==stage.depositIdentifier)failure('corrupt_record','backup deposit reference');
        }
      }
    }
    if(invoice.origin.kind==='recurring'){
      const plan=await db.getOwned('recurring_plans',invoice.origin.planId,businessId);
      if(plan.customerId!==invoice.customerId)failure('corrupt_record','backup plan customer');
      if(invoice.periodId){
        const period=await db.getOwned('billing_periods',invoice.periodId,businessId);
        if(period.planId!==plan.id||period.index!==invoice.origin.periodIndex||period.amount!==invoice.total)failure('corrupt_record','backup period invoice');
        equal(period.currency,invoice.currency,'backup period currency');
      }
    }
    if(invoice.state!=='draft'){
      await invoiceDocument(db,invoice);
      await logo(invoice.payload!.issuer.logoId);
      if(invoice.origin.kind!=='recurring')await invoiceObligation(db,invoice);
    }
  }
  for(const line of snapshot.invoice_items){
    await db.getOwned('invoices',line.invoiceId,businessId);
    if(line.serviceId)await db.getOwned('services',line.serviceId,businessId);
  }
  const allocationGroups=new Map<string,Row<'payment_allocations'>[]>();
  for(const allocation of snapshot.payment_allocations){
    const group=allocationGroups.get(allocation.paymentId)??[];
    group.push(allocation);allocationGroups.set(allocation.paymentId,group);
    const payment=await db.getOwned('payments',allocation.paymentId,businessId);
    const target=allocation.targetKind==='invoice'?await db.getOwned('invoices',allocation.targetId,businessId):await db.getOwned('billing_periods',allocation.targetId,businessId);
    if(target.customerId!==payment.customerId||('origin' in target&&(target.origin.kind==='recurring'||target.state==='draft'))||allocation.amount!==(allocation.reversedAllocationId?'-':'')+('total' in target?target.total:target.amount))
      failure('corrupt_record','backup allocation target');
    equal(allocation.currency,target.currency,'backup allocation currency');
    equal(allocation.currency,payment.currency,'backup payment currency');
    if(allocation.reversedAllocationId){
      const original=await db.getOwned('payment_allocations',allocation.reversedAllocationId,businessId);
      if(payment.kind!=='reversal'||payment.reversesPaymentId!==original.paymentId||original.targetKind!==allocation.targetKind||original.targetId!==allocation.targetId||original.liveKey)failure('corrupt_record','backup reversal allocation');
    }else if(payment.kind!=='allocated')failure('corrupt_record','backup allocation payment');
  }
  for(const payment of snapshot.payments){
    await db.getOwned('customers',payment.customerId,businessId);
    const allocations=allocationGroups.get(payment.id)??[];
    if(payment.kind==='reversal'){
      const original=await db.getOwned('payments',payment.reversesPaymentId!,businessId);
      if(original.kind==='reversal'||(await findReversal(db,original))?.id!==payment.id)failure('corrupt_record','backup reversal');
      const originalAllocations=allocationGroups.get(original.id)??[];
      if(originalAllocations.length!==allocations.length||allocations.some(a=>!a.reversedAllocationId))failure('corrupt_record','backup reversal coverage');
      if(allocations.length)equal(aggregateMoney(payment.currency,allocations).amount,payment.amount,'backup reversal total');
      continue;
    }
    const inputs=checkReceiptInputs(payment);
    await logo(inputs.issuer.logoId);
    const reversal=await findReversal(db,payment);
    if(inputs.allocations.length!==allocations.length||new Set(inputs.allocations.map(a=>a.id)).size!==allocations.length)failure('corrupt_record','backup payment allocation count');
    for(const entry of inputs.allocations){
      const allocation=allocations.find(a=>a.id===entry.id);
      if(!allocation||allocation.amount!==entry.amount||allocation.targetKind!==entry.targetKind||allocation.targetId!==entry.targetId)failure('corrupt_record','backup allocation snapshot');
      if(Boolean(allocation.liveKey)===Boolean(reversal))failure('corrupt_record','backup allocation reversal state');
      const target=entry.targetKind==='invoice'?await db.getOwned('invoices',entry.targetId,businessId):await db.getOwned('billing_periods',entry.targetId,businessId);
      await liveAllocation(db,target,entry.targetKind);
      if(entry.targetKind==='invoice'&&'origin' in target){
        if(entry.identifier!==target.payload?.identifier||entry.invoiceOrigin!==target.origin.kind)failure('corrupt_record','backup invoice reference');
        equal(entry.stage,target.payload?.stage,'backup stage reference');
      }
      if(entry.targetKind==='period'&&'planId' in target){
        const {id,planId,cadence,index,start,endExclusive,dueDate,description,priceEffectiveFrom,amount}=target;
        equal(entry.period,{id,planId,cadence,index,start,endExclusive,dueDate,description,priceEffectiveFrom,amount},'backup period reference');
      }
    }
    if(payment.kind==='allocated')equal(aggregateMoney(payment.currency,allocations).amount,payment.amount,'backup payment total');
    if(!reversal)await checkReceiptLinks(db,payment);
    const receipt=await findReceipt(db,payment);
    if(receipt&&receipt.receipt.state==='void'&&!reversal)failure('corrupt_record','backup void receipt');
    if(receipt&&receipt.receipt.state==='pending_pdf'&&reversal)failure('corrupt_record','backup reversed pending receipt');
    if(payment.effectiveDate.length!==10||postedAmount(payment.amount,payment.currency,'positive')!==payment.amount)failure('corrupt_record','backup posted payment');
  }
  // Audit/results can legitimately refer to obsolete draft content, but all
  // stored operation keys must be unique and scoped. No executable data.
  const events=new Map(snapshot.audit_events.map(row=>[row.operationId+':'+row.phase,row]));
  for(const row of snapshot.operation_results){
    const event=events.get(row.operationId+':'+row.phase);
    if(event&&(event.requestDigest!==row.requestDigest||canonicalJson(event.result)!==canonicalJson(row.result)))failure('corrupt_record','backup audit operation');
  }
}
