import React, { useEffect, useMemo, useState } from 'react';
import { Box, Text, useApp, useInput, useStdout } from 'ink';
import TextInput from 'ink-text-input';
import { spawn } from 'node:child_process';
import { collectPorts } from './lsof.js';
import { formatUptime, matchesFilter, truncate } from './format.js';
import { killMany, type KillOutcome } from './kill.js';
import type { Port } from './types.js';
import { theme } from './theme.js';

type Status = { text: string; kind: 'info' | 'success' | 'error' } | null;

type Confirm = {
  ports: Port[];
  force: boolean;
} | null;

function copyToClipboard(text: string): Promise<void> {
  return new Promise((resolve) => {
    const p = spawn('pbcopy', []);
    p.on('error', () => resolve());
    p.on('close', () => resolve());
    p.stdin.end(text);
  });
}

function openInBrowser(url: string): void {
  const p = spawn('open', [url], { detached: true, stdio: 'ignore' });
  p.unref();
}

function summariseKills(outs: KillOutcome[]): Status {
  const ok = outs.filter((o) => o.ok);
  const fail = outs.filter((o) => !o.ok);
  if (fail.length === 0) {
    const sig = outs.some((o) => o.signal === 'SIGKILL') ? ' (some required SIGKILL)' : '';
    return {
      kind: 'success',
      text: `Killed ${ok.length} process${ok.length === 1 ? '' : 'es'}${sig}`,
    };
  }
  const first = fail[0]!;
  return {
    kind: 'error',
    text: `Failed to kill PID ${first.pid} on :${first.port} — ${first.error ?? 'unknown'}${
      fail.length > 1 ? ` (+${fail.length - 1} more)` : ''
    }`,
  };
}

export function App({ initialFilter = '' }: { initialFilter?: string } = {}): React.ReactElement {
  const { exit } = useApp();
  const { stdout } = useStdout();

  const [ports, setPorts] = useState<Port[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [marked, setMarked] = useState<Set<number>>(new Set());
  const [filter, setFilter] = useState(initialFilter);
  const [filterMode, setFilterMode] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [status, setStatus] = useState<Status>(null);
  const [cols, setCols] = useState(stdout?.columns ?? 120);

  const refresh = async (): Promise<void> => {
    try {
      const list = await collectPorts();
      setPorts(list);
      setError(null);
      setLoaded(true);
    } catch (err) {
      setError((err as Error).message);
      setLoaded(true);
    }
  };

  useEffect(() => {
    void refresh();
    const id = setInterval(() => {
      void refresh();
    }, 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!stdout) return;
    const onResize = (): void => setCols(stdout.columns);
    stdout.on('resize', onResize);
    return () => {
      stdout.off('resize', onResize);
    };
  }, [stdout]);

  const visible = useMemo(
    () => (filter ? ports.filter((p) => matchesFilter(p, filter)) : ports),
    [ports, filter],
  );

  // Keep selection in range after filter/refresh.
  useEffect(() => {
    if (visible.length === 0) {
      setSelectedIdx(0);
      return;
    }
    if (selectedIdx >= visible.length) setSelectedIdx(visible.length - 1);
  }, [visible.length, selectedIdx]);

  // Clear transient status after a few seconds.
  useEffect(() => {
    if (!status) return;
    const id = setTimeout(() => setStatus(null), 3000);
    return () => clearTimeout(id);
  }, [status]);

  const selected = visible[selectedIdx];

  useInput((input, key) => {
    if (filterMode) return; // TextInput handles its own input

    if (confirm) {
      if (input === 'y' || input === 'Y' || key.return) {
        const targets = confirm.ports;
        const force = confirm.force;
        setConfirm(null);
        void killMany(targets, { force }).then(async (outs) => {
          setStatus(summariseKills(outs));
          setMarked(new Set());
          await refresh();
        });
        return;
      }
      if (input === 'n' || input === 'N' || key.escape) {
        setConfirm(null);
        setStatus({ kind: 'info', text: 'Kill cancelled.' });
        return;
      }
      return;
    }

    if (input === 'q' || key.escape) {
      if (input === 'q') {
        exit();
        return;
      }
      // escape with no active mode clears marks
      setMarked(new Set());
      return;
    }

    if (key.upArrow) {
      setSelectedIdx((i) => Math.max(0, i - 1));
      return;
    }
    if (key.downArrow) {
      setSelectedIdx((i) => Math.min(visible.length - 1, i + 1));
      return;
    }
    if (key.pageUp) {
      setSelectedIdx((i) => Math.max(0, i - 10));
      return;
    }
    if (key.pageDown) {
      setSelectedIdx((i) => Math.min(visible.length - 1, i + 10));
      return;
    }

    if (input === ' ') {
      if (!selected) return;
      setMarked((prev) => {
        const next = new Set(prev);
        if (next.has(selected.pid)) next.delete(selected.pid);
        else next.add(selected.pid);
        return next;
      });
      return;
    }

    if (input === 'k' || input === 'K') {
      const force = input === 'K';
      const targets: Port[] = marked.size
        ? ports.filter((p) => marked.has(p.pid))
        : selected
          ? [selected]
          : [];
      if (targets.length === 0) return;
      setConfirm({ ports: targets, force });
      return;
    }

    if (input === '/') {
      setFilterMode(true);
      return;
    }

    if (input === 'o') {
      if (!selected) return;
      openInBrowser(`http://localhost:${selected.port}`);
      setStatus({ kind: 'info', text: `Opened http://localhost:${selected.port}` });
      return;
    }

    if (input === 'c') {
      if (!selected) return;
      void copyToClipboard(String(selected.pid));
      setStatus({ kind: 'info', text: `Copied PID ${selected.pid}` });
      return;
    }

    if (input === 'C') {
      if (!selected) return;
      void copyToClipboard(String(selected.port));
      setStatus({ kind: 'info', text: `Copied port ${selected.port}` });
      return;
    }

    if (input === 'r') {
      void refresh();
      setStatus({ kind: 'info', text: 'Refreshed.' });
      return;
    }
  });

  const widths = computeWidths(visible, cols);

  return (
    <Box flexDirection="column">
      <Header count={visible.length} total={ports.length} filter={filter} />
      {!loaded ? (
        <Text>Loading…</Text>
      ) : error ? (
        <Text color={theme.error}>Error: {error}</Text>
      ) : visible.length === 0 ? (
        <Box paddingY={1}>
          <Text dimColor>
            {filter ? `No ports match "${filter}".` : 'No listening ports.'}
          </Text>
        </Box>
      ) : (
        <Table
          ports={visible}
          selectedIdx={selectedIdx}
          marked={marked}
          widths={widths}
        />
      )}
      {selected && <Details port={selected} />}
      {filterMode ? (
        <FilterInput
          initial={filter}
          onSubmit={(v) => {
            setFilter(v);
            setFilterMode(false);
          }}
          onCancel={() => {
            setFilter('');
            setFilterMode(false);
          }}
        />
      ) : confirm ? (
        <ConfirmBar confirm={confirm} />
      ) : (
        <HelpBar marked={marked.size} />
      )}
      {status && <StatusLine status={status} />}
    </Box>
  );
}

type Widths = { port: number; pid: number; process: number; project: number; uptime: number; command: number };

function computeWidths(ports: Port[], cols: number): Widths {
  const base: Widths = { port: 5, pid: 6, process: 8, project: 8, uptime: 8, command: 20 };
  for (const p of ports) {
    base.port = Math.max(base.port, String(p.port).length);
    base.pid = Math.max(base.pid, String(p.pid).length);
    base.process = Math.max(base.process, Math.min(p.process.length, 20));
    base.project = Math.max(base.project, Math.min((p.project ?? '').length, 18));
    base.uptime = Math.max(base.uptime, formatUptime(p.startedAt).length);
  }
  // 1 leading gutter (marker column) + 5 separators of 2 spaces = 11 + marker(2)
  const fixed = 2 + base.port + base.pid + base.process + base.project + base.uptime + 2 * 5;
  base.command = Math.max(10, cols - fixed - 2);
  return base;
}

function Header({
  count,
  total,
  filter,
}: {
  count: number;
  total: number;
  filter: string;
}): React.ReactElement {
  return (
    <Box>
      <Text bold color={theme.title}>
        ports{' '}
      </Text>
      <Text color={theme.muted}>
        {count}
        {filter ? `/${total}` : ''} listening
      </Text>
      {filter && (
        <>
          <Text color={theme.muted}> · filter </Text>
          <Text color={theme.warn}>{filter}</Text>
        </>
      )}
    </Box>
  );
}

function Table({
  ports,
  selectedIdx,
  marked,
  widths,
}: {
  ports: Port[];
  selectedIdx: number;
  marked: Set<number>;
  widths: Widths;
}): React.ReactElement {
  return (
    <Box flexDirection="column">
      <Box>
        <Text bold>{'  '}</Text>
        <Col text="PORT" w={widths.port} bold />
        <Col text="PID" w={widths.pid} bold />
        <Col text="PROCESS" w={widths.process} bold />
        <Col text="PROJECT" w={widths.project} bold />
        <Col text="UPTIME" w={widths.uptime} bold />
        <Col text="COMMAND" w={widths.command} bold last />
      </Box>
      {ports.map((p, i) => {
        const isSel = i === selectedIdx;
        const isMarked = marked.has(p.pid);
        const marker = isMarked ? '●' : ' ';
        return (
          <Box key={`${p.pid}-${p.port}`}>
            <Text color={isMarked ? theme.mark : undefined} bold={isMarked}>
              {marker + ' '}
            </Text>
            <Row
              port={p}
              widths={widths}
              selected={isSel}
            />
          </Box>
        );
      })}
    </Box>
  );
}

function Col({
  text,
  w,
  bold,
  dim,
  color,
  last,
}: {
  text: string;
  w: number;
  bold?: boolean;
  dim?: boolean;
  color?: string;
  last?: boolean;
}): React.ReactElement {
  const shown = truncate(text, w);
  const padding = Math.max(0, w - shown.length);
  return (
    <Text bold={bold} dimColor={dim} color={color}>
      {shown}
      {last ? '' : ' '.repeat(padding) + '  '}
    </Text>
  );
}

function Row({
  port,
  widths,
  selected,
}: {
  port: Port;
  widths: Widths;
  selected: boolean;
}): React.ReactElement {
  const uptime = formatUptime(port.startedAt);
  const selFg = theme.selectionFg;
  const inner = (
    <>
      <Col
        text={String(port.port)}
        w={widths.port}
        color={selected ? selFg : theme.port}
        bold
      />
      <Col text={String(port.pid)} w={widths.pid} color={selected ? selFg : undefined} dim={!selected} />
      <Col text={port.process} w={widths.process} color={selected ? selFg : undefined} />
      <Col
        text={port.project ?? '-'}
        w={widths.project}
        color={selected ? selFg : port.project ? theme.project : undefined}
        dim={!selected && !port.project}
      />
      <Col text={uptime} w={widths.uptime} color={selected ? selFg : undefined} dim={!selected} />
      <Col text={port.command} w={widths.command} color={selected ? selFg : undefined} last />
    </>
  );
  if (selected) {
    return (
      <Text backgroundColor={theme.selectionBg} color={selFg}>
        {inner}
      </Text>
    );
  }
  return <Text>{inner}</Text>;
}

function Details({ port }: { port: Port }): React.ReactElement {
  const sep = <Text color={theme.muted}> · </Text>;
  return (
    <Box
      marginTop={1}
      flexDirection="column"
      borderStyle="single"
      borderColor={theme.border}
      paddingX={1}
    >
      <Box>
        <Text bold color={theme.port}>
          :{port.port}
        </Text>
        {sep}
        <Text>{port.process}</Text>
        {sep}
        <Text color={theme.muted}>PID </Text>
        <Text>{port.pid}</Text>
        {port.parentPid !== null && (
          <>
            {sep}
            <Text color={theme.muted}>parent </Text>
            <Text>{port.parentPid}</Text>
          </>
        )}
        {sep}
        <Text color={theme.muted}>user </Text>
        <Text>{port.user}</Text>
      </Box>
      <Box>
        <Text color={theme.muted}>addr </Text>
        <Text>{port.addr}</Text>
        <Text color={theme.muted}>  ·  uptime </Text>
        <Text>{formatUptime(port.startedAt)}</Text>
        {port.project && (
          <>
            <Text color={theme.muted}>  ·  project </Text>
            <Text color={theme.project}>{port.project}</Text>
          </>
        )}
      </Box>
      <Box>
        <Text color={theme.muted}>cwd </Text>
        <Text>{port.cwd ?? '-'}</Text>
      </Box>
      <Box>
        <Text color={theme.muted}>cmd </Text>
        <Text wrap="truncate-end">{port.command}</Text>
      </Box>
    </Box>
  );
}

function HelpBar({ marked }: { marked: number }): React.ReactElement {
  const keys: [string, string][] = [
    ['↑↓', 'move'],
    ['space', marked ? `mark (${marked})` : 'mark'],
    ['k', 'kill'],
    ['K', 'force-kill'],
    ['/', 'filter'],
    ['o', 'open'],
    ['c/C', 'copy pid/port'],
    ['r', 'refresh'],
    ['q', 'quit'],
  ];
  return (
    <Box marginTop={1}>
      {keys.map(([k, v], i) => (
        <React.Fragment key={k}>
          {i > 0 && <Text color={theme.muted}>  ·  </Text>}
          <Text color={theme.keyCap}>{k}</Text>
          <Text color={theme.muted}> {v}</Text>
        </React.Fragment>
      ))}
    </Box>
  );
}

function ConfirmBar({ confirm }: { confirm: NonNullable<Confirm> }): React.ReactElement {
  const { ports, force } = confirm;
  const head =
    ports.length === 1
      ? `Kill PID ${ports[0]!.pid} (${ports[0]!.process}) on :${ports[0]!.port}`
      : `Kill ${ports.length} processes`;
  return (
    <Box marginTop={1}>
      <Text color={force ? theme.danger : theme.warn} bold>
        {force ? '[FORCE] ' : ''}
      </Text>
      <Text>{head}? </Text>
      <Text color={theme.muted}>
        [<Text color={theme.success}>y</Text>/<Text color={theme.danger}>N</Text>]
      </Text>
    </Box>
  );
}

function FilterInput({
  initial,
  onSubmit,
  onCancel,
}: {
  initial: string;
  onSubmit: (v: string) => void;
  onCancel: () => void;
}): React.ReactElement {
  const [value, setValue] = useState(initial);
  useInput((_input, key) => {
    if (key.escape) onCancel();
  });
  return (
    <Box marginTop={1}>
      <Text color={theme.warn}>/ </Text>
      <TextInput value={value} onChange={setValue} onSubmit={onSubmit} />
    </Box>
  );
}

function StatusLine({ status }: { status: NonNullable<Status> }): React.ReactElement {
  const color =
    status.kind === 'success'
      ? theme.success
      : status.kind === 'error'
        ? theme.error
        : theme.info;
  return (
    <Box>
      <Text color={color}>{status.text}</Text>
    </Box>
  );
}
