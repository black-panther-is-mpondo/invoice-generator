import {IDBFactory,IDBKeyRange} from 'fake-indexeddb';
import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import type {Command,LedgerContext} from '../../application/ledger';
import {connectLedger} from './index';
import {connectBackup} from './backup';
import {workspaceOperations} from './workspace';
import {canonicalJson,sha256} from './core';

describe('private backup and historical recovery',()=>{
  let ops:ReturnType<typeof workspaceOperations>;
  let ledger:ReturnType<typeof connectLedger>;
  let backup:ReturnType<typeof connectBackup>;
  let data:LedgerContext;
  let customerId:string;
  const scope=()=>({businessId:data.business.id});
  const command=():Command=>({...scope(),generation:data.settings.generation,operationId:crypto.randomUUID()});
  const pdf=new Blob(['%PDF-1.7\nFictional backup fixture'],{type:'application/pdf'});
  async function draft(){
    return (await ledger.saveDraft({...command(),value:{customerId,currencyCode:'ZAR',origin:{kind:'standard'},lines:[{description:'Example work',quantity:'1',unitRate:'120'}],discount:{kind:'none'},issueDate:'2026-12-01'}})).id;
  }
  async function issue(id:string){
    const result=await ledger.reserveInvoice({...command(),...(await ledger.reviewInvoice(scope(),id))});
    await ledger.finalise({...command(),id:result.documentId!,expectedRevision:0,blob:pdf,payloadVersion:1});
    return result.documentId!;
  }
  async function inspectModified(file:Blob,change:(value:Record<string,unknown>)=>void){
    const {digest:old,...body}=JSON.parse(await file.text()) as Record<string,unknown>;void old;
    change(body);
    const digest=await sha256(new TextEncoder().encode(canonicalJson(body)));
    return backup.inspect(new Blob([JSON.stringify({...body,digest})]));
  }
  beforeEach(async()=>{
    ops=workspaceOperations({name:'backup-fixture',indexedDB:new IDBFactory(),IDBKeyRange,clock:()=>new Date('2026-12-06T10:00:00Z')});
    ledger=connectLedger(ops);backup=connectBackup(ops);
    await ledger.open();
    data=await ledger.bootstrap({profile:{name:'Example Studio',timezone:'Africa/Johannesburg'}});
    customerId=(await ledger.saveCustomer({...command(),value:{name:'Example Customer'}})).id;
  });
  afterEach(()=>ledger.close());

  it('round trips original bytes and preserves later sequence reservations and stale-generation protection',async()=>{
    const id=await draft();const docId=await issue(id);
    const saved=await backup.exportBackup();
    const later=await draft();
    await ledger.reserveInvoice({...command(),...(await ledger.reviewInvoice(scope(),later))});
    const oldCommand=command();
    const review=await backup.inspect(saved.blob);
    expect(review.summary.assets).toBe(1);
    expect(review.summary.totals[0]?.invoiced).toBe('120.00');
    const restored=await backup.restore(review,{confirmed:true,authoritative:false,floors:[]});
    expect(restored.settings.generation).not.toBe(data.settings.generation);
    expect(restored.settings.numberingLocked).toBe(true);
    expect(await (await ledger.original(scope(),docId)).blob.text()).toBe(await pdf.text());
    expect((await ledger.sequence(scope(),'invoice',2026))?.next).toBe(3);
    await expect(ledger.saveCustomer({...oldCommand,value:{name:'Stale write'}})).rejects.toMatchObject({code:'stale_generation'});
    data=restored;
    const pending=await draft();
    await expect(ledger.reserveInvoice({...command(),...(await ledger.reviewInvoice(scope(),pending))})).rejects.toMatchObject({detail:'numbering recovery required'});
    const current=(await ledger.context())!;
    await backup.recoverNumbering({businessId:current.business.id,businessName:current.business.name,generation:current.settings.generation,ledgerRevision:current.settings.ledgerRevision},true,[{kind:'invoice',year:2026,floor:20}]);
    data=(await ledger.context())!;
    const numbered=await ledger.reserveInvoice({...command(),...(await ledger.reviewInvoice(scope(),pending))});
    expect((await ledger.document(scope(),numbered.documentId!)).identifier).toContain('020');
  });

  it('rejects corrupt envelopes and tampered graph links even with recomputed digest',async()=>{
    await issue(await draft());
    const file=(await backup.exportBackup()).blob;
    const before=(await ledger.context())!.settings;
    await expect(backup.inspect(new Blob(['{}']))).rejects.toBeDefined();
    await expect(inspectModified(file,body=>{
      const records=body.records as {invoices:{customerId:string}[]};
      records.invoices[0]!.customerId=crypto.randomUUID();
    })).rejects.toBeDefined();
    await expect(inspectModified(file,body=>{
      const manifest=body.manifest as {base64:string}[];
      manifest[0]!.base64='A'+manifest[0]!.base64.slice(1);
    })).rejects.toBeDefined();
    expect((await ledger.context())!.settings).toEqual(before);
  });

  it('aborts replacement if destination changed or if the browser rejects a write',async()=>{
    await issue(await draft());
    const file=(await backup.exportBackup()).blob;
    let review=await backup.inspect(file);
    await ledger.saveCustomer({...command(),value:{name:'Later customer'}});
    await expect(backup.restore(review,{confirmed:true,authoritative:true,floors:[]})).rejects.toMatchObject({code:'stale_revision'});
    review=await backup.inspect(file);
    const before=(await ledger.context())!.settings;
    const hook=ops.db.rows('documents').hook('creating');
    const reject=()=>{throw new DOMException('Fictional quota failure','QuotaExceededError');};
    hook.subscribe(reject);
    try{
      await expect(backup.restore(review,{confirmed:true,authoritative:true,floors:[]})).rejects.toBeDefined();
    }finally{hook.unsubscribe(reject);}
    expect((await ledger.context())!.settings).toEqual(before);
    expect((await ledger.listCustomers(scope())).items).toHaveLength(2);
    await backup.restore(review,{confirmed:true,authoritative:true,floors:[]});
    expect((await ledger.listCustomers(scope())).items).toHaveLength(1);
  });

  it('imports reviewed archived Python records into empty storage without inventing missing originals',async()=>{
    const empty=workspaceOperations({name:'legacy-fixture',indexedDB:new IDBFactory(),IDBKeyRange});
    const target=connectLedger(empty);const migration=connectBackup(empty);
    await target.open();
    try{
      const source={format:'invoice-generator-legacy-migration',version:1,business:{name:'Example Studio',timezone:'Africa/Johannesburg'},
        currencyCode:'ZAR',locale:'en-ZA',customers:[{key:'example',profile:{name:'Example Customer'}}],projects:[],
        records:[{customerKey:'example',invoice:{sequence:1,sourceName:'INV-2026-001.pdf',original:{kind:'missing'}},
          receipt:{sequence:2,date:'2026-12-03',sourceName:'RCT-000002.pdf',original:{kind:'missing'}},
          record:{snapshot:{business:{business:{name:'Example Studio',logo_path:'assets/logo.png',email:'example@example.com',whatsapp:'0000000000'},
            currency:'ZAR',banking:{bank_name:'Example Bank',account_holder:'Example Studio',account_number:'0000',branch_code:'0000'},
            defaults:{payment_terms:'Pay by the due date.'}},invoice:{invoice_number:'INV-2026-001',issue_date:'2026-12-01',due_date:'2026-12-03',
            customer:{name:'Example Customer'},items:[{description:'Example work',quantity:'1',unit_price:'120.00'}]},
            total_payable:'120.00',payment_purpose:'Invoice payment',receipt_status:'PAID IN FULL',remaining_balance:'0.00'},
            payment:{amount_received:'120.00',received_date:'2026-12-02'},receipt_number:'RCT-000002',receipt_path:'output/RCT-000002.pdf'}}]};
      const review=await migration.inspect(new Blob([JSON.stringify(source)]));
      expect(review.summary.missingOriginals).toBe(2);
      const result=await migration.restore(review,{confirmed:true,authoritative:false,floors:[]});
      const scope={businessId:result.business.id};
      const row=(await target.listInvoices(scope)).items[0]!;
      const detail=await target.invoiceDetail(scope,row.id);
      expect(detail.payload?.identifier).toBe('INV-2026-001');
      expect(detail.document?.artifact).toBe('missing_original');
      expect((await target.sequence(scope,'receipt',2026))?.next).toBe(3);
      expect(result.settings.numberingLocked).toBe(true);
      expect((await migration.exportBackup()).blob.size).toBeGreaterThan(0);
    }finally{target.close();}
  });
});
