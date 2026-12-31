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
    assert.deepEqual(await counts(), [4,6,3,2]);
    await fits();
    assert.equal(await page.locator('.roost').count(),6);
    assert.equal(await page.locator('.roost svg').count(),6);
    await click('.roost[data-session=sample5]');
    assert.match(await page.locator('.actions').innerText(), /Run billing tests/);
    await click('.roost[data-session=sample2]');
    assert.match(await page.locator('.actions').innerText(), /Index docs/);
    await click('#row-sample2');
    await page.screenshot({ path: 'dist/TurnPerch.png', fullPage: true });
    await page.locator('#list .line').filter({ hasText: 'Papertrail' }).click();
    await click('.actions .primary');
    assert.deepEqual(await counts(), [3,5,3,1]);
    assert.deepEqual(await page.locator('.roost small').allTextContents(),['CL01','CX02','CX03','CX04','OC01']);
    await click('#undoRead');
    assert.deepEqual(await counts(), [4,6,3,2]);
    assert.equal(await page.locator('.roost[data-session=sample1] small').innerText(),'CX01');
    await click('#ack-sample1-');
    await click('#filter-3');
    await click('#row-sample1');
    await click('#restore-sample1-');
    assert.equal(await page.locator('#filter-0').getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('#undoBar').isVisible(),false);
    await click('#ack-sample1-');
    await click('.roost[data-session=sample0]');
    await click('.actions .primary');
    assert.equal(await page.locator('.roost').count(),5);
    assert.equal(await page.locator('#row-sample0').count(),1);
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
    // Exercise the native panel in isolation, never connecting a real user profile.
    await page.addInitScript(() => {
      window.commands=[];
      window.webkit={messageHandlers:{turnperch:{postMessage:msg=>window.commands.push(msg)}}};
    });
    await page.reload();
    const snapshot={demo:false,rows:[],warnings:[],projects:0,now:Date.now(),discovery:{
      onboarding:true,clients:[{kind:'desktop',name:'Cursor',supported:false}],sources:[
        {key:'antigravity',name:'Antigravity',status:'ready',enabled:true,paths:[],active:1,channels:[
          {origin:'desktop',enabled:true,detected:true,sessions:2,active:1},
          {origin:'terminal',enabled:true,detected:true,sessions:1,active:0}]},
        {key:'work',name:'ChatGPT Work',status:'idle',enabled:true,paths:[],active:0,channels:[
          {origin:'desktop',enabled:true,detected:true,sessions:0,active:0}]},
        {key:'opencode',name:'OpenCode',status:'missing',enabled:true,paths:[],active:0,channels:[]}
      ]}};
    const update=zh=>page.evaluate(([report,zh])=>window.updateBoard(report,false,{zh}),[snapshot,zh]);
    for(const zh of [false,true]){
      await page.setViewportSize({width:zh?446:360,height:zh?609:345});
      await update(zh);
      await fits();
      assert.ok(await page.locator('#sourceList').evaluate(n=>n.scrollWidth<=n.clientWidth));
      assert.ok(await page.locator('#sourceConfirm').isVisible());
      assert.equal(await page.locator('#source-opencode').isVisible(),false);
      assert.ok(await page.locator('#unsupportedClients').innerText().then(t=>t.includes('Cursor')));
    }
    await click('#channel-antigravity-terminal');
    const last=()=>page.evaluate(()=>window.commands.at(-1));
    assert.deepEqual(await last(),{action:'sourceChannel',key:'antigravity',origin:'terminal',enabled:false});
    snapshot.discovery.sources[0].channels[1].enabled=false;
    await update(true);
    assert.equal(await page.locator('#channel-antigravity-terminal').isChecked(),false);
    assert.equal(await page.locator('#channel-antigravity-desktop').isChecked(),true);
    await click('#moreSources');
    await click('#source-opencode');
    assert.ok(await page.locator('#choose-opencode').isVisible());
    await click('#sourceConfirm');
    assert.deepEqual(await last(),{action:'sourceConfirm'});
    snapshot.discovery.onboarding=false;
    await update(true);
    assert.ok(await page.locator('#board').isVisible());
    assert.deepEqual(errors, []);
    console.log('Offline sample and native source picker passed in both languages.');
    await require('./try-browser.cjs')(browser);
  } finally { await browser.close(); }
}
run().catch(e => { console.error(e); process.exitCode = 1; });
