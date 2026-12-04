import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browserCase, sizes } from './browser.mjs';
import { scope, user_id } from '../../test/support/release.mjs';

test('the installed service worker keeps foreign caches and bypasses both API namespaces', async t => {
  const r = await browserCase(t, sizes[0], true);
  const { page, context } = r;
  await r.onboard();
  // Start outside either worker's scope of registration.
  await page.goto(r.base + '/planner/manifest.webmanifest');
  const old = 'ncu-study-planner-prototype-old';
  await page.evaluate(async old => {
    for (const key of [old, 'scheduler-viewer-test', 'unrelated']) {
      await (await caches.open(key)).put('/sentinel', new Response(key));
    }
  }, old);
  await r.open();
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  const devtools = await context.newCDPSession(page);
  await devtools.send('Page.getAppManifest');
  const { installabilityErrors } = await devtools.send('Page.getInstallabilityErrors');
  assert.deepEqual(installabilityErrors, []);
  const appIcons = await page.evaluate(async () => {
    const manifestURL = document.querySelector('link[rel=manifest]').href;
    const manifest = await (await fetch(manifestURL)).json();
    return Promise.all(manifest.icons.map(async icon => {
      const url = new URL(icon.src, manifestURL).href;
      const blob = await (await fetch(url)).blob();
      const bitmap = await createImageBitmap(blob);
      return { url, purpose: icon.purpose, type: blob.type, declared: icon.sizes, decoded: bitmap.width + 'x' + bitmap.height };
    }));
  });
  assert.deepEqual(appIcons.map(({purpose, type, declared, decoded}) => [purpose, type, declared, decoded]), [
    ['any', 'image/png', '192x192', '192x192'], ['any', 'image/png', '512x512', '512x512'],
    ['maskable', 'image/png', '192x192', '192x192'], ['maskable', 'image/png', '512x512', '512x512'],
  ]);
  const before = await page.evaluate(async id => {
    const get = path => fetch('/api/' + path + '?user_id=' + id).then(r => r.json());
    return [(await get('v1/user-state')).state.user.availability[0].break_minutes, await get('plans/latest')];
  }, user_id);
  assert.deepEqual(before, [0, null]);
  await r.edit(({user}) => { user.availability[0].break_minutes = 5; });
  const plan = await r.post('plans', { scope });
  const cached = await page.evaluate(async id => {
    const state = await (await fetch('/api/v1/user-state?user_id=' + id)).json();
    const latest = await (await fetch('/api/plans/latest?user_id=' + id)).json();
    await fetch('/planner/styles.css?v=unlisted');
    await fetch('/planner/styles.css', { method: 'POST' });
    const keys = await caches.keys();
    const own = keys.filter(k => k.startsWith('ncu-study-planner-prototype-'));
    const assets = await (await caches.open(own[0])).keys();
    const foreign = await Promise.all(['scheduler-viewer-test','unrelated'].map(async k =>
      (await (await caches.open(k)).match('/sentinel')).text()));
    return { own, urls: assets.map(req => req.url), foreign, minutes: state.state.user.availability[0].break_minutes,
      planId: latest.schedule.plan_id };
  }, user_id);
  assert.deepEqual(cached.foreign, ['scheduler-viewer-test','unrelated']);
  assert.equal(cached.own.length, 1);
  assert.notEqual(cached.own[0], old);
  assert.equal(cached.minutes, 5);
  assert.equal(cached.planId, plan.schedule.plan_id);
  const iconURLs = appIcons.map(icon => icon.url);
  assert.ok(cached.urls.every(url => new URL(url).pathname.startsWith('/planner/') && !url.includes('unlisted')));
  const assets = await page.locator('script[src],link[href]').evaluateAll(nodes => nodes.map(n => n.src || n.href));
  for (const url of [...assets, ...iconURLs]) assert.ok(cached.urls.includes(url), url);
  await context.setOffline(true);
  const offline = await page.evaluate(async ({ urls, id }) => {
    const available = url => fetch(url).then(r => r.ok, () => false);
    return Promise.all([...urls, '/planner/styles.css?v=unlisted','/api/plans/latest?user_id=' + id,
      '/api/v1/user-state?user_id=' + id].map(available));
  }, { urls: cached.urls, id: user_id });
  assert.deepEqual(offline, [...cached.urls.map(() => true),false,false,false]);
});

