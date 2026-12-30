// Shell completions generated from the same catalog as --help and the CLI parser.
import { tools, spelling, flagName, outputs } from './catalog.mjs';

const summary = text => {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  return clean.length > 80 ? clean.slice(0, 80).replace(/\s+\S*$/, '') : clean;
};
const globalFlags = [
  { flag: '--json', description: 'Print JSON.' },
  { flag: '--help', description: 'Show help.' },
  { flag: '-h', description: 'Show help.' },
];
const staticCommands = [
  { name: 'login', description: 'Approve this computer with Split.', flags: [
    { flag: '--name', description: 'Name for this computer.' },
    { flag: '--no-open', description: 'Do not open a browser.' },
  ] },
  { name: 'auth status', description: 'Show your sign-in status.' },
  { name: 'logout', description: 'Revoke this device credential.', flags: [
    { flag: '--yes', description: 'Revoke without a preview.' },
  ] },
  { name: 'mcp', description: 'Serve MCP over stdio.' },
  { name: 'completion', description: 'Print a shell completion script.' },
];

function toolFlags(tool) {
  const properties = tool.inputSchema.properties;
  const entries = Object.entries(properties).map(([key, spec]) =>
    ({ flag: '--' + flagName(key), description: summary(spec.description) }));
  if (properties.photos) entries.push({ flag: '--photo', description: 'Path to a receipt photo. Repeat up to four times.' });
  if (properties.csv) entries.push({ flag: '--file', description: 'Path to a CSV export. Repeat for multiple files.' });
  if (outputs.has(tool.name)) entries.push({ flag: '--out', description: 'Write the result to this path.' });
  if (properties.revision) entries.push(
    { flag: '--preview', description: 'Show the change without saving.' },
    { flag: '--dry-run', description: 'Show the change without saving.' });
  if (tool.name === 'expenses_combine') entries.push({ flag: '-y', description: 'Alias for --yes.' });
  return entries;
}

function model() {
  const commands = [
    ...staticCommands,
    ...tools.map(tool => ({ name: spelling(tool), description: tool.description, flags: toolFlags(tool) })),
  ];
  const flags = new Map([['', globalFlags]]);
  const subcommands = new Map([['', new Map()]]);
  for (const { name, flags: ownFlags = [], description } of commands) {
    const words = name.split(' ');
    for (let i = 0; i < words.length; i++) {
      const prefix = words.slice(0, i).join(' ');
      if (!subcommands.has(prefix)) subcommands.set(prefix, new Map());
      subcommands.get(prefix).set(words[i], i === words.length - 1 ? summary(description) : '');
    }
    flags.set(name, [...globalFlags, ...ownFlags]);
  }
  return { flags, subcommands };
}

function zsh() {
  const { flags, subcommands } = model();
  const q = value => "'" + String(value).replaceAll("'", "'\\''") + "'";
  const flagCases = [...flags].map(([prefix, items]) =>
    `      ${q(prefix)}) candidates=( ${items.map(item => q(item.description ? item.flag + ':' + item.description : item.flag)).join(' ')} ) ;;`);
  const commandCases = [...subcommands].map(([prefix, entries]) =>
    `      ${q(prefix)}) candidates=( ${[...entries].map(([name, desc]) => q(desc ? name + ':' + desc : name)).join(' ')} ) ;;`);
  return [
    '#compdef split-finance',
    '_split_finance() {',
    '  local cur="${words[CURRENT]}" prefix="" i word',
    '  for (( i = 2; i < CURRENT; i++ )); do',
    '    word="${words[i]}"',
    '    [[ "$word" == -* ]] && break',
    '    prefix="${prefix:+$prefix }$word"',
    '  done',
    '  local -a candidates',
    '  if [[ "$cur" == -* ]]; then',
    '    case "$prefix" in',
    ...flagCases,
    '    esac',
    '  else',
    '    case "$prefix" in',
    ...commandCases,
    '    esac',
    '  fi',
    "  (( ${#candidates} )) && _describe 'completion' candidates",
    '}',
    'if (( $+functions[compdef] )) && [[ "${funcstack[1]}" != "_split_finance" ]]; then',
    '  compdef _split_finance split-finance',
    'fi',
  ].join('\n');
}

function bash() {
  const { flags, subcommands } = model();
  const flagCases = [...flags].map(([prefix, items]) =>
    `      '${prefix}') candidates='${items.map(item => item.flag).join(' ')}' ;;`);
  const commandCases = [...subcommands].map(([prefix, entries]) =>
    `      '${prefix}') candidates='${[...entries.keys()].join(' ')}' ;;`);
  return [
    '_split_finance() {',
    '  local cur="${COMP_WORDS[COMP_CWORD]}" prefix="" word',
    '  for word in "${COMP_WORDS[@]:1:COMP_CWORD-1}"; do',
    '    [[ "$word" == -* ]] && break',
    '    prefix="${prefix:+$prefix }$word"',
    '  done',
    '  local candidates',
    '  if [[ "$cur" == -* ]]; then',
    '    case "$prefix" in',
    ...flagCases,
    '    esac',
    '  else',
    '    case "$prefix" in',
    ...commandCases,
    '    esac',
    '  fi',
    '  COMPREPLY=( $(compgen -W "$candidates" -- "$cur") )',
    '}',
    'complete -F _split_finance split-finance',
  ].join('\n');
}

function fish() {
  const { flags, subcommands } = model();
  const q = value => "'" + String(value).replaceAll('\\', '\\\\').replaceAll("'", "\\'") + "'";
  const emit = (prefix, entries) => [
    `      case ${q(prefix)}`,
    `        printf '%s\\n' ${entries.map(([name, desc]) => q(desc ? name + '\t' + desc : name)).join(' ')}`,
  ].join('\n');
  const flagCases = [...flags].map(([prefix, items]) => emit(prefix, items.map(item => [item.flag, item.description])));
  const commandCases = [...subcommands].map(([prefix, entries]) => emit(prefix, [...entries]));
  return [
    'function __fish_split_finance_complete',
    '  set -l cur (commandline -ct)',
    '  set -l tokens (commandline -opc)',
    '  if test -n "$cur"; and test (count $tokens) -gt 1; and test "$tokens[-1]" = "$cur"',
    '    set -e tokens[-1]',
    '  end',
    '  set -e tokens[1]',
    '  set -l prefix ""',
    '  for token in $tokens',
    '    if string match -q -- "-*" "$token"',
    '      break',
    '    end',
    '    set prefix "$prefix $token"',
    '  end',
    '  set prefix (string trim -- "$prefix")',
    '  if string match -q -- "-*" "$cur"',
    '    switch $prefix',
    ...flagCases,
    '    end',
    '  else',
    '    switch $prefix',
    ...commandCases,
    '    end',
    '  end',
    'end',
    'complete -c split-finance -f -a "(__fish_split_finance_complete)"',
  ].join('\n');
}

export const completion = shell => {
  if (shell === 'zsh') return zsh();
  if (shell === 'bash') return bash();
  if (shell === 'fish') return fish();
  throw new Error('Usage: split-finance completion zsh|bash|fish');
};
