#!/usr/bin/env python3
"""
Renders gallery thumbnails of every example with the website's own 3D viewer.
Needs Playwright with Chrome/Chromium and the site served locally:
    npm run build:site && node scripts/serve.mjs 8765 &
    python3 scripts/render-thumbnails.py
Writes docs/images/gallery/<example>.png
"""
import asyncio, json, os, sys
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = os.environ.get('FORMA_SITE', 'http://localhost:8765/')
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
HIDE = """
.site-header, .editor-pane, .pane-bar, .view-buttons, .view-hint, .busy, .stats, .side, .console, #toast { display: none !important; }
.playground { display: block !important; position: fixed; inset: 0; }
.view-pane, .viewer-host { position: fixed !important; inset: 0 !important; height: 100% !important; }
:root { --viewer-bg: #eef0ed; }
"""

async def main():
    manifest = json.load(open(os.path.join(ROOT, 'site-dist/examples/manifest.json')))
    out = os.path.join(ROOT, 'docs/images/gallery')
    os.makedirs(out, exist_ok=True)
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME if os.path.exists(CHROME) else None,
                                    args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        ctx = await b.new_context(viewport={'width': 800, 'height': 600}, color_scheme='light', device_scale_factor=1)
        for ex in manifest['examples']:
            page = await ctx.new_page()
            await page.goto(BASE + f"play.html?embed=1&example={ex['id']}")
            await page.wait_for_function("document.querySelector('#stats').textContent.includes('mm')", timeout=120000)
            await page.add_style_tag(content=HIDE)
            await page.wait_for_timeout(300)
            await page.evaluate("document.querySelector('[data-view=\"iso\"]').click()")
            await page.wait_for_timeout(700)
            await page.screenshot(path=os.path.join(out, ex['id'] + '.png'))
            await page.close()
            print('rendered', ex['id'])
        await b.close()

asyncio.run(main())
