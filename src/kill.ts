import type { Port } from './types.js';

export type KillOutcome = {
  pid: number;
  port: number;
  ok: boolean;
  signal: 'SIGTERM' | 'SIGKILL';
  error?: string;
};

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    // ESRCH = process gone; EPERM = it exists but we can't signal.
    if (e.code === 'ESRCH') return false;
    if (e.code === 'EPERM') return true;
    return false;
  }
}

function send(pid: number, signal: 'SIGTERM' | 'SIGKILL'): { ok: boolean; error?: string } {
  try {
    process.kill(pid, signal);
    return { ok: true };
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === 'ESRCH') return { ok: true };
    if (e.code === 'EPERM') return { ok: false, error: 'permission denied (try sudo)' };
    return { ok: false, error: e.message };
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * SIGTERM → 2s grace → SIGKILL if still alive. Returns the outcome.
 */
export async function killPort(
  p: Pick<Port, 'pid' | 'port'>,
  opts: { force?: boolean } = {},
): Promise<KillOutcome> {
  if (opts.force) {
    const r = send(p.pid, 'SIGKILL');
    return { pid: p.pid, port: p.port, ok: r.ok, signal: 'SIGKILL', error: r.error };
  }

  const term = send(p.pid, 'SIGTERM');
  if (!term.ok) {
    return { pid: p.pid, port: p.port, ok: false, signal: 'SIGTERM', error: term.error };
  }

  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    if (!isAlive(p.pid)) {
      return { pid: p.pid, port: p.port, ok: true, signal: 'SIGTERM' };
    }
    await wait(100);
  }

  const kill = send(p.pid, 'SIGKILL');
  return { pid: p.pid, port: p.port, ok: kill.ok, signal: 'SIGKILL', error: kill.error };
}

export async function killMany(
  ports: Pick<Port, 'pid' | 'port'>[],
  opts: { force?: boolean } = {},
): Promise<KillOutcome[]> {
  return Promise.all(ports.map((p) => killPort(p, opts)));
}
