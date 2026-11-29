import { body, HTTPError, json } from './http';
import { InputError, type GroupCategory } from './ledger';

export async function saveGroupCategories(request: Request, db: D1Database, group: string, user: string) {
  const active = 'SELECT 1 FROM members WHERE group_id=? AND user_id=? AND removed_at IS NULL';
  if (!await db.prepare(active).bind(group, user).first()) {
    throw new HTTPError(403, 'Only active group members can save categories.');
  }
  const { categories } = await body(request, 65536);
  if (!Array.isArray(categories) || !categories.length || categories.length > 100) {
    throw new InputError('Choose between 1 and 100 categories.');
  }
  const rows = new Map<string, GroupCategory>();
  for (const row of categories) {
    const path = typeof row?.path === 'string' ? row.path.trim().normalize('NFC') : '';
    if (!path || path.length > 120 || /[\u0000-\u001f\u007f]/.test(path) || typeof row.archived !== 'boolean') {
      throw new InputError('Use category names between 1 and 120 characters.');
    }
    rows.set(path.toLowerCase(), { path, archived: row.archived });
  }
  const result = await db.prepare(`INSERT INTO group_categories (group_id,category_key,path,archived)
    SELECT ?,item.key,json_extract(item.value,'$.path'),json_extract(item.value,'$.archived')
    FROM json_each(?) AS item WHERE EXISTS (${active})
    ON CONFLICT(group_id,category_key) DO UPDATE SET path=excluded.path,archived=excluded.archived`)
    .bind(group, JSON.stringify(Object.fromEntries(rows)), group, user).run();
  if (!result.meta.changes) throw new HTTPError(403, 'Only active group members can save categories.');
  return json({ ok: true });
}

export async function visibleCategories(db: D1Database, user: string) {
  const categories = new Map<string, GroupCategory[]>();
  const rows = (await db.prepare(`SELECT c.group_id,c.path,c.archived FROM group_categories c
    JOIN members m ON m.group_id=c.group_id WHERE m.user_id=? AND m.removed_at IS NULL
    ORDER BY c.category_key`).bind(user).all<{group_id: string; path: string; archived: number}>()).results;
  for (const row of rows) {
    const list = categories.get(row.group_id) ?? [];
    list.push({ path: row.path, archived: Boolean(row.archived) });
    categories.set(row.group_id, list);
  }
  return categories;
}
