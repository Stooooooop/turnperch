'use strict';
// Exercise the deployed UI, without GitHub credentials. Only the exact ZIP
// already reviewed for this release is eligible for further checks.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const version = require('../package.json').version;
const expected = {
  '0.5.1': '1283ef69cb77423fe04a66f51251f2d90503915fc01c61712afd9776cfd08466'
};
const site = 'https://stooooooop.github.io/turnperch/';
const releases = 'https://github.com/Stooooooop/turnperch/releases/';
const filename = 'TurnPerch-macOS-arm64.zip';

async function verify() {
  assert.ok(expected[version], 'Review the new release hash before running this check');
  const browser = await chromium.launch({channel: 'chrome'});
  try {
    const page = await browser.newPage({locale: 'zh-CN', acceptDownloads: true});
    await page.goto(site + '?lang=zh', {waitUntil:'domcontentloaded'});
    const link = page.locator('#release');
    assert.equal(await link.getAttribute('href'), releases + 'tag/v' + version);
    await link.click();
    await page.waitForURL(releases + 'tag/v' + version, {waitUntil: 'domcontentloaded'});
    console.log('Anonymous Chrome opened v' + version + ' from the public Pages demo.');
    // The release description contains a direct link, above the lazy-loaded assets.
    const asset = page.getByRole('link', {name: filename, exact: true}).first();
    await asset.waitFor({state:'visible'});
    const href = await asset.getAttribute('href');
    assert.equal(new URL(href, page.url()).href, releases + 'download/v' + version + '/' + filename);
    const [download] = await Promise.all([
      page.waitForEvent('download', {timeout: 90000}), asset.click()
    ]);
    assert.equal(download.suggestedFilename(), filename);
    const temporary = await download.path();
    assert.equal(createHash('sha256').update(fs.readFileSync(temporary)).digest('hex'), expected[version]);
    const zip = path.join(process.argv[2], filename);
    await download.saveAs(zip);
    assert.equal(createHash('sha256').update(fs.readFileSync(zip)).digest('hex'), expected[version]);
    console.log(filename + ' matches the independently pinned SHA-256.');
  } finally {
    await browser.close();
  }
}
verify().catch(e => {console.error(e.message.split('\n')[0]);process.exitCode = 1;});
