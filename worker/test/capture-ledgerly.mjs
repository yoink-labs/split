// Capture both public export paths from the same isolated, fictional ledger.
import {execFile} from 'node:child_process';
import {mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {build} from 'esbuild';
import {Miniflare, convertV4MiniflareOptions} from 'miniflare';
import {unstable_splitSqlQuery} from 'wrangler';

const workerDir = fileURLToPath(new URL('../', import.meta.url));
const repo = fileURLToPath(new URL('../../', import.meta.url));
const launcher = resolve(process.argv[2] ?? join(repo, 'cli/bin/split-finance'));
const output = new URL('../../docs/examples/ledgerly/', import.meta.url);
const bundle = await build({
  absWorkingDir: workerDir, bundle: true, format: 'esm', write: false,
  stdin: {resolveDir: workerDir, contents: `
    import worker from './src/index';
    import {seedLedgerlyTrip} from './test/ledgerlyFixture';
    export default {
      fetch(request, env) {
        if (new URL(request.url).pathname === '/seed' && request.method === 'POST')
          return seedLedgerlyTrip(env).then(tokens => Response.json(tokens));
        return worker.fetch(request, env);
      }
    };
  `},
});
const instance = new Miniflare(convertV4MiniflareOptions({
  host: '127.0.0.1', port: 0, modules: [{type: 'ESModule', path: 'fixture.js', contents: bundle.outputFiles[0].text}],
  compatibilityDate: '2026-11-16', d1Databases: {DB: 'fictional-ledgerly-trip'},
  bindings: {APP_URL: 'http://127.0.0.1', WEB_URL: 'http://127.0.0.1', CLERK_SECRET_KEY: 'local-test-fixture'},
}));
async function checked(response) {
  if (!response.ok) throw new Error('Fixture request failed: HTTP ' + response.status);
  return response.json();
}
let config;
try {
  const db = await instance.getD1Database('DB');
  const migrations = join(workerDir, 'migrations');
  for (const file of (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
    const sql = await readFile(join(migrations, file), 'utf8');
    await db.batch(unstable_splitSqlQuery(sql).map(statement => db.prepare(statement)));
  }
  const origin = (await instance.ready).origin;
  const {finance, cli} = await checked(await fetch(origin + '/seed', {method: 'POST'}));
  const feed = {};
  for (const collection of ['expenses', 'refunds', 'settlements']) {
    const route = '/v1/integrations/finance/' + collection;
    feed[route] = await checked(await fetch(origin + route, {headers: {Authorization: 'Bearer ' + finance}}));
  }
  const scratch = join(workerDir, '.wrangler');
  await mkdir(scratch, {recursive: true});
  config = await mkdtemp(join(scratch, 'ledgerly-cli-'));
  const credentials = JSON.stringify({origin, token: cli}) + '\n';
  const credentialsDir = join(config, 'split');
  await mkdir(credentialsDir, {mode: 0o700});
  const credentialsPath = join(credentialsDir, 'credentials.json');
  await writeFile(credentialsPath, credentials, {mode: 0o600});
  const cliEnv = {...process.env, SPLIT_API_URL: origin, XDG_CONFIG_HOME: config};
  delete cliEnv.SPLIT_TOKEN;
  const {stdout} = await promisify(execFile)(process.execPath, [
    launcher, 'groups', 'export', '--group', 'lisbon-weekend', '--format', 'json',
  ], {cwd: repo, env: cliEnv});
  const exported = JSON.parse(stdout);
  if (exported.viewerMemberID !== 'seat-alex-lisbon' || exported.settlements[0]?.amount !== 7999)
    throw new Error('CLI returned an unexpected ledger.');
  if (await readFile(credentialsPath, 'utf8') !== credentials) throw new Error('CLI changed the saved credentials.');
  await writeFile(new URL('finance-feed.json', output), JSON.stringify(feed, null, 2) + '\n');
  await writeFile(new URL('cli-export.json', output), stdout);
} finally {
  await instance.dispose();
  if (config) await rm(config, {recursive: true, force: true});
}
