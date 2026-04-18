import type { Port } from './types.js';

export function formatUptime(from: Date | null, now: Date = new Date()): string {
  if (!from) return '-';
  const ms = now.getTime() - from.getTime();
  if (ms < 0) return '-';
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}h`;
}

export function truncate(s: string, max: number): string {
  if (max <= 1) return s.slice(0, max);
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1)}…`;
}

export function matchesFilter(p: Port, filter: string): boolean {
  if (!filter) return true;
  const needle = filter.toLowerCase();
  if (String(p.port) === filter) return true;
  if (String(p.pid) === filter) return true;
  const hay = [p.process, p.command, p.user, p.addr, p.project ?? '']
    .join(' ')
    .toLowerCase();
  return hay.includes(needle);
}

export function toJsonLine(p: Port): Record<string, unknown> {
  return {
    port: p.port,
    pid: p.pid,
    process: p.process,
    command: p.command,
    user: p.user,
    addr: p.addr,
    proto: p.proto,
    startedAt: p.startedAt?.toISOString() ?? null,
    uptime: formatUptime(p.startedAt),
    cwd: p.cwd,
    project: p.project,
    parentPid: p.parentPid,
  };
}
