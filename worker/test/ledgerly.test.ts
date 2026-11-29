import {env} from 'cloudflare:test';
import {expect, it} from 'vitest';
import {alex, group, maya, repayment, seedLedgerlyTrip, tripAPI} from './ledgerlyFixture';

type Portion = {memberID: string; amount: number};
type Spending = {
  id: string; paid: number; share: number; amount: number; signedShare: number;
  payers: Portion[]; splits: Portion[];
  conversion?: {total: number; payers: Portion[]; splits: Portion[]};
};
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
  const {expenses} = await (await feed('expenses')).json<{expenses: Spending[]}>();
  expect(expenses.map(e => e.id)).toEqual(['lisbon-pastry', 'lisbon-taxi', 'lisbon-airbnb', 'lisbon-dinner']);
  expect(expenses[0]).toMatchObject({paid: 101, share: 0, viewerMemberID: alex, groupID: group});
  expect(expenses[1]).toMatchObject({paid: 500, share: 2000, payers: [{memberID: maya, amount: 2501}, {memberID: alex, amount: 500}]});
  expect(expenses[2]).toMatchObject({paid: 0, share: 10001, cardAmount: null, conversion: {share: 11001, provenance: 'recorded_rate'}});
  expect(expenses[3]).toMatchObject({paid: 6001, share: 3001, cardAmount: {amount: 6602, currency: 'USD', provenance: 'recorded_statement'},
    conversion: {paid: 6602, share: 3302, provenance: 'recorded_statement'}});
  const {refunds} = await (await feed('refunds')).json<{refunds: Spending[]}>();
  expect(refunds).toHaveLength(1);
  expect(refunds[0]).toMatchObject({kind: 'refund', refundOf: 'lisbon-airbnb', spendCategory: 'Lodging', paid: 0, share: 1001,
    signedShare: -1001, conversion: {share: 1101}});
  const exported = await exportTrip();
  expect(exported.viewerMemberID).toBe(alex);
  expect(exported.entries).toHaveLength(7);
  for (const row of [...expenses, ...refunds]) {
    const match = exported.entries.find((entry: {id: string}) => entry.id === row.id);
    expect(match).toMatchObject({amount: row.amount, splits: row.splits, spending: {
      paid: row.paid, share: row.share, signedShare: row.signedShare, payers: row.payers, conversion: row.conversion ?? null,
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
  await call('maya', '/v1/settlements/' + denied.id + '/decline', {});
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
    expect(await (await feed(route, outsider)).json()).toEqual({page: 1, pageSize: 25, total: 0, [route]: []});
    expect(await (await feed(route + '?page=2')).json()).toMatchObject({page: 2, [route]: []});
  }
  expect((await send('/v1/cli', {name: 'groups_export', arguments: {group, format: 'json'}}, finance)).status).toBe(403);
  expect((await send('/v1/cli', {name: 'groups_export', arguments: {group, format: 'json'}}, await device('outsider', 'cli'))).status).toBe(404);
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
  expect(first.expenses.map(row => row.id)).toEqual(Array.from({length: 25}, (_, index) => 'paginated-' + String(index).padStart(2, '0')));
  expect(second.expenses.map(row => row.id)).toEqual(['lisbon-pastry', 'lisbon-taxi', 'lisbon-airbnb', 'lisbon-dinner']);
  expect(await page('q=lodging&page=0')).toMatchObject({page: 1, total: 1, expenses: [{id: 'lisbon-airbnb'}]});
  expect(await page('receipts=1')).toMatchObject({total: 0});
});
