'use strict';
const http = require('node:http');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {randomBytes} = require('node:crypto');
const {captureRegion} = require('./backend/capture.cjs');
const {createStore,UUID} = require('./backend/store.cjs');
let busy = false;
const fail = code => Object.assign(new Error(code),{code});
const statusCodes={INVALID_INPUT:400,FORBIDDEN:403,BUSY:409,UNSUPPORTED_PLATFORM:501,CAPTURE_TIMEOUT:504,CAPTURE_FAILED:500,STORAGE_FAILED:500,NETWORK:502,PAYLOAD_TOO_LARGE:413,NO_API_KEY:500,UPSTREAM_TIMEOUT:504,UPSTREAM_INVALID:500,UPSTREAM_FAILED:502,UPSTREAM_AUTH_FAILED:502,CHAT_CONTEXT_LIMIT:400};
const CHAT_MODEL='MiniMax-M3.1-Flash';
const CHAT_UPSTREAM='https://api.minimax.io/v1/chat/completions';
const CHAT_BODY_LIMIT=131072;
const CHAT_TIMEOUT_MS=8000;
/** Reads MINIMAX_API_KEY from a .env file: KEY=VALUE lines, surrounding whitespace and
 * matching quotes stripped, comment and blank lines ignored. A missing file or entry
 * yields ''. The file is only read when createScreenshotServer is called, so a running
 * instance keeps its key until restart.
 */
const readEnvApiKey=filePath=>{
  try {
    for(const line of fsSync.readFileSync(filePath,'utf8').split('\n')) {
      const entry=line.trim();
      if(!entry || entry.startsWith('#')) continue;
      const eq=entry.indexOf('=');
      if(eq<0 || entry.slice(0,eq).trim()!=='MINIMAX_API_KEY') continue;
      const value=entry.slice(eq+1).trim();
      return (value.startsWith('"')&&value.endsWith('"'))||(value.startsWith("'")&&value.endsWith("'"))?value.slice(1,-1):value;
    }
  } catch {/* no .env file means no configured key */}
  return '';
};

/** Local service factory. captureRegion and fs are injectable for deterministic failure tests.
 * Start with server.listen(port, '127.0.0.1'). The page exposes a csrf-token meta tag
 * and X-CSRF-Token response header; writes send this token and the session cookie.
 * Chat: POST /api/chat forwards a session-checked conversation to MiniMax using the key
 * from options.apiKey or the local .env (MINIMAX_API_KEY). Injectables: apiKey,
 * minimaxFetch, chatBodyLimit (default 131072 bytes), chatTimeoutMs (default 8000).
 */
async function createScreenshotServer(options={}) {
  const directory=options.storageDirectory || path.join(os.homedir(),'Library','Application Support','WelcomeTabs','screenshots');
  const store=await createStore({directory,fs:options.fs});
  const csrfToken=randomBytes(32).toString('hex'), session=randomBytes(32).toString('hex');
  const capture=options.captureRegion || captureRegion;
  const timeoutMs=options.captureTimeoutMs ?? 120000;
  const apiKey=options.apiKey || readEnvApiKey(path.join(__dirname,'.env'));
  const minimaxFetch=options.minimaxFetch || fetch;
  const chatBodyLimit=options.chatBodyLimit ?? CHAT_BODY_LIMIT;
  const chatTimeoutMs=options.chatTimeoutMs ?? CHAT_TIMEOUT_MS;
  const server=http.createServer(async(req,res)=> {
    const json=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    try {
      const port=server.address()?.port;
      if(![`127.0.0.1:${port}`,`localhost:${port}`].includes(req.headers.host)) throw fail('FORBIDDEN');
      if(req.headers['sec-fetch-site']==='cross-site') throw fail('FORBIDDEN');
      const origin=`http://${req.headers.host}`;
      const url=new URL(req.url,origin);
      const route=url.pathname;
      const writing=['POST','DELETE','PUT','PATCH'].includes(req.method);
      if(writing) {
        const cookies=(req.headers.cookie || '').split(';').map(c=>c.trim());
        if(req.headers.origin!==origin || req.headers['x-csrf-token']!==csrfToken || !cookies.includes(`welcometabs_session=${session}`)) throw fail('FORBIDDEN');
        if(!/^application\/json(?:\s*;.*)?$/i.test(req.headers['content-type'] || '')) throw fail('INVALID_INPUT');
      }
      if(req.method==='GET' && route==='/healthz') {
        res.writeHead(200,{'Content-Type':'application/json'});
        res.end('{"status":"ok"}');
        return;
      }
      if(req.method==='GET' && route==='/api/screenshots') {json(200,{items:await store.list()});return;}
      if(req.method==='POST' && route==='/api/screenshots') {
        let raw='', length=0;
        for await(const chunk of req) {length+=chunk.length;if(length>4096) throw fail('INVALID_INPUT');raw+=chunk.toString('utf8');}
        let body;try {body=JSON.parse(raw);} catch {throw fail('INVALID_INPUT');}
        if(!body || typeof body!=='object' || Object.keys(body).length!==1 || typeof body.requestId!=='string' || !UUID.test(body.requestId)) throw fail('INVALID_INPUT');
        if(busy) throw fail('BUSY');
        busy=true;
        let stage, outcome;
        try {
          const existing=await store.find(body.requestId);
          if(existing) {outcome={item:existing};} else {
            stage=await store.stage();
            const controller=new AbortController();
            let timer;
            try {
              timer=setTimeout(()=>controller.abort(),timeoutMs);
              let result;
              try {
                result=await capture({destination:stage.destination,signal:controller.signal,platform:options.platform ?? process.platform,timeoutMs});
              } catch(error) {
                if(controller.signal.aborted) throw fail('CAPTURE_TIMEOUT');
                throw fail(['UNSUPPORTED_PLATFORM','CAPTURE_TIMEOUT'].includes(error.code)?error.code:'CAPTURE_FAILED');
              }
              if(controller.signal.aborted) throw fail('CAPTURE_TIMEOUT');
              if(result?.status==='cancelled') outcome={cancelled:true};
              else if(result?.status!=='captured') throw fail('CAPTURE_FAILED');
            } finally {clearTimeout(timer);}
            if(!outcome) outcome={item:await store.commit(stage,body.requestId)};
          }
        } finally {
          try {if(stage) await store.discard(stage);} finally {busy=false;}
        }
        json(outcome.cancelled?200:201,outcome);return;
      }
      if(req.method==='POST' && route==='/api/chat') {
        // B1/B2: measure raw UTF-8 bytes of the complete body. Over-limit bodies keep
        // draining (never break the read loop) so the 413 JSON can be flushed before the
        // connection is torn down, and the body is decoded exactly once at the end.
        let length=0,oversize=false;const chunks=[];
        for await(const chunk of req) {length+=chunk.length;if(length>chatBodyLimit) oversize=true;else chunks.push(chunk);}
        if(oversize) {
          res.writeHead(statusCodes.PAYLOAD_TOO_LARGE,{'Content-Type':'application/json; charset=utf-8'});
          res.end(JSON.stringify({error:{code:'PAYLOAD_TOO_LARGE'}}),()=>req.destroy());
          return;
        }
        let body;try {body=JSON.parse(Buffer.concat(chunks).toString('utf8'));} catch {throw fail('INVALID_INPUT');}
        const messages=body?.messages;
        if(!Array.isArray(messages) || !messages.length || messages[0]?.role!=='user') throw fail('INVALID_INPUT');
        for(const message of messages) {
          const fields=Object.keys(message ?? {});
          if(typeof message!=='object' || Array.isArray(message) || fields.length!==2 || !fields.includes('role') || !fields.includes('content')) throw fail('INVALID_INPUT');
          if((message.role!=='user' && message.role!=='assistant') || typeof message.content!=='string' || !message.content) throw fail('INVALID_INPUT');
        }
        if(!apiKey) throw fail('NO_API_KEY');
        const controller=new AbortController();
        const timer=setTimeout(()=>controller.abort(),chatTimeoutMs);
        let upstream;
        try {
          upstream=await minimaxFetch(CHAT_UPSTREAM,{method:'POST',headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json'},body:JSON.stringify({model:CHAT_MODEL,messages}),signal:controller.signal});
        } catch(error) {
          clearTimeout(timer);
          throw fail(controller.signal.aborted?'UPSTREAM_TIMEOUT':'NETWORK');
        }
        clearTimeout(timer);
        if(!upstream.ok) throw fail(upstream.status===401||upstream.status===403?'UPSTREAM_AUTH_FAILED':'UPSTREAM_FAILED');
        let payload;try {payload=await upstream.json();} catch {throw fail('UPSTREAM_INVALID');}
        const reply=payload?.choices?.[0]?.message?.content;
        if(typeof reply!=='string' || !reply) throw fail('UPSTREAM_INVALID');
        json(200,{reply});return;
      }
      const match=route.match(/^\/api\/screenshots\/([^/]+)(\/image)?$/);
      if(match) {
        const id=match[1];if(!UUID.test(id)) throw fail('INVALID_INPUT');
        if(req.method==='GET' && match[2]) {
          const image=await store.image(id);if(!image) {json(404,{error:{code:'NOT_FOUND'}});return;}
          res.writeHead(200,{'Content-Type':'image/png'});res.end(image);return;
        }
        if(req.method==='DELETE' && !match[2]) {
          if(busy) throw fail('BUSY');busy=true;
          try {await store.remove(id);} finally {busy=false;}
          res.writeHead(204);res.end();return;
        }
      }
      // Explicit static allowlist prevents exposing backend source or storage paths.
      const staticFiles={'/':['index.html','text/html; charset=utf-8'],'/index.html':['index.html','text/html; charset=utf-8'],'/public/screenshots.js':['public/screenshots.js','text/javascript; charset=utf-8'],'/public/chat.js':['public/chat.js','text/javascript; charset=utf-8']};
      if(req.method==='GET' && staticFiles[route]) {
        const [file,type]=staticFiles[route];let data=await fs.readFile(path.join(__dirname,file));
        if(file==='index.html') {
          data=Buffer.from(data.toString('utf8').replace('</head>',`<meta name="csrf-token" content="${csrfToken}"></head>`));
          res.setHeader('Set-Cookie',`welcometabs_session=${session}; HttpOnly; SameSite=Strict; Path=/`);
          res.setHeader('X-CSRF-Token',csrfToken);
        }
        res.writeHead(200,{'Content-Type':type});res.end(data);return;
      }
      json(404,{error:{code:'NOT_FOUND'}});
    } catch(error) {
      if(res.headersSent) {res.destroy();return;}
      const code=statusCodes[error.code]?error.code:'STORAGE_FAILED';json(statusCodes[code],{error:{code}});
    }
  });
  server.requestTimeout=150000;server.headersTimeout=10000;
  return {server,csrfToken};
}
module.exports={createScreenshotServer};
if(require.main===module) {
  const port=Number(process.env.PORT || 3000);
  createScreenshotServer({storageDirectory:process.env.SCREENSHOT_DIRECTORY}).then(({server})=>{
    server.on('error',error=>{console.error(error.message);process.exitCode=1;});
    server.listen(port,'127.0.0.1',()=>console.log(`WelcomeTabs: http://127.0.0.1:${server.address().port}`));
  }).catch(error=>{console.error(error.message);process.exitCode=1;});
}
