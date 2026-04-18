import { collectPorts } from './lsof.js';
import { formatUptime, matchesFilter, toJsonLine, truncate } from './format.js';
import type { Port } from './types.js';

type Cols = {
  port: string;
  pid: string;
  process: string;
  project: string;
  command: string;
  uptime: string;
};

function rowsFor(ports: Port[]): Cols[] {
  return ports.map((p) => ({
    port: String(p.port),
    pid: String(p.pid),
    process: p.process,
    project: p.project ?? '',
    command: p.command,
    uptime: formatUptime(p.startedAt),
  }));
}

function widthsFor(rows: Cols[]): Record<keyof Cols, number> {
  const headers: Cols = {
    port: 'PORT',
    pid: 'PID',
    process: 'PROCESS',
    project: 'PROJECT',
    command: 'COMMAND',
    uptime: 'UPTIME',
  };
  const w: Record<keyof Cols, number> = {
    port: headers.port.length,
    pid: headers.pid.length,
    process: headers.process.length,
    project: headers.project.length,
    command: headers.command.length,
    uptime: headers.uptime.length,
  };
  for (const r of rows) {
    (Object.keys(w) as (keyof Cols)[]).forEach((k) => {
      if (r[k].length > w[k]) w[k] = r[k].length;
    });
  }
  return w;
}

function pad(s: string, n: number): string {
  if (s.length >= n) return s;
  return s + ' '.repeat(n - s.length);
}

function renderTable(ports: Port[], opts: { truncateCommand: boolean }): string {
  const rows = rowsFor(ports);
  const termWidth = process.stdout.columns || 120;
  const w = widthsFor(rows);

  if (opts.truncateCommand) {
    // shrink command column to fit terminal, keeping other cols intact
    const gutter = 2;
    const fixed = w.port + w.pid + w.process + w.project + w.uptime + gutter * 5;
    const remaining = Math.max(20, termWidth - fixed - gutter);
    w.command = Math.min(w.command, remaining);
  }

  const line = (r: Cols) =>
    [
      pad(r.port, w.port),
      pad(r.pid, w.pid),
      pad(r.process, w.process),
      pad(r.project, w.project),
      pad(r.uptime, w.uptime),
      opts.truncateCommand ? truncate(r.command, w.command) : r.command,
    ].join('  ');

  const out: string[] = [];
  out.push(
    line({
      port: 'PORT',
      pid: 'PID',
      process: 'PROCESS',
      project: 'PROJECT',
      uptime: 'UPTIME',
      command: 'COMMAND',
    }),
  );
  for (const r of rows) out.push(line(r));
  return out.join('\n');
}

export async function runPlain(opts: {
  filter?: string;
  json?: boolean;
  watch?: boolean;
}): Promise<number> {
  const render = async (): Promise<string> => {
    const all = await collectPorts();
    const filtered = opts.filter ? all.filter((p) => matchesFilter(p, opts.filter!)) : all;
    if (opts.json) {
      return JSON.stringify(filtered.map(toJsonLine), null, 2);
    }
    if (filtered.length === 0) {
      return opts.filter
        ? `No ports match "${opts.filter}".`
        : 'No listening ports.';
    }
    return renderTable(filtered, { truncateCommand: !process.stdout.isTTY ? false : true });
  };

  if (!opts.watch) {
    process.stdout.write((await render()) + '\n');
    return 0;
  }

  // Watch loop: clear + reprint every second.
  let running = true;
  const onInt = () => {
    running = false;
    process.stdout.write('\n');
    process.exit(130);
  };
  process.on('SIGINT', onInt);

  while (running) {
    const body = await render();
    process.stdout.write('\x1b[2J\x1b[H'); // clear + home
    process.stdout.write(body + '\n');
    await new Promise<void>((r) => setTimeout(r, 1000));
  }
  return 0;
}
