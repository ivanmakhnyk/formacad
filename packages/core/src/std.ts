// Bundled standard library loader (import "std/<name>.forma" as alias).
// Loads from packages/core/std/ in Node.js and from ../std/ in browsers / Web Workers.

export const STD_MODULES = [
  'fasteners.forma',
  'joints.forma',
  'enclosures.forma',
  'electronics.forma',
  'mechanics.forma',
  'threads.forma',
  'gridfinity.forma',
  'patterns.forma',
  'dfm.forma',
  'extrusions.forma',
  'profiles.forma',
  'robotics.forma',
  'optics.forma',
  'fluidics.forma',
  'springs.forma',
  'jig_fixtures.forma',
  'rigging.forma',
  'cable_management.forma',
  'honeycomb_wall.forma',
  'audio.forma',
] as const;

const stdCache = new Map<string, string>();

async function loadStdModule(file: string): Promise<string | null> {
  try {
    const proc: any = (globalThis as any).process;
    if (proc?.versions?.node) {
      const fs = proc.getBuiltinModule('fs');
      const url = proc.getBuiltinModule('url');
      for (const rel of ['../std/' + file, '../../../packages/core/std/' + file]) {
        const p = url.fileURLToPath(new URL(rel, import.meta.url));
        if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8');
      }
      return null;
    }
    const resp = await fetch(new URL('../std/' + file, import.meta.url).href);
    if (!resp.ok) return null;
    return await resp.text();
  } catch {
    return null;
  }
}

await Promise.all(STD_MODULES.map(async (file) => {
  const src = await loadStdModule(file);
  if (src !== null) stdCache.set(file, src);
}));

export function getStdSource(name: string): string | null {
  return stdCache.get(name) ?? null;
}

export function listStdModules(): string[] {
  return [...stdCache.keys()];
}
