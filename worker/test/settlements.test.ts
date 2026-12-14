import { env } from 'cloudflare:test';
import { expect, it } from 'vitest';
import { handle } from '../src/index';
import { balances, type Entry } from '../src/ledger';

const group = 'settlement-group';
const payer = 'payer-seat-123';
const recipient = 'receiver-seat-123';
const payment: Entry = {
  id: 'payment-1234', groupID: group, kind: 'settlement', title: 'Payment',
  amount: 1201, currency: 'USD', paidBy: payer, splits: [{memberID:recipient, amount:1201}],
  splitMode: 'exact', createdAt: '2026-11-27T12:00:00Z'
};

function call(user: string, path: string, body?: unknown) {
  return handle(new Request('https://test' + path, body === undefined ? {} : {
    method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)
  }), env, user);
}

async function setup(registeredRecipient: boolean) {
  await call('payer-user','/v1/groups',{
    id:group, name:'Trip', kind:'trip', currency:'USD',
    members:[{id:payer,name:'Payer',userID:'payer-user'},{id:recipient,name:'Recipient'}]
  });
  if (registeredRecipient) await env.DB.prepare('UPDATE members SET user_id=? WHERE id=?')
    .bind('recipient-user',recipient).run();
  await env.DB.prepare('INSERT INTO members(id,group_id,user_id,name) VALUES (?,?,?,?)')
    .bind('observer-seat',group,'observer-user','Observer').run();
}

async function snapshot(user: string) {
  return (await call(user,'/v1/snapshot')).json<{entries:Entry[];settlementRequests:(Entry & {reportedAt:string;reporterMemberID:string;paymentStatus:string})[]}>();
}

const decision = (action: string) => '/v1/settlements/' + payment.id + '/' + action;

it('rejects a payment rounded to zero but honors the posted statement amount', async () => {
  await setup(true);
  const exchange = {target:'USD', rateE8:1, source:'Frankfurter', date:'2026-11-27'};
  const foreign = {...payment, id:'tiny-payment', currency:'ARS', exchange};
  await expect(call('payer-user','/v1/settlements',foreign)).rejects.toThrow('at least one cent');
  expect((await snapshot('payer-user')).entries).toHaveLength(0);
  await call('payer-user','/v1/settlements',{...foreign,exchange:{...exchange,statementAmount:1}});
  expect(balances((await snapshot('payer-user')).entries,'USD')).toEqual({[payer]:1,[recipient]:-1});
});

it('applies a third-party report immediately and records acknowledgment exactly once', async () => {
  await setup(true);
  await expect(call('outsider','/v1/settlements',payment)).rejects.toMatchObject({status:403});
  await expect(call('observer-user','/v1/settlements',{...payment,splits:[{memberID:payer,amount:1201}]}))
    .rejects.toThrow('two different people');
  const reports = await Promise.all([
    call('observer-user','/v1/settlements',payment),
    call('observer-user','/v1/entries',payment),
  ]);
  for (const response of reports) expect(await response.json()).toMatchObject({status:'pending'});
  for (const user of ['payer-user','recipient-user','observer-user']) {
    const data = await snapshot(user);
    expect(data.settlementRequests).toEqual([expect.objectContaining({
      ...payment, paymentStatus:'pending', reporterMemberID:'observer-seat', reportedAt:expect.any(String)
    })]);
    expect(data.entries).toHaveLength(1);
    expect(balances(data.entries,'USD')).toEqual({[payer]:1201,[recipient]:-1201});
    expect(balances(data.entries,'USD',{includePending:false})).toEqual({[payer]:1201,[recipient]:-1201});
  }
  expect(await snapshot('outsider')).toMatchObject({settlementRequests:[],entries:[]});
  for (const user of ['observer-user','outsider']) {
    for (const action of ['approve','decline']) {
      await expect(call(user,decision(action),{})).rejects.toMatchObject({status:403});
    }
  }
  await expect(call('observer-user','/v1/entries/'+payment.id+'/delete',{})).rejects.toMatchObject({status:403});
  const alerts = await env.DB.prepare('SELECT user_id,kind FROM email_activity WHERE ref_id=?').bind(payment.id).all();
  expect(alerts.results).toEqual([{user_id:'recipient-user',kind:'settleRequests'}]);
  const approvals = await Promise.all([
    call('recipient-user',decision('approve'),{}),
    call('recipient-user',decision('approve'),{}),
  ]);
  expect(approvals.map(r => r.status)).toEqual([200,200]);
  const after = await snapshot('payer-user');
  expect(after.settlementRequests).toEqual([]);
  expect(after.entries).toEqual([expect.objectContaining({id:payment.id,paymentStatus:'approved'})]);
  expect(balances(after.entries,'USD')).toEqual({[payer]:1201,[recipient]:-1201});
  await expect(call('recipient-user',decision('decline'),{})).rejects.toMatchObject({status:409});

  const audit = await env.DB.prepare('SELECT actor,action,timestamp,current FROM change_history WHERE entity=? ORDER BY id')
    .bind(payment.id).all<{actor:string;action:string;timestamp:string;current:string}>();
  expect(audit.results.map(row=>[row.actor,row.action])).toEqual([['observer-user','record'],['recipient-user','approve']]);
  expect(JSON.parse(audit.results[0].current)).toMatchObject({...payment,status:'pending'});
  expect(Number.isFinite(Date.parse(audit.results[0].timestamp))).toBe(true);
});

it('lets a recipient report and deny once, including retrying the original report', async () => {
  await setup(true);
  await env.DB.prepare('UPDATE members SET user_id=NULL WHERE id=?').bind(payer).run();
  const report = () => call('recipient-user','/v1/settlements',payment);
  expect(await (await report()).json()).toMatchObject({status:'pending'});
  expect(balances((await snapshot('recipient-user')).entries,'USD')).toEqual({[payer]:1201,[recipient]:-1201});
  expect(await env.DB.prepare('SELECT user_id FROM email_activity WHERE ref_id=?').bind(payment.id).first('user_id')).toBe('recipient-user');
  for (const response of await Promise.all([
    call('recipient-user',decision('decline'),{}),
    call('recipient-user',decision('decline'),{}),
  ])) expect(await response.json()).toMatchObject({status:'declined'});
  expect(await (await report()).json()).toMatchObject({status:'declined'});
  expect(await snapshot('recipient-user')).toMatchObject({settlementRequests:[],entries:[]});
  await expect(call('recipient-user',decision('approve'),{})).rejects.toMatchObject({status:409});
  expect(await env.DB.prepare("SELECT count(*) FROM change_history WHERE entity=? AND actor=? AND action='decline'")
    .bind(payment.id,'recipient-user').first('count(*)')).toBe(1);
  expect(await env.DB.prepare('SELECT count(*) FROM deleted_entries WHERE entry_id=?').bind(payment.id).first('count(*)')).toBe(1);
});

it.each(['approve','decline'])('lets the active creator %s a payment between other people and keeps one decision in Activity', async action => {
  await setup(false);
  const report = {...payment, id:'creator-'+action, paidBy:'observer-seat'};
  const url = '/v1/settlements/'+report.id+'/'+action;
  await call('observer-user','/v1/settlements',report);
  expect(await snapshot('payer-user')).toMatchObject({groups:[{isCreator:true}]});
  expect(await snapshot('observer-user')).toMatchObject({groups:[{isCreator:false}]});
  await expect(call('observer-user',url,{})).rejects.toMatchObject({status:403});
  await expect(call('payer-user',url+'?group=another-group',{})).rejects.toMatchObject({status:403});
  for (let i=0; i<2; i++) expect((await call('payer-user',url,{})).status).toBe(200);
  const after=await snapshot('observer-user');
  expect(after.settlementRequests).toEqual([]);
  expect(balances(after.entries,'USD')).toEqual(action==='approve' ? {'observer-seat':1201,[recipient]:-1201} : {});
  const path='/v1/groups/'+group+'/history?type=settlement&expense='+report.id;
  const history=await (await call('observer-user',path)).json();
  expect(history).toMatchObject({events:[
    {actor:'payer-user',actorName:'Payer',action,entity:report.id,currency:'USD',
      payment:{from:'observer-seat',to:recipient,amount:1201,creator:true},
      changes:{status:{before:'pending',after:action==='approve'?'approved':'declined'}}},
    {actor:'observer-user',action:'record',payment:{creator:false}},
  ]});
  await expect(call('outsider',path)).rejects.toMatchObject({status:403});
});

it('serializes conflicting creator and recipient decisions and preserves historical settled payments', async () => {
  await setup(true);
  const historical = {...payment,id:'legacy-payment',amount:25,splits:[{memberID:recipient,amount:25}]};
  await env.DB.prepare('INSERT INTO entries VALUES (?,?,?,?,?)')
    .bind(historical.id,group,'payer-user',JSON.stringify(historical),historical.createdAt).run();
  await call('payer-user','/v1/entries',payment);
  await expect(call('recipient-user',decision('approve')+'?group=other-group',{})).rejects.toMatchObject({status:403});
  const race = await Promise.allSettled([
    call('payer-user',decision('approve'),{}), call('recipient-user',decision('decline'),{}),
  ]);
  expect(race.filter(row=>row.status==='fulfilled')).toHaveLength(1);
  expect(race.find(row=>row.status==='rejected')).toMatchObject({reason:{status:409}});
  const data = await snapshot('payer-user');
  const effective = 25 + (race[0].status==='fulfilled' ? 1201 : 0);
  expect(balances(data.entries,'USD')).toEqual({[payer]:effective,[recipient]:-effective});
  expect(data.entries.find(row=>row.id===historical.id)).toMatchObject(historical);
  expect(data.settlementRequests).toEqual([]);
});

it('rejects reports from archived members and decisions from archived recipients', async () => {
  await setup(true);
  await env.DB.prepare('UPDATE members SET removed_at=? WHERE id=?').bind(payment.createdAt,'observer-seat').run();
  await expect(call('observer-user','/v1/settlements',payment)).rejects.toMatchObject({status:403});
  await call('payer-user','/v1/settlements',payment);
  await env.DB.prepare('UPDATE members SET removed_at=? WHERE id=?').bind(payment.createdAt,recipient).run();
  await expect(call('recipient-user',decision('approve'),{})).rejects.toMatchObject({status:403});
  await expect(call('recipient-user',decision('decline'),{})).rejects.toMatchObject({status:403});
  expect((await snapshot('payer-user')).entries).toEqual([expect.objectContaining({paymentStatus:'pending'})]);
  await env.DB.prepare('UPDATE members SET removed_at=? WHERE id=?').bind(payment.createdAt,payer).run();
  await expect(call('payer-user',decision('approve'),{})).rejects.toMatchObject({status:403});
  await expect(call('payer-user',decision('decline'),{})).rejects.toMatchObject({status:403});
});

it('lets a claimed placeholder approve from the surviving group seat', async () => {
  await setup(false);
  await call('payer-user','/v1/entries',payment);
  await env.DB.prepare('INSERT INTO member_aliases(member_id,canonical_id) VALUES (?,?)')
    .bind(recipient,'observer-seat').run();
  expect((await snapshot('observer-user')).settlementRequests[0].splits).toEqual([{memberID:'observer-seat',amount:1201}]);
  await call('observer-user',decision('approve'),{});
  expect((await snapshot('payer-user')).entries[0].splits).toEqual([{memberID:'observer-seat',amount:1201}]);
});

it('rejects new payments in a shared-group expense CSV', async () => {
  await setup(true);
  await expect(call('observer-user','/v1/groups/'+group+'/import',{
    rows:[{title:'Payment',day:'2026-11-27',payer:'Payer',amount:1201,currency:'USD',
      payment:true,splits:[{name:'Recipient',amount:1201}]}]
  })).rejects.toThrow('Request approval');
  expect((await snapshot('payer-user')).entries).toEqual([]);
});

it('keeps handled expenses in spending and lets a nonpayer recorder change the flag without affecting other entry types', async () => {
  await setup(true);
  const expense = {...payment,id:'handled-1234',title:'Airbnb',kind:'expense' as const};
  await call('observer-user','/v1/entries',expense);
  const url = '/v1/entries/'+expense.id;
  await expect(call('recipient-user',url+'/delete',{original:expense}))
    .rejects.toMatchObject({status:403});
  await expect(call('outsider',url+'/handled',{handled:true})).rejects.toMatchObject({status:404});
  await call('observer-user',url+'/edit',{original:expense,entry:{...expense,handled:true}});
  const handled = (await snapshot('payer-user')).entries;
  expect(handled[0]).toMatchObject({handled:true,amount:1201,paidBy:payer,splits:expense.splits});
  expect(balances(handled,'USD')).toEqual({});
  await call('observer-user',url+'/handled',{handled:false});
  expect(balances((await snapshot('payer-user')).entries,'USD')).toEqual({[payer]:1201,[recipient]:-1201});

  const newHandled = {...expense,id:'handled-5678',handled:true};
  await call('observer-user','/v1/entries',newHandled);
  expect((await snapshot('payer-user')).entries.find(e=>e.id===newHandled.id)?.handled).toBe(true);
});
