#!/usr/bin/env node
// Renders gallery thumbnails of every example with the website's own 3D viewer.
// Needs Node Playwright + Chromium and the site served locally:
//   npm run build:site && node scripts/serve.mjs 8765 &
//   node scripts/render-thumbnails.mjs
// Writes docs/images/gallery/<example>.png

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const BASE = process.env.FORMA_SITE || 'http://localhost:8765/';
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
const HIDE = `
.site-header, .editor-pane, .pane-bar, .view-buttons, .view-hint, .busy, .stats, .side, .console, #toast { display: none !important; }
.playground { display: block !important; position: fixed; inset: 0; }
.view-pane, .viewer-host { position: fixed !important; inset: 0 !important; height: 100% !important; }
:root { --viewer-bg: #eef0ed; }
`;

async function main() {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'site-dist/examples/manifest.json'), 'utf8'));
  const out = path.join(ROOT, 'docs/images/gallery');
  fs.mkdirSync(out, { recursive: true });

  const browser = await chromium.launch({
    executablePath: fs.existsSync(CHROME) ? CHROME : undefined,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const ctx = await browser.newContext({ viewport: { width: 800, height: 600 }, colorScheme: 'light', deviceScaleFactor: 1 });

  for (const ex of manifest.examples) {
    const page = await ctx.newPage();
    await page.goto(`${BASE}play.html?embed=1&example=${ex.id}`);
    await page.waitForFunction("document.querySelector('#stats').textContent.includes('mm')", undefined, { timeout: 120_000 });
    await page.addStyleTag({ content: HIDE });
    await page.waitForTimeout(300);
    await page.evaluate(() => document.querySelector('[data-view="iso"]').click());
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(out, `${ex.id}.png`) });
    await page.close();
    console.log('rendered', ex.id);
  }
  await browser.close();
}

main();
