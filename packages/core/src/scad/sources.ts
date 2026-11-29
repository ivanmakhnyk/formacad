// Where OpenSCAD files come from: links the user pastes, include/use paths, and libraries.
// Pure functions (no network, no DOM) so the website, the CLI and the tests share them.

export interface LinkCheck {
  ok: boolean;
  /** The URL to download (raw file), when ok. */
  url?: string;
  /** Plain-words explanation when the link can't be used directly. */
  reason?: string;
}

/** Model sites that don't let other websites download their files (no CORS, sign-in, or terms of use). */
const MODEL_SITES: [RegExp, string][] = [
  [/(^|\.)thingiverse\.com$/, 'Thingiverse'],
  [/(^|\.)printables\.com$/, 'Printables'],
  [/(^|\.)makerworld\.com$/, 'MakerWorld'],
  [/(^|\.)cults3d\.com$/, 'Cults3D'],
  [/(^|\.)myminifactory\.com$/, 'MyMiniFactory'],
  [/(^|\.)thangs\.com$/, 'Thangs'],
  [/(^|\.)grabcad\.com$/, 'GrabCAD'],
];

/**
 * Turns a pasted link into a downloadable raw-file URL, or explains why it can't be downloaded from the browser.
 * GitHub "blob" pages, GitHub "raw" redirects, Gists and GitLab blob pages are rewritten to their raw files.
 */
export function normalizeModelLink(input: string): LinkCheck {
  const text = input.trim();
  if (!text) return { ok: false, reason: 'Paste a link to a .scad file first.' };
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return { ok: false, reason: "This doesn't look like a link. It should start with https://" };
  }
  if (u.protocol === 'http:') return { ok: false, reason: 'Only secure https:// links are supported.' };
  if (u.protocol !== 'https:') return { ok: false, reason: 'Only https:// links are supported.' };
  if (u.username || u.password) return { ok: false, reason: 'Links with a user name or password are not supported.' };
  const host = u.hostname.toLowerCase();
  for (const [re, site] of MODEL_SITES) {
    if (re.test(host)) {
      return {
        ok: false,
        reason: `${site} doesn't allow other websites to download its files. Open the model page, download the .scad file `
          + '(or the whole .zip), and drop it here.',
      };
    }
  }
  const parts = u.pathname.split('/').filter(Boolean);
  if (host === 'github.com') {
    // /owner/repo/blob/ref/path  or  /owner/repo/raw/ref/path
    if (parts.length >= 5 && (parts[2] === 'blob' || parts[2] === 'raw')) {
      return { ok: true, url: `https://raw.githubusercontent.com/${parts[0]}/${parts[1]}/${parts.slice(3).join('/')}` };
    }
    return {
      ok: false,
      reason: 'This GitHub link is not a file. Open the .scad file on GitHub and copy the link from the address bar.',
    };
  }
  if (host === 'gist.github.com') {
    if (parts.length >= 2) return { ok: true, url: `https://gist.githubusercontent.com/${parts[0]}/${parts[1]}/raw` };
    if (parts.length === 1) return { ok: false, reason: 'This Gist link has no user name. Use the full link, like https://gist.github.com/user/id' };
  }
  if (host === 'gitlab.com') {
    const i = parts.indexOf('-');
    if (i > 0 && parts[i + 1] === 'blob') {
      const p = [...parts];
      p[i + 1] = 'raw';
      return { ok: true, url: `https://gitlab.com/${p.join('/')}` };
    }
  }
  return { ok: true, url: u.href };
}

/** Explanation shown when a download fails in the browser (usually CORS). */
export function fetchFailureReason(url: string, status: number | null): string {
  let host = url;
  try { host = new URL(url).hostname; } catch { /* keep the text */ }
  if (status === 404) return `The file was not found (404) at ${host}. Check that the link opens the .scad file itself.`;
  if (status === 401 || status === 403) return `${host} refused the download (${status}). The file may be private.`;
  if (status !== null) return `${host} answered with an error (${status}).`;
  return `${host} doesn't allow other websites to read its files (CORS), or it can't be reached. `
    + 'Download the .scad file and drop it here instead. Links to GitHub, GitHub Gist and raw.githubusercontent.com work directly.';
}

/** True when downloaded text looks like a web page instead of OpenSCAD code. */
export function looksLikeHtml(text: string): boolean {
  const head = text.slice(0, 512).trimStart().toLowerCase();
  return head.startsWith('<!doctype html') || head.startsWith('<html') || (head.startsWith('<') && head.includes('<head'));
}

export interface KnownLibrary {
  name: string;
  /** Raw-file base URL when Forma can download and try to convert it, or null when it is known to be unconvertible. */
  base: string | null;
  why?: string;
  alternative?: string;
}

/** Libraries people include by path (<BOSL2/std.scad>), resolved from OpenSCAD's library folder. */
export const KNOWN_LIBRARIES: Record<string, KnownLibrary> = {
  BOSL2: {
    name: 'BOSL2', base: null,
    why: 'BOSL2 is a very large library built on OpenSCAD features that Forma does not have '
      + '(function literals, undef, special $-variables and attachments)',
    alternative: 'Forma\'s built-in std/ libraries cover threads, fasteners, joints, enclosures and patterns',
  },
  BOSL: {
    name: 'BOSL', base: null,
    why: 'BOSL relies on undef, special $-variables and other OpenSCAD features that Forma does not have',
    alternative: 'Forma\'s built-in std/ libraries cover threads, fasteners, joints, enclosures and patterns',
  },
  NopSCADlib: {
    name: 'NopSCADlib', base: null,
    why: 'NopSCADlib is a very large library that relies on undef, special $-variables and OpenSCAD-only functions',
  },
  dotSCAD: {
    name: 'dotSCAD', base: null,
    why: 'dotSCAD relies on function literals and other OpenSCAD features that Forma does not have',
  },
  MCAD: { name: 'MCAD', base: 'https://raw.githubusercontent.com/openscad/MCAD/master/' },
};

/** The library a path like "BOSL2/std.scad" belongs to, if any. */
export function libraryOf(path: string): KnownLibrary | null {
  const first = path.replace(/\\/g, '/').split('/')[0];
  return Object.prototype.hasOwnProperty.call(KNOWN_LIBRARIES, first) ? KNOWN_LIBRARIES[first] : null;
}

function joinKey(fromKey: string, path: string): string {
  const p = path.replace(/\\/g, '/');
  if (/^https:\/\//.test(fromKey)) {
    try { return new URL(p, fromKey).href; } catch { return p; }
  }
  if (p.startsWith('/')) return p.slice(1);
  const dir = fromKey.includes('/') ? fromKey.slice(0, fromKey.lastIndexOf('/') + 1) : '';
  const out: string[] = [];
  for (const seg of (dir + p).split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

/**
 * Where an include/use path may be found, in OpenSCAD's order: next to the including file first, then the
 * library folder (for known downloadable libraries, as a raw GitHub URL).
 * Keys are URLs (for downloaded files) or relative paths (for dropped files).
 */
export function includeCandidates(fromKey: string, path: string): string[] {
  const out = [joinKey(fromKey, path)];
  const lib = libraryOf(path);
  if (lib && lib.base) {
    const rest = path.replace(/\\/g, '/').split('/').slice(1).join('/');
    out.push(lib.base + rest);
  }
  return out;
}

/** All include/use paths in a source (a quick scan, so the website can download them before converting). */
export function scanIncludes(source: string): { kind: 'include' | 'use'; path: string; line: number }[] {
  const out: { kind: 'include' | 'use'; path: string; line: number }[] = [];
  const noComments = source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, '');
  const lines = noComments.split('\n');
  lines.forEach((l, i) => {
    const re = /\b(include|use)\s*<([^>\n]+)>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(l))) out.push({ kind: m[1] as 'include' | 'use', path: m[2].trim(), line: i + 1 });
  });
  return out;
}
