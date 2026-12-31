'use strict';
// Optional CI check for an extracted, offline copy of the browser sample.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { resolve } = require('node:path');
const { mkdirSync } = require('node:fs');

async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const errors = [];
  try {
    mkdirSync('dist', { recursive: true });
    const page = await browser.newPage({ viewport: { width: 1160, height: 860 }, locale: 'en-US' });
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', req => { if (/^https?:/.test(req.url())) errors.push('Network access in example'); });
    page.setDefaultTimeout(5000);
    await page.context().setOffline(true);
    await page.goto(pathToFileURL(resolve(process.argv[2] || 'docs/index.html')).href + '?lang=en');
    const counts = async () => (await page.locator('.stat b').allTextContents()).map(Number);
    const click = selector => page.locator(selector).click();
    const fits = async () => assert.ok(await page.evaluate(() =>
      document.documentElement.scrollWidth <= window.innerWidth), 'Horizontal overflow');
    assert.deepEqual(await counts(), [4,5,2,2]);
    await fits();
    await page.screenshot({ path: 'dist/TurnPerch.png', fullPage: true });
    await page.locator('#list .line').filter({ hasText: 'Papertrail' }).click();
    await click('.actions .primary');
    assert.deepEqual(await counts(), [3,4,2,1]);
    await page.locator('#filters button').nth(3).click();
    assert.match(await page.locator('#list').innerText(), /Papertrail/);
    await click('#clear');
    assert.equal((await counts())[3], 0);
    await click('#edge');
    assert.match(await page.locator('#list').innerText(), /Quiet/);
    await click('#busy');
    await page.setViewportSize({ width: 360, height: 760 });
    await click('#lang');
    assert.match(await page.locator('#stats').innerText(), /项目/);
    await fits();
    await page.screenshot({ path: 'dist/TurnPerch-mobile.png', fullPage: true });
    await click('#add');
    await page.locator('#project').fill('研发 <img src=x>');
    await click('#save');
    assert.equal((await counts())[0], 5);
    assert.equal(await page.locator('#list img[src="x"]').count(), 0);
    await fits();
    assert.deepEqual(errors, []);
    await require('./try-browser.cjs')(browser);
    console.log('Offline Chrome sample passed in both languages at 1160 and 360 pixels.');
  } finally { await browser.close(); }
}
run().catch(e => { console.error(e); process.exitCode = 1; });
