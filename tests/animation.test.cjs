'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const script=new vm.Script(fs.readFileSync(path.join(__dirname,'../docs/flock.js'),'utf8'));
function setup(id='strip',reduce=false){
  const exits=[],clicks=[],details=[];
  class Element{
    constructor(tag){
      this.tag=tag;this.dataset={};this.style={};this.children=[];
      this.classList={toggle:(name,on)=>{this[name]=on;}};
    }
    get firstElementChild(){return this.children[0];}
    get lastElementChild(){return this.children.at(-1);}
    getBoundingClientRect(){return {left:20,top:12,width:54,height:55};}
    setAttribute(k,v){this[k]=v;}
    append(...items){for(const item of items)this.insertBefore(item,null);}
    insertBefore(item,next){
      item.remove();item.parent=this;
      this.children.splice(next?this.children.indexOf(next):this.children.length,0,item);
    }
    remove(){if(this.parent)this.parent.children.splice(this.parent.children.indexOf(this),1);this.parent=null;}
    animate(){const out={};exits.push(out);return out;}
  }
  const window={matchMedia:query=>({matches:query.includes('no-preference')&&!reduce})};
  script.runInNewContext({window,document:{createElement:tag=>new Element(tag)}});
  const root=new Element('div');root.id=id;
  const draw=window.Flock.create(root,id=>clicks.push(id),undefined,id=>details.push(id));
  const render=(rows,motion=true,focus)=>draw(rows,{running:'Running',waiting:'Needs input'},false,2,motion,focus);
  return {root,wire:root.children[0],nav:root.children[1],render,clicks,details,exits};
}
const bird=(id,state='running',extra={})=>({id,code:'CX0'+id,agent:'Codex',state,...extra});

test('a changed request repaints its own badge and updates the accessible description',()=>{
  const {wire,render}=setup();
  const show=extras=>render([bird(1,'waiting',extras)]);
  show({waitKind:'input'});
  const button=wire.firstElementChild,icon=button.firstElementChild;
  assert.match(icon.innerHTML,/class="question"/);
  show({waitKind:'approval'});
  assert.equal(icon,button.firstElementChild);
  assert.match(icon.innerHTML,/class="mark flag"/);
  assert.match(button['aria-label'],/Needs approval/);
  show({waitKind:'approval',noted:true});
  assert.match(icon.className,/noted/);
  render([bird(1)]);
  assert.match(icon.innerHTML,/class="seed"/);
  assert.doesNotMatch(icon.className,/noted/);
});

test('strip labels stay plain text, codes remain last and right click follows the focused page',()=>{
  const {wire,render,clicks,details}=setup();
  const rows=[bird(1),bird(2),bird(3,'running',{short:'<i>Test</i>'})];
  render(rows,true,3);
  const button=wire.firstElementChild;
  assert.equal(button.children[1].textContent,rows[2].short);
  assert.doesNotMatch(button.firstElementChild.innerHTML,/Test/);
  assert.equal(button.lastElementChild.tag,'small');
  assert.equal(button.lastElementChild.textContent,'CX03');
  let prevented=false;
  button.oncontextmenu({preventDefault(){prevented=true;}});
  assert.ok(prevented);
  assert.deepEqual(details,[3]);
  assert.deepEqual(clicks,[]);
  button.onclick();
  assert.deepEqual(clicks,[3]);
  render([bird(3)]);
  assert.equal(button.children.length,2);
  assert.equal(wire.named,false);
  const web=setup('rack');
  web.render(rows,true,3);
  assert.equal(web.wire.firstElementChild.children.length,2);
});

test('departures remove the real button immediately and skip pagination and reduced motion',()=>{
  for(const [motion,reduce] of [[true,false],[false,false],[true,true]]){
    const {root,wire,nav,render,exits}=setup('strip',reduce);
    render([bird(1),bird(2),bird(3)],motion);
    nav.lastElementChild.onclick();
    assert.equal(exits.length,0);
    assert.equal(wire.firstElementChild.arriving,false);
    render([bird(1),bird(2)],motion);
    assert.equal(wire.children.length,2);
    assert.equal(exits.length,motion&&!reduce?1:0);
    if(exits.length){
      assert.equal(root.lastElementChild.tag,'span');
      assert.equal(root.lastElementChild.departing,true);
      exits[0].onfinish();
    }
    assert.equal(root.children.length,2);
  }
});

test('the completion gesture plays once on a change, never on the next poll or a page turn',()=>{
  const {wire,render,nav}=setup();
  const rows=[bird(1),bird(2),bird(3)];
  render(rows);
  const button=wire.firstElementChild;
  rows[0].state='done';
  render(rows);
  assert.equal(button.changed,true);
  button.onanimationend({animationName:'cheer'});
  render(rows);
  assert.equal(button.changed,false);
  nav.lastElementChild.onclick();
  nav.firstElementChild.onclick();
  assert.ok(!wire.firstElementChild.changed);
  rows[0].state='stopped';
  render(rows,false);
  assert.ok(!wire.firstElementChild.changed);
});
