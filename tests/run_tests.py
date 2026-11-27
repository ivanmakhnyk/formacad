#!/usr/bin/env python3
"""
Tests that any Forma implementation must pass.

  python3 tests/run_tests.py                      # test the Python reference
  python3 tests/run_tests.py --update             # re-record tests/golden.json from the current engine
  python3 tests/run_tests.py --engine "node packages/cli/forma.js"   # later: test the JS engine the same way

Checks:
  * every example builds; its size and volume match golden.json; the mesh is closed (watertight);
  * every file in tests/errors/ fails with the expected message at the expected line:column.
    The first line of such a file is:  // expect: [line:col] message fragment
"""
import argparse, glob, json, os, shlex, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GOLDEN = os.path.join(ROOT, 'tests', 'golden.json')


def run(engine, path):
    cmd = shlex.split(engine) + [path, '--check', '--json']
    out = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=600)
    try:
        return json.loads(out.stdout)
    except json.JSONDecodeError:
        return {'ok': False, 'error': {'message': 'engine crashed: ' + (out.stderr or out.stdout)[-400:]}}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--engine', default='%s python/forma.py' % shlex.quote(sys.executable))
    ap.add_argument('--update', action='store_true')
    args = ap.parse_args()

    failures, passed = [], 0
    examples = sorted(glob.glob(os.path.join(ROOT, 'examples', '*.forma')))
    golden = {} if args.update or not os.path.exists(GOLDEN) else json.load(open(GOLDEN))
    new_golden = {}
    for path in examples:
        name = os.path.relpath(path, ROOT).replace('\\', '/')
        r = run(args.engine, name)
        if not r.get('ok'):
            failures.append('%s: %s' % (name, r.get('error', {}).get('message')))
            continue
        new_golden[name] = {'size_mm': r['size_mm'], 'volume_mm3': r['volume_mm3']}
        if not r.get('watertight'):
            failures.append('%s: mesh is not closed (%s open edges)' % (name, r.get('open_edges')))
            continue
        g = golden.get(name)
        if not args.update:
            if g is None:
                failures.append('%s: not in golden.json (run with --update)' % name)
                continue
            bad = [k for k in range(3) if abs(r['size_mm'][k] - g['size_mm'][k]) > 0.01]
            dv = abs(r['volume_mm3'] - g['volume_mm3']) / max(1.0, g['volume_mm3'])
            if bad or dv > 0.001:
                failures.append('%s: size %s / volume %s, expected %s / %s'
                                % (name, r['size_mm'], r['volume_mm3'], g['size_mm'], g['volume_mm3']))
                continue
        passed += 1
        print('  ok  ' + name)

    for path in sorted(glob.glob(os.path.join(ROOT, 'tests', 'errors', '*.forma'))):
        name = os.path.relpath(path, ROOT).replace('\\', '/')
        first = open(path, encoding='utf-8').readline().strip()
        expect = first.split('expect:', 1)[1].strip()
        where = None
        if expect.split(' ', 1)[0].replace(':', '').isdigit() and ':' in expect.split(' ', 1)[0]:
            where, expect = expect.split(' ', 1)
        r = run(args.engine, name)
        err = r.get('error') or {}
        msg = err.get('message') or ''
        loc = '%s:%s' % (err.get('line') - 1, err.get('column')) if err.get('line') else None  # -1: the expect line
        if r.get('ok') or expect not in msg or (where and loc != where):
            failures.append('%s: expected error %s"%s", got %s"%s"'
                            % (name, where + ' ' if where else '', expect, loc + ' ' if loc else '', msg))
            continue
        passed += 1
        print('  ok  ' + name)

    if args.update:
        json.dump(new_golden, open(GOLDEN, 'w'), indent=2, ensure_ascii=False)
        print('golden.json updated with %d examples' % len(new_golden))
    print('\n%d passed, %d failed' % (passed, len(failures)))
    for f in failures:
        print('  FAIL ' + f)
    return 1 if failures else 0


if __name__ == '__main__':
    sys.exit(main())
