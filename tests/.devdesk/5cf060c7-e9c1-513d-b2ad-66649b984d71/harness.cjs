'use strict';
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '..', '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const docListeners = [];
function makeNodes() {
  const nodes = new Map(), allNodes = [];
  for (const m of html.matchAll(/<([a-z][\w:-]*)\b([^>]*)>/gi)) {
    const attrs = Object.fromEntries([...m[2].matchAll(/([\w-]+)="([^"]*)"/g)].map(a => [a[1], a[2]]));
    const listeners = [], children = [];
    const node = {id: attrs.id, value: '', disabled: false, checked: false, options: [], selectedIndex: -1, tag: m[1], textContent: html.slice(m.index + m[0].length).split('<')[0], attrs, attributes: attrs, listeners, children, style: {}, hidden: /\bhidden\b/.test(m[2]),
      setAttribute(k,v){attrs[k]=v;}, getAttribute(k){return k in attrs ? attrs[k] : null;}, removeAttribute(k){delete attrs[k];},
      classList: {toggle(){}, add(){}, remove(){}, contains(){return false;}},
      addEventListener(t,f){listeners.push({type:t,fn:f,callback:f});}, removeEventListener(){},
      focus(){}, closest(){return nodes.get('gallery-trigger');},
      click(ev){const event = Object.assign({target:this}, ev);
        for (const e of listeners) if (e.type==='click') e.fn(event);
        for (const d of docListeners) if (d.type==='click') d.fn(event);},
      appendChild(c){children.push(c);}, querySelectorAll(sel){return [];}, querySelector(){return null;}};
    allNodes.push(node);
    if (attrs.id) nodes.set(attrs.id, node);
  }
  return {nodes, allNodes};
}
function open(opts = {}) {
  const {nodes, allNodes} = makeNodes();
  const tablist = allNodes.find(n => n.attrs.role === 'tablist');
  const meta = {content: 'probe-csrf', setAttribute(){}, getAttribute(){return 'probe-csrf';}};
  const document = {body: {...allNodes.find(n=>n.tag==='body'), style:{}}, documentElement: allNodes.find(n=>n.tag==='html'),
    activeElement: null, title: html.match(/<title>([^<]*)<\/title>/)[1],
    createElement(){return {style:{},setAttribute(){},setAttributeNS(){},appendChild(){},classList:{add(){},toggle(){},remove(){}},listeners:[],addEventListener(){}};},
    getElementById: id => nodes.get(id),
    querySelector(sel){ if (sel==='[role="tablist"]') return tablist; if (sel==='meta[name="csrf-token"]') return meta; if (sel==='h1') return nodes.get('welcome-heading') || allNodes.find(n=>n.tag==='h1'); return null; },
    querySelectorAll(){return [];},
    addEventListener(type, fn){docListeners.push({type, fn});}, removeEventListener(){}, hidden:false};
  const timers = [];
  const setIntervalStub = (fn)=>{timers.push(fn); return timers.length-1;};
  const clearIntervalStub = (i)=>{if(timers[i])timers[i]=null;};
  const window = {scrollX:0, scrollY:0, scrollTo(p){this.scrollY=p.top;}, innerWidth:1024, innerHeight:768,
    setTimeout, clearTimeout, setInterval: setIntervalStub, clearInterval: clearIntervalStub,
    addEventListener(){}, removeEventListener(){}, requestAnimationFrame:(f)=>setTimeout(f,0),
    localStorage: {getItem(){return null;},setItem(){},removeItem(){}}};
  window.window = window;
  const Math2 = Object.create(Math);
  if (opts.randomSeq) { const seq = opts.randomSeq; let i=0; Math2.random = () => seq[i++ % seq.length]; }
  const sandbox = {document, window, setInterval: setIntervalStub, clearInterval: clearIntervalStub,
    Image: class{constructor(){if(opts.onCreateImage)opts.onCreateImage(this);} set src(v){if(this.onload)queueMicrotask(()=>this.onload());}},
    Math: Math2, console, queueMicrotask, URL, URLSearchParams, TextEncoder, TextDecoder, navigator: {userAgent:'probe'},
    fetch: async ()=>({ok:true,status:200,json:async()=>({}),text:async()=>''})};
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  const inlineBodies = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  for (const m of inlineBodies) if (!m[1].includes('src=')) vm.runInContext(m[2], ctx, {timeout:1000, filename:'inline'});
  if (opts.scripts) for (const s of opts.scripts)
    vm.runInContext(fs.readFileSync(path.join(root,s),'utf8'), ctx, {timeout:1000, filename:s});
  nodes.allNodes = allNodes;
  return {nodes, get: id=>nodes.get(id), window, document, ctx, timers, sandbox};
}
module.exports = {open, html};
