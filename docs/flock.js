'use strict';
// The keyboard-accessible bird on the wire and the thumbnail on each row
// share one drawing. Only fixed assets go into the SVG. Labels use textContent.
window.Flock = (() => {
  const coats = {
    Antigravity:['#ffcf63','#d38b22','#995717'],
    Codex:['#36cdb1','#117b79','#095b60'],
    'Claude Code':['#ffa775','#d76240','#a34030'],
    OpenCode:['#ae9aff','#7560ca','#493c8c'],
    'ChatGPT Work':['#78bdff','#367acc','#285797'],
    Manual:['#a5d671','#508849','#356143']
  };
  const marks = {
    waiting:['#ffc257','M33.2 13a2.8 2.8 0 1 1 4.3 2.3Q36 16 36 16.8m0 2.6v.1'],
    done:['#91ebc5','M32.5 15l2.4 2.6 4.6-5.2'],
    unread:['#8ce5fc','M33 18l6-6m0 5v-5h-5'],
    stopped:['#ff968d','M33 12l6 6m-6 0 6-6'],
    quiet:['#d9dfed','M33 12h6l-6 6h6'],
    recent:['#ccd9e1','M36 11v4l3 2'],
    running:['#83f7c2','M34.6 12.4l4.1 2.6-4.1 2.6z']
  };
  function badge(r){
    const [fill,mark]=marks[r.state] || marks.recent;
    const color=r.noted||r.stale?'#c1d7cf':fill;
    if(r.state==='waiting' && r.waitKind==='approval')
      return '<g class="mark flag"><path d="M39 21V3" stroke="#143e40" stroke-width="3.3" stroke-linecap="round"/>'+
        '<path d="M39 21V3" stroke="#ffe2a9" stroke-width="1.5"/>'+
        '<path d="M39 3H55L51 9L55 15H39Z" fill="'+color+'" stroke="#143e40" stroke-width="1.5" stroke-linejoin="round"/>'+
        '<path d="M45 6v3m0 3v.1" stroke="#173637" stroke-width="2" stroke-linecap="round"/></g>';
    return '<g transform="translate(10 -5)"><g class="mark">'+
      (r.state==='waiting' ? '<path class="question" d="M31 22L27 24L28 19A9 9 0 1 1 31 22Z"' :
        '<circle cx="36" cy="15" r="9"')+' fill="'+color+'" stroke="#143e40" stroke-width="1.5"/>'+
      '<path d="'+mark+'" stroke="#173637" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></g></g>';
  }
  function paint(node,r) {
    const key = [r.code,r.state,r.agent,r.waitKind,!!r.noted,!!r.stale].join('/');
    if(node.dataset.plumage === key)return;
    node.dataset.plumage = key;
    const [coat,wing,tail] = coats[r.agent] || coats.Manual;
    const variant = (Number(r.code?.slice(2)) || 0)%3;
    // A tuft or a pair of freckles distinguishes neighbouring birds of one species.
    node.className = 'bird is-'+r.state+' style-'+variant+(r.noted?' noted':'')+(r.stale?' stale':'');
    const tuft = r.state==='stopped' ? 'M18 21L9 12L18 14L14 5L23 12L26 4L30 17Z' :
      ['M23 16Q22 10 17 10Q18 15 23 17','M20 16Q17 10 11 12Q15 17 20 16','M21 17Q19 9 25 9L25 16'][variant];
    node.innerHTML = '<svg aria-hidden="true" viewBox="0 0 56 55" fill="none" xmlns="http://www.w3.org/2000/svg">'+
      (r.state==='running'?'<ellipse class="seed" cx="53" cy="48" rx="2.3" ry="1.4" fill="#ffd383"/>':'')+
      '<g class="hop"><path d="M22 44v6h3m6-6v6h3" stroke="#ed9c47" stroke-width="2.6" stroke-linecap="round"/>'+
      '<g class="lean"><path d="M19 34 2 30q0 4 6 8l-5 1q3 6 17 4" fill="'+tail+'"/>'+
      '<path d="'+tuft+'" fill="'+coat+'"/>'+
      '<path d="M11 38q3-5 4-13C16 8 43 8 44 28q1 20-19 20-12 0-18-6Z" fill="'+coat+'"/>'+
      '<path d="M15 44Q23 42 27 31Q34 20 44 29C44 47 27 52 15 44Z" fill="#fff9e8"/>'+
      '<g class="wing"><path d="M8 40Q19 20 30 32Q28 44 8 40Z" fill="'+wing+'"/>'+
      '<path d="M14 37 20 34.5M19 39 24 36" stroke="'+tail+'" stroke-width="1.5" stroke-linecap="round"/></g>'+
      '<path d="m42 26 9 4-9 3Z" fill="#ffb045"/>'+
      '<ellipse cx="33" cy="31.5" rx="3.4" ry="1.8" fill="#faac86"/>'+
      (r.state==='quiet' || r.state==='recent' ? '<path d="M31 25q3 4 6 0" stroke="#132e35" stroke-width="2" stroke-linecap="round"/>' :
      '<g class="eye"><circle cx="34.5" cy="25" r="2.55" fill="#102e32"/><circle cx="35.2" cy="24" r=".85" fill="white"/></g>')+
      '</g></g>'+badge(r)+'</svg>';
  }
  function name(r,words,zh=false) {
    const state=r.state==='waiting' && r.waitKind==='approval' ? (zh?'等你授权':'Needs approval') : words[r.state];
    return [r.code,r.agent,r.project,r.alias||r.label||r.short,state,r.noted&&(zh?'已知晓':'Noted'),
      r.stale&&(zh?'信号陈旧':'Stale signal')].filter(Boolean).join(' · ');
  }
  // Keep the same DOM node and roost on refresh, even when the inbox reorders.
  function create(root,select,hover=()=>{},inspect) {
    let nodes = new Map(), birds = [], page = 0, cap = 6, lang = false, words = {};
    let present=new Map(),motionEnabled=false;
    const wire = document.createElement('div');
    wire.className = 'wire';
    const nav = document.createElement('div');
    nav.className='flight';
    const back=document.createElement('button'), next=document.createElement('button'), pageNo=document.createElement('span');
    back.textContent='‹'; next.textContent='›';
    nav.append(back,pageNo,next);
    root.append(wire,nav);
    back.onclick=()=>{page--;draw()};
    next.onclick=()=>{page++;draw()};
    function depart(b){
      // Keep only the drawing for the brief exit, never a stale click target.
      const icon=b.firstElementChild;
      if(!motionEnabled || !icon.animate)return;
      const pos=icon.getBoundingClientRect(),box=root.getBoundingClientRect();
      icon.classList.toggle('departing',true);
      Object.assign(icon.style,{left:(pos.left-box.left)+'px',top:(pos.top-box.top)+'px',
        width:pos.width+'px',height:pos.height+'px'});
      root.append(icon);
      const out=icon.animate([{opacity:1},{opacity:0,transform:'translate(6px,-9px) rotate(-7deg)'}],
        {duration:180,easing:'ease-out'});
      out.onfinish=out.oncancel=()=>icon.remove();
    }
    function draw(){
      const pages=Math.max(1,Math.ceil(birds.length/cap));
      page=Math.max(0,Math.min(page,pages-1));
      nav.hidden=pages===1;
      back.disabled=page===0;next.disabled=page===pages-1;
      back.setAttribute('aria-label',lang?'上一组':'Previous birds');
      next.setAttribute('aria-label',lang?'下一组':'Next birds');
      pageNo.textContent=(page+1)+'/'+pages;
      const shown=birds.slice(page*cap,(page+1)*cap);
      const named=root.id!=='rack' && shown.some(r=>r.short);
      wire.classList.toggle('named',named);
      const visible=new Set(shown.map(b=>b.id));
      const all=new Map(birds.map(r=>[r.id,r.state]));
      for(const [id,b] of nodes)if(!visible.has(id)){
        if(!all.has(id))depart(b);
        hover(null);b.remove();nodes.delete(id);
      }
      shown.forEach((r,index)=>{
        let b=nodes.get(r.id);
        if(!b){
          b=document.createElement('button');b.type='button';b.className='roost';b.dataset.session=r.id;
          b.append(document.createElement('span'),document.createElement('small'));
          b.classList.toggle('arriving',!present.has(r.id) && motionEnabled);
          b.onanimationend=e=>{
            if(e.animationName==='land')b.classList.toggle('arriving',false);
            if(e.animationName==='cheer'||e.animationName==='ruffle')b.classList.toggle('changed',false);
          };
          b.onclick=()=>select(b.row.id);
          if(inspect)b.oncontextmenu=e=>{e.preventDefault();hover(null);inspect(b.row.id);};
          b.onmouseenter=()=>hover(b.row,b.getBoundingClientRect());
          b.onmouseleave=()=>hover(null);
          b.onfocus=()=>hover(b.row,b.getBoundingClientRect());
          b.onblur=()=>hover(null);
          nodes.set(r.id,b);
        }
        const title=name(r,words,lang);
        if(!motionEnabled)b.classList.toggle('arriving',false);
        if(!motionEnabled || present.get(r.id)!==r.state)
          b.classList.toggle('changed',motionEnabled && present.has(r.id) && (r.state==='done'||r.state==='stopped'));
        b.row=r;
        b.setAttribute('aria-label',title);
        if(!window.webkit?.messageHandlers?.turnperch)b.title=title;
        paint(b.firstElementChild,r);
        if(named && r.short){
          if(!b.caption){
            b.caption=document.createElement('span');
            b.caption.className='bird-label';
            b.insertBefore(b.caption,b.lastElementChild);
          }
          b.caption.textContent=r.short;
        }else if(b.caption){b.caption.remove();b.caption=null;}
        b.lastElementChild.textContent=r.code;
        if(wire.children[index]!==b)wire.insertBefore(b,wire.children[index]||null);
      });
      present=all;
    }
    return (rows,statuses,zh,limit,motion,focus)=>{
      lang=zh;words=statuses;cap=Math.max(1,limit);
      root.classList.toggle('still',!motion);
      motionEnabled=!!motion && !!window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches;
      birds=rows.slice().sort((a,b)=>a.code.localeCompare(b.code,'en',{numeric:true}));
      if(focus){const i=birds.findIndex(r=>r.id===focus);if(i>=0)page=Math.floor(i/cap)}
      draw();
      for(const [id,node] of nodes)node.classList.toggle('picked',id===focus);
    };
  }
  return {create,paint,name};
})();
