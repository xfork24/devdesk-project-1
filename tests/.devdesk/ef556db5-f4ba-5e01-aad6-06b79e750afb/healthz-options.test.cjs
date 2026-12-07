'use strict';
// Independent assertions for Task ef556db5-f4ba-5e01-aad6-06b79e750afb:
// local OPTIONS /healthz capability declaration (AC-1..AC-4).
// Node built-ins only; isolated temp storage; loopback ephemeral port; raw
// HTTP so body framing stays observable. Closes everything in finally.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const http=require('node:http');
const {createScreenshotServer}=require('../../../server.cjs');

const GET_BODY='{"status":"ok","service":"welcometabs"}';

async function startApp(t) {
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'welcometabs-healthz-options-'));
  const app=await createScreenshotServer({
    storageDirectory:directory,
    platform:'darwin',
    captureRegion:async()=>({status:'cancelled'})
  });
  t.after(async()=>{
    app.server.closeAllConnections();
    await new Promise(r=>app.server.close(r));
    await fs.rm(directory,{recursive:true,force:true});
  });
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
  const port=app.server.address().port;
  return {port,base:`http://127.0.0.1:${port}`};
}

// Raw HTTP exchange so headers terminator and body bytes are observable even
// for 204/HEAD semantics where fetch hides payloads.
function rawRequest(base,route,{method='GET',headers={}}={}) {
  return new Promise((resolve,reject)=>{
    const request=http.request(base+route,{method,headers,timeout:2000},res=>{
      const chunks=[];
      res.on('data',c=>chunks.push(c));
      res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
    });
    request.on('timeout',()=>request.destroy(Error('timeout')));
    request.on('error',reject);
    request.end();
  });
}

test('OPTIONS /healthz returns 204 with Allow and no body (AC-1)',{timeout:15000},async t=>{
  const a=await startApp(t);
  const response=await rawRequest(a.base,'/healthz',{method:'OPTIONS'});
  assert.equal(response.status,204,'legal OPTIONS /healthz must be 204, not the baseline 404');
  const allow=(response.headers.allow||'').split(',').map(s=>s.trim()).filter(Boolean);
  for(const method of ['GET','HEAD','OPTIONS']) assert.ok(allow.includes(method),`Allow must include ${method}`);
  assert.equal(response.headers['transfer-encoding'],undefined,'204 must not be chunked');
  assert.equal(response.body.length,0,'response must carry zero bytes after the header terminator');
});

test('OPTIONS /healthz refusal paths keep the existing 403 contract (AC-1)',{timeout:15000},async t=>{
  const a=await startApp(t);
  // Untrusted Host
  const badHost=await rawRequest(a.base,'/healthz',{method:'OPTIONS',headers:{Host:'evil.invalid'}});
  assert.equal(badHost.status,403);
  assert.deepEqual(JSON.parse(badHost.body.toString('utf8')),{error:{code:'FORBIDDEN'}});
  // Legal Host but cross-site
  const crossSite=await rawRequest(a.base,'/healthz',{method:'OPTIONS',headers:{'Sec-Fetch-Site':'cross-site'}});
  assert.equal(crossSite.status,403);
  assert.deepEqual(JSON.parse(crossSite.body.toString('utf8')),{error:{code:'FORBIDDEN'}});
  assert.equal(crossSite.headers.allow,undefined,'rejected OPTIONS must not advertise Allow');
});

test('GET /healthz contract is unchanged (AC-2)',{timeout:15000},async t=>{
  const a=await startApp(t);
  const response=await rawRequest(a.base,'/healthz',{method:'GET'});
  assert.equal(response.status,200);
  assert.equal(response.body.toString('utf8'),GET_BODY);
  assert.equal(response.headers['content-type'],'application/json');
  assert.equal(response.headers['content-length'],String(Buffer.byteLength(GET_BODY,'utf8')));
  assert.equal(response.headers['x-welcometabs-health'],'ready');
  assert.equal(response.headers['x-welcometabs-health-version'],'1');
  assert.equal(response.headers['cache-control'],'no-store');
  assert.equal(response.headers['x-content-type-options'],'nosniff');
  assert.equal(response.headers['cross-origin-resource-policy'],'same-origin');
  assert.match(response.headers.date,/^\w{3}, \d{2} \w{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/);
  assert.equal(response.headers.connection,'keep-alive');
});

test('HEAD /healthz contract is unchanged (AC-3)',{timeout:15000},async t=>{
  const a=await startApp(t);
  const response=await rawRequest(a.base,'/healthz',{method:'HEAD'});
  assert.equal(response.status,200);
  assert.equal(response.headers['content-type'],'application/json');
  assert.equal(response.headers['content-length'],String(Buffer.byteLength(GET_BODY,'utf8')));
  assert.equal(response.headers['x-welcometabs-health'],'ready');
  assert.equal(response.headers['x-welcometabs-health-version'],'1');
  assert.equal(response.headers['transfer-encoding'],undefined,'HEAD must not be chunked');
  assert.equal(response.body.length,0,'HEAD must end with zero body bytes');
});

test('OPTIONS on other paths keeps baseline behavior (AC-4)',{timeout:15000},async t=>{
  const a=await startApp(t);
  for(const route of ['/','/api/screenshots','/api/chat','/healthz/']) {
    const response=await rawRequest(a.base,route,{method:'OPTIONS'});
    assert.equal(response.status,404,`OPTIONS ${route} must stay 404`);
    assert.deepEqual(JSON.parse(response.body.toString('utf8')),{error:{code:'NOT_FOUND'}});
    assert.equal(response.headers.allow,undefined,`OPTIONS ${route} must not gain an Allow header`);
  }
  const invalid=await rawRequest(a.base,'/api/screenshots/not-a-uuid',{method:'OPTIONS'});
  assert.equal(invalid.status,400,'baseline validates the uuid segment for any method; OPTIONS must keep this 400');
  assert.deepEqual(JSON.parse(invalid.body.toString('utf8')),{error:{code:'INVALID_INPUT'}});
  assert.equal(invalid.headers.allow,undefined,'OPTIONS on the invalid uuid path must not gain an Allow header');
  // Baseline GET on the invalid uuid keeps its 400 so the route itself is intact.
  const getInvalid=await rawRequest(a.base,'/api/screenshots/not-a-uuid',{method:'GET'});
  assert.equal(getInvalid.status,400);
  assert.deepEqual(JSON.parse(getInvalid.body.toString('utf8')),{error:{code:'INVALID_INPUT'}});
});
