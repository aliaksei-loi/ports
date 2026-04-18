import { readFile, stat } from 'node:fs/promises';
import { dirname, basename, join, parse } from 'node:path';

const MARKERS = ['package.json', 'Cargo.toml', 'pyproject.toml', 'go.mod', '.git'];

// Paths we don't want to resolve as "projects" even if they happen to contain
// a marker file (e.g. /opt/homebrew is itself a git repo).
const SKIP_PREFIXES = [
  '/System',
  '/Library',
  '/usr',
  '/bin',
  '/sbin',
  '/private',
  '/opt/homebrew',
  '/Applications',
];

const cache = new Map<string, string | null>();

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function readName(markerPath: string, marker: string): Promise<string | null> {
  try {
    if (marker === 'package.json') {
      const txt = await readFile(markerPath, 'utf8');
      const json = JSON.parse(txt) as { name?: unknown };
      if (typeof json.name === 'string' && json.name.trim()) return json.name.trim();
    } else if (marker === 'Cargo.toml' || marker === 'pyproject.toml' || marker === 'go.mod') {
      const txt = await readFile(markerPath, 'utf8');
      const m = txt.match(/^\s*(?:name|module)\s*[=:]\s*"?([^"\n]+)"?/m);
      if (m && m[1]) return m[1].trim();
    }
  } catch {
    // fall through
  }
  return null;
}

export async function detectProject(startDir: string): Promise<string | null> {
  if (cache.has(startDir)) return cache.get(startDir) ?? null;
  for (const skip of SKIP_PREFIXES) {
    if (startDir === skip || startDir.startsWith(`${skip}/`)) {
      cache.set(startDir, null);
      return null;
    }
  }
  const root = parse(startDir).root;
  let dir = startDir;
  for (let i = 0; i < 40; i++) {
    for (const marker of MARKERS) {
      const p = join(dir, marker);
      if (await exists(p)) {
        const name = (await readName(p, marker)) ?? basename(dir);
        cache.set(startDir, name);
        return name;
      }
    }
    if (dir === root) break;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  cache.set(startDir, null);
  return null;
}
