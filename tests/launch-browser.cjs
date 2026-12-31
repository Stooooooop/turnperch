// Offline end-to-end check. Pass the standalone guide and extracted site index.
'use strict';
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { resolve, dirname, join } = require('node:path');
const { mkdirSync, readFileSync } = require('node:fs');
async function run() {
  const [guide,site] = process.argv.slice(2);
  assert.ok(guide && site, 'Provide the guide and the extracted site index');
  const folder = 'dist/work/launch';
  mkdirSync(folder, {recursive:true});
  const browser = await chromium.launch({ channel:'chrome', headless:true, chromiumSandbox:true });
  const errors = [];
  try {
    const page = await browser.newPage({locale:'en-US',viewport:{width:1340,height:920},reducedMotion:'reduce'});
    page.setDefaultTimeout(5000);
    await page.context().setOffline(true);
    page.on('pageerror', err=>errors.push(err.message));
    page.on('console', msg=>{if(msg.type()==='error')errors.push(msg.text())});
    page.on('request', req=>{if(/^https?:/.test(req.url())) errors.push(req.url())});
    for(const [file,lang] of [[guide,'zh-CN'],[site,'en']]){
      const web=file===site;
      await page.goto(pathToFileURL(resolve(file)).href);
      assert.equal(await page.locator('html').getAttribute('lang'),lang);
      assert.equal(await page.locator('#wire svg').count(),4);
      assert.equal(await page.locator('.stateGrid svg').count(),6);
      assert.equal(await page.locator('[download]').count(),Number(web));
      if(web){
        const [dl] = await Promise.all([page.waitForEvent('download'),page.locator('[download]').click()]);
        assert.ok(readFileSync(await dl.path()).equals(readFileSync(join(dirname(guide),dl.suggestedFilename()))));
      }
      for(const width of [1340,800,390,320]){
        await page.setViewportSize({width,height:920});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth),'Overflow '+lang+' '+width);
        if(width===1340 || width===390)
          await page.screenshot({path:folder+'/'+lang+'-'+width+'.png',fullPage:true});
      }
      await page.setViewportSize({width:1260,height:890});
      await page.locator('#wire button').nth(1).click();
      assert.match(await page.locator('#job').innerText(),/账单|billing/);
      await page.locator('#language').click();
      assert.match(await page.locator('#job').innerText(),web?/账单/:/billing/);
      await page.locator('[data-demo]').first().click();
      const frame = page.frameLocator('iframe');
      await frame.locator('.roost').first().waitFor();
      assert.equal(await frame.locator('.roost').count(),6);
      await frame.locator('.roost[data-session=sample5]').click();
      assert.match(await frame.locator('.actions').innerText(),web?/账单/:/billing/);
      await frame.locator('.roost[data-session=sample2]').click();
      assert.match(await frame.locator('.actions').innerText(),web?/索引/:/Index docs/);
      await frame.locator('#list .line').filter({hasText:'Papertrail'}).click();
      await frame.locator('.actions .primary').click();
      assert.equal(await frame.locator('.roost').count(),5);
      await frame.locator('#undoRead').click();
      assert.equal(await frame.locator('.roost').count(),6);
      await page.screenshot({path:folder+'/demo-'+lang+'.png'});
      await page.locator('#exit').click();
      await page.locator('#verifyLink').click();
      assert.equal(await page.locator('#verify[open]').count(),1);
      console.log(lang, 'Layout, language, six-bird demo, review, undo, checksum'+(web?', download':'')+' passed');
    }
  } finally {
    console.log('Offline errors',errors);
    await browser.close();
  }
  assert.deepEqual(errors,[]);
}
run().catch(e=>{ console.error(e);process.exitCode=1; });
