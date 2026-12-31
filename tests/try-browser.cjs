'use strict';
// A real browser exercises the separate, standalone six-session preview.
// Run with the playwright-core used by tests/browser.cjs.
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');

module.exports = async function checkPreview(browser) {
  const file = resolve(__dirname, '../docs/try/index.html');
  const html = readFileSync(file);
  const errors = [];
  const server = createServer((req, res) => {
    if (!req.url.startsWith('/try/')) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise((ok,fail) => server.on('error',fail).listen(0, '127.0.0.1', ok));
  const url = 'http://127.0.0.1:' + server.address().port + '/try/';
  try {
    const page = await browser.newPage({locale:'zh-CN', reducedMotion:'reduce'});
    page.setDefaultTimeout(7000);
    page.on('pageerror',err=>errors.push(err.message));
    page.on('request',r=>{if(/^https?:/.test(r.url())&&!r.url().startsWith(url))errors.push('External request')});
    const click = id=>page.locator('#'+id).click();
    const counts = async ()=>(await page.locator('#stats strong').allTextContents()).map(Number);
    const fits = async ()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    for (const width of [1280,390,320]) {
      await page.setViewportSize({width,height:850});
      await page.goto(url+'?lang=zh');
      assert.deepEqual(await counts(),[4,6,3,2]);
      assert.equal(await page.locator('#birds svg').count(),6);
      await fits();
      await click('birdCX02');
      assert.match(await page.locator('#detail').innerText(), /终端/);
      await click('birdCX04');
      assert.match(await page.locator('#detail').innerText(), /桌面端/);
      await click('birdCL01');await click('action');
      assert.deepEqual(await counts(),[4,6,3,1]);
      await click('action');
      await click('birdCX01');await click('action');
      assert.deepEqual(await counts(),[3,5,3,1]);
      await click('reverse');
      assert.deepEqual(await counts(),[4,6,3,2]);
      await click('action');await click('history');await click('rowCX01');await click('action');
      assert.deepEqual(await counts(),[4,6,3,2]);
      await click('lang');await fits();
      assert.match(await page.locator('#heading').innerText(),/One bird/);
      await click('mixed');
      assert.deepEqual(await counts(),[1,4,2,2]);
      for(const id of ['AG03','AG02','AG04','AG01']){
        await click('bird'+id);await fits();
        assert.ok((await page.locator('#detail').innerText()).includes(id));
        assert.equal(await page.locator('#row'+id).getAttribute('aria-pressed'),'true');
      }
      await click('reset');
      console.log('Preview passed on '+width+'px: six birds, undo, restore, two desktop + two CLI samples.');
    }
    const [download]=await Promise.all([page.waitForEvent('download'),click('download')]);
    assert.ok((await download.suggestedFilename()).endsWith('.html'));
    assert.ok(readFileSync(await download.path()).equals(html));
    await page.context().setOffline(true);
    await page.goto(pathToFileURL(file).href+'?lang=zh&sample=ag');
    assert.deepEqual(await counts(),[1,4,2,2]);
    assert.equal(await page.locator('#download').isVisible(),false);
    await page.close();
    assert.deepEqual(errors,[]);
    console.log('Offline download is byte-for-byte identical and opens without network access.');
  } finally {
    server.close();
  }
  // Test the public URL only for an authorized main-branch Pages deployment.
  if (process.env.GITHUB_REPOSITORY !== 'Stooooooop/turnperch' ||
      process.env.GITHUB_EVENT_NAME !== 'push' || process.env.GITHUB_REF !== 'refs/heads/main') return;
  const publicPage = await browser.newPage({viewport:{width:390,height:844}});
  const liveUrl='https://stooooooop.github.io/turnperch/try/';
  let checked=false;
  for (let i=0;i<15 && !checked;i++) {
    try {
      const response=await publicPage.goto(liveUrl+'?lang=zh&sample=ag&build='+process.env.GITHUB_SHA,{timeout:10000});
      if(response?.ok() && (await response.body()).equals(html)){
        assert.equal(await publicPage.locator('#birds button').count(),4);
        await publicPage.locator('#birdAG03').click({timeout:4000});
        assert.match(await publicPage.locator('#detail').innerText(),/AG03/);
        await publicPage.locator('#go').click();
        assert.equal(await publicPage.locator('#birds button').count(),6);
        const [file]=await Promise.all([publicPage.waitForEvent('download',{timeout:6000}),publicPage.locator('#download').click()]);
        assert.ok(readFileSync(await file.path()).equals(html));
        checked=true;
        console.log('Verified deployed sample and its HTML download in Chrome: '+liveUrl);
      }
    } catch(e){console.log('Pages check waiting:',e.message.slice(0,160));}
    if(!checked)await new Promise(r=>setTimeout(r,6500));
  }
  await publicPage.close();
  assert.ok(checked,'GitHub Pages did not serve the tested build');
};
