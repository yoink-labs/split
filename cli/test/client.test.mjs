import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { apiOrigin, client } from '../lib/client.mjs';
import { fileURLToPath } from 'node:url';

test('credentials are private, origin-bound and forgotten independently of env overrides', async t => {
  const dir = await mkdtemp(join(tmpdir(),'split-cli-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const env = { XDG_CONFIG_HOME:dir };
  const first = await client({...env,SPLIT_API_URL:'https://example.test'});
  await first.save('spl_test');
  assert.equal((await stat(join(dir,'split','credentials.json'))).mode & 0o777,0o600);
  assert.equal((await client(env)).origin,'https://example.test');
  assert.equal((await client({...env,SPLIT_API_URL:'https://other.test'})).signedIn,false);
  await (await client({...env,SPLIT_TOKEN:'env-token'})).forget();
  assert.equal((await client(env)).signedIn,true);
  await (await client(env)).forget();
  assert.equal((await client(env)).signedIn,false);
  assert.throws(()=>apiOrigin('http://example.test'));
  assert.throws(()=>apiOrigin('https://user@example.test'));
  assert.equal(apiOrigin('http://127.0.0.1:3000/'),'http://127.0.0.1:3000');
});
test('offline version, help and per-command flags work through the installed launcher', async () => {
  const run = args => spawnSync(fileURLToPath(new URL('../bin/split-finance',import.meta.url)),args,{encoding:'utf8'});
  const version = JSON.parse(await readFile(new URL('../release/version.json', import.meta.url), 'utf8'));
  assert.equal(run(['--version']).stdout.trim(),`split-finance ${version}`);
  assert.match(run(['--help']).stdout,/members known/);
  assert.match(run(['--help']).stdout,/github\.com\/yoink-labs\/split/);
  assert.match(run(['expenses','edit','--help']).stdout,/--revision/);
  assert.match(run(['members','update','--help']).stdout,/--email/);
  assert.match(run(['invite','--help']).stdout,/--email/);
  assert.match(run(['groups','daily','--help']).stdout,/--currency[^\n]+Omit this flag to keep original currencies/);
  assert.match(run(['groups','create','--placeholders','nonsense','--json']).stderr,/JSON array/);
  assert.equal(run(['groups','list','--unknown']).status,1);
});
test('the release archive contains every CLI module and reports its automatic release version', async t => {
  const { readdir } = await import('node:fs/promises');
  const root = fileURLToPath(new URL('..', import.meta.url));
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const declared = JSON.parse(await readFile(join(root, 'release/version.json'), 'utf8'));
  assert.equal(pkg.version, declared);

  const [major, minor, patch] = declared.split('.').map(Number);
  const version = `${major}.${minor}.${patch + 1}`;
  const dir = await mkdtemp(join(tmpdir(), 'split-cli-archive-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const run = promisify(execFile);
  await run('bash', ['cli/release/package.sh', `split-v${version}`, dir], { cwd: join(root, '..') });
  await run('tar', ['-xzf', join(dir, `split-${version}.tar.gz`), '-C', dir]);
  const archived = join(dir, `split-${version}`, 'cli');
  assert.deepEqual(pkg.bin, {'split-finance': 'bin/split-finance'});
  assert.deepEqual(await readdir(join(archived, 'bin')), ['split-finance']);
  const formula = await readFile(join(dir, 'split.rb'), 'utf8');
  assert.match(formula, /bin\.install_symlink libexec\/"cli\/bin\/split-finance"/);
  for (const file of (await readdir(join(root, 'lib'))).filter(file => file.endsWith('.mjs'))) {
    assert.ok((await stat(join(archived, 'lib', file))).isFile());
  }
  const { stdout } = await run(join(archived, 'bin', 'split-finance'), ['--version']);
  assert.equal(stdout.trim(), `split-finance ${version}`);
});
test('photo paths become receipt JPEGs and base64 passes through untouched', async () => {
  const { resolvePhotos } = await import('../lib/photos.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'split-photo-test-'));
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(32), Buffer.from([0xff, 0xd9])]);
  await writeFile(join(dir, 'r.jpg'), jpeg);
  const [fromPath, passthrough] = await resolvePhotos([join(dir, 'r.jpg'), '/9j/notAFile']);
  assert.equal(fromPath, jpeg.toString('base64'));
  assert.equal(passthrough, '/9j/notAFile');
  await writeFile(join(dir, 'document.bin'), '%PDF-1.7');
  await assert.rejects(resolvePhotos([join(dir, 'document.bin')]), /PDF receipts are unsupported/);
  await rm(dir, { recursive: true, force: true });
});
test('every web action has a CLI command with file flags where they help', () => {
  const run = args => spawnSync(fileURLToPath(new URL('../bin/split-finance',import.meta.url)),args,{encoding:'utf8'});
  const help = run(['--help']).stdout;
  for (const command of ['groups update','groups archive','groups leave','groups export','members remove','invites list','invites revoke',
    'expenses show','expenses like','comments add','comments delete','receipts add','items list','items assign','import splitwise','profile avatar'])
    assert.match(help, new RegExp('split-finance ' + command + ' '), command);
  assert.match(run(['expenses','add','--help']).stdout, /--photo PATH/);
  assert.match(run(['expenses','add','--help']).stdout, /"items":\[\{"title":"Coffee","amount":"4\.50"\}/);
  assert.match(run(['expenses','repeat','--help']).stdout, /off, daily, weekly, monthly, or yearly/);
  assert.match(run(['import','splitwise','--help']).stdout, /--file PATH/);
  assert.match(run(['groups','export','--help']).stdout, /--out PATH/);
});

test('CLI downloads write files and confirmed edits print one result', async t => {
  const launcher = fileURLToPath(new URL('../bin/split-finance', import.meta.url));
  const dir = await mkdtemp(join(tmpdir(), 'split-cli-download-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const group = 'group-1234', expense = 'expense-1234', photo = 'receipt-1234';
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  const content = '{"entries":[]}\n';
  const csv = 'Title,Amount\r\nCoffee,4.50\r\n';
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    requests.push(payload);
    let result;
    if (payload.name === 'expenses_edit') {
      result = payload.arguments.yes
        ? { applied: true, id: expense, category: 'Shopping' }
        : { preview: true, before: { category: 'Gifts' }, after: { category: 'Shopping' }, revision: 'revision' };
    } else if (payload.name === 'receipts_get') {
      result = { data: jpeg.toString('base64') };
    } else {
      result = { content: payload.arguments.format === 'json' ? content : csv };
    }
    res.end(JSON.stringify(result));
  });
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const env = { ...process.env, SPLIT_TOKEN: 'spl_test', SPLIT_API_URL: 'http://127.0.0.1:' + server.address().port };
  const run = args => promisify(execFile)(launcher, args, { env });
  const receiptPath = join(dir, 'receipt.jpg');
  const exportPath = join(dir, 'export.json');
  const ledgerPath = join(dir, 'ledger.csv');
  const receipt = await run(['receipts', 'get', '--group', group, '--expense', expense, '--photo', photo, '--out', receiptPath, '--json']);
  const exported = await run(['groups', 'export', '--group', group, '--format', 'json', '--out', exportPath, '--json']);
  const ledger = await run(['groups', 'export', '--group', group, '--out', ledgerPath, '--json']);
  const edit = await run(['expenses', 'edit', '--group', group, '--expense', expense, '--category', 'Shopping', '--yes', '--revision','revision','--json']);
  const plainEdit = await run(['expenses', 'edit', '--group', group, '--expense', expense, '--category', 'Shopping', '--charged-amount', '24.37', '--yes', '--revision', 'revision']);
  assert.equal(edit.stderr, '');
  assert.deepEqual(JSON.parse(edit.stdout), { applied: true, id: expense, category: 'Shopping' });
  assert.equal(plainEdit.stderr, '');
  assert.equal(plainEdit.stdout.trim(), `Updated expense ${expense}. Saved category is Shopping.`);
  assert.deepEqual(JSON.parse(receipt.stdout), { saved: receiptPath });
  assert.deepEqual(JSON.parse(exported.stdout), { saved: exportPath });
  assert.deepEqual(JSON.parse(ledger.stdout), { saved: ledgerPath });
  assert.deepEqual(await readFile(receiptPath), jpeg);
  assert.equal(await readFile(exportPath, 'utf8'), content);
  assert.equal(await readFile(ledgerPath, 'utf8'), csv);
  assert.deepEqual(requests, [
    { name: 'receipts_get', arguments: { group, expense, photo } },
    { name: 'groups_export', arguments: { group, format: 'json' } },
    { name: 'groups_export', arguments: { group } },
    { name: 'expenses_edit', arguments: { group, expense, category: 'Shopping', yes: true, revision: 'revision' } },
    { name: 'expenses_edit', arguments: { group, expense, category: 'Shopping', chargedAmount: '24.37', yes: true, revision: 'revision' } }
  ]);
});

test('Splitwise file batches send each export and report partial failures', async t => {
  const fixtures = fileURLToPath(new URL('../../fixtures/splitwise/', import.meta.url));
  const launcher = fileURLToPath(new URL('../bin/split-finance', import.meta.url));
  const trip = 'buenos-aires-trip_2026-11-18_export.csv';
  const friend = 'friend-maya_2026-11-18_export.csv';
  const edited = 'edited-totals_export.csv';
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    requests.push({ url: req.url, ...payload });
    if (payload.arguments.file === edited) {
      res.writeHead(422).end(JSON.stringify({ error: 'Choose your name from this file.' }));
    } else {
      res.end(JSON.stringify({ preview:true, revision:'revision', rows: 3 }));
    }
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const run = (files) => promisify(execFile)(launcher, [
    'import', 'splitwise', '--me', 'Alex', '--json',
    ...files.flatMap(file => ['--file', join(fixtures, file)]),
  ], { env: { ...process.env, SPLIT_API_URL: 'http://127.0.0.1:' + server.address().port, SPLIT_TOKEN: 'spl_test' } });

  const single = await run([trip]);
  assert.deepEqual(JSON.parse(single.stdout), { preview:true, revision:'revision', rows: 3 });
  requests.length = 0;
  await assert.rejects(run([trip, edited, friend]), error => {
    assert.equal(error.code, 1);
    assert.deepEqual(JSON.parse(error.stdout), { files: [
      { file: join(fixtures, trip), result: { preview:true, revision:'revision', rows: 3 } },
      { file: join(fixtures, edited), error: 'Choose your name from this file.' },
      { file: join(fixtures, friend), result: { preview:true, revision:'revision', rows: 3 } },
    ] });
    return true;
  });
  assert.deepEqual(requests, await Promise.all([trip, edited, friend].map(async file => ({
    url: '/v1/cli',
    name: 'import_splitwise',
    arguments: { me: 'Alex', yes:false, preview:true, file, csv: await readFile(join(fixtures, file), 'utf8') },
  }))));
});

test('dispute help uses a positional expense ID', () => {
  const launcher = fileURLToPath(new URL('../bin/split-finance', import.meta.url));
  const help = spawnSync(launcher, ['expenses', 'dispute', '--help'], { encoding:'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /split-finance expenses dispute .*<id>.*--comment/);
});

test('human history uses the device zone, while JSON keeps original instants', async t => {
  const timestamps = ['2026-11-21T00:30:00.000Z', '2026-11-01T08:30:00.000Z', '2026-11-01T09:30:00.000Z'];
  const result = {
    events: timestamps.map(timestamp => ({
      timestamp, action: 'add', type: 'expense', title: 'Dinner',
      changes: { createdAt: { before: null, after: '2026-11-21T12:00:00Z' } },
    })),
    next: null,
  };
  const server = createServer((req, res) => { req.resume(); res.end(JSON.stringify(result)); });
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const launcher = fileURLToPath(new URL('../bin/split-finance', import.meta.url));
  const run = (zone, ...flags) => promisify(execFile)(launcher, ['history', '--group', 'sample', ...flags], {
    env: { ...process.env, LANG: 'en_US.UTF-8', TZ: zone,
      SPLIT_TOKEN: 'spl_test', SPLIT_API_URL: 'http://127.0.0.1:' + server.address().port },
  });
  const west = (await run('America/Los_Angeles')).stdout;
  const east = (await run('Asia/Tokyo')).stdout;
  assert.match(west, /Nov 20, 2026, 4:30\sPM PST/);
  assert.match(west, /1:30\sAM PDT/);
  assert.match(west, /1:30\sAM PST/);
  assert.match(east, /Nov 21, 2026, 9:30\sAM GMT\+9/);
  assert.match(east, /createdAt: 2026-11-21\n/);
  assert.deepEqual(JSON.parse((await run('America/Los_Angeles', '--json')).stdout), result);
});
