'use strict';
// Logic checks for the same HTML used by the Mac panel and the browser demo.
// No local agent home, browser, or network. Layout is checked in browser.cjs.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {Board, example} = require('../src/monitor.cjs');
const html = fs.readFileSync(path.resolve(__dirname, '../docs/index.html'), 'utf8');
const script = new vm.Script(html.match(/<script>([\s\S]+?)<\/script>/)[1]);

function panel(native = false) {
  const messages = [];
  const window = {};
  if (native) window.webkit = {messageHandlers:{turnperch:{postMessage(msg) {
    messages.push(structuredClone(msg));
  }}}};
  // Only the DOM operations used by the panel. Lookups follow the current tree.
  class Element {
    children = [];
    dataset = {};
    append(...nodes) {
      this.children.push(...nodes);
      for (const node of nodes) node.parentElement = this;
    }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    find(id) {
      if (this.id === id) return this;
      for (const n of this.children) { const match = n.find(id); if (match) return match; }
    }
    setAttribute(k,v) { this[k] = v; }
    setCustomValidity(v) { this.error = v; }
    reportValidity() {}
    scrollIntoView() {}
    focus() { document.activeElement = this; }
  }
  const body = new Element();
  for (const m of html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)) {
    body.append(Object.assign(new Element(),{id:m[1],hidden:m[0].includes(' hidden')}));
  }
  const get = id => body.find(id);
  const document = {body,documentElement:{},createElement:() => new Element(),getElementById:get};
  script.runInNewContext({window, document, URLSearchParams, location:{search:'?lang=en'}});
  const click = id => { const n = get(id); assert.ok(n, 'Missing '+id); n.focus(); n.onclick(); };
  const stats = () => get('stats').children.map(n => Number(n.children[0].textContent));
  return {get,click,stats,messages,window};
}

test('web preview follows the native demo through review, filter and language changes', () => {
  const {get,click,stats} = panel();
  const board = new Board(), now = Date.now(), source = {rows:example(now)};
  function compare() {
    const {projects,rows} = board.render(source, now);
    const live = rows.filter(r => !r.seen);
    assert.deepEqual(stats(),[projects,live.length,live.filter(r => r.state === 'running').length,
      live.filter(r => ['done','waiting'].includes(r.state)).length]);
    assert.deepEqual(get('list').children.map(n => n.children[0].id),live.map(r => 'row-'+r.id));
  }
  compare();
  for (const id of ['sample1','sample0']) {
    click('row-'+id);
    compare(); // Opening a row should never mark it reviewed.
    click('ack-'+id+'-');
    board.action({action:'ack',id});
    compare();
  }
  assert.deepEqual(stats(),[3,3,2,0]);
  click('filter-3');
  click('lang');
  assert.ok(get('row-sample1'));
  assert.equal(get('filter-3').textContent,'历史 2');
  click('edge');
  assert.deepEqual(stats(),[2,2,0,1]);
  click('row-sample1');
  assert.equal(get('ack-sample1-'),undefined);
  click('clear');
  assert.deepEqual(stats(),[0,0,0,0]);
  get('empty').children[1].onclick();
  assert.equal(get('list').children.length,2);
});

test('manual tracking rejects blank names and keeps markup literal through updates', () => {
  const {get,click,stats} = panel();
  click('clear');
  click('add');
  const submit = value => {
    get('project').value = value;
    get('project').oninput();
    get('entry').onsubmit({preventDefault(){}});
  };
  submit('   ');
  assert.ok(get('project').error);
  submit('Atlas <img src=x>');
  assert.equal(get('row-manual1').children[1].children[0].textContent,'Atlas <img src=x>');
  assert.deepEqual(stats(),[1,1,1,0]);
  click('row-manual1');
  click('set-manual1-done');
  assert.deepEqual(stats(),[1,1,0,1]);
  click('row-manual1');
  click('remove-manual1-');
  assert.deepEqual(stats(),[0,0,0,0]);
});

test('Mac panel sends only the intended commands and waits for authoritative snapshots', () => {
  const {window,messages,click,get,stats} = panel(true);
  assert.deepEqual(messages,[{action:'ready'}]);
  assert.ok(get('intro').hidden && get('links').hidden);
  const now = Date.now(), board = new Board(), source = {rows:example(now)};
  const update = demo => window.updateBoard({...board.render(source,now),demo},false);
  update(true);
  assert.equal(get('bell').hidden,true);
  assert.deepEqual(stats(),[4,5,2,2]);
  click('row-sample1');
  update(true);
  click('ack-sample1-');
  const msg = messages.at(-1);
  assert.deepEqual(msg,{action:'ack',id:'sample1'});
  assert.deepEqual(stats(),[4,5,2,2]);
  board.action(msg);
  update(false);
  assert.deepEqual(stats(),[3,4,2,1]);
  assert.equal(get('bell').hidden,false);
  click('bell');
  click('refresh');
  click('quit');
  assert.deepEqual(messages.slice(-3),[{action:'alerts',enabled:true},{action:'refresh'},{action:'quit'}]);
});
