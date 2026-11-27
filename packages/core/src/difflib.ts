// A faithful port of the parts of Python's difflib used for "did you mean ...?" suggestions,
// so every Forma implementation suggests exactly the same names.

function matchingBlocksSize(a: string[], b: string[]): number {
  const b2j = new Map<string, number[]>();
  b.forEach((ch, j) => {
    const list = b2j.get(ch);
    if (list) list.push(j);
    else b2j.set(ch, [j]);
  });

  const longest = (alo: number, ahi: number, blo: number, bhi: number): [number, number, number] => {
    let besti = alo, bestj = blo, bestsize = 0;
    let j2len = new Map<number, number>();
    for (let i = alo; i < ahi; i++) {
      const newj2len = new Map<number, number>();
      for (const j of b2j.get(a[i]) ?? []) {
        if (j < blo) continue;
        if (j >= bhi) break;
        const k = (j2len.get(j - 1) ?? 0) + 1;
        newj2len.set(j, k);
        if (k > bestsize) {
          besti = i - k + 1;
          bestj = j - k + 1;
          bestsize = k;
        }
      }
      j2len = newj2len;
    }
    while (besti > alo && bestj > blo && a[besti - 1] === b[bestj - 1]) {
      besti--; bestj--; bestsize++;
    }
    while (besti + bestsize < ahi && bestj + bestsize < bhi && a[besti + bestsize] === b[bestj + bestsize]) {
      bestsize++;
    }
    return [besti, bestj, bestsize];
  };

  let total = 0;
  const queue: [number, number, number, number][] = [[0, a.length, 0, b.length]];
  while (queue.length) {
    const [alo, ahi, blo, bhi] = queue.pop()!;
    const [i, j, k] = longest(alo, ahi, blo, bhi);
    if (k) {
      total += k;
      if (alo < i && blo < j) queue.push([alo, i, blo, j]);
      if (i + k < ahi && j + k < bhi) queue.push([i + k, ahi, j + k, bhi]);
    }
  }
  return total;
}

function ratio(len: number, matches: number): number {
  return len ? (2 * matches) / len : 1;
}

/** Python's difflib.get_close_matches(word, options, n=1, cutoff=0.6)[0], or null. */
export function closeMatch(word: string, options: Iterable<string>, cutoff = 0.6): string | null {
  const b = Array.from(word);
  let best: [number, string] | null = null;
  for (const x of options) {
    const a = Array.from(x);
    const total = a.length + b.length;
    if (ratio(total, Math.min(a.length, b.length)) < cutoff) continue; // real_quick_ratio
    const avail = new Map<string, number>();
    for (const ch of b) avail.set(ch, (avail.get(ch) ?? 0) + 1);
    let common = 0;
    for (const ch of a) {
      const n = avail.get(ch) ?? 0;
      if (n > 0) {
        common++;
        avail.set(ch, n - 1);
      }
    }
    if (ratio(total, common) < cutoff) continue; // quick_ratio
    const score = ratio(total, matchingBlocksSize(a, b));
    if (score < cutoff) continue;
    if (!best || score > best[0] || (score === best[0] && x > best[1])) best = [score, x];
  }
  return best ? best[1] : null;
}

export function suggest(name: string, options: Iterable<string>): string {
  const m = closeMatch(name, options);
  return m !== null ? ` (did you mean '${m}'?)` : '';
}
