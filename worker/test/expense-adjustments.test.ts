import { env } from 'cloudflare:test';
import { expect, it } from 'vitest';
import { handle } from '../src/index';
import { operate } from '../src/cli/operations';
import { balances, baselineFromPaid, expenseObligations, type Entry } from '../src/ledger';

const groupID='fictional-lodging', amine='seat-amine', alex='seat-alex', maya='seat-maya', observer='seat-observer';
const call=(user:string,path:string,data?:unknown) => handle(new Request('https://split.test'+path,
  data===undefined ? {} : {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}),env,user);
const lodging: Entry = {
  id:'expense-lodging', groupID, title:'Amine’s cabin', amount:30001, paidBy:amine, currency:'USD',
  kind:'expense', splitMode:'shares', createdAt:'2026-11-12T12:00:00Z', spread:{start:'2026-11-12',end:'2026-11-15'},
  nightPrices:{'2026-11-12':10001,'2026-11-13':10000,'2026-11-14':10000},
  splits:[
    {memberID:amine,amount:11669,nights:3,stay:{start:'2026-11-12',end:'2026-11-15'}},
    {memberID:alex,amount:6666,nights:2,stay:{start:'2026-11-13',end:'2026-11-15'}},
    {memberID:maya,amount:11666,nights:3,stay:{start:'2026-11-12',end:'2026-11-15'}},
  ],
};
const expensePath='/v1/entries/'+lodging.id;
const amountPath=expensePath+'/handled-amounts';
const report=(id:string,amount:number)=>({action:'report',report:id,amount,creditor:amine,currency:'USD'});
const snapshot=async()=> (await (await call('amine','/v1/snapshot')).json<{entries:Entry[]}>()).entries;
const current=async()=> (await snapshot()).find(e=>e.id===lodging.id)!;
const groupNet=async()=>balances(await snapshot(),'USD');
async function setup(entry:Entry=lodging) {
  await call('amine','/v1/groups',{id:groupID,name:'Fictional cabin trip',kind:'trip',currency:'USD',members:[
    {id:amine,name:'Amine',userID:'amine'},{id:alex,name:'Alex'},{id:maya,name:'Maya'},{id:observer,name:'Observer'},
  ]});
  await env.DB.batch([['alex',alex],['maya',maya],['observer',observer]].map(([user,id])=>
    env.DB.prepare('UPDATE members SET user_id=? WHERE id=?').bind(user,id)));
  expect((await call('amine','/v1/entries',entry)).status).toBe(200);
}

async function payment(user:string,seat:string,amount:number) {
  const entry={
    id:'group-payment-'+user,groupID,amount,paidBy:seat,currency:'USD',kind:'settlement',
    title:'Group repayment',splitMode:'exact',createdAt:lodging.createdAt,splits:[{memberID:amine,amount}],
  };
  await call(user,'/v1/settlements',entry);
  await call('amine','/v1/settlements/'+entry.id+'/approve',{});
}

it('applies a member’s report once, reserves decisions for the creditor and reverses only a denied amount',async()=>{
  await setup();
  await expect(call('unrelated',amountPath,report('outside-report',100))).rejects.toMatchObject({status:404});
  const raced=await Promise.allSettled([
    call('alex',amountPath,report('alex-first',5000)),
    call('alex',amountPath,report('alex-second',5000)),
  ]);
  expect(raced.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  expect(raced.filter(r=>r.status==='rejected')).toHaveLength(1);
  const won=raced[0].status==='fulfilled' ? 'alex-first' : 'alex-second';
  await call('alex',amountPath,report(won,5000));
  await expect(operate('expenses_handled',{group:groupID,expense:lodging.id},env,'amine',handle))
    .rejects.toMatchObject({status:409});
  expect(await groupNet()).toEqual({[amine]:13332,[alex]:-1666,[maya]:-11666});
  await call('maya',amountPath,report('maya-report',11666));
  expect(await groupNet()).toEqual({[amine]:1666,[alex]:-1666,[maya]:0});
  expect(await env.DB.prepare("SELECT count(*) AS n FROM email_activity WHERE kind='handledReports'").first('n')).toBe(2);
  await expect(call('observer',amountPath,{action:'decline',report:won})).rejects.toMatchObject({status:403});
  await Promise.all([
    call('amine',amountPath,{action:'decline',report:won}),
    call('amine',amountPath,{action:'decline',report:won}),
  ]);
  await expect(call('amine',amountPath,{action:'approve',report:won})).rejects.toMatchObject({status:409});
  await call('amine',amountPath,{action:'approve',report:'maya-report'});
  expect(await groupNet()).toEqual({[amine]:6666,[alex]:-6666,[maya]:0});
  const events=await (await call('amine',`/v1/groups/${groupID}/history?expense=${lodging.id}`)).json<{events:unknown[]}>();
  expect(events.events.slice(0,4)).toMatchObject([
    {action:'handle-amount-approve',actor:'amine'}, {action:'handle-amount-decline',actor:'amine'},
    {action:'handle-amount',actor:'maya'}, {action:'handle-amount',actor:'alex'},
  ]);
});

it('undoes only the selected legacy handled amount after approval',async()=>{
  await setup();
  await call('alex',amountPath,report('first-amount',1200));
  await call('alex',amountPath,report('second-amount',1800));
  await call('amine',amountPath,{action:'approve',report:'first-amount'});
  await payment('maya',maya,400);
  const args={group:groupID,expense:lodging.id,report:'first-amount'};
  const undo=(user:string,flags:object={})=>operate('expenses_unsettle',{...args,...flags},env,user,handle);
  await expect(undo('observer')).rejects.toMatchObject({status:403});
  const before=await groupNet();
  const plan=await undo('alex') as {revision:string;balanceChanges:Record<string,number>};
  expect(plan.balanceChanges).toEqual({[alex]:-1200,[amine]:1200});
  await undo('alex',{yes:true,revision:plan.revision});
  expect(await groupNet()).toEqual({...before,[alex]:before[alex]-1200,[amine]:before[amine]+1200});
  const {reports}=await (await call('amine',amountPath)).json<{reports:unknown[]}>();
  expect(reports).toEqual(expect.arrayContaining([
    expect.objectContaining({id:'first-amount',decision:'approve',reversed:true,canRespond:false}),
    expect.objectContaining({id:'second-amount',reversed:false,canRespond:true}),
  ]));
  await expect(undo('alex',{yes:true,revision:plan.revision})).rejects.toMatchObject({status:409});
});

it('shows exact changes to a paid lodging stay and keeps handled amounts and unallocated group repayments through repeated edits',async()=>{
  await setup();
  await call('alex',amountPath,report('alex-partial',2000));
  await call('maya',amountPath,report('maya-whole',11666));
  await payment('alex',alex,4666);
  expect(await groupNet()).toEqual({[amine]:0,[alex]:0,[maya]:0});
  // The expense ledger has an open amount. The independent group payment isn't allocated to it.
  expect(expenseObligations(await current())).toEqual([{debtor:alex,creditor:amine,currency:'USD',amount:4666}]);
  const args={group:groupID,expense:lodging.id,stays:[{member:alex,start:'2026-11-12',end:'2026-11-15'}]};
  await expect(operate('expenses_edit',args,env,'unrelated',handle)).rejects.toMatchObject({status:404});
  const preview=await operate('expenses_edit',args,env,'observer',handle) as {revision:string};
  expect(preview).toMatchObject({before:{splits:lodging.splits},after:{splits:[
    {memberID:amine,amount:10002},{memberID:alex,amount:10000},{memberID:maya,amount:9999},
  ]},balanceChanges:expect.arrayContaining([
    {memberID:amine,amount:1667,name:'Amine'},{memberID:alex,amount:-3334,name:'Alex'},{memberID:maya,amount:1667,name:'Maya'},
  ])});
  await operate('expenses_edit',{...args,yes:true,revision:preview.revision},env,'observer',handle);
  expect(await groupNet()).toEqual({[amine]:1667,[alex]:-3334,[maya]:1667});
  await expect(operate('expenses_edit',{...args,yes:true,revision:preview.revision},env,'observer',handle)).rejects.toMatchObject({status:409});
  await expect(call('observer',expensePath+'/delete',{original:await current()})).rejects.toMatchObject({status:403});
  const extended={...args,amount:'380.02',spreadEnd:'2026-11-16',stays:[{member:alex,start:'2026-11-12',end:'2026-11-16'}]};
  const newNight=await operate('expenses_edit',extended,env,'alex',handle) as {revision:string};
  expect(newNight).toMatchObject({after:{amount:38002,nightPrices:{...lodging.nightPrices,'2026-11-15':8001},
    splits:[{amount:10002},{amount:18001},{amount:9999}]},
    balanceChanges:expect.arrayContaining([{memberID:amine,amount:8001,name:'Amine'},{memberID:alex,amount:-8001,name:'Alex'}])});
  await operate('expenses_edit',{...extended,yes:true,revision:newNight.revision},env,'alex',handle);
  expect(await groupNet()).toEqual({[amine]:9668,[alex]:-11335,[maya]:1667});
  const saved=await current();
  expect(saved.splits.reduce((sum,line)=>sum+line.amount,0)).toBe(38002);
  expect((await snapshot()).filter(e=>e.kind==='refund')).toEqual([]);
  const timeline=await (await call('amine',`/v1/groups/${groupID}/history?expense=${lodging.id}`)).json<{events:unknown[]}>();
  expect(timeline.events).toEqual(expect.arrayContaining([expect.objectContaining({action:'edit',actor:'observer',
    changes:expect.objectContaining({splits:expect.objectContaining({before:lodging.splits,after:expect.any(Array)})})})]));
});

it('pins a legacy handled balance to its historical shares and retains it across another price change',async()=>{
  await setup({...lodging,handled:true});
  expect(await groupNet()).toEqual({});
  const args={group:groupID,expense:lodging.id,stays:[{member:alex,start:'2026-11-12',end:'2026-11-15'}]};
  const apply=async(input:object)=>{
    const {revision}=await operate('expenses_edit',input,env,'observer',handle) as {revision:string};
    await operate('expenses_edit',{...input,yes:true,revision},env,'observer',handle);
  };
  await apply(args);
  expect(await groupNet()).toEqual({[amine]:1667,[alex]:-3334,[maya]:1667});
  await apply({...args,amount:'330.01',nightPrices:Object.entries({...lodging.nightPrices,'2026-11-13':13000}).map(([day,amount])=>({day,amount:(amount/100).toFixed(2)}))});
  expect(await groupNet()).toEqual({[amine]:3667,[alex]:-4334,[maya]:667});
  expect((await current()).handledBaseline?.map(p=>p.amount).sort((a,b)=>a-b)).toEqual([6666,11666]);
});

it('records what each person already paid, lets a member replace it, and keeps it across unsettle',async()=>{
  await setup();
  const run=(name:string,input:object,user='observer')=>operate(name,{group:groupID,expense:'expense-',...input},env,user,handle);
  const apply=async(name:string,input:object)=>{
    const preview=await run(name,input) as {revision:string;people:{memberID:string;change:number}[]};
    await run(name,{...input,yes:true,revision:preview.revision});
    return preview;
  };
  const paid=(alexPaid:string,mayaPaid:string)=>[{member:alex,amount:alexPaid},{member:maya,amount:mayaPaid}];

  // Alex had sent 50.00 of a 66.66 share, so only his 16.66 difference is outstanding.
  const preview=await apply('expenses_handled',{paid:paid('50.00','116.66')});
  expect(preview.people.map(p=>[p.memberID,p.change]).sort()).toEqual([[alex,5000],[amine,-16666],[maya,11666]].sort());
  expect(await groupNet()).toEqual({[amine]:1666,[alex]:-1666,[maya]:0});
  expect(await run('expenses_show',{})).toMatchObject({handledProgress:expect.arrayContaining([
    {memberID:alex,name:'Alex',alreadyPaid:5000,share:6666,difference:1666},
    {memberID:amine,name:'Amine',alreadyPaid:13335,share:11669,difference:-1666},
  ])});

  await expect(call('unrelated',expensePath+'/handled-baseline',{paid:{[alex]:1}})).rejects.toMatchObject({status:404});
  await expect(call('alex',expensePath+'/handled-baseline',{paid:{'seat-nobody':1}})).rejects.toThrow('group members');
  await apply('expenses_handled-baseline',{paid:paid('66.66','100.00')});
  expect(await groupNet()).toEqual({[amine]:1666,[alex]:0,[maya]:-1666});

  await apply('expenses_unsettle',{});
  expect(await groupNet()).toEqual({[amine]:18332,[alex]:-6666,[maya]:-11666});
  expect(await run('expenses_handled-baseline',{})).toMatchObject({handled:false,
    progress:expect.arrayContaining([expect.objectContaining({memberID:maya,alreadyPaid:10000,difference:1666})])});
  await apply('expenses_handled',{});
  expect(await groupNet()).toEqual({[amine]:1666,[alex]:0,[maya]:-1666});

  await apply('expenses_handled-baseline',{clear:true});
  expect(await groupNet()).toEqual({});
  expect((await current()).handledBaseline).toBeUndefined();
});

it('needs amounts that add up when several people paid',()=>{
  const several={...lodging,payers:[{memberID:amine,amount:20001},{memberID:maya,amount:10000}]};
  expect(()=>baselineFromPaid(several,{[alex]:5000},[amine,alex,maya])).toThrow('add up to the total');
  expect(()=>baselineFromPaid(lodging,{[alex]:30002},[amine,alex,maya])).toThrow('more than the total');
  expect(()=>baselineFromPaid(lodging,{[amine]:1,[alex]:5000},[amine,alex,maya])).toThrow('add up to the total');
  expect(baselineFromPaid(several,{[amine]:20001,[alex]:5000,[maya]:5000},[amine,alex,maya]))
    .toEqual([{debtor:alex,creditor:maya,amount:5000,currency:'USD'}]);
});

it('finds a linked refund by ID prefix and by its own history',async()=>{
  await setup();
  const refund={id:'refund-lodging-0001',groupID,title:'Refund: cabin',amount:300,paidBy:amine,currency:'USD',kind:'refund',
    refundOf:lodging.id,splitMode:'exact',createdAt:lodging.createdAt,splits:[amine,alex,maya].map(memberID=>({memberID,amount:100}))};
  expect((await call('amine','/v1/entries',refund)).status).toBe(200);
  const run=(name:string,input:object={})=>operate(name,{group:groupID,expense:'refund-l',...input},env,'amine',handle);
  expect(await run('expenses_show')).toMatchObject({id:refund.id,kind:'refund'});
  expect(await run('receipts_list')).toEqual({expense:refund.id,title:refund.title,receiptIDs:[]});
  await expect(run('expenses_handled-amounts')).rejects.toThrow('Use the original expense '+lodging.id);
  expect((await run('history') as {events:{entity:string}[]}).events.map(e=>e.entity)).toEqual([refund.id]);
});

it('scales carried night prices when only the total changes',async()=>{
  await setup();
  const args={group:groupID,expense:lodging.id,amount:'330.01'};
  const {revision}=await operate('expenses_edit',args,env,'amine',handle) as {revision:string};
  await operate('expenses_edit',{...args,yes:true,revision},env,'amine',handle);
  const saved=await current();
  expect(saved.nightPrices).toEqual({'2026-11-12':11001,'2026-11-13':11000,'2026-11-14':11000});
  expect(saved.splits.map(s=>s.amount)).toEqual([12835,7334,12832]);
});
