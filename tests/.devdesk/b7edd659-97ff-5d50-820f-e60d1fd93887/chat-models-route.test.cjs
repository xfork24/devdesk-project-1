'use strict';
// Server-route integration check for Task b7edd659-97ff-5d50-820f-e60d1fd93887.
// AC-2: the local service must expose POST /api/chat/models for {endpoint} bodies.
// Uses the real local server factory on a loopback port with a temporary storage
// directory. Node built-ins only; no external network.

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createScreenshotServer} = require(path.join(__dirname, '../../../server.cjs'));

async function startServer() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'welcometabs-chat-models-'));
  const {server, csrfToken} = await createScreenshotServer({storageDirectory: directory});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const {port} = server.address();
  return {server, port, csrfToken, directory};
}

test('AC-2 local service routes POST /api/chat/models', async () => {
  const {server, port, csrfToken, directory} = await startServer();
  try {
    // Obtain the real session cookie from the served page, as the existing
    // backend tests do.
    const page = await fetch(`http://127.0.0.1:${port}/`);
    const cookie = page.headers.getSetCookie()[0].split(';')[0];
    const response = await fetch(`http://127.0.0.1:${port}/api/chat/models`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: `http://127.0.0.1:${port}`,
        'X-CSRF-Token': csrfToken,
        Cookie: cookie,
      },
      body: JSON.stringify({endpoint: 'https://provider.example/v1'}),
    });
    assert.notEqual(response.status, 404, 'POST /api/chat/models must be routed (not NOT_FOUND)');
    const payload = await response.json();
    assert.ok(payload && typeof payload === 'object', 'response is a JSON object');
    if (response.status === 200) {
      assert.equal(payload.endpoint, 'https://provider.example/v1');
      assert.ok(Array.isArray(payload.models), 'successful response carries models array');
    } else {
      assert.ok(payload.error && payload.error.code, 'error responses carry {error:{code}}');
    }
  } finally {
    server.close();
    server.closeAllConnections();
    await fs.rm(directory, {recursive: true, force: true});
  }
});
