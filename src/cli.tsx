import { Command } from 'commander';
import React from 'react';
import { render } from 'ink';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline/promises';
import { collectPorts } from './lsof.js';
import { matchesFilter } from './format.js';
import { killMany } from './kill.js';
import { runPlain } from './plain.js';
import { App } from './tui.js';
import type { Port } from './types.js';

const require = createRequire(import.meta.url);
const pkg = require('../package.json') as { version: string };

async function listAction(
  filter: string | undefined,
  opts: { json?: boolean; watch?: boolean },
): Promise<number> {
  const tty = process.stdout.isTTY;
  const plain = opts.json || opts.watch || !tty;

  if (plain) {
    return runPlain({ filter, json: !!opts.json, watch: !!opts.watch });
  }

  const { waitUntilExit } = render(<App initialFilter={filter ?? ''} />);
  await waitUntilExit();
  return 0;
}

async function confirmInteractively(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = (await rl.question(`${question} [y/N] `)).trim().toLowerCase();
    return answer === 'y' || answer === 'yes';
  } finally {
    rl.close();
  }
}

async function killAction(
  targets: string[],
  opts: { yes?: boolean; force?: boolean },
): Promise<number> {
  if (targets.length === 0) {
    process.stderr.write('ports kill: expected at least one port\n');
    return 1;
  }
  const ports = await collectPorts();
  const wantedPorts = new Set<number>();
  const wantedStrings: string[] = [];
  for (const t of targets) {
    const n = Number.parseInt(t, 10);
    if (Number.isFinite(n) && String(n) === t) wantedPorts.add(n);
    else wantedStrings.push(t);
  }

  const matched: Port[] = ports.filter(
    (p) =>
      wantedPorts.has(p.port) || wantedStrings.some((s) => matchesFilter(p, s)),
  );

  if (matched.length === 0) {
    process.stderr.write(`ports kill: no listening process matched ${targets.join(', ')}\n`);
    return 2;
  }

  // Deduplicate by PID
  const seen = new Set<number>();
  const unique = matched.filter((p) => (seen.has(p.pid) ? false : (seen.add(p.pid), true)));

  if (!opts.yes) {
    const summary = unique
      .map((p) => `  :${p.port}  PID ${p.pid}  ${p.process}${p.project ? `  (${p.project})` : ''}`)
      .join('\n');
    process.stderr.write(`Will kill ${unique.length} process(es):\n${summary}\n`);
    const ok = await confirmInteractively(
      `Proceed${opts.force ? ' with SIGKILL' : ''}?`,
    );
    if (!ok) {
      process.stderr.write('Cancelled.\n');
      return 0;
    }
  }

  const outs = await killMany(unique, { force: opts.force });
  let hadFail = false;
  for (const o of outs) {
    if (o.ok) {
      process.stdout.write(`killed :${o.port} PID ${o.pid} (${o.signal})\n`);
    } else {
      hadFail = true;
      process.stderr.write(`failed :${o.port} PID ${o.pid} — ${o.error ?? 'unknown'}\n`);
    }
  }
  return hadFail ? 2 : 0;
}

const program = new Command();
program
  .name('ports')
  .description('List and kill processes listening on local ports')
  .version(pkg.version, '-V, --version')
  .argument('[filter]', 'filter by port number or process/project/command substring')
  .option('--json', 'emit JSON (implies plain mode)')
  .option('-w, --watch', 'redraw in place every second (plain mode)')
  .action(async (filter: string | undefined, opts: { json?: boolean; watch?: boolean }) => {
    const code = await listAction(filter, opts);
    process.exit(code);
  });

program
  .command('kill')
  .description('kill the process(es) listening on the given port(s) or matching filter(s)')
  .argument('<targets...>', 'port numbers or filters')
  .option('-y, --yes', 'skip confirmation prompt')
  .option('--force', 'send SIGKILL immediately (no SIGTERM grace period)')
  .action(async (targets: string[], opts: { yes?: boolean; force?: boolean }) => {
    const code = await killAction(targets, opts);
    process.exit(code);
  });

program.parseAsync(process.argv).catch((err: unknown) => {
  process.stderr.write(`ports: ${(err as Error).message}\n`);
  process.exit(1);
});
