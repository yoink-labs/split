// Parser for Splitwise's per-group "Export as spreadsheet" CSV. Shared by the web client and
// covered by Worker tests; the iOS app has the same rules in SplitwiseImport.swift.
import { allocate, currencies } from './ledger';
import { distributeConvertedAmount } from './exchange';
import { convert, type Exchange } from './fx';

export interface ImportShare { name: string; amount: number }
export interface ImportRow {
  title: string; day: string; payer: string; amount: number; currency: string; category?: string;
  payment: boolean; splits: ImportShare[]; payers?: ImportShare[];
  /** A negative-cost Splitwise row: payer received the money back and splits are the credits. */
  refund?: boolean;
  exchange?: Exchange;
}
export interface SplitwiseGroup {
  name: string; members: string[]; rows: ImportRow[];
  /** Splitwise's own "Total balance" rows: currency → member → minor units. */
  totals: Record<string, Record<string, number>>;
  skipped: string[]; fingerprint: string;
}
export interface Mismatch { currency: string; member: string; expected: number; imported: number }
export const MAX_ROWS = 1500;

export function csvTable(raw: string): string[][] {
  const text = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const first = text.slice(0, text.indexOf('\n') < 0 ? text.length : text.indexOf('\n'));
  const delimiter = (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted;
    } else if (!quoted && (c === delimiter || c === '\n')) {
      row.push(cell); cell = '';
      if (c === '\n') { rows.push(row); row = []; }
    } else cell += c;
  }
  if (quoted) throw new Error('Unclosed quotation mark in CSV.');
  if (row.length || cell) { row.push(cell); rows.push(row); }
  return rows;
}

const key = (s: string) => s.trim().toLowerCase();
// Splitwise translates the header, categories and the total label into the account language,
// so columns are matched by position and rows by shape. These lists only add confidence.
const PAYMENT = ['payment', 'zahlung', 'pago', 'paiement', 'pagamento', 'betaling', 'betalning', 'płatność', 'platba', 'платеж', 'ödeme'];
const TOTAL = ['total balance', 'gesamtbilanz', 'saldo total', 'solde total', 'saldo totale', 'totaal saldo', 'saldo całkowite', 'общий баланс'];
// Splitwise get_categories by ID (en, de, es, fr). Keep in sync with SplitwiseImport.swift.
const CATEGORY: Record<string, string> = {
  'dining out': 'Dining', 'restaurant': 'Dining', 'restaurantes': 'Dining', 'sorties': 'Dining',
  'groceries': 'Groceries', 'lebensmittel': 'Groceries', 'alimentos': 'Groceries', 'courses': 'Groceries',
  'liquor': 'Liquor', 'alkohol': 'Liquor', 'licor': 'Liquor', 'alcool': 'Liquor',
  'rent': 'Rent', 'miete': 'Rent', 'alquiler': 'Rent', 'location': 'Rent',
  'mortgage': 'Rent', 'zinsen': 'Rent', 'hipoteca': 'Rent', 'prêt immobilier': 'Rent',
  'household supplies': 'Home', 'haushaltsgegenstände': 'Home', 'suministros del hogar': 'Home', 'articles ménagers': 'Home',
  'furniture': 'Home', 'möbel': 'Home', 'muebles': 'Home', 'meubles': 'Home',
  'maintenance': 'Home', 'instandhaltung': 'Home', 'mantenimiento': 'Home', 'entretien': 'Home',
  'pets': 'Home', 'haustiere': 'Home', 'mascotas': 'Home', 'animaux': 'Home',
  'services': 'Home', 'dienstleistungen': 'Home', 'servicios': 'Home',
  'electronics': 'Home', 'elektronik': 'Home', 'electrónica': 'Home', 'électronique': 'Home',
  'home - other': 'Home', 'zuhause - sonstiges': 'Home', 'casa - otro': 'Home', 'maison - autre': 'Home',
  'electricity': 'Utilities', 'elektrizität': 'Utilities', 'electricidad': 'Utilities', 'électricité': 'Utilities',
  'heat/gas': 'Utilities', 'heizung/gas': 'Utilities', 'calefacción': 'Utilities', 'chauffage/gaz': 'Utilities',
  'water': 'Utilities', 'wasser': 'Utilities', 'agua': 'Utilities', 'eau': 'Utilities',
  'tv/phone/internet': 'Utilities', 'fernsehen/telefon/internet': 'Utilities', 'tv/teléfono/internet': 'Utilities', 'tv/téléphone/internet': 'Utilities',
  'trash': 'Utilities', 'müll': 'Utilities', 'basura': 'Utilities', 'poubelles': 'Utilities',
  'cleaning': 'Utilities', 'reinigung': 'Utilities', 'limpieza': 'Utilities', 'nettoyage': 'Utilities',
  'utilities - other': 'Utilities', 'nebenkosten - sonstiges': 'Utilities', 'utilidades - otro': 'Utilities', 'services publics - autre': 'Utilities',
  'taxi': 'Transport',
  'bus/train': 'Transport', 'bus/zug': 'Transport', 'autobús/tren': 'Transport',
  'car': 'Transport', 'auto': 'Transport', 'coche': 'Transport', 'voiture': 'Transport',
  'gas/fuel': 'Transport', 'treibstoff': 'Transport', 'gasolina': 'Transport', 'essence': 'Transport',
  'parking': 'Transport', 'parken': 'Transport', 'estacionamiento': 'Transport',
  'bicycle': 'Transport', 'fahrrad': 'Transport', 'bicicleta': 'Transport', 'vélo': 'Transport',
  'transportation - other': 'Transport', 'verkehrsmittel - sonstiges': 'Transport', 'transporte - otro': 'Transport', 'transport - autre': 'Transport',
  'plane': 'Travel', 'flugzeug': 'Travel', 'avión': 'Travel', 'avion': 'Travel',
  'hotel': 'Travel', 'hôtel': 'Travel',
  'movies': 'Entertainment', 'kino': 'Entertainment', 'películas': 'Entertainment', 'cinéma': 'Entertainment',
  'music': 'Entertainment', 'musik': 'Entertainment', 'música': 'Entertainment', 'musique': 'Entertainment',
  'sports': 'Entertainment', 'sport': 'Entertainment', 'deportes': 'Entertainment',
  'games': 'Entertainment', 'spiele': 'Entertainment', 'juegos': 'Entertainment', 'jeux': 'Entertainment',
  'entertainment - other': 'Entertainment', 'unterhaltung - sonstiges': 'Entertainment', 'entretenimiento - otro': 'Entertainment', 'loisirs - autre': 'Entertainment',
  'clothing': 'Shopping', 'kleidung': 'Shopping', 'ropa': 'Shopping', 'vêtements': 'Shopping',
  'gifts': 'Gifts', 'geschenke': 'Gifts', 'regalos': 'Gifts', 'cadeaux': 'Gifts',
  'medical expenses': 'Health', 'medikamente': 'Health', 'gastos médicos': 'Health', 'dépenses médicales': 'Health',
  'education': 'Education', 'bildung': 'Education', 'formación': 'Education', 'scolarité': 'Education',
  'childcare': 'Education', 'kinderbetreuung': 'Education', 'guardería': 'Education', 'enfants': 'Education',
  'insurance': 'Fees', 'versicherung': 'Fees', 'seguro': 'Fees', 'assurance': 'Fees',
  'taxes': 'Fees', 'steuern': 'Fees', 'impuestos': 'Fees', 'impôts/taxes': 'Fees',
  'food and drink - other': 'Dining', 'essen und trinken - sonstiges': 'Dining', 'comidas y bebidas - otro': 'Dining', 'nourriture et boissons - autre': 'Dining',
  'life - other': 'Other', 'leben - sonstiges': 'Other', 'vida - otro': 'Other', 'vie - autre': 'Other',
  'other': 'Other', 'sonstiges': 'Other', 'otro': 'Other', 'autre': 'Other',
  'entertainment': 'Entertainment', 'unterhaltung': 'Entertainment', 'entretenimiento': 'Entertainment', 'loisirs': 'Entertainment',
};
export function splitCategory(name: string) {
  const label = key(name);
  return Object.hasOwn(CATEGORY, label) ? CATEGORY[label] : name.slice(0, 50);
}
/** The header is the first row with 6+ cells whose first cell isn't a date and fourth isn't an amount. */
function isHeader(row: string[]) {
  return row.length >= 6 && row.slice(0, 5).every(c => c.trim()) && !isoDay(row[0]) && minor(row[3]) === null;
}
export function detectSplitwise(raw: string) {
  try { return csvTable(raw).slice(0, 5).some(isHeader); } catch { return false; }
}
export function groupNameFromFile(file: string) {
  let name = file.replace(/\.[^.]+$/, '').replace(/_\d{4}-\d{2}-\d{2}_export$/, '').replace(/[-_]+/g, ' ').trim();
  if (!name) return 'Splitwise group';
  if (name === name.toLowerCase()) name = name.replace(/\b\p{L}/gu, c => c.toUpperCase());
  return name.slice(0, 80);
}
/** Signed decimal with up to two places, to integer minor units. Empty is zero. */
export function minor(text: string): number | null {
  let s = text.trim();
  if (!s) return 0;
  const negative = s.startsWith('-');
  if (negative || s.startsWith('+')) s = s.slice(1);
  const m = s.match(/^(\d{1,10})(?:\.(\d{1,2}))?$/);
  if (!m) return null;
  const value = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  if (value > 100_000_000_000) return null;
  return negative ? -value : value;
}
export function isoDay(text: string): string | null {
  const t = text.trim();
  const valid = (d: string) => { if (!/^\d{4}-\d\d-\d\d$/.test(d)) return false; const t = Date.parse(d + 'T12:00:00Z'); return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d; };
  if (valid(t.slice(0, 10))) return t.slice(0, 10);
  const p = t.split('/');
  if (p.length === 3 && /^\d{1,2}$/.test(p[0]) && /^\d{1,2}$/.test(p[1]) && /^\d{2}(\d{2})?$/.test(p[2])) {
    const d = `${p[2].length === 2 ? '20' + p[2] : p[2]}-${p[0].padStart(2, '0')}-${p[1].padStart(2, '0')}`;
    if (valid(d)) return d;
  }
  return null;
}
async function sha256(text: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
}

export async function parseSplitwise(raw: string, fileName: string): Promise<SplitwiseGroup> {
  const rows = csvTable(raw);
  const start = rows.findIndex(isHeader);
  if (start < 0) throw new Error(`${fileName} isn’t a Splitwise export. In Splitwise, open the group, then Settings → Export as spreadsheet.`);
  const header = rows[start];
  const columns: [number, string][] = [];
  for (let i = 5; i < header.length; i++) { const n = header[i].trim(); if (n) columns.push([i, n.slice(0, 60)]); }
  if (!columns.length || columns.length > 50) throw new Error(`${fileName} needs 1–50 member columns.`);
  if (new Set(columns.map(c => key(c[1]))).size !== columns.length) throw new Error(`Two people in ${fileName} share a name. Rename one in Splitwise and export again.`);
  const order = columns.map(c => c[1]);
  const out: ImportRow[] = [], totals: SplitwiseGroup['totals'] = Object.create(null), skipped: string[] = [];
  for (let r = start + 1; r < rows.length; r++) {
    const row = rows[r], line = r + 1, cell = (i: number) => (row[i] ?? '').trim();
    if (row.every(c => !c.trim())) continue;
    const bad = () => new Error(`Check row ${line} of ${fileName}.`);
    const title = cell(1), currency = cell(4).toUpperCase();
    const nets: [string, number][] = columns.map(([i, n]) => { const v = minor(cell(i)); if (v === null) throw bad(); return [n, v]; });
    if (TOTAL.includes(key(title)) || (!cell(2) && !cell(3) && currency)) {
      if (!currency) throw bad();
      totals[currency] = Object.fromEntries(nets);
      continue;
    }
    const day = isoDay(cell(0)), cost = minor(cell(3));
    if (!day || !title || cost === null) throw bad();
    if (!currencies.includes(currency as typeof currencies[number])) { skipped.push(`${title} (${currency || 'no currency'} isn’t supported yet)`); continue; }
    const positive = nets.filter(n => n[1] > 0), negative = nets.filter(n => n[1] < 0);
    const credit = positive.reduce((a, n) => a + n[1], 0), debit = -negative.reduce((a, n) => a + n[1], 0);
    if (credit !== debit) throw new Error(`Row ${line} of ${fileName} doesn’t balance.`);
    if (credit === 0) { skipped.push(`${title} (no effect on balances)`); continue; }
    const clean = title.slice(0, 120), category = cell(2);
    if (PAYMENT.includes(key(category)) && positive.length === 1 && negative.length === 1) {
      out.push({ title: clean, day, payer: positive[0][0], amount: credit, currency, payment: true, splits: [{ name: negative[0][0], amount: credit }] });
      continue;
    }
    const general = ['general', 'allgemein', 'general ', 'général', 'generale', 'geral', 'algemeen'];
    const categoryField = category && !general.includes(key(category)) ? { category: splitCategory(category) } : {};
    // Splitwise records a refund as a negative cost: the receiver nets negative, the people credited net positive.
    if (cost < 0 && negative.length === 1 && -cost >= debit) {
      const receiver = negative[0][0], amount = -cost, own = amount - debit;
      const credits: ImportShare[] = positive.map(([name, net]) => ({ name, amount: net }));
      if (own > 0) credits.push({ name: receiver, amount: own });
      credits.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
      out.push({ title: clean, day, payer: receiver, amount, currency, payment: false, refund: true, splits: credits, ...categoryField });
      continue;
    }
    const total = Math.max(Math.abs(cost), credit), extra = total - credit;
    const own = positive.length === 1 ? [extra] : extra === 0 ? positive.map(() => 0) : allocate(extra, positive.map(p => p[1]));
    const payers: ImportShare[] = [], splits: ImportShare[] = [];
    positive.forEach(([name, net], i) => { payers.push({ name, amount: net + own[i] }); if (own[i] > 0) splits.push({ name, amount: own[i] }); });
    for (const [name, net] of negative) splits.push({ name, amount: -net });
    splits.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
    out.push({ title: clean, day, payer: payers[0].name, amount: total, currency, payment: false, splits,
      ...categoryField,
      ...(payers.length > 1 ? { payers } : {}) });
  }
  if (!out.length) throw new Error(`${fileName} has no expenses to import.`);
  if (out.length > MAX_ROWS) throw new Error(`${fileName} has ${out.length} entries. Split imports up to ${MAX_ROWS} per group.`);
  return { name: groupNameFromFile(fileName), members: order, rows: out, totals, skipped, fingerprint: await sha256(raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')) };
}

export function importedBalances(g: Pick<SplitwiseGroup, 'rows'>) {
  const result: Record<string, Record<string, number>> = {};
  for (const r of g.rows) {
    const c = (result[r.currency] ??= Object.create(null));
    const sign = r.refund ? -1 : 1;
    for (const p of r.payers ?? [{ name: r.payer, amount: r.amount }]) c[p.name] = (c[p.name] ?? 0) + sign * p.amount;
    for (const s of r.splits) c[s.name] = (c[s.name] ?? 0) - sign * s.amount;
  }
  return result;
}

export function settledImportRow(row: ImportRow): ImportRow {
  if (!row.exchange) return row;
  const amount = convert(row.amount, row.exchange.rateE8);
  const distribute = (shares: ImportShare[]) => {
    const amounts = distributeConvertedAmount(amount, shares.map(share => share.amount));
    return shares.map((share, index) => ({ ...share, amount: amounts[index] }));
  };
  return { ...row, amount, currency: row.exchange.target, exchange: undefined,
    splits: distribute(row.splits), payers: row.payers && distribute(row.payers) };
}
/** Imported balances against Splitwise's "Total balance" rows. Empty means exact to the cent. */
export function reconcile(g: SplitwiseGroup): Mismatch[] {
  const imported = importedBalances(g), out: Mismatch[] = [];
  for (const currency of Object.keys(g.totals).sort()) {
    if (!currencies.includes(currency as typeof currencies[number])) continue;
    for (const member of g.members) {
      const expected = g.totals[currency]?.[member] ?? 0, got = imported[currency]?.[member] ?? 0;
      if (expected !== got) out.push({ currency, member, expected, imported: got });
    }
  }
  return out;
}
export function mainCurrency(g: Pick<SplitwiseGroup, 'rows'>) {
  const counts = new Map<string, number>();
  for (const r of g.rows) counts.set(r.currency, (counts.get(r.currency) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? 'USD';
}
export async function importGroupID(fingerprint: string, user: string) {
  return 'sw-' + (await sha256(user + ':' + fingerprint)).slice(0, 40);
}
