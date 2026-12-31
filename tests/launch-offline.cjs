// Exercise only the embedded code of our own generated files with a small mock DOM.
// Run with the standalone guide and the extracted site index. No network or real agent data.
'use strict';
const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const {resolve, dirname} = require('node:path');
const {createHash} = require('node:crypto');
class Element {
  constructor(tag, id) {
    this.tag=tag; this.id=id; this.style={}; this.dataset={}; this.children=[];
    this.classList={toggle:(key,on)=>{ this[key]=on; }};
  }
  find(id) { if(this.id===id)return this; for(const el of this.children){const x=el.find(id);if(x)return x;} }
  append(...items){for(const item of items)this.insertBefore(item,null);}
  replaceChildren(...items){this.children=[];this.append(...items);}
  remove(){if(this.parentElement){const a=this.parentElement.children;if(a.includes(this))a.splice(a.indexOf(this),1);this.parentElement=null;}}
  insertBefore(item,next){item.remove();item.parentElement=this;this.children.splice(next?this.children.indexOf(next):this.children.length,0,item);}
  setAttribute(k,v){this[k]=v;}
  removeAttribute(k){delete this[k];}
  get firstElementChild(){return this.children[0];}
  get lastElementChild(){return this.children.at(-1);}
  set innerHTML(value){
    this.html=value;
    if(value==='<span></span><b></b><small></small>')this.append(...['span','b','small'].map(tag=>new Element(tag)));
  }
  querySelector(tag){return this.children.find(x=>x.tag===tag);}
  showModal(){this.open=true;}
  close(){this.open=false;this.onclose?.();}
  click(){this.onclick();}
  focus(){}
  setCustomValidity(value){this.validation=value;}
  scrollIntoView(){}
}
function dom(html,search=''){
  const body=new Element('body');
  const main=html.split('<script>')[0];
  for(const m of main.matchAll(/<(\w+)\b[^>]*\bid="([^"]+)"[^>]*>/g)){
    body.append(Object.assign(new Element(m[1],m[2]),{hidden:m[0].includes(' hidden')}));
  }
  const get=id=>body.find(id);
  const states=[...main.matchAll(/data-state="(\w+)"/g)].map(m=>Object.assign(new Element('span'),{dataset:{state:m[1]}}));
  const demo=[...main.matchAll(/<button [^>]*data-demo[^>]*>/g)].map(()=>new Element('button'));
  const document={body,documentElement:{},getElementById:get,createElement:tag=>new Element(tag),
    querySelectorAll:sel=>({'[data-state]':states,'[data-demo]':demo})[sel]};
  const context=vm.createContext({document,location:{search,hash:''},navigator:{language:'en-US'},
    URLSearchParams,setTimeout:()=>1,clearTimeout:()=>{}});
  context.window=context;
  for(const [,src] of html.matchAll(/<script>([\s\S]+?)<\/script>/g))new vm.Script(src).runInContext(context,{timeout:1000});
  return {get,states,demo,lang:document.documentElement.lang};
}
function test(file,site){
  const source=fs.readFileSync(file,'utf8');
  assert.doesNotMatch(source,/releases\/latest|\/Users\/|@@[A-Z]+@@|<script src=/);
  const pkg=source.match(/shasum -a 256 ([\w.-]+\.zip)/)[1];
  const bytes=fs.readFileSync(resolve(dirname(file),pkg));
  const hash=createHash('sha256').update(bytes).digest('hex');
  assert.ok(source.includes(hash));
  assert.equal(source.includes('download href="'+pkg+'"'),site);
  const {get,demo,states,lang}=dom(source);
  assert.equal(lang,site?'en':'zh-CN');
  assert.equal(dom(source,'?lang=en&demo=1').get('demo').open,true);
  assert.equal(dom(source,'?lang=zh').lang,'zh-CN');
  assert.equal(dom(source,'?lang=en').lang,'en');
  assert.equal(states.filter(n=>n.html?.startsWith('<svg')).length,6);
  const birds=get('wire').children;
  assert.equal(birds.length,4);
  assert.equal(demo.length,2);
  for(const [i,button] of demo.entries()){
    const en=site!==!!i;
    birds[1].onclick();
    assert.match(get('job').textContent,en?/billing/:/账单/);
    birds[0].onclick();
    assert.match(get('job').textContent,en?/Index/:/索引/);
    button.onclick();
    assert.equal(get('demo').open,true);
    const sample=get('sample').srcdoc;
    assert.doesNotMatch(sample,/DEMO_LANGUAGE|<script src=|https:\/\/github/);
    const ui=dom(sample).get;
    const wire=ui('rack').firstElementChild;
    assert.deepEqual(wire.children.map(b=>b.row.code),['CL01','CX01','CX02','CX03','CX04','OC01']);
    const select=code=>wire.children.find(b=>b.row.code===code).onclick();
    select('CX02');assert.ok(ui('ack-sample2-') || wire.children[2].picked);
    select('CX04');assert.ok(wire.children[4].picked);
    select('CX01');ui('ack-sample1-').onclick();
    assert.equal(wire.children.length,5);
    assert.equal(ui('undoRead').textContent,en?'Undo':'撤销已读');
    ui('undoRead').onclick();
    assert.equal(wire.children.length,6);
    ui('row-sample1').onclick();
    if(!ui('ack-sample1-'))select('CX01');
    ui('ack-sample1-').onclick();ui('filter-3').onclick();ui('row-sample1').onclick();ui('restore-sample1-').onclick();
    assert.equal(wire.children.length,6);
    ui('clear').onclick();assert.equal(wire.children.length,0);
    get('exit').onclick();assert.equal(get('demo').open,false);
    get('language').onclick();
  }
  get('verifyLink').onclick();assert.ok(get('verify').open);
  console.log(file,'PASS',hash);
}
test(process.argv[2],false);test(process.argv[3],true);
