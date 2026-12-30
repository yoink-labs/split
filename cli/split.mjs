import { hostname } from 'node:os';
import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { client } from './lib/client.mjs';
import { tools, reviewedWrites, spelling, flags, flagName, outputs } from './lib/catalog.mjs';
import { completion } from './lib/completion.mjs';
import { serve } from './lib/stdio.mjs';
import { photoData, resolvePhotos } from './lib/photos.mjs';
export { photoData };

import version from './release/version.json' with { type: 'json' };
export { version };
const positionalExpense = tool => tool.name === 'expenses_dispute';
function usage(tool) {
  const { properties, required } = tool.inputSchema;
  const args = Object.entries(properties).filter(([key]) => key !== 'file' || !properties.csv).map(([key, spec]) => {
    if (key === 'expense' && positionalExpense(tool)) return '<id>';
    if (key === 'csv') return '(--file PATH [--file PATH ...] | --csv VALUE [--file NAME])';
    const flag = (tool.name === 'expenses_combine' && key === 'yes' ? '--yes|-y' : '--' + flagName(key)) + (spec.type === 'boolean' ? '' : (spec.type === 'array' || spec.type === 'object') ? ' JSON' : ' VALUE');
    return required.includes(key) ? flag : '[' + flag + ']';
  });
  if (properties.photos) args.push('[--photo PATH ...]');
  if (properties.revision && !properties.preview) args.push('[--preview]');
  if (properties.revision) args.push('[--dry-run]');
  if (outputs.has(tool.name)) args.push('[--out PATH]');
  return 'split-finance ' + [spelling(tool), ...args].join(' ');
}

const help = ['Split by Yoink Labs', 'Usage: split-finance [--json] COMMAND [flags]', '',
  'split-finance login [--name NAME] [--no-open]', 'split-finance auth status', 'split-finance logout [--yes]', 'split-finance mcp',
  'split-finance completion zsh|bash|fish',
  ...tools.map(usage), '', 'Use split-finance COMMAND --help for argument details. JSON arrays must be shell-quoted.',
  'SPLIT_API_URL selects a server. SPLIT_TOKEN supplies a device credential.', '',
  'Source, issues and contributing: https://github.com/yoink-labs/split'].join('\n');
// Names in previews come from CSV files and other members. Strip terminal controls (C0, DEL, C1)
// and bidirectional overrides so they cannot move the cursor, recolor, retitle or reorder the screen.
const unsafe = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
export const clean = value => typeof value === 'string' ? value.replace(unsafe, '\uFFFD')
  : Array.isArray(value) ? value.map(clean)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [clean(k), clean(v)])) : value;
const quote = value => "'" + String(value).replaceAll("'", "'\\''") + "'";
// Plain-language summaries for people at a terminal. Scripts and --json keep the JSON result.
export function describeImport(raw) {
  // Older Workers return only group, members, rows and skipped; print what is there and nothing undefined.
  const plan = clean(raw ?? {});
  const count = (n, word) => Number.isSafeInteger(n) ? n + ' ' + word : null;
  const parts = [count(plan.expenses, 'expenses'), count(plan.payments, 'payments')].filter(Boolean);
  const lines = [(plan.group ? 'Splitwise export "' + plan.group + '"' : 'Splitwise export') +
    (Number.isSafeInteger(plan.rows) ? ': ' + plan.rows + ' entries' + (parts.length ? ' (' + parts.join(', ') + ')' : '') : '') +
    (plan.dates?.from && plan.dates?.to ? ' from ' + plan.dates.from + ' to ' + plan.dates.to : '') + '.'];
  const currencies = plan.currencies && typeof plan.currencies === 'object' ? Object.entries(plan.currencies) : [];
  if (currencies.length) lines.push('Currencies: ' + currencies.map(([c, n]) => c + ' ' + n).join(', ') + '.');
  if (Array.isArray(plan.skipped) && plan.skipped.length)
    lines.push('Skipped ' + plan.skipped.length + ' rows Split cannot import: ' + plan.skipped.map(String).join('; ') + '.');
  const target = plan.target;
  if (target === 'new group') lines.push('Into: a new group.');
  else if (target?.id) lines.push('Into: your group "' + target.name + '".');
  else if (target?.name) lines.push('Into: a new ' + (target.kind ?? '') + ' group "' + target.name + '"' + (target.currency ? ' in ' + target.currency : '') + '.');
  if (Array.isArray(plan.people)) {
    lines.push('People:');
    for (const p of plan.people) lines.push('  ' + p.name + ' → ' + p.becomes);
  } else if (Array.isArray(plan.members)) lines.push('People in this file: ' + plan.members.join(', ') + '.');
  if (plan.suggestedMapping) lines.push('Possible matches are not linked unless you ask. To link them add: --mapping ' + quote(JSON.stringify(plan.suggestedMapping)));
  if (plan.ambiguous) lines.push('Several members share these names, so pick one ID each with --mapping: ' + Object.keys(plan.ambiguous).join(', ') + '.');
  if (plan.note) lines.push(plan.note);
  lines.push(Array.isArray(plan.people) ? 'To import, rerun with --yes --revision ' + plan.revision
    : 'Next: add --me with your name from the list above, plus --preview to review who becomes whom.');
  return lines.join('\n');
}
export function describeGroupDelete(raw) {
  const p = clean(raw);
  return [p.action, 'Members: ' + p.members.join(', ') + '.', p.expenses + ' expenses, ' + p.settlements + ' settlements and ' + p.receipts + ' receipt photos will be deleted.',
    'Export a copy first with: split-finance groups export --group ' + p.group + ' --format json --out backup.json',
    'To delete without a prompt: split-finance groups delete --group ' + p.group + ' --yes --revision ' + p.revision].join('\n');
}
function amountText(cents, currency) {
  const digits = String(Math.abs(cents)).padStart(3, '0');
  return `${currency} ${cents < 0 ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

const phaseLabels = { pre: 'Pre-trip', during: 'During trip', post: 'Post-trip' };
const kindLabels = { trip: 'Trip', home: 'Long-term / Home', friend: 'Friends tab' };
function expensePortions(entry, portions, names = {}) {
  return portions.map(p => `${p.name ?? names[p.memberID] ?? p.memberID} (${amountText(p.amount, entry.currency)})`).join(', ');
}
const expensePayers = entry => entry.payerNames ?? entry.payers ?? [{ memberID: entry.paidBy, amount: entry.amount }];
const expenseSplitMode = entry => entry.splits.some(p => p.nights !== undefined || p.stay) ? 'nights' : entry.splitMode;
const stayText = stay => `${stay.start} to ${stay.end} (check-out)`;
// One line per person on a handled expense: what they already paid, their share now, and the difference.
function handledProgressLines(progress, currency) {
  return progress.map(p => `  ${p.name}: already paid ${amountText(p.alreadyPaid, currency)} · share ${amountText(p.share, currency)} · ` +
    (p.difference > 0 ? 'owes ' + amountText(p.difference, currency) : p.difference < 0 ? 'gets back ' + amountText(-p.difference, currency) : 'even'));
}
function describeExpense(entry, names = {}, receipts = entry.receiptIDs?.join(', ') || 'none') {
  const money = (cents, currency = entry.currency) => amountText(cents, currency);
  const splits = entry.splitNames ?? entry.splits;
  const portions = people => expensePortions(entry, people, names);
  const lines = [
    `  ${entry.title} — ${money(entry.amount)}`,
    `  Date: ${entry.createdAt.slice(0, 10)}`,
    `  Category: ${entry.category ?? 'General'}`,
    `  Paid by: ${portions(expensePayers(entry))}`,
    `  Split (${expenseSplitMode(entry)}): ${portions(splits)}`,
    `  Receipt photos: ${receipts}`,
    `  Recurrence: ${entry.recurrence ?? 'off'}`
  ];
  if (entry.phase) lines.push('  Trip phase: ' + (phaseLabels[entry.phase] ?? entry.phase));
  if (expenseSplitMode(entry) === 'nights') {
    const count = splits.reduce((sum, part) => sum + (part.nights ?? 0), 0);
    const rate = entry.nightRate ?? (count ? Math.floor((entry.amount + Math.floor(count / 2)) / count) : undefined);
    for (const part of splits) {
      const nights = part.nights === undefined ? '' : `${part.nights} ${part.nights === 1 ? 'night' : 'nights'}`;
      const dates = part.stay ? stayText(part.stay) : '';
      const nightlyRate = nights && rate !== undefined ? `${money(rate)}/night` : '';
      const details = [nights, dates, nightlyRate].filter(Boolean).join(' · ');
      if (details) lines.push(`    ${part.name ?? names[part.memberID] ?? part.memberID}: ${details} → ${money(part.amount)}`);
    }
  }
  if (entry.spread) lines.push(`  Spread: ${entry.spread.start} to ${entry.spread.end} (end excluded)`);
  if (entry.notes) lines.push(`  Notes: ${entry.notes}`);
  if (entry.handled) lines.push('  Handled outside Split');
  if (entry.exchange) {
    const { target, rateE8, source, date, statementAmount } = entry.exchange;
    if (statementAmount !== undefined) lines.push(`  Actually charged (override): ${money(statementAmount, target)}`);
    lines.push(`  Exchange: 1 ${entry.currency} = ${rateE8 / 100_000_000} ${target} (${source}, ${date})`);
  }
  if (entry.bill) {
    const { items, closed, tax, tip } = entry.bill;
    lines.push(`  Itemized receipt: ${items.length} line items (${closed ? 'closed' : 'open'}), tax ${money(tax)}, tip ${money(tip)}`);
    for (const item of items) {
      lines.push(`    ${item.title}: ${money(item.amount)} · ${item.memberIDs.join(', ') || 'unclaimed'}`);
    }
  }
  return lines;
}
function describeCombine(raw) {
  const { expense, sources, payerNames, splitNames } = clean(raw);
  const names = Object.fromEntries([...payerNames, ...splitNames].map(p => [p.memberID, p.name]));
  return [raw.preview ? 'Combine preview' : 'Combined expense ' + expense.id,
    ...describeExpense(expense, names, expense.receiptIDs.length ? expense.receiptIDs.length + ' (listed below)' : 'none'),
    ...(raw.preview ? ['To apply, rerun with --yes --revision ' + raw.revision] : []),
    'Source expenses ' + (raw.preview ? 'to replace:' : 'replaced:'),
    ...sources.map(source => `  ${source.title} (${source.id})${source.receiptIDs.length ? ' — receipts: ' + source.receiptIDs.join(', ') : ''}`),
  ].join('\n');
}
function describeExpenseEdit(raw) {
  const { before, after, revision, balanceChanges } = clean(raw);
  // Older Workers omit the unchanged receipt photos and recurrence from the after state.
  const updated = { receiptIDs: before.receiptIDs, recurrence: before.recurrence, ...after };
  const changes = (balanceChanges ?? []).map(({name,amount}) =>
    `  ${name}: ${amount > 0 ? '+' : '−'}${amountText(Math.abs(amount), after.exchange?.target ?? after.currency)}`);
  return ['Expense edit preview', 'Before', ...describeExpense(before), 'After', ...describeExpense(updated),
    ...(changes.length ? ['Balance changes', ...changes] : []),
    'To apply, rerun this command with --yes --revision ' + revision].join('\n');
}
function describeAppliedExpenseEdit(raw, expenseID) {
  const { id, category, before, after } = clean(raw);
  const heading = 'Updated expense ' + (id ?? clean(expenseID)) + '.';
  if (!before || !after) return heading + (category ? ' Saved category is ' + category + '.' : '');

  const members = new Map([before, after].flatMap(entry =>
    [...expensePayers(entry), ...(entry.splitNames ?? entry.splits)].map(p => [p.memberID, p.name ?? p.memberID])));
  const nameCounts = new Map();
  for (const name of members.values()) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  const memberName = id => {
    const name = members.get(id) ?? id;
    return nameCounts.get(name) > 1 ? `${name} [${id}]` : name;
  };
  const withNames = portions => portions.map(p => ({ ...p, name: memberName(p.memberID) }));

  const fields = entry => {
    const money = (cents, currency = entry.currency) => amountText(cents, currency);
    const phase = phaseLabels[entry.phase] ?? entry.phase;
    const payers = withNames(expensePayers(entry));
    const splits = withNames(entry.splitNames ?? entry.splits);
    const { exchange, bill } = entry;
    const items = bill?.items.map(item => {
      const claimants = item.memberIDs.map(id => item.shares?.[id] === undefined
        ? memberName(id) : `${memberName(id)} (weight ${item.shares[id]})`);
      return `${item.title} (${money(item.amount)} · ${claimants.join(', ') || 'unclaimed'})`;
    });
    return {
      Title: entry.title,
      Amount: money(entry.amount),
      Date: entry.createdAt.slice(0, 10),
      Category: entry.category ?? 'General',
      'Paid by': expensePortions(entry, payers),
      'Primary payer': payers.length > 1 ? memberName(entry.paidBy) : undefined,
      'Split method': expenseSplitMode(entry),
      'Split allocations': splits.map(p => [
        expensePortions(entry, [p]), p.nights === undefined ? undefined : `${p.nights} nights`, p.stay && stayText(p.stay)
      ].filter(Boolean).join(' · ')).join(', '),
      'Trip phase': phase && `${phase}${entry.phaseOverride ? '' : ' (automatic)'}`,
      Spread: entry.spread && `${entry.spread.start} to ${entry.spread.end} (end excluded)`,
      Notes: entry.notes,
      Status: entry.pending ? 'Pending' : 'Confirmed',
      'Pending note': entry.pendingNote,
      Exchange: exchange && `1 ${entry.currency} = ${exchange.rateE8 / 100_000_000} ${exchange.target} (${exchange.source}, ${exchange.date})`,
      'Actually charged': exchange?.statementAmount === undefined ? undefined : money(exchange.statementAmount, exchange.target),
      'Itemized receipt': bill && [bill.closed ? 'Closed' : 'Open', `tax ${money(bill.tax)}`, `tip ${money(bill.tip)}`, ...items].join(' · '),
    };
  };
  const previous = fields(before);
  const updated = fields(after);
  const changes = Object.keys(updated).filter(label => previous[label] !== updated[label])
    .map(label => `  ${label}: ${previous[label] ?? 'none'} → ${updated[label] ?? 'none'}`);
  return [heading, ...changes].join('\n');
}
function describeBalance(raw) {
  return clean(raw).map(({ currency, member, net, lines }) => {
    const signed = amount => {
      const digits = String(Math.abs(amount)).padStart(3, '0');
      const sign = amount < 0 ? '−' : amount > 0 ? '+' : '';
      return sign + currency + ' ' + digits.slice(0, -2) + '.' + digits.slice(-2);
    };
    const names = people => people.map(person => person.name).join(', ');
    return [
      member.name + ' · ' + currency,
      ...lines.map(line => {
        const { kind, from, to, title, refundOf, originalTitle, pending } = line;
        const detail = kind === 'settlement' ? 'Payment · ' + names(from) + ' → ' + names(to)
          : kind === 'refund' ? (refundOf ? 'Refund' : 'Credit') + ' from ' + names(from)
          : 'Expense paid by ' + names(to);
        const original = refundOf ? ' · Refund of ' + (originalTitle ?? refundOf) : '';
        return signed(line.amount) + '  ' + title + ' · ' + detail + original + (pending ? ' · Pending' : '');
      }),
      'Balance  ' + signed(net),
    ].join('\n');
  }).join('\n\n');
}
function localTimestamp(value) {
  if (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return value;
  const stamp = new Date(value);
  return Number.isFinite(+stamp) ? stamp.toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }) : value;
}

const print = (value, compact) => console.log(JSON.stringify(value, null, compact ? undefined : 2));

async function csvFile(path) {
  return { csv: await readFile(path, 'utf8'), file: basename(path) };
}

async function login(c, options) {
  const pending = await c.request('/v1/device/start', { name: options.name || hostname() }, false);
  const url = new URL('/device', c.origin).href;
  console.error('Approve this computer with code ' + pending.code + ':\n  Web:    ' + url + '\n  iPhone: Split → You → Connected computers');
  if (!options['no-open']) {
    const browser = spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { stdio:'ignore', detached:true });
    browser.on('error', () => {}); browser.unref();
  }
  const end = Date.now() + pending.expires_in * 1000;
  while (Date.now() < end) {
    await sleep(Math.max(1, pending.interval) * 1000);
    const result = await c.request('/v1/device/poll', { device: pending.device }, false);
    if (result.status === 'pending') continue;
    await c.save(result.token);
    return { signedIn: true, origin: c.origin };
  }
  throw new Error('Approval expired. Run split-finance login again.');
}

const upgradeImport = 'This Split server cannot show an import plan yet. Nothing was imported. Update the server and preview again.';
async function askLine(question) {
  const { createInterface } = await import('node:readline/promises');
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return await Promise.race([rl.question(question), new Promise(resolve => rl.once('close', () => resolve('')))]);
  } finally { rl.close(); }
}
const terminal = () => ({ stdinTTY: Boolean(process.stdin.isTTY), interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY), ask: askLine });

export async function main(argv = process.argv.slice(2), io = terminal()) {
  const compact = argv.includes('--json');
  const words = argv.filter(x => !['--json','--help','-h'].includes(x));
  const wantsHelp = argv.includes('--help') || argv.includes('-h');
  try {
    if (words[0] === '--version') return compact ? print({ version }, true) : console.log('split-finance ' + version);
    if (words[0] === 'completion') {
      if (wantsHelp) return console.log('Usage: split-finance completion zsh|bash|fish\n\nPrint a shell completion script for zsh, bash or fish.');
      if (words.length !== 2 || !['zsh','bash','fish'].includes(words[1]))
        throw new Error('Usage: split-finance completion zsh|bash|fish');
      return console.log(completion(words[1]));
    }
    const tool = tools.find(t => spelling(t).split(' ').every((word,i) => words[i] === word));
    if (wantsHelp || !words.length) {
      const message = tool ? [usage(tool), tool.description, ...Object.entries(tool.inputSchema.properties).map(([key, spec]) => {
        const description = key === 'file' && tool.inputSchema.properties.csv
          ? 'Path to a CSV export. Repeat for multiple files. With --csv, supply a file name.'
          : spec.description;
        return '  --' + flagName(key) + '  ' + description;
      }), ...(tool.inputSchema.properties.revision ? ['  --preview, --dry-run  Show the change and its revision without saving.'] : []),
      ...(tool.name === 'expenses_combine' ? [
        '  -y  Alias for --yes.'
      ] : [])].join('\n') : help;
      return compact ? print({ help: message }, true) : console.log(message);
    }
    const c = await client();
    if (words[0] === 'mcp' && words.length === 1) return await serve(c);
    if (words[0] === 'login') {
      const { values } = parseArgs({ args: words.slice(1), options: { name: {type:'string'}, 'no-open': {type:'boolean'} } });
      return print(await login(c, values), compact);
    }
    if (words.join(' ') === 'auth status') {
      return print(c.signedIn ? { signedIn:true, origin:c.origin, ...await c.request('/v1/device/status') } : {signedIn:false, origin:c.origin}, compact);
    }
    if (words[0] === 'logout') {
      const { values } = parseArgs({ args: words.slice(1), options: {yes:{type:'boolean'}} });
      if (!c.signedIn) return print({ signedIn:false }, compact);
      const preview = { preview:true, action:'Revoke this device credential', origin:c.origin };
      if (!values.yes) return print(preview,compact);
      console.error(JSON.stringify(preview));
      try { await c.request('/v1/device/logout', {}); } catch (e) { if (e.status !== 401) throw e; }
      await c.forget();
      return print({ signedIn:false, revoked:true },compact);
    }
    if (!tool) throw new Error('Unknown command. Run split-finance --help.');
    const options = Object.fromEntries(Object.entries(tool.inputSchema.properties).map(([key,spec]) => [flagName(key), {type:spec.type === 'boolean' ? 'boolean' : 'string'}]));
    if (tool.inputSchema.properties.photos) options.photo = { type:'string', multiple:true };
    if (tool.inputSchema.properties.csv) options.file = { type:'string', multiple:true };
    if (outputs.has(tool.name)) options.out = { type:'string' };
    if (options.revision) {
      options.preview = {type:'boolean'};
      options['dry-run'] = {type:'boolean'};
    }
    if (tool.name === 'expenses_combine') options.yes.short='y';
    const parsed = parseArgs({ args: words.slice(spelling(tool).split(' ').length), options, allowPositionals: positionalExpense(tool) });
    if (positionalExpense(tool) && parsed.positionals.length) {
      if (parsed.positionals.length !== 1 || parsed.values.expense) throw new Error('Supply one expense ID.');
      parsed.values.expense = parsed.positionals[0];
    }
    const paths = tool.inputSchema.properties.photos ? parsed.values.photo : undefined;
    if (paths) delete parsed.values.photo;
    const { file: files, out, "dry-run": dryRun, ...values } = parsed.values;
    for (const [key, flag] of Object.entries(flags)) {
      if (values[flag] === undefined) continue;
      values[key] = values[flag];
      delete values[flag];
    }
    const previewOnly = values.preview || dryRun;
    if (options.revision) {
      if (tool.name !== 'import_splitwise') delete values.preview;
      if (previewOnly) values.yes = false;
      if (reviewedWrites.has(tool.name)) values.yes ??= false;
      if (tool.name==='import_splitwise' && !values.yes) values.preview=true;
      if (values.yes && !values.revision && tool.name !== 'groups_delete')
        throw new Error('Review the preview first, then confirm with --yes --revision VALUE.');
    }
    const guided = io.interactive && !compact;
    for (const [key,value] of Object.entries(values)) {
      const { type, maxLength, pattern } = tool.inputSchema.properties[key];
      if (key === 'category' && (value.length > maxLength || !new RegExp(pattern).test(value))) {
        throw new Error('--category must contain 1 to 120 characters without line breaks.');
      }
      if (type === 'array' || type === 'object') {
        const expected = '--' + flagName(key) + ' requires a JSON ' + type + '.';
        try { values[key] = JSON.parse(value); } catch { throw new Error(expected); }
        if (type === 'array' ? !Array.isArray(values[key])
          : !values[key] || typeof values[key] !== 'object' || Array.isArray(values[key])) throw new Error(expected);
      }
    }
    if (paths?.length) {
      if (values.photos) throw new Error('Use --photo or --photos, not both.');
      if (paths.length > 4) throw new Error('Attach up to four receipt photos.');
      values.photos = await Promise.all(paths.map(photoData));
    } else if (values.photos) {
      values.photos = await resolvePhotos(values.photos);
    }
    const run = async args => {
      const result=await c.request('/v1/cli', {name:tool.name,arguments:args});
      if (tool.name==='import_splitwise' && !args.yes && (!result?.preview || !result.revision))
        throw new Error(upgradeImport);
      return result;
    };
    if (tool.name === 'expenses_combine') {
      const { yes, revision, ...args } = values;
      if (yes && revision) {
        const saved = await run({...args, yes:true, revision});
        return compact ? print(saved,true) : console.log(describeCombine(saved));
      }
      const unsupported = 'This Split server does not support combine previews. Update the server and try again.';
      let preview;
      try {
        // Older servers reject the unknown flag before they can save anything.
        preview = await run({...args, yes:false});
      } catch (error) {
        if (error.status === 422 && /additional propert/i.test(error.message)) throw new Error(unsupported);
        throw error;
      }
      if (!preview?.preview || !preview.revision || !preview.expense)
        throw new Error(unsupported);
      if (previewOnly || compact || (!io.stdinTTY && !io.interactive)) return compact ? print(preview, true) : console.log(describeCombine(preview));
      console.error(describeCombine(preview));
      const answer = await io.ask('Save the combined expense? [y/N] ');
      if (!/^y(es)?$/i.test(answer.trim())) {
        console.error('Nothing was combined.');
        return;
      }
      const saved = await run({...args, yes:true, revision:preview.revision});
      return console.log(describeCombine(saved));
    }
    if (files?.length > 1 && values.yes)
      throw new Error('Confirm each file separately with its own preview revision.');
    if (files?.length > 1) {
      if (values.csv !== undefined) throw new Error('Use repeated --file flags or --csv for a single export.');
      const results = [];
      for (const path of files) {
        try {
          const result = await run({ ...values, ...await csvFile(path) });
          results.push({ file: path, result });
        } catch (error) {
          results.push({ file: path, error: error.message });
          process.exitCode = 1;
        }
      }
      return print({ files: results }, compact);
    }
    if (files?.length) {
      const [path] = files;
      if (values.csv) values.file = path;
      else Object.assign(values, await csvFile(path));
    }
    if (tool.name === 'groups_delete' && values.yes && !values.revision) {
      // A whole group is never deleted from a fingerprint fetched in the same breath.
      if (!guided) throw new Error('Deleting a group needs the revision from its preview. Run split-finance groups delete --group ' + values.group + ' first, then add --yes --revision VALUE.');
      const preview = await run({ ...values, yes:false });
      console.error(describeGroupDelete(preview));
      const typed = await io.ask('Type the group name to delete it for everyone: ');
      if (typed.trim() !== clean(preview.name)) throw new Error('The name did not match. Nothing was deleted.');
      values.revision = preview.revision;
    }
    let result;
    try { result = await run(values); }
    catch (error) {
      if (tool.name === 'import_splitwise' && values.preview && error.status === 422 && /additional propert|preview/i.test(error.message)) throw new Error(upgradeImport);
      throw error;
    }
    if (tool.name === 'import_splitwise' && result?.preview && guided) return console.log(describeImport(result));
    if (tool.name === 'groups_delete' && result?.preview && guided) return console.log(describeGroupDelete(result));
    if (tool.name === 'members_link' && !compact && result.placeholder) {
      const { placeholder, account, keptMemberID, mergedMemberID, moved } = result;
      const email = account.email ? ' <' + clean(account.email) + '>' : ' (no verified email)';
      return console.log([
        'Linked ' + clean(placeholder.name) + ' (' + clean(placeholder.memberID) + ') to ' + clean(account.name) + email + '.',
        'Kept member ' + clean(keptMemberID) + '.',
        mergedMemberID ? 'Merged member ' + clean(mergedMemberID) + ' into it.' : 'The placeholder became the account’s member record.',
        'Expenses linked: ' + moved.expenses + ' · Splits linked: ' + moved.splits + ' · Receipts linked: ' + moved.receipts,
      ].join('\n'));
    }
    if (tool.name === 'expenses_edit' && !compact) {
      if (result.preview) return console.log(describeExpenseEdit(result));
      return console.log(describeAppliedExpenseEdit(result, values.expense));
    }
    if (tool.name === 'groups_export' && out) {
      await writeFile(out, result.content);
      return compact ? print({ saved: out }, true) : console.log('Wrote ' + out);
    }
    if (tool.name === 'groups_daily' && guided) {
      const format = (amount, currency) => {
        const digits = String(Math.abs(amount)).padStart(3, '0');
        return `${currency} ${amount < 0 ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`;
      };
      return console.log(clean(result).map(person => [person.name + (person.convertedTo ? " · Home currency (" + person.convertedTo + ")" : ""), ...person.days.map(day =>
        `  ${day.day}: ${day.items.map(item => item.title + ' ' + format(item.amount, day.currency)).join(' + ')} = ${format(day.amount, day.currency)}`
      )].join('\n')).join('\n\n'));
    }
    if (tool.name === 'groups_export' && !compact) return process.stdout.write(result.content);
    if (tool.name === 'receipts_get' && out) {
      await writeFile(out, Buffer.from(result.data, 'base64'));
      return compact ? print({ saved: out }, true) : console.log('Wrote ' + out);
    }
    if (tool.name === 'balances' && !compact && result.some(row => row.disputesToResolve?.length)) {
      const count = result.reduce((sum, row) => sum + (row.disputesToResolve?.length ?? 0), 0);
      console.error(count + (count === 1 ? ' dispute' : ' disputes') + ' to resolve. Run split-finance disputes list --group ' + clean(values.group) + '.');
    }
    if (tool.name === 'history' && !compact) {
      if (!result.events.length) return console.log('No changes recorded.');
      for (const event of clean(result.events)) {
        console.log(localTimestamp(event.timestamp) + '  ' + (event.actorName ?? event.actor ?? 'Unknown actor') + '  ' +
          event.action + ' ' + event.type + ' · ' + (event.title ?? event.entity));
        for (const [field, { before, after }] of Object.entries(event.changes)) {
          const format = (value, side) => {
            if (field === 'phase') return value == null ? 'Automatic' : phaseLabels[value] ?? value;
            if (typeof value === 'string') {
              if (['createdAt', 'startDate', 'endDate'].includes(field)) return value.slice(0, 10);
              if (['archivedAt', 'removedAt', 'reportedAt', 'resolvedAt'].includes(field)) return localTimestamp(value);
            }
            if (field === 'kind' && kindLabels[value]) return kindLabels[value];
            const currencyField = field === 'chargedAmount' ? 'chargedCurrency' : 'currency';
            const currency = event.changes[currencyField]?.[side] ?? event[currencyField];
            if (currency && typeof value === 'number' && ['amount', 'chargedAmount'].includes(field))
              return amountText(value, currency);
            if (currency && ['splits', 'payers'].includes(field) && Array.isArray(value))
              return value.map(p => p.memberID + ' ' + amountText(p.amount, currency) +
                (p.nights === undefined ? '' : ' (' + p.nights + ' nights' +
                  (p.stay ? ', ' + p.stay.start + ' to ' + p.stay.end : '') + ')')).join(', ');
            return value == null ? 'None' : typeof value === 'string' ? value : JSON.stringify(value);
          };
          const showBefore = before != null || (field === 'phase' && event.action === 'edit');
          const change = showBefore ? format(before, 'before') + ' → ' + format(after, 'after') : format(after, 'after');
          const label = field === 'phase' ? 'Trip phase' : field === 'kind' ? 'Group type' : field;
          console.log('  ' + label + ': ' + change);
        }
        if (event.reason) console.log('  Reason: ' + event.reason);
      }
      if (result.next) console.log('Earlier changes: --before ' + result.next);
      return;
    }
    if (tool.name === 'balances' && values.member && !compact) return console.log(describeBalance(result));
    if (tool.name === 'expenses_handled-baseline' && !compact && !result.preview && result.progress) {
      const view = clean(result);
      return console.log([view.title + (view.handled ? '' : ' (reopened; these amounts apply when it is marked handled again)'),
        ...(view.progress.length ? handledProgressLines(view.progress, view.currency) : ['  No amounts already paid are recorded.'])].join('\n'));
    }
    print(result,compact);
  } catch (error) {
    if (compact && (argv.includes('--yes') || argv.includes('-y')) && argv.some(arg=>arg==='--revision' || arg.startsWith('--revision=')))
      print({error:error.message},true);
    else console.error(compact ? JSON.stringify({ error:error.message }) : 'split-finance: ' + clean(String(error.message)));
    process.exitCode = 1;
  }
}
