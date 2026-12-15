import assert from 'node:assert/strict';
import test from 'node:test';
import { uploadTus } from '../src/video/tus.ts';

const chunk = 6 * 1024 * 1024;
const target = { url: 'https://storage.example/uploads', destinationId: 'test' };

test('resumes a clip at the actual server offset after a lost PATCH response', async () => {
  let savedUrl: string | undefined;
  let received = 0;
  let creations = 0;
  let connectionLost = true;
  const size = chunk + 900;
  const offsets: number[] = [];
  const source = {
    size,
    read(offset: number, length: number) {
      offsets.push(offset);
      return new Uint8Array(length);
    },
  };
  const server = async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    assert.equal(headers.get('Tus-Resumable'), '1.0.0');
    switch (init.method) {
      case 'POST':
        creations++;
        assert.equal(url, target.url);
        assert.ok(init.body instanceof Uint8Array);
        assert.equal(init.body.byteLength, 0);
        assert.equal(headers.get('Upload-Length'), String(size));
        assert.equal(headers.get('Upload-Metadata'), 'filename Y2xpcC3DqS5tcDQ=');
        return new Response(null, { status: 201, headers: { Location: '/uploads/clip' } });
      case 'HEAD':
        assert.equal(url, 'https://storage.example/uploads/clip');
        return new Response(null, {
          status: 200,
          headers: { 'Upload-Offset': String(received), 'Upload-Length': String(size) },
        });
      case 'PATCH':
        assert.equal(url, 'https://storage.example/uploads/clip');
        assert.equal(headers.get('Upload-Offset'), String(received));
        assert.equal(headers.get('Content-Type'), 'application/offset+octet-stream');
        assert.equal(savedUrl, url);
        assert.ok(init.body instanceof Uint8Array);
        received += init.body.byteLength;
        if (connectionLost) {
          connectionLost = false;
          throw new Error('Connexion coupée');
        }
        return new Response(null, { status: 204, headers: { 'Upload-Offset': String(received) } });
      default: throw new Error('Requête de test inattendue');
    }
  };
  const upload = () => uploadTus(server, { ...target, metadata: { filename: 'clip-é.mp4' } }, source,
    savedUrl, async url => { savedUrl = url; });
  await assert.rejects(upload(), /Connexion coupée/);
  await upload();
  assert.equal(received, size);
  assert.equal(creations, 1);
  assert.deepEqual(offsets, [0, chunk]);
});

test('creates a new upload when the previous upload has expired', async () => {
  const methods: (string | undefined)[] = [];
  let savedUrl: string | undefined;
  await uploadTus(async (_url, init) => {
    methods.push(init.method);
    if (init.method === 'HEAD') return new Response(null, { status: 410 });
    if (init.method === 'POST') return new Response(null, { status: 201, headers: { Location: '/new' } });
    return new Response(null, { status: 204, headers: { 'Upload-Offset': '5' } });
  }, target, { size: 5, read: (_, length) => new Uint8Array(length) },
  'https://storage.example/expired', async url => { savedUrl = url; });
  assert.deepEqual(methods, ['HEAD', 'POST', 'PATCH']);
  assert.equal(savedUrl, 'https://storage.example/new');
});

test('keeps credentials and video on the configured origin', async () => {
  const methods: (string | undefined)[] = [];
  await assert.rejects(uploadTus(async (_url, init) => {
    methods.push(init.method);
    return new Response(null, { status: 201, headers: { Location: 'https://other.example/clip' } });
  }, target, { size: 5, read: () => assert.fail('Unexpected file read') }, undefined,
  async () => assert.fail('Unexpected upload state')), /URL d’envoi non autorisée/);
  assert.deepEqual(methods, ['POST']);
});
