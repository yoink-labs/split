import worker, {handle} from '../src/index';
import {manageDevices} from '../src/cli/devices';
import type {Entry} from '../src/ledger';

export const group = 'lisbon-weekend';
export const alex = 'seat-alex-lisbon', maya = 'seat-maya-lisbon', sam = 'seat-sam-lisbon';
const base = {groupID: group, currency: 'USD', kind: 'expense', splitMode: 'exact'} as const;
export const repayment: Entry = {
  ...base, id: 'lisbon-repayment', kind: 'settlement', title: 'Settlement', paidBy: alex,
  amount: 7999, splits: [{memberID: maya, amount: 7999}], createdAt: '2026-08-05T12:00:00.000Z',
};

export function tripAPI(env: Env) {
  function request(path: string, data?: unknown, token?: string) {
    return new Request(env.APP_URL + path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: {'Content-Type': 'application/json', ...(token ? {Authorization: 'Bearer ' + token} : {})},
      body: data === undefined ? undefined : JSON.stringify(data),
    });
  }
  const send = (path: string, data?: unknown, token?: string) => worker.fetch(request(path, data, token), env);
  const call = (user: string, path: string, data?: unknown) => handle(request(path, data), env, user);
  async function device(user: string, scope: 'finance' | 'cli') {
    const {code, device} = await (await send('/v1/device/start', {name: 'Fictional trip test', scope})).json<{code: string; device: string}>();
    await manageDevices(request('/v1/device/approve', {code}), env, user);
    return (await (await send('/v1/device/poll', {device})).json<{token: string}>()).token;
  }
  return {call, send, device};
}

export async function seedLedgerlyTrip(env: Env) {
  const {call, device} = tripAPI(env);
  await call('alex', '/v1/groups', {
    id: group, name: 'Lisbon Weekend', currency: 'USD', kind: 'trip',
    members: [{id: alex, name: 'Alex', userID: 'alex'}, {id: maya, name: 'Maya'}, {id: sam, name: 'Sam'}],
  });
  await env.DB.prepare('UPDATE members SET user_id=? WHERE id=?').bind('maya', maya).run();
  const rows: Entry[] = [
    {
      ...base, id: 'lisbon-dinner', title: 'Shared dinner', category: 'Food', currency: 'EUR',
      amount: 6001, paidBy: alex, splits: [{memberID: alex, amount: 3001}, {memberID: maya, amount: 3000}],
      exchange: {target: 'USD', rateE8: 110_014_998, date: '2026-08-01', source: 'Statement', statementAmount: 6602},
      createdAt: '2026-08-01T18:00:00.000Z',
    }, {
      ...base, id: 'lisbon-airbnb', title: 'Airbnb', category: 'Lodging', currency: 'EUR',
      amount: 30001, paidBy: maya, splits: [{memberID: alex, amount: 10001}, {memberID: maya, amount: 20000}],
      exchange: {target: 'USD', rateE8: 110_000_000, date: '2026-08-02', source: 'Manual'},
      createdAt: '2026-08-02T11:00:00.000Z',
    }, {
      ...base, id: 'lisbon-airbnb-refund', kind: 'refund', title: 'Airbnb partial refund', currency: 'EUR',
      refundOf: 'lisbon-airbnb', amount: 3001, paidBy: maya, splits: [{memberID: alex, amount: 1001}, {memberID: maya, amount: 2000}],
      exchange: {target: 'USD', rateE8: 110_000_000, date: '2026-08-03', source: 'Manual'},
      createdAt: '2026-08-03T09:00:00.000Z',
    }, {
      ...base, id: 'lisbon-taxi', title: 'Taxi', category: 'Transport',
      amount: 3001, paidBy: maya, payers: [{memberID: maya, amount: 2501}, {memberID: alex, amount: 500}],
      splits: [{memberID: alex, amount: 2000}, {memberID: maya, amount: 1001}],
      createdAt: '2026-08-04T08:00:00.000Z',
    }, {
      ...base, id: 'lisbon-pastry', title: 'Pastry for Maya', category: 'Food',
      amount: 101, paidBy: alex, splits: [{memberID: maya, amount: 101}],
      createdAt: '2026-08-04T09:00:00.000Z',
    }, {
      ...base, id: 'lisbon-museum', title: 'Sam’s museum ticket',
      amount: 100, paidBy: sam, splits: [{memberID: sam, amount: 100}],
      createdAt: '2026-08-04T10:00:00.000Z',
    },
  ];
  for (const row of rows) {
    const result = await call(row.paidBy === maya ? 'maya' : 'alex', '/v1/entries', row);
    if (!result.ok) throw new Error(row.id + ': ' + await result.text());
  }
  // Equal amounts in opposite directions leave the group repayment unchanged.
  await call('alex', '/v1/entries/lisbon-airbnb/handled', {handled: true, paid: {[alex]: 2000}});
  await call('maya', '/v1/entries/lisbon-dinner/handled-amounts', {
    action: 'report', report: 'dinner-outside', creditor: alex, amount: 2000, currency: 'USD',
  });
  await call('alex', '/v1/settlements', repayment);
  return {finance: await device('alex', 'finance'), cli: await device('alex', 'cli')};
}
