import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHandler } from './server.mjs';

async function withServer(fetchImpl, run) {
  const server = http.createServer(createHandler({ fetchImpl }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  try { await run(`http://127.0.0.1:${address.port}`); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}

test('manifest is valid BitChord JSON', async () => {
  await withServer(fetch, async (base) => {
    const response = await fetch(`${base}/manifest.json`);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.id, 'org.openai.bitchord.internetarchive');
    assert.deepEqual(body.resources, ['search', 'stream']);
  });
});

test('search returns only openly licensed audio with a playable file', async () => {
  const fetchImpl = async (input) => {
    const url = String(input);
    if (url.includes('/advancedsearch.php')) return new Response(JSON.stringify({ response: { docs: [{ identifier: 'test_item', title: 'Test Track', creator: 'Test Artist', licenseurl: 'https://creativecommons.org/licenses/by/4.0/' }] } }), { status: 200 });
    if (url.includes('/metadata/test_item')) return new Response(JSON.stringify({ metadata: { title: 'Test Track', creator: 'Test Artist', licenseurl: 'https://creativecommons.org/licenses/by/4.0/' }, files: [{ name: 'track.mp3', format: 'MP3', length: '123' }] }), { status: 200 });
    throw new Error(`Unexpected URL: ${url}`);
  };
  await withServer(fetchImpl, async (base) => {
    const response = await fetch(`${base}/search?q=test`);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.tracks.length, 1);
    assert.equal(body.tracks[0].title, 'Test Track');
    assert.equal(body.tracks[0].duration, 123);
  });
});

test('stream resolves an allowlisted file to an absolute HTTPS URL', async () => {
  const fetchImpl = async (input) => {
    const url = String(input);
    if (url.includes('/metadata/test_item')) return new Response(JSON.stringify({ metadata: { licenseurl: 'https://creativecommons.org/licenses/by/4.0/' }, files: [{ name: 'track.mp3', format: 'MP3' }] }), { status: 200 });
    throw new Error(`Unexpected URL: ${url}`);
  };
  await withServer(fetchImpl, async (base) => {
    const id = Buffer.from(JSON.stringify({ identifier: 'test_item', filename: 'track.mp3', licenseurl: 'https://creativecommons.org/licenses/by/4.0/', format: 'mp3' })).toString('base64url');
    const response = await fetch(`${base}/stream/${id}`);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.match(body.url, /^https:\/\/archive\.org\/download\//);
    assert.equal(body.manifest, 'none');
    assert.equal(body.encrypted, false);
  });
});

test('rejects invalid stream identifiers', async () => {
  await withServer(fetch, async (base) => {
    const response = await fetch(`${base}/stream/not-a-valid-id`);
    assert.equal(response.status, 404);
  });
});
