import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, get } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { withLocalServer } from './local-server.ts';

test('HTTPS deployments accept only the configured host and its exact browser origin', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'planner-https-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await withLocalServer(dir, { PLANNER_HTTPS_HOST: 'planner.example.org' }, async base => {
    function status(host: string, origin?: string) {
      return new Promise<number | undefined>((resolve, reject) => {
        get(new URL('/api/source-info', base), { headers: { host, ...(origin && { origin }) } }, res => {
          res.resume();
          resolve(res.statusCode);
        }).on('error', reject);
      });
    }
    assert.equal(await status('planner.example.org', 'https://planner.example.org'), 200);
    assert.equal(await status('planner.example.org'), 200);
    assert.equal(await status('planner.example.org', 'http://planner.example.org'), 403);
    assert.equal(await status('planner.example.org', 'https://other.example.org'), 403);
    assert.equal(await status('other.example.org'), 403);
    assert.equal(await status('localhost', 'https://planner.example.org'), 403);
    assert.equal(await status('localhost', 'http://localhost'), 200);
  });
});

test('Node checks the browser origin before streaming to the syllabus service', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'syllabus-proxy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let calls = 0;
  const python = createServer((req, res) => {
    calls++;
    const host = req.headers.host;
    if (host !== (python.address() as AddressInfo).address + ':' + (python.address() as AddressInfo).port ||
        (req.headers.origin !== undefined && req.headers.origin !== 'http://' + host)) {
      res.writeHead(403).end();
    } else if (req.method === 'PUT') {
      res.writeHead(422, { 'Content-Type': req.headers['content-type'], 'Cache-Control': 'public',
        'X-Request-Path': req.url, 'X-Body-Length': req.headers['content-length'] });
      req.pipe(res);
    } else if (req.url === '/planner') {
      res.writeHead(302, { Location: '/planner/' }).end();
    } else {
      res.writeHead(200, { 'Content-Type': 'text/html' }).end(req.url);
    }
  });
  python.listen(0, '127.0.0.1');
  await once(python, 'listening');
  t.after(() => { if (python.listening) python.close(); });
  const target = 'http://127.0.0.1:' + (python.address() as AddressInfo).port;
  await withLocalServer(dir, { SYLLABUS_SERVICE_URL: target }, async base => {
    const path = '/api/v1/user-state?user_id=test%2Duser';
    const url = new URL(path, base);
    const body = JSON.stringify({ note: '課'.repeat(24_000) });
    const headers = { 'Content-Type': 'application/json', Origin: url.origin };
    const response = await fetch(url, { method: 'PUT', headers, body });
    assert.equal(response.status, 422);
    assert.equal(response.headers.get('content-type'), 'application/json');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('x-request-path'), path);
    assert.equal(response.headers.get('x-body-length'), String(Buffer.byteLength(body)));
    assert.equal(await response.text(), body);

    const rejected = await fetch(url, { method: 'PUT', headers: { ...headers, Origin: target }, body });
    assert.equal(rejected.status, 403);
    assert.equal(calls, 1);
    const redirect = await fetch(new URL('/planner', base), { redirect: 'manual' });
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get('location'), '/planner/');
    assert.match(await (await fetch(new URL('/planner/sw.js', base))).text(), /self\.addEventListener/);
    assert.equal(await (await fetch(new URL('/review', base))).text(), '/');
    const source = await fetch(new URL('/api/source-info', base));
    assert.equal(source.status, 200);
    assert.equal(calls, 2);

    await new Promise<void>(resolve => python.close(() => resolve()));
    assert.match(await (await fetch(new URL('/planner/', base))).text(), /planner-api\.js/);
    assert.equal((await fetch(new URL('/planner/analysis-engine.js', base))).status, 404);
    const down = await fetch(url);
    assert.equal(down.status, 502);
    assert.equal(down.headers.get('cache-control'), 'no-store');
    assert.match((await down.json()).error, /無法連線至課綱服務/);
  });
});
