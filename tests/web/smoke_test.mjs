#!/usr/bin/env node
// Browser smoke test of the website (optional; needs Node Playwright + Chromium):
//   npm install --no-save playwright && npx playwright install chromium
//   npm run build:site && node scripts/serve.mjs 8765 &
//   node tests/web/smoke_test.mjs

import fs from 'node:fs';
import { chromium } from 'playwright';

const BASE = process.env.FORMA_SITE || 'http://localhost:8765/';
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
const BUILT = "document.querySelector('#stats').textContent.includes('mm') || !document.querySelector('#status-error').hidden";

const failures = [];
function check(name, ok, detail = '') {
  console.log((ok ? '  ok   ' : '  FAIL ') + name + (ok ? '' : '  ' + detail));
  if (!ok) failures.push(name);
}

async function main() {
  const manifest = await (await fetch(BASE + 'examples/manifest.json')).json();
  const browser = await chromium.launch({
    executablePath: fs.existsSync(CHROME) ? CHROME : undefined,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  const page = await ctx.newPage();
  const jsErrors = [];
  page.on('pageerror', (e) => jsErrors.push(String(e)));

  for (const ex of manifest.examples) {
    await page.goto(`${BASE}play.html?example=${ex.id}`);
    await page.waitForFunction(BUILT, undefined, { timeout: 120_000 });
    const ok = !(await page.isVisible('#status-error'));
    check(`example ${ex.id} builds`, ok, ok ? '' : await page.innerText('#status-error'));
  }

  const edit = async (from, to) => {
    await page.evaluate(([a, b]) => {
      const ta = document.querySelector('.ce-input');
      ta.value = ta.value.replace(a, b);
      ta.dispatchEvent(new Event('input'));
    }, [from, to]);
  };

  await page.goto(BASE + 'play.html?example=snowman');
  await page.waitForFunction(BUILT, undefined, { timeout: 60_000 });
  await edit('Sphere(r: 18mm)', 'Spher(r: 18mm)');
  await page.waitForSelector('#status-error:not([hidden])', { timeout: 30_000 });
  check('error is shown with a hint', (await page.innerText('#status-error')).includes("did you mean 'Sphere'"));
  check('error word is underlined', (await page.innerText('.squiggle')) === 'Spher');

  await page.goto(BASE + 'play.html?example=pencil_cup');
  await page.waitForFunction(BUILT, undefined, { timeout: 60_000 });
  await page.evaluate(() => {
    const s = document.querySelector('input[data-param="height"]');
    s.value = '150';
    s.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForFunction("document.querySelector('#stats').textContent.includes('150.0 mm')", undefined, { timeout: 60_000 });
  check('parameter slider rebuilds the model', true);

  for (const kind of ['stl', '3mf']) {
    await page.click('.menu > summary');
    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.click(`[data-export="${kind}"]`),
    ]);
    const size = fs.statSync(await dl.path()).size;
    check(`${kind.toUpperCase()} export`, size > 1000, `${size} bytes`);
  }

  await edit('param holes = 8', 'param holes = 5');
  await page.click('#share');
  await page.waitForTimeout(500);
  const other = await ctx.newPage();
  await other.goto(page.url());
  await other.waitForFunction(BUILT, undefined, { timeout: 60_000 });
  check('share link restores the code', (await other.evaluate(() => document.querySelector('.ce-input').value)).includes('param holes = 5'));

  for (const url of [
    '', 'docs.html', 'libraries.html', 'gallery.html', 'cli.html', 'vscode.html', 'tools.html', 'ai.html', 'llms.txt',
    'lib-fasteners.html', 'lib-joints.html', 'lib-enclosures.html', 'lib-electronics.html',
    'lib-mechanics.html', 'lib-threads.html', 'lib-gridfinity.html', 'lib-patterns.html',
  ]) {
    const r = await page.goto(BASE + url);
    check(`page /${url} loads`, r.status() === 200, String(r.status()));
  }

  await page.goto(BASE + 'play.html?std=mechanics');
  await page.waitForFunction(BUILT, undefined, { timeout: 60_000 });
  const stdOk = !(await page.isVisible('#status-error'));
  check('std library demo (?std=mechanics) builds', stdOk, stdOk ? '' : await page.innerText('#status-error'));

  check('no JavaScript errors', jsErrors.length === 0, jsErrors.join('; '));
  await browser.close();

  console.log(`\n${failures.length ? `${failures.length} failed` : 'all passed'}`);
  process.exit(failures.length ? 1 : 0);
}

main();
