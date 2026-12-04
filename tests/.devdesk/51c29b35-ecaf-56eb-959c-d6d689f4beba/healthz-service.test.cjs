'use strict';
// Independent acceptance test for Task 51c29b35-ecaf-56eb-959c-d6d689f4beba
// (healthz-service-field): GET /healthz must report the service name.
// Frozen runner: node_test. Built-in modules only; no npm dependencies.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createScreenshotServer}=require('../../../server.cjs');

test('healthz reports service name', {timeout:10000},async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'welcometabs-healthz-'));
  const app=await createScreenshotServer({
    storageDirectory:directory,
    captureRegion:async()=>{throw new Error('/healthz test must not capture');},
  });
  t.after(async()=>{
    app.server.closeAllConnections();
    await new Promise(resolve=>app.server.close(resolve));
    await fs.rm(directory,{recursive:true,force:true});
  });
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${app.server.address().port}`;
  const response=await fetch(`${base}/healthz`,{signal:AbortSignal.timeout(2000)});
  assert.equal(response.status,200);
  assert.equal(response.headers.get('content-type'),'application/json');
  assert.deepEqual(await response.json(),{status:'ok',service:'welcometabs'});
});
