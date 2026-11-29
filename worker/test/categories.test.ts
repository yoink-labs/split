import { env } from 'cloudflare:test';
import { expect, it } from 'vitest';
import { handle } from '../src/index';

function request(path: string, user: string, body?: unknown) {
  return handle(new Request(env.APP_URL + path, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), env, user);
}

it('shares category paths only with active group members and preserves old assignments and cents', async () => {
  for (const id of ['cabins-01', 'commute-01']) {
    expect((await request('/v1/groups', 'owner', {
      id, name: id, currency: 'USD', kind: 'home',
      members: [{ id: id + '-owner', name: 'Lee', userID: 'owner' }, { id: id + '-guest', name: 'Pat' }],
    })).ok).toBe(true);
  }
  await env.DB.prepare("UPDATE members SET user_id='friend' WHERE id='cabins-01-guest'").run();
  const path = '/v1/groups/cabins-01/categories';
  const categories = [
    { path: 'Trail Projects', archived: false },
    { path: 'Trail Projects › Supplies for building shared birdhouses', archived: false },
    { path: 'Trail Projects › Old signs', archived: true },
    { path: '__proto__', archived: false },
  ];
  await expect(request(path, 'stranger', { categories })).rejects.toMatchObject({ status: 403 });
  await expect(request(path, 'owner', { categories: [{ path: '  ', archived: false }] })).rejects.toThrow('120');
  expect((await request(path, 'owner', { categories })).ok).toBe(true);
  expect((await request(path, 'owner', { categories })).ok).toBe(true);
  const entry = {
    groupID: 'cabins-01', title: 'Wood and screws', amount: 101, currency: 'USD', paidBy: 'cabins-01-owner',
    splits: [{ memberID: 'cabins-01-owner', amount: 51 }, { memberID: 'cabins-01-guest', amount: 50 }],
    kind: 'expense', splitMode: 'exact', createdAt: '2025-01-01T12:00:00Z',
  };
  for (const [id, category] of [['new-expense', categories[1].path], ['old-expense', 'Dining']]) {
    expect((await request('/v1/entries', 'owner', { ...entry, id, category })).ok).toBe(true);
  }
  const snapshot = async (user: string) => (await request('/v1/snapshot', user)).json<any>();
  const owner = await snapshot('owner');
  expect(owner.groups.find((g: { id: string }) => g.id === 'commute-01').categories).toBeUndefined();
  expect(owner.groups.find((g: { id: string }) => g.id === 'cabins-01').categories).toEqual(expect.arrayContaining(categories));
  expect(owner.entries).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'new-expense', category: categories[1].path, amount: 101, splits: entry.splits }),
    expect.objectContaining({ id: 'old-expense', category: 'Dining' }),
  ]));
  expect((await snapshot('friend')).groups[0].categories).toHaveLength(4);
  expect((await snapshot('stranger')).groups).toEqual([]);
  await env.DB.prepare("UPDATE members SET removed_at='2025-02-01' WHERE id='cabins-01-guest'").run();
  await expect(request(path, 'friend', { categories })).rejects.toMatchObject({ status: 403 });
  expect((await snapshot('friend')).groups[0].categories).toBeUndefined();
});
