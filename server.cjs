'use strict';
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const fsSync = require('node:fs');
const {randomBytes} = require('node:crypto');
const {captureRegion} = require('./backend/capture.cjs');
const {createStore,UUID} = require('./backend/store.cjs');
const {normalizeEndpoint,listModels,chatCompletion,isPrivateHost} = require('./backend/chat-provider.cjs');
let busy = false;
const fail = code => Object.assign(new Error(code),{code});
const statusCodes={INVALID_INPUT:400,FORBIDDEN:403,BUSY:409,UNSUPPORTED_PLATFORM:501,CAPTURE_TIMEOUT:504,CAPTURE_FAILED:500,STORAGE_FAILED:500,MISSING_API_KEY:400,CHAT_INVALID_INPUT:400,CHAT_TIMEOUT:504,CHAT_FAILED:502,CHAT_LIST_FAILED:502,CHAT_PROVIDER_RESPONSE:502,CHAT_INVALID_ENDPOINT:400,CHAT_ENDPOINT_FORBIDDEN:403};
const CHAT_MODEL='minimax-m3.1-flash';
const CHAT_DEFAULT_ENDPOINT='https://api.minimaxi.com/v1/chat/completions';
const CHAT_MAX_TOTAL_CHARS=20000,CHAT_MAX_BODY_BYTES=262144,CHAT_TIMEOUT_MS=60000;
const CHAT_MODELS_BODY_BYTES=4096,CHAT_MODEL_MAX_CHARS=200,CHAT_ENDPOINT_MAX_CHARS=2048;

/** Validates a /api/chat messages array of shape [{role:'user'|'assistant',content}...],
 * at least one message, non-empty string content, total chars capped. */
function validateChatMessages(messages) {
  if(!Array.isArray(messages) || messages.length<1) throw fail('CHAT_INVALID_INPUT');
  let total=0;
  for(const item of messages) {
    if(!item || typeof item!=='object' || Array.isArray(item)) throw fail('CHAT_INVALID_INPUT');
    if(Object.keys(item).length!==2 || !('role' in item) || !('content' in item)) throw fail('CHAT_INVALID_INPUT');
    if(item.role!=='user' && item.role!=='assistant') throw fail('CHAT_INVALID_INPUT');
    if(typeof item.content!=='string' || item.content.length===0) throw fail('CHAT_INVALID_INPUT');
    total+=item.content.length;
  }
  if(total>CHAT_MAX_TOTAL_CHARS) throw fail('CHAT_INVALID_INPUT');
  return messages;
}

/** Validates a /api/chat request body: {messages} keeps the default MiniMax
 * behavior; {messages, provider:{endpoint, model}} targets a user-selected
 * provider. Extra fields, wrong types or oversized values are rejected. */
function validateChatRequest(body) {
  if(!body || typeof body!=='object' || Array.isArray(body)) throw fail('CHAT_INVALID_INPUT');
  const keys=Object.keys(body);
  if(!keys.includes('messages')) throw fail('CHAT_INVALID_INPUT');
  const hasProvider=keys.includes('provider');
  if(keys.length!==(hasProvider?2:1)) throw fail('CHAT_INVALID_INPUT');
  const messages=validateChatMessages(body.messages);
  if(!hasProvider) return {messages,provider:null};
  const provider=body.provider;
  if(!provider || typeof provider!=='object' || Array.isArray(provider)) throw fail('CHAT_INVALID_INPUT');
  if(Object.keys(provider).length!==2 || !('endpoint' in provider) || !('model' in provider)) throw fail('CHAT_INVALID_INPUT');
  const {endpoint,model}=provider;
  if(typeof endpoint!=='string' || endpoint.length===0 || endpoint.length>CHAT_ENDPOINT_MAX_CHARS) throw fail('CHAT_INVALID_INPUT');
  if(typeof model!=='string' || model.length===0 || model.length>CHAT_MODEL_MAX_CHARS) throw fail('CHAT_INVALID_INPUT');
  return {messages,provider:{endpoint,model}};
}

/** Parses CHAT_ENDPOINT_API_KEYS as {"<base URL>":"<Bearer key>"}; keys are
 * bound to the exact normalized base URL. Malformed entries are ignored. */
function parseChatApiKeys(raw,normalize) {
  if(!raw) return {};
  let parsed;
  try {parsed=JSON.parse(raw);} catch {return {};}
  if(!parsed || typeof parsed!=='object' || Array.isArray(parsed)) return {};
  const keys={};
  for(const [endpoint,key] of Object.entries(parsed)) {
    if(typeof key!=='string' || key.length===0) continue;
    try {keys[normalize(endpoint)]=key;} catch {}
  }
  return keys;
}

/** Parses the operator's explicit allowlist of private or loopback endpoints.
 * Entries are exact normalized base URLs, separated by commas or newlines. */
function parseChatAllowedEndpoints(raw,normalize) {
  if(!raw) return new Set();
  const allowed=new Set();
  for(const entry of raw.split(/[\s,]+/)) {
    if(!entry) continue;
    try {allowed.add(normalize(entry));} catch {}
  }
  return allowed;
}

/** Private and loopback targets are only usable when the local service
 * operator explicitly allowlisted their exact normalized base URL. */
function authorizeSelectedEndpoint(endpoint,allowed) {
  const base=normalizeEndpoint(endpoint);
  if(isPrivateHost(new URL(base).hostname) && !(allowed && allowed.has(base))) throw fail('CHAT_ENDPOINT_FORBIDDEN');
  return base;
}

/** Zero-dependency .env loader. Reads KEY=VALUE lines (ignores blank lines and # comments,
 * strips optional surrounding quotes and whitespace) and injects only keys that are not
 * already set in process.env. Resolves to <project>/.env unless overridden by an explicit
 * argument or the DOTENV_PATH environment variable. Missing files are ignored. */
function loadDotEnv(filePath) {
  const target=filePath || process.env.DOTENV_PATH || path.join(__dirname,'.env');
  let text;
  try {text=fsSync.readFileSync(target,'utf8');} catch {return {};}
  const injected={};
  for(const line of text.split(/\r?\n/)) {
    const trimmed=line.trim();
    if(!trimmed || trimmed.startsWith('#')) continue;
    const eq=trimmed.indexOf('=');
    if(eq<=0) continue;
    const key=trimmed.slice(0,eq).trim();
    let value=trimmed.slice(eq+1).trim();
    if(value.length>=2 && ((value.startsWith('"')&&value.endsWith('"'))||(value.startsWith("'")&&value.endsWith("'")))) value=value.slice(1,-1);
    if(!key || process.env[key]!==undefined) continue;
    process.env[key]=value;
    injected[key]=value;
  }
  return injected;
}

/** Local service factory. captureRegion and fs are injectable for deterministic failure tests.
 * Start with server.listen(port, '127.0.0.1'). The page exposes a csrf-token meta tag
 * and X-CSRF-Token response header; writes send this token and the session cookie.
 */
async function createScreenshotServer(options={}) {
  const directory=options.storageDirectory || path.join(os.homedir(),'Library','Application Support','WelcomeTabs','screenshots');
  const store=await createStore({directory,fs:options.fs});
  const csrfToken=randomBytes(32).toString('hex'), session=randomBytes(32).toString('hex');
  const capture=options.captureRegion || captureRegion;
  const timeoutMs=options.captureTimeoutMs ?? 120000;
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
      if((req.method==='GET' || req.method==='HEAD') && route==='/healthz') {
        // Shared health response. Content-Length is declared explicitly as the
        // UTF-8 byte length of the same JSON literal used as the GET body. GET
        // sends the body; Node suppresses the payload for HEAD, so HEAD ends
        // with headers only: the declared Content-Length and no chunked
        // Transfer-Encoding.
        const body='{"status":"ok","service":"welcometabs"}';
        res.writeHead(200,{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body,'utf8'),'X-WelcomeTabs-Health':'ready','X-WelcomeTabs-Health-Version':'1'});
        if(req.method==='GET') res.end(body); else res.end();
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
      if(req.method==='POST' && route==='/api/chat/models') {
        let raw='', length=0;
        for await(const chunk of req) {length+=chunk.length;if(length>CHAT_MODELS_BODY_BYTES) throw fail('CHAT_INVALID_INPUT');raw+=chunk.toString('utf8');}
        let body;try {body=JSON.parse(raw);} catch {throw fail('CHAT_INVALID_INPUT');}
        if(!body || typeof body!=='object' || Array.isArray(body) || Object.keys(body).length!==1 || typeof body.endpoint!=='string') throw fail('CHAT_INVALID_INPUT');
        const normalize=normalizeEndpoint;
        const allowed=parseChatAllowedEndpoints(options.chatAllowedEndpoints ?? process.env.CHAT_ENDPOINT_ALLOW,normalize);
        const apiKeys=options.chatApiKeys ?? parseChatApiKeys(process.env.CHAT_ENDPOINT_API_KEYS,normalize);
        const base=authorizeSelectedEndpoint(body.endpoint,allowed);
        const result=await listModels(base,{fetch,apiKeys,timeoutMs:options.chatTimeoutMs});
        json(200,result);return;
      }
      if(req.method==='POST' && route==='/api/chat') {
        let raw='', length=0;
        for await(const chunk of req) {length+=chunk.length;if(length>CHAT_MAX_BODY_BYTES) throw fail('CHAT_INVALID_INPUT');raw+=chunk.toString('utf8');}
        let body;try {body=JSON.parse(raw);} catch {throw fail('CHAT_INVALID_INPUT');}
        const {messages,provider}=validateChatRequest(body);
        if(provider) {
          // User-selected provider: credentials come only from the exact
          // normalized base URL binding, never from the default MiniMax key.
          const normalize=normalizeEndpoint;
          const allowed=parseChatAllowedEndpoints(options.chatAllowedEndpoints ?? process.env.CHAT_ENDPOINT_ALLOW,normalize);
          const apiKeys=options.chatApiKeys ?? parseChatApiKeys(process.env.CHAT_ENDPOINT_API_KEYS,normalize);
          const base=authorizeSelectedEndpoint(provider.endpoint,allowed);
          const result=await chatCompletion({endpoint:base,model:provider.model,messages},{fetch,apiKeys,timeoutMs:options.chatTimeoutMs});
          json(200,{reply:result.reply});return;
        }
        const apiKey=options.chatApiKey ?? process.env.MINIMAX_API_KEY;
        if(!apiKey) throw fail('MISSING_API_KEY');
        const chatFetch=options.chatFetch || fetch;
        const endpoint=options.chatEndpoint || options.modelEndpoint || CHAT_DEFAULT_ENDPOINT;
        const controller=new AbortController();
        const timer=setTimeout(()=>controller.abort(),options.chatTimeoutMs ?? CHAT_TIMEOUT_MS);
        try {
          const response=await chatFetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','Authorization':`Bearer ${apiKey}`},body:JSON.stringify({model:CHAT_MODEL,stream:false,messages}),signal:controller.signal});
          if(controller.signal.aborted) throw fail('CHAT_TIMEOUT');
          if(!response || !response.ok) throw fail('CHAT_FAILED');
          let payload;try {payload=await response.json();} catch {throw fail('CHAT_FAILED');}
          const reply=payload?.choices?.[0]?.message?.content;
          if(typeof reply!=='string' || reply.length===0) throw fail('CHAT_FAILED');
          json(200,{reply});return;
        } catch(error) {
          if(controller.signal.aborted) throw fail('CHAT_TIMEOUT');
          throw error;
        } finally {clearTimeout(timer);}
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
module.exports={createScreenshotServer,loadDotEnv};
if(require.main===module) {
  loadDotEnv();
  const port=Number(process.env.PORT || 3000);
  createScreenshotServer({storageDirectory:process.env.SCREENSHOT_DIRECTORY}).then(({server})=>{
    server.on('error',error=>{console.error(error.message);process.exitCode=1;});
    server.listen(port,'127.0.0.1',()=>console.log(`WelcomeTabs: http://127.0.0.1:${server.address().port}`));
  }).catch(error=>{console.error(error.message);process.exitCode=1;});
}
