#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
: "${CAPTURE_URL:?Set CAPTURE_URL to the exact preview URL}"
: "${CAPTURE_DIR:?Set CAPTURE_DIR to the evidence output directory}"

/usr/bin/time -p mkdir -p "$CAPTURE_DIR"
/usr/bin/time -p node --input-type=module - "$CAPTURE_URL" "$CAPTURE_DIR" <<'NODE'
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const url = process.argv[2];
const output = resolve(process.argv[3]);
const projectRoot = resolve(process.cwd());
if (output === projectRoot || output.startsWith(projectRoot + '/')) {
  console.error('CAPTURE_DIR must be outside the project source directory.');
  process.exit(1);
}
let parsed;
try { parsed = new URL(url); } catch { console.error(`Invalid CAPTURE_URL: ${url}`); process.exit(1); }
if (!['http:', 'https:'].includes(parsed.protocol)) { console.error('CAPTURE_URL must use HTTP or HTTPS.'); process.exit(1); }
const runtime = join(process.env.HOME || '', '.local/share/omgithub-playwright');
let chromium, config;
try {
  const require = createRequire(join(runtime, 'package.json'));
  ({ chromium } = require('playwright'));
  config = JSON.parse(readFileSync(join(runtime, process.platform === 'darwin' ? 'metal.json' : 'linux.json'), 'utf8'));
  if (process.platform === 'linux') process.env.DISPLAY ||= `:${readFileSync(join(runtime, 'display'), 'utf8').trim()}`;
} catch (error) {
  console.error(`Browser setup unavailable: ${error.message}`);
  process.exit(75);
}
const transient = error => Object.assign(error, { exitCode: 75 });
let browser;
let exitCode = 0;
try {
  try { browser = await chromium.launch({ ...config.browser.launchOptions, timeout: 30000 }); }
  catch (error) { throw transient(error); }

  for (const [label, width, height] of [['desktop', 1280, 900], ['mobile', 390, 844]]) {
    let page;
    try { page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 }); }
    catch (error) { throw transient(error); }
    page.setDefaultTimeout(20000);
    const pageErrors = [];
    const failedAssets = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    page.on('response', response => {
      try {
        if (response.status() >= 400 && new URL(response.url()).origin === parsed.origin) {
          failedAssets.push(`HTTP ${response.status()} ${response.url()}`);
        }
      } catch {}
    });
    let response;
    try { response = await page.goto(url, { waitUntil: 'load', timeout: 45000 }); }
    catch (error) { throw transient(error); }
    if (!response) throw transient(new Error(`Navigation returned no response for ${url}`));
    if ([408, 429, 500, 502, 503, 504].includes(response.status())) throw transient(new Error(`Temporary preview response: HTTP ${response.status()}`));
    if (!response.ok()) throw new Error(`Preview returned HTTP ${response.status()} for ${url}`);

    await page.locator(process.env.CAPTURE_READY_SELECTOR || 'body').waitFor({ state: 'visible' });
    try { await page.evaluate(() => document.fonts?.ready); } catch {}
    try {
      await page.waitForFunction(() => {
        const body = document.body;
        if (!body || !body.getBoundingClientRect().width || !body.getBoundingClientRect().height) return false;
        const visible = [...body.querySelectorAll('canvas,svg,img,video,main,[role="main"],#app,#root,button,h1,h2,p')]
          .some(node => { const r = node.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(node).visibility !== 'hidden'; });
        return visible || body.innerText.trim().length > 0;
      }, { timeout: 15000 });
    } catch {
      throw new Error(`Rendering defect: ${label} page has no visible app content.`);
    }

    if (pageErrors.length) throw new Error(`JavaScript rendering error: ${pageErrors.join('; ')}`);
    if (failedAssets.length) throw new Error(`Failed app resources: ${failedAssets.join('; ')}`);
    try { await page.screenshot({ path: join(output, `final-${label}.png`), fullPage: false, timeout: 30000 }); }
    catch (error) { if (!browser.isConnected()) throw transient(error); throw error; }
    console.log(`Saved ${join(output, `final-${label}.png`)} (${width}x${height}).`);
    await page.close();
  }
} catch (error) {
  console.error(error);
  exitCode = error.exitCode || 1;
} finally {
  if (browser) {
    try { await browser.close(); }
    catch (error) { console.error(`Could not close capture browser: ${error.message}`); if (!exitCode) exitCode = 75; }
  }
}
process.exitCode = exitCode;
NODE
