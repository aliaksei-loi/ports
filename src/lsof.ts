import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Port } from './types.js';
import { detectProject } from './project.js';

const exec = promisify(execFile);

type LsofRow = {
  command: string;
  pid: number;
  user: string;
  addr: string;
  port: number;
};

/**
 * Parse one lsof line. Whitespace-separated columns, but COMMAND can contain
 * spaces (e.g. "Google Chrome"), so we parse from both ends.
 *
 * Example: `node     12345 user  33u  IPv4 0xabc 0t0 TCP 127.0.0.1:3000 (LISTEN)`
 */
function parseLsofLine(line: string): LsofRow | null {
  const listenMatch = line.match(/\s+TCP\s+(\S+)\s+\(LISTEN\)\s*$/);
  if (!listenMatch) return null;

  const nameField = listenMatch[1]!;
  const [addr, portStr] = splitHostPort(nameField);
  const port = Number.parseInt(portStr, 10);
  if (!Number.isFinite(port)) return null;

  // The NODE(TCP) + NAME + state suffix is already consumed. Remaining head:
  // COMMAND PID USER FD TYPE DEVICE SIZE/OFF  → 7 right-most fields, COMMAND may have spaces.
  const head = line.slice(0, line.length - listenMatch[0].length);
  const cols = head.trim().split(/\s+/);
  if (cols.length < 7) return null;
  const user = cols[cols.length - 5]!;
  const pidStr = cols[cols.length - 6]!;
  const pid = Number.parseInt(pidStr, 10);
  if (!Number.isFinite(pid)) return null;
  const command = cols.slice(0, cols.length - 6).join(' ');

  return { command, pid, user, addr, port };
}

function splitHostPort(name: string): [string, string] {
  // "*:7000" | "127.0.0.1:3000" | "[::1]:3000" | "192.168.1.1:3000"
  const lastColon = name.lastIndexOf(':');
  if (lastColon === -1) return ['', name];
  let host = name.slice(0, lastColon);
  const port = name.slice(lastColon + 1);
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  if (host === '*') host = '0.0.0.0';
  return [host, port];
}

async function runLsof(): Promise<LsofRow[]> {
  try {
    const { stdout } = await exec(
      'lsof',
      ['-iTCP', '-sTCP:LISTEN', '-P', '-n', '+c0'],
      { maxBuffer: 16 * 1024 * 1024 },
    );
    const lines = stdout.split('\n').slice(1); // drop header
    const rows: LsofRow[] = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      const parsed = parseLsofLine(line);
      if (parsed) rows.push(parsed);
    }
    return rows;
  } catch (err) {
    const e = err as { code?: number | string; stdout?: string };
    // lsof exits 1 when it has nothing to report — that's fine.
    if ((e.code === 1 || e.code === '1') && typeof e.stdout === 'string') {
      return [];
    }
    throw err;
  }
}

type PsRow = { pid: number; started: Date | null; command: string; parentPid: number | null };

async function runPs(pids: number[]): Promise<Map<number, PsRow>> {
  const map = new Map<number, PsRow>();
  if (pids.length === 0) return map;
  try {
    const { stdout } = await exec(
      'ps',
      ['-o', 'pid=,ppid=,lstart=,command=', '-p', pids.join(',')],
      { maxBuffer: 16 * 1024 * 1024 },
    );
    for (const raw of stdout.split('\n')) {
      const line = raw.trimStart();
      if (!line) continue;
      // pid ppid <3-letter-weekday> <month> <day> <HH:MM:SS> <year> <command...>
      // e.g.  12345 12000 Wed Jan  1 12:34:56 2025 /usr/bin/node dist/cli.js
      const m = line.match(/^(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\d+\s+\d+:\d+:\d+\s+\d+)\s+(.*)$/);
      if (!m) continue;
      const pid = Number.parseInt(m[1]!, 10);
      const ppid = Number.parseInt(m[2]!, 10);
      const startedStr = m[3]!;
      const command = m[4]!;
      const started = new Date(startedStr);
      map.set(pid, {
        pid,
        parentPid: Number.isFinite(ppid) ? ppid : null,
        started: Number.isNaN(started.getTime()) ? null : started,
        command,
      });
    }
  } catch {
    // best-effort; missing ps data just means empty uptime/command
  }
  return map;
}

async function runCwds(pids: number[]): Promise<Map<number, string>> {
  const map = new Map<number, string>();
  if (pids.length === 0) return map;
  try {
    const { stdout } = await exec(
      'lsof',
      ['-p', pids.join(','), '-a', '-d', 'cwd', '-Fpn'],
      { maxBuffer: 16 * 1024 * 1024 },
    );
    let currentPid: number | null = null;
    for (const line of stdout.split('\n')) {
      if (line.startsWith('p')) {
        const n = Number.parseInt(line.slice(1), 10);
        currentPid = Number.isFinite(n) ? n : null;
      } else if (line.startsWith('n') && currentPid !== null) {
        map.set(currentPid, line.slice(1));
      }
    }
  } catch {
    // permission denied on some pids is fine
  }
  return map;
}

export async function collectPorts(): Promise<Port[]> {
  const rows = await runLsof();
  if (rows.length === 0) return [];

  // Collapse IPv4/IPv6 rows on the same pid+port. Prefer a visible/routable
  // address (0.0.0.0 > specific > loopback > IPv6 loopback) for display.
  const addrRank = (a: string): number => {
    if (a === '0.0.0.0' || a === '*') return 0;
    if (a === '127.0.0.1') return 2;
    if (a === '::1') return 3;
    return 1;
  };
  const byKey = new Map<string, LsofRow>();
  for (const r of rows) {
    const key = `${r.pid}:${r.port}`;
    const existing = byKey.get(key);
    if (!existing || addrRank(r.addr) < addrRank(existing.addr)) {
      byKey.set(key, r);
    }
  }
  const deduped = [...byKey.values()];

  const uniquePids = [...new Set(deduped.map((r) => r.pid))];
  const [psMap, cwdMap] = await Promise.all([runPs(uniquePids), runCwds(uniquePids)]);

  const ports: Port[] = [];
  for (const r of deduped) {
    const ps = psMap.get(r.pid);
    const cwd = cwdMap.get(r.pid) ?? null;
    const project = cwd ? await detectProject(cwd) : null;
    ports.push({
      port: r.port,
      pid: r.pid,
      process: r.command,
      command: ps?.command ?? r.command,
      user: r.user,
      addr: r.addr,
      proto: 'TCP',
      startedAt: ps?.started ?? null,
      cwd,
      project,
      parentPid: ps?.parentPid ?? null,
    });
  }

  ports.sort((a, b) => a.port - b.port || a.pid - b.pid);
  return ports;
}
