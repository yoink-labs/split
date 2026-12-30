import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { main } from '../split.mjs';

async function output(args) {
  const lines = [];
  const log = console.log;
  console.log = (...values) => lines.push(values.join(' '));
  try { await main(args, { interactive: false }); }
  finally { console.log = log; }
  return lines.join('\n');
}

test('top-level help lists the completion command', async () => {
  assert.match(await output(['--help']), /split-finance completion zsh\|bash\|fish/);
});

test('zsh, bash and fish completions include commands and flags from the catalog', async () => {
  for (const shell of ['zsh', 'bash', 'fish']) {
    const script = await output(['completion', shell]);
    for (const expected of ['groups list', 'expenses add', 'completion', '--json', '--group', '--charged-amount'])
      assert.ok(script.includes(expected), `${shell} completion is missing ${expected}`);
    if (shell === 'zsh') assert.match(script, /^#compdef split-finance$/m);
    if (shell === 'bash') assert.equal(spawnSync('bash', ['-n'], { input: script }).status, 0);
    if (shell === 'fish') assert.match(script, /^complete -c split-finance/m);
  }
});

test('completion rejects unsupported shells', async t => {
  const lines = [], error = console.error;
  console.error = (...values) => lines.push(values.join(' '));
  try { await main(['completion', 'csh'], { interactive: false }); }
  finally { console.error = error; }
  t.after(() => { process.exitCode = 0; });
  assert.equal(process.exitCode, 1);
  assert.match(lines.join('\n'), /Usage: split-finance completion zsh\|bash\|fish/);
});
