#!/usr/bin/env python3
"""
Browser smoke test of the website (optional; needs Playwright and Chrome/Chromium):
    pip install playwright && playwright install chromium
    npm run build:site && node scripts/serve.mjs 8765 &
    python3 tests/web/smoke_test.py
Checks that every example builds in the playground, that errors are shown in the editor,
that parameter sliders rebuild the model, that STL/3MF export and share links work,
and that no page throws a JavaScript error.
"""
import asyncio, json, os, sys, urllib.request
from playwright.async_api import async_playwright

BASE = os.environ.get('FORMA_SITE', 'http://localhost:8765/')
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
BUILT = "document.querySelector('#stats').textContent.includes('mm') || !document.querySelector('#status-error').hidden"
failures = []

def check(name, ok, detail=''):
    print(('  ok   ' if ok else '  FAIL ') + name + ('' if ok else '  ' + detail))
    if not ok:
        failures.append(name)

async def main():
    manifest = json.load(urllib.request.urlopen(BASE + 'examples/manifest.json'))
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME if os.path.exists(CHROME) else None,
                                    args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        ctx = await b.new_context(viewport={'width': 1400, 'height': 900}, accept_downloads=True)
        await ctx.grant_permissions(['clipboard-read', 'clipboard-write'])
        page = await ctx.new_page()
        js_errors = []
        page.on('pageerror', lambda e: js_errors.append(str(e)))

        for ex in manifest['examples']:
            await page.goto(BASE + f"play.html?example={ex['id']}")
            await page.wait_for_function(BUILT, timeout=120000)
            ok = not await page.is_visible('#status-error')
            check(f"example {ex['id']} builds", ok, await page.inner_text('#status-error') if not ok else '')

        async def edit(js_replace):
            await page.evaluate("(r) => { const ta = document.querySelector('.ce-input'); ta.value = ta.value.replace(r[0], r[1]); ta.dispatchEvent(new Event('input')); }", js_replace)

        await page.goto(BASE + 'play.html?example=snowman')
        await page.wait_for_function(BUILT, timeout=60000)
        await edit(['Sphere(r: 18mm)', 'Spher(r: 18mm)'])
        await page.wait_for_selector('#status-error:not([hidden])', timeout=30000)
        check('error is shown with a hint', "did you mean 'Sphere'" in await page.inner_text('#status-error'))
        check('error word is underlined', (await page.inner_text('.squiggle')) == 'Spher')

        await page.goto(BASE + 'play.html?example=pencil_cup')
        await page.wait_for_function(BUILT, timeout=60000)
        await page.evaluate("() => { const s = document.querySelector('input[data-param=\"height\"]'); s.value = 150; s.dispatchEvent(new Event('input', {bubbles: true})); }")
        await page.wait_for_function("document.querySelector('#stats').textContent.includes('150.0 mm')", timeout=60000)
        check('parameter slider rebuilds the model', True)

        for kind in ['stl', '3mf']:
            await page.click('.menu > summary')
            async with page.expect_download() as d:
                await page.click(f'[data-export="{kind}"]')
            dl = await d.value
            size = os.path.getsize(await dl.path())
            check(f'{kind.upper()} export', size > 1000, f'{size} bytes')

        await edit(['param holes = 8', 'param holes = 5'])
        await page.click('#share')
        await page.wait_for_timeout(500)
        other = await ctx.new_page()
        await other.goto(page.url)
        await other.wait_for_function(BUILT, timeout=60000)
        check('share link restores the code', 'param holes = 5' in await other.evaluate("document.querySelector('.ce-input').value"))

        for url in ['', 'docs.html', 'libraries.html', 'gallery.html', 'tools.html', 'ai.html', 'llms.txt',
                    'lib-fasteners.html', 'lib-joints.html', 'lib-enclosures.html', 'lib-electronics.html',
                    'lib-mechanics.html', 'lib-threads.html', 'lib-gridfinity.html', 'lib-patterns.html']:
            r = await page.goto(BASE + url)
            check(f'page /{url} loads', r.status == 200, str(r.status))

        await page.goto(BASE + 'play.html?std=mechanics')
        await page.wait_for_function(BUILT, timeout=60000)
        ok = not await page.is_visible('#status-error')
        check('std library demo (?std=mechanics) builds', ok, await page.inner_text('#status-error') if not ok else '')

        check('no JavaScript errors', not js_errors, '; '.join(js_errors))
        await b.close()
    print(f"\n{'all passed' if not failures else str(len(failures)) + ' failed'}")
    sys.exit(1 if failures else 0)

asyncio.run(main())
