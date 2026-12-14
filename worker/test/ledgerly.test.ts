import {env} from 'cloudflare:test';
import {expect, it} from 'vitest';
import {alex, group, maya, repayment, sam, seedLedgerlyTrip, tripAPI} from './ledgerlyFixture';

type Portion = {memberID: string; amount: number};
type Spending = {
  id: string; paid: number; share: number; amount: number; signedShare: number;
  balance: {currency: string; amount: number};
  payers: Portion[]; splits: Portion[];
  conversion?: {total: number; payers: Portion[]; splits: Portion[]};
};
type Expense = Spending & {groupID: string; members: {id: string; name: string}[]};
const endpoint = '/v1/integrations/finance/';
const total = (rows: Portion[]) => rows.reduce((sum, row) => sum + row.amount, 0);

it('exports the same cent-exact trip through authenticated Finance and CLI routes', async () => {
  const {finance, cli} = await seedLedgerlyTrip(env);
  const {send, device, call} = tripAPI(env);
  const feed = (collection: string, token = finance) => send(endpoint + collection, undefined, token);
  const exportTrip = async () => {
    const response = await send('/v1/cli', {name: 'groups_export', arguments: {group, format: 'json'}}, cli);
    expect(response.status).toBe(200);
    return JSON.parse((await response.json<{content: string}>()).content);
  };
  const {expenses, balances} = await (await feed('expenses')).json<{expenses: Expense[]; balances: unknown[]}>();
  expect(balances).toEqual([]);
  expect(expenses.map(e => e.id)).toEqual(['lisbon-pastry', 'lisbon-taxi', 'lisbon-airbnb', 'lisbon-dinner']);
  expect(expenses[0]).toMatchObject({paid: 101, share: 0, viewerMemberID: alex, groupID: group});
  expect(expenses[1]).toMatchObject({paid: 500, share: 2000, payers: [{memberID: maya, amount: 2501}, {memberID: alex, amount: 500}]});
  expect(expenses[2]).toMatchObject({paid: 0, share: 10001, cardAmount: null, conversion: {share: 11001, provenance: 'recorded_rate'},
    handled: true, handledBaseline: [{debtor: alex, creditor: maya, amount: 2000, currency: 'USD'}],
    balance: {amount: -9001, currency: 'USD'}});
  expect(expenses[3]).toMatchObject({paid: 6001, share: 3001, cardAmount: {amount: 6602, currency: 'USD', provenance: 'recorded_statement'},
    handledAmounts: [{debtor: maya, creditor: alex, amount: 2000, currency: 'USD'}], balance: {amount: 1300, currency: 'USD'},
    conversion: {paid: 6602, share: 3302, provenance: 'recorded_statement'}});
  const {refunds} = await (await feed('refunds')).json<{refunds: Spending[]}>();
  expect(refunds).toHaveLength(1);
  expect(refunds[0]).toMatchObject({kind: 'refund', refundOf: 'lisbon-airbnb', spendCategory: 'Lodging', paid: 0, share: 1001,
    signedShare: -1001, conversion: {share: 1101}, balance: {amount: 1101, currency: 'USD'}});
  const exported = await exportTrip();
  expect(exported.viewerMemberID).toBe(alex);
  expect(exported.entries).toHaveLength(7);
  for (const row of expenses) {
    expect(row.members).toEqual(exported.group.members.map(({id, name}: Expense['members'][number]) => ({id, name})));
    for (const portion of [...row.payers, ...row.splits]) {
      expect(row.members.some(member => member.id === portion.memberID)).toBe(true);
    }
  }
  for (const row of [...expenses, ...refunds]) {
    const match = exported.entries.find((entry: {id: string}) => entry.id === row.id);
    expect(match).toMatchObject({amount: row.amount, splits: row.splits, spending: {
      paid: row.paid, share: row.share, signedShare: row.signedShare, payers: row.payers, conversion: row.conversion ?? null, balance: row.balance,
    }});
    expect(total(row.payers)).toBe(row.amount);
    expect(total(row.splits)).toBe(row.amount);
    if (row.conversion) {
      expect(total(row.conversion.payers)).toBe(row.conversion.total);
      expect(total(row.conversion.splits)).toBe(row.conversion.total);
    }
  }

  const net = (data: typeof exported) => data.summary[0].members.find((member: {id: string}) => member.id === alex).net;
  const pending = {id: repayment.id, groupID: group, fromMemberID: alex, toMemberID: maya, amount: 7999, currency: 'USD',
    status: 'pending', effective: true, allocationType: 'group_balance', expenseAllocations: []};
  expect((await (await feed('settlements')).json())).toMatchObject({total: 1, settlements: [pending]});
  expect(exported.settlements).toMatchObject([pending]);
  expect(net(exported)).toBe(0);
  await call('maya', '/v1/settlements/' + repayment.id + '/approve', {});
  expect((await (await feed('settlements')).json())).toMatchObject({settlements: [{...pending, status: 'approved'}]});
  expect(net(await exportTrip())).toBe(0);

  const denied = {...repayment, id: 'lisbon-denied', amount: 1, splits: [{memberID: maya, amount: 1}]};
  await call('alex', '/v1/settlements', denied);
  expect(net(await exportTrip())).toBe(1);
  expect(await (await feed('expenses')).json()).toMatchObject({balances: [{groupID: group, viewerMemberID: alex, currency: 'USD', amount: 1}]});
  await call('maya', '/v1/settlements/' + denied.id + '/decline', {});
  expect(await (await feed('expenses')).json()).toMatchObject({balances: []});
  const reversed = {...pending, id: denied.id, amount: 1, status: 'declined', effective: false};
  expect((await (await feed('settlements')).json())).toMatchObject({total: 2, settlements: [reversed, {...pending, status: 'approved'}]});
  const after = await exportTrip();
  expect(net(after)).toBe(0);
  expect(after.entries.some((entry: {id: string}) => entry.id === denied.id)).toBe(false);
  expect(after.settlements).toContainEqual(expect.objectContaining(reversed));

  const oldPayment = {...repayment, id: 'lisbon-legacy', amount: 1, splits: [{memberID: maya, amount: 1}]};
  await env.DB.prepare('INSERT INTO entries VALUES (?,?,?,?,?)')
    .bind(oldPayment.id, group, 'alex', JSON.stringify(oldPayment), oldPayment.createdAt).run();
  expect((await (await feed('settlements')).json<{settlements: unknown[]}>()).settlements)
    .toContainEqual(expect.objectContaining({id: oldPayment.id, status: 'settled', effective: true, reportedAt: null, reporterMemberID: null}));

  const outsider = await device('outsider', 'finance');
  for (const route of ['expenses', 'refunds', 'settlements']) {
    expect((await send(endpoint + route)).status).toBe(401);
    expect((await feed(route, cli)).status).toBe(403);
    expect(await (await feed(route, outsider)).json()).toEqual({page: 1, pageSize: 25, total: 0, [route]: [],
      ...(route === 'expenses' ? {balances: []} : {})});
    expect(await (await feed(route + '?page=2')).json()).toMatchObject({page: 2, [route]: []});
  }
  expect((await send('/v1/cli', {name: 'groups_export', arguments: {group, format: 'json'}}, finance)).status).toBe(403);
  expect((await send('/v1/cli', {name: 'groups_export', arguments: {group, format: 'json'}}, await device('outsider', 'cli'))).status).toBe(404);
});

it('refreshes outside payments and corrected baselines without changing spend or creating settlements', async () => {
  const {finance, cli} = await seedLedgerlyTrip(env);
  const {call, send, device} = tripAPI(env);
  const read = async (token = finance) => (await send(endpoint + 'expenses', undefined, token))
    .json<{expenses: Expense[]; balances: {amount: number}[]}>();
  const lodging = '/v1/entries/lisbon-airbnb';
  const dinner = '/v1/entries/lisbon-dinner/handled-amounts';
  const other = await device('maya', 'finance');
  await call('alex', dinner, {action: 'decline', report: 'dinner-outside'});
  const declined = await read();
  expect(declined.expenses.find(e => e.id === 'lisbon-dinner')).not.toHaveProperty('handledAmounts');
  expect(declined.balances).toEqual([{groupID: group, viewerMemberID: alex, currency: 'USD', amount: 2000}]);
  expect((await read(other)).balances).toEqual([{groupID: group, viewerMemberID: maya, currency: 'USD', amount: -2000}]);

  const report = 'dinner-correction';
  await call('maya', dinner, {action: 'report', report, creditor: alex, currency: 'USD', amount: 501});
  await call('alex', dinner, {action: 'approve', report});
  expect((await read()).balances).toMatchObject([{amount: 1499}]);
  const undo = (flags = {}) => send('/v1/cli', {name: 'expenses_unsettle', arguments: {
    group, expense: 'lisbon-dinner', report, ...flags,
  }}, cli);
  const {revision} = await (await undo()).json<{revision: string}>();
  expect(await (await undo({yes: true, revision})).json()).toMatchObject({reversed: true});
  expect(await read()).toEqual(declined);

  await call('alex', lodging + '/handled-baseline', {paid: {[alex]: 1234, [sam]: 100}});
  const corrected = await read();
  const row = corrected.expenses.find(e => e.id === 'lisbon-airbnb');
  expect(row).toMatchObject({share: 10001, signedShare: 10001, paid: 0, balance: {amount: -9767, currency: 'USD'},
    handledBaseline: [{debtor: alex, creditor: maya, amount: 1234, currency: 'USD'}]});
  expect(corrected.balances).toMatchObject([{amount: 1234}]);
  await call('alex', lodging + '/handled', {handled: false});
  const reopened = await read();
  expect(reopened.expenses.find(e => e.id === 'lisbon-airbnb')).not.toHaveProperty('handledBaseline');
  expect(reopened.balances).toEqual([]);
  await call('alex', lodging + '/handled', {handled: true, paid: {[alex]: 0}});
  expect((await read()).expenses.find(e => e.id === 'lisbon-airbnb')).toMatchObject({
    handled: true, handledBaseline: [], balance: {amount: -11001},
  });
  await call('alex', lodging + '/handled-baseline', {clear: true});
  const cleared = await read();
  expect(cleared.expenses.find(e => e.id === 'lisbon-airbnb')).toMatchObject({handled: true, balance: {amount: 0}});
  expect(cleared.balances).toMatchObject([{amount: 11001}]);
  expect(await (await send(endpoint + 'settlements', undefined, finance)).json()).toMatchObject({total: 1});
});

it('includes adjustment-only balances without disclosing unrelated purchases, and separates currencies and groups', async () => {
  const {finance} = await seedLedgerlyTrip(env);
  const {call, send} = tripAPI(env);
  await call('alex', '/v1/entries/lisbon-museum/handled', {handled: true, paid: {[alex]: 37}});
  const other = 'second-group', seat = 'alex-second', friend = 'seat-friend';
  await call('alex', '/v1/groups', {id: other, name: 'Second', currency: 'USD', kind: 'trip',
    members: [{id: seat, userID: 'alex', name: 'Alex'}, {id: friend, name: 'Friend'}]});
  for (const currency of ['USD', 'EUR']) {
    await call('alex', '/v1/entries', {...repayment, kind: 'expense', groupID: other, id: 'second-entry-' + currency,
      paidBy: friend, currency, amount: 37, splits: [{memberID: seat, amount: 37}]});
  }
  const feed = await (await send(endpoint + 'expenses', undefined, finance)).json<{expenses: Expense[]; balances: unknown[]}>();
  expect(feed.expenses.some(e => e.id === 'lisbon-museum')).toBe(false);
  expect(feed.balances).toHaveLength(3);
  expect(feed.balances).toEqual(expect.arrayContaining([
    {groupID: group, viewerMemberID: alex, currency: 'USD', amount: 37},
    {groupID: other, viewerMemberID: seat, currency: 'USD', amount: -37},
    {groupID: other, viewerMemberID: seat, currency: 'EUR', amount: -37},
  ]));
});

it('keeps expense rosters scoped to the group and aligned with renamed, archived and merged seats', async () => {
  const {finance} = await seedLedgerlyTrip(env);
  const {send, call} = tripAPI(env);
  const list = async () => {
    const response = await send(endpoint + 'expenses', undefined, finance);
    expect(response.status).toBe(200);
    return (await response.json<{expenses: Expense[]}>()).expenses;
  };
  const before = await list();
  const path = '/v1/groups/' + group + '/members/';
  expect((await call('maya', path + maya + '/rename', {name: 'Maya R.'})).status).toBe(200);
  const renamed = await list();
  expect(renamed).toEqual(before.map(row => ({...row, members: row.members.map(member =>
    member.id === maya ? {...member, name: 'Maya R.'} : member)})));

  const duplicate = 'seat-duplicate-lisbon';
  await env.DB.prepare('INSERT INTO members (id,group_id,name) VALUES (?,?,?)').bind(duplicate, group, 'Duplicate').run();
  const historical = {...repayment, id: 'lisbon-historical', kind: 'expense', paidBy: duplicate,
    splits: [{memberID: sam, amount: 2999}, {memberID: alex, amount: 5000}]};
  expect((await call('alex', '/v1/entries', historical)).status).toBe(200);
  await env.DB.prepare('INSERT INTO member_aliases VALUES (?,?)').bind(duplicate, maya).run();
  expect((await call('alex', path + sam + '/remove', {mode: 'archive'})).status).toBe(200);

  const otherSeat = 'seat-alex-other';
  for (const [id, user, seat] of [['other-group', 'alex', otherSeat], ['private-group', 'outsider', 'seat-outsider-private']]) {
    expect((await call(user, '/v1/groups', {id, name: id, currency: 'USD', kind: 'trip',
      members: [{id: seat, userID: user, name: user === 'alex' ? 'Alex' : 'Private name'}]})).status).toBe(201);
    expect((await call(user, '/v1/entries', {...repayment, id: id + '-expense', groupID: id, kind: 'expense',
      paidBy: seat, splits: [{memberID: seat, amount: repayment.amount}]})).status).toBe(200);
  }

  const after = await list();
  expect(after).toHaveLength(6);
  for (const row of after.filter(row => row.groupID === group)) {
    expect(row.members).toEqual([{id: alex, name: 'Alex'}, {id: maya, name: 'Maya R.'}, {id: sam, name: 'Sam'}]);
  }
  expect(after.find(row => row.id === historical.id)).toMatchObject({
    paid: 0, share: 5000, payers: [{memberID: maya, amount: historical.amount}], splits: historical.splits,
  });
  expect(after.filter(row => row.groupID !== group)).toEqual([
    expect.objectContaining({groupID: 'other-group', members: [{id: otherSeat, name: 'Alex'}]}),
  ]);
});

it('paginates Finance using date and ID and keeps legacy expense filters', async () => {
  const {finance} = await seedLedgerlyTrip(env);
  const {send, call} = tripAPI(env);
  for (let index = 0; index < 25; index++) {
    await call('alex', '/v1/entries', {...repayment, id: 'paginated-' + String(index).padStart(2, '0'), kind: 'expense'});
  }
  const page = async (query: string) => (await send(endpoint + 'expenses?' + query, undefined, finance))
    .json<{page: number; total: number; expenses: Spending[]}>();
  const first = await page('page=1');
  const second = await page('page=2');
  expect(first.total).toBe(29);
  expect(first).toMatchObject({balances: [{groupID: group, amount: 25 * repayment.amount}]});
  expect(second).not.toHaveProperty('balances');
  expect(await page('q=lodging')).not.toHaveProperty('balances');
  expect(await page('receipts=1')).not.toHaveProperty('balances');
  expect(first.expenses.map(row => row.id)).toEqual(Array.from({length: 25}, (_, index) => 'paginated-' + String(index).padStart(2, '0')));
  expect(second.expenses.map(row => row.id)).toEqual(['lisbon-pastry', 'lisbon-taxi', 'lisbon-airbnb', 'lisbon-dinner']);
  expect(await page('q=lodging&page=0')).toMatchObject({page: 1, total: 1, expenses: [{id: 'lisbon-airbnb'}]});
  expect(await page('receipts=1')).toMatchObject({total: 0});
});
