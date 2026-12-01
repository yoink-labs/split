import { env } from 'cloudflare:test';
import { expect, it } from 'vitest';
import { fixtureOperation as operate } from './cliFixtures';
import { handle } from '../src/index';
import { allocate, balances, dailyCosts, nightRate, validateEntry, type Entry } from '../src/ledger';

const owner = 'user-alex';
const group = {
  id: 'night-trip', name: 'Airbnb trip', kind: 'trip', currency: 'USD',
  members: ['alex', 'maya', 'harris', 'sam'].map((name, i) => ({
    id: 'member-' + name, name, userID: i === 0 ? owner : null,
  })),
};
const ids = group.members.map(m => m.id);
const amount = 109_462;
const nights = [3, 3, 3, 4];
const amounts = allocate(amount, nights);
const stay: Entry = {
  id: 'night-stay', groupID: group.id, title: 'Airbnb', amount, currency: 'USD', paidBy: ids[0],
  kind: 'expense', splitMode: 'nights', createdAt: '2026-11-10T12:00:00Z',
  spread: {start: '2026-11-12', end: '2026-11-16'},
  splits: ids.map((memberID, i) => ({memberID, amount: amounts[i], nights: nights[i]})),
};
const request = (path: string, body?: unknown) => new Request('https://split-api.yoinklabs.dev' + path,
  body === undefined ? {} : {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});

it('validates counts, dates, members, and the exact weighted allocation', () => {
  const saved = validateEntry(stay, ids);
  expect(saved.splitMode).toBe('shares');
  expect(saved.splits).toEqual(stay.splits);
  expect(nightRate(saved)).toBe(8420);
  expect(() => validateEntry({...stay, splits: stay.splits.map((s, i) => ({...s, nights: i === 0 ? 2.5 : s.nights}))}, ids)).toThrow();
  expect(() => validateEntry({...stay, spread: {start: '2026-02-30', end: '2026-03-05'}}, ids)).toThrow();
  expect(() => validateEntry({...stay, spread: {...stay.spread!, end: '2026-11-15'}}, ids)).toThrow();
  expect(() => validateEntry({...stay, splits: stay.splits.map((s, i) => ({...s, amount: s.amount + (i === 0 ? 1 : i === 1 ? -1 : 0)}))}, ids)).toThrow();
  expect(() => validateEntry(stay, ids.slice(0, -1))).toThrow();
});

it('adds daily items in original currency and retains every cent across dates', () => {
  const dinner: Entry = {
    ...stay, id: 'night-dinner', title: 'Dinner', amount: 3100, spread: undefined, splitMode: 'exact',
    createdAt: '2026-11-12T20:00:00Z', splits: [{memberID: ids[0], amount: 3100}],
  };
  const days = dailyCosts([stay, dinner], ids[0]);
  expect(days.map(d => d.day)).toEqual(['2026-11-14', '2026-11-13', '2026-11-12']);
  expect(days[2]).toMatchObject({amount: 11_521, items: [{title: 'Airbnb', amount: 8421}, {title: 'Dinner', amount: 3100}]});
  expect(dailyCosts([stay], ids[3]).map(d => d.amount)).toEqual([8420, 8420, 8420, 8421]);
  expect(dailyCosts([{...dinner, spread: stay.spread}], ids[0]).map(d => d.amount)).toEqual([775, 775, 775, 775]);
});

it('round-trips dates and counts through editing after settlement and undo', async () => {
  await handle(request('/v1/groups', group), env, owner);
  await expect(handle(request('/v1/entries', stay), env, 'stranger')).rejects.toThrow('not a member');
  const old: Entry = {
    ...stay, splitMode: 'shares',
    splits: ids.map((memberID, i) => ({memberID, amount: allocate(amount, [1, 1, 1, 1])[i]})),
  };
  await handle(request('/v1/entries', old), env, owner);
  const payments: Entry[] = old.splits.slice(1).map((s, i) => ({
    ...old, id: 'night-payment-' + i, amount: s.amount, paidBy: s.memberID, kind: 'settlement',
    splitMode: 'exact', spread: undefined, splits: [{memberID: ids[0], amount: s.amount}],
  }));
  expect(balances([old, ...payments], 'USD')).toEqual(Object.fromEntries(ids.map(id => [id, 0])));
  await expect(handle(request('/v1/entries/' + stay.id + '/edit', {original: old, entry: stay}), env, 'stranger')).rejects.toThrow();
  const response = await handle(request('/v1/entries/' + stay.id + '/edit', {original: old, entry: stay}), env, owner);
  expect(response.status).toBe(200);
  const {entries} = await (await handle(request('/v1/snapshot'), env, owner)).json<{entries: Entry[]}>();
  expect(entries[0]).toMatchObject({spread: stay.spread, splits: stay.splits});
  expect(balances([entries[0], ...payments], 'USD')[ids[3]]).toBe(old.splits[3].amount - stay.splits[3].amount);
  expect((await handle(request('/v1/entries/' + stay.id + '/edit', {original: entries[0], entry: old}), env, owner)).status).toBe(200);
});

it('uses the existing membership-protected CLI and MCP paths for daily costs', async () => {
  await handle(request('/v1/groups', group), env, owner);
  const added = await operate('expenses_add', {
    group: group.id, title: 'Airbnb', amount: '1094.62', payer: ids[0], mode: 'nights',
    participants: ids, values: ['3', '3', '3', '4'],
    spreadStart: '2026-11-12', spreadEnd: '2026-11-16',
  }, env, owner, handle);
  expect(added).toMatchObject({splitMode: 'nights', nightRate: 8420});
  const args = {group: group.id, member: ids[3]};
  const costs = await operate('groups_daily', args, env, owner, handle);
  expect(costs).toMatchObject([{memberID: ids[3], days: [{day: '2026-11-15', amount: 8420}, {}, {}, {}]}]);
  await expect(operate('groups_daily', args, env, 'stranger', handle)).rejects.toThrow();
});

it('derives nights from personal dates and skips nights before arrival', () => {
  const [first, ...others] = stay.splits;
  const dated = {...first, stay: {start: '2026-11-13', end: '2026-11-16'}, nights: undefined};
  const input = {...stay, splits: [dated, ...others]};
  const validated = validateEntry(input, ids);
  expect(validated.splits[0]).toMatchObject({nights: 3, stay: dated.stay});
  const days = dailyCosts([validated], ids[0]);
  expect(days.map(day => day.day)).toEqual(['2026-11-15', '2026-11-14', '2026-11-13']);
  expect(days.reduce((sum, day) => sum + day.amount, 0)).toBe(first.amount);
  for (const invalid of [
    {start: '2026-11-15', end: '2026-11-14'},
    {start: '2026-11-13', end: '2026-11-13'},
    {start: '2026-11-11', end: '2026-11-16'},
    {start: '2026-11-13', end: '2026-11-17'},
    {start: '2026-11-31', end: '2026-12-01'},
  ]) {
    expect(() => validateEntry({...input, splits: [{...dated, stay: invalid}, ...others]}, ids)).toThrow();
  }
  expect(() => validateEntry({...input, splits: [{...dated, memberID: 'unknown-member'}, ...others]}, ids)).toThrow();
});

it('edits a member’s dates and uses an actual charged amount in converted daily totals', async () => {
  await handle(request('/v1/groups', group), env, owner);
  const added = await operate('expenses_add', {
    group: group.id, title: 'Airbnb', amount: '120.00', currency: 'EUR', chargedAmount: '130.00',
    date: '2026-11-12', payer: ids[0], mode: 'nights', participants: ids.slice(0, 2), values: ['3', '4'],
    stays: [{member: ids[0], start: '2026-11-13', end: '2026-11-16'}],
    spreadStart: '2026-11-12', spreadEnd: '2026-11-16',
  }, env, owner, handle) as Entry;
  const args = {group: group.id, expense: added.id, stays: [{member: ids[0], start: '2026-11-14', end: '2026-11-16'}]};
  const preview = await operate('expenses_edit', args, env, owner, handle) as {revision: string};
  await operate('expenses_edit', {...args, yes: true, revision: preview.revision}, env, owner, handle);
  const original = await operate('groups_daily', {group: group.id, member: ids[0]}, env, owner, handle);
  expect(original).toMatchObject([{days: [{day: '2026-11-15', currency: 'EUR', amount: 1500}, {day: '2026-11-14', amount: 1500}]}]);
  const converted = await operate('groups_daily', {group: group.id, member: ids[0], currency: 'USD'}, env, owner, handle);
  expect(converted).toMatchObject([{convertedTo: 'USD', days: [
    {day: '2026-11-15', currency: 'USD', amount: 1625},
    {day: '2026-11-14', currency: 'USD', amount: 1625},
  ]}]);
});

it('returns the previous and saved payer when confirming a nights expense edit', async () => {
  await handle(request('/v1/groups', group), env, owner);
  const added = await operate('expenses_add', {
    group: group.id, title: 'Rio Airbnb', amount: '100.01', currency: 'BRL', payer: ids[0], mode: 'nights',
    participants: ids.slice(0, 2), values: ['1', '2'],
    stays: [{member: ids[0], start: '2026-11-12', end: '2026-11-13'}],
    spreadStart: '2026-11-12', spreadEnd: '2026-11-14',
  }, env, owner, handle) as Entry;
  const args = {group: group.id, expense: added.id, payer: ids[1]};
  const preview = await operate('expenses_edit', args, env, owner, handle) as {revision: string};
  const before = {paidBy: ids[0], payerNames: [{memberID: ids[0], name: 'alex', amount: 10001}]};
  const after = {paidBy: ids[1], payerNames: [{memberID: ids[1], name: 'maya', amount: 10001}]};
  const nightsDetails = {splitMode: 'nights', splits: [
    {memberID: ids[0], amount: 3334, nights: 1, stay: {start: '2026-11-12', end: '2026-11-13'}},
    {memberID: ids[1], amount: 6667, nights: 2},
  ]};
  expect(preview).toMatchObject({before: {...before, ...nightsDetails}, after: {...after, ...nightsDetails}});
  expect(await operate('expenses_edit', {...args, yes: true, revision: preview.revision}, env, owner, handle))
    .toMatchObject({applied: true, id: added.id, before: {...before, ...nightsDetails}, after: {...after, ...nightsDetails}});
  expect(await operate('expenses_show', {group: group.id, expense: added.id}, env, owner, handle)).toMatchObject({...after, ...nightsDetails});
});
