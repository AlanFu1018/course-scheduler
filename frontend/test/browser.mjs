import { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright-core';
import { release, user_id } from '../../test/support/release.mjs';

let sharedBrowser;
after(async () => { await sharedBrowser?.close(); });

export const sizes = [{ width: 390, height: 844 }, { width: 1440, height: 900 }];
export const action = (page, name) => page.locator('[data-action="' + name + '"]:visible').first();
export async function nav(page, name) {
  const rail = page.locator('.sidebar-rail');
  if (await rail.isVisible()) await rail.hover();
  await page.locator('[data-nav="' + name + '"]:visible').first().click();
}
export async function browserCase(t, viewport, workers = false, hasTouch = false) {
  const r = await release(t);
  const browser = sharedBrowser ??= await chromium.launch({ headless: true,
    executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    args: ['--disable-background-networking', '--disable-component-update', '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'] });

  const context = await browser.newContext({ viewport, hasTouch, timezoneId: 'Asia/Taipei', locale: 'zh-TW',
    serviceWorkers: workers ? 'allow' : 'block' });
  t.after(() => context.close());
  const errors = [], external = [], requests = [];
  await context.route(url => ['https:', 'http:'].includes(url.protocol) && url.origin !== r.base, route => {
    external.push(route.request().url());
    return route.abort();
  });
  context.on('page', p => p.on('pageerror', error => errors.push(error.message)));
  context.on('request', req => {
    if (req.url().startsWith(r.base + '/api/')) requests.push(req);
  });
  await context.clock.setFixedTime(new Date(r.clock.instant));
  context.setDefaultTimeout(6500);
  const page = await context.newPage();
  await context.addInitScript(id => {
    if (!localStorage.getItem('ncu-local-syllabus-user')) localStorage.setItem('ncu-local-syllabus-user', id);
  }, user_id);
  async function open() {
    await page.goto(r.base + '/planner/');
    await page.waitForFunction(() => Syllabus.local);
  }
  async function shot(name) {
    const dir = fileURLToPath(new URL('../../.local/screenshots/', import.meta.url));
    const path = join(dir, name + '-' + viewport.width + 'x' + viewport.height + '.png');
    // Keep the accepted package 1 comparisons when running later UX regressions.
    if (/^ux-wp[12]\/after\//.test(name) && existsSync(path)) return;
    await mkdir(dirname(path), { recursive: true });
    await page.screenshot({ path, animations: 'disabled' });
    console.log(path);
  }
  t.after(() => { assert.deepEqual(errors, []); assert.deepEqual(external, []); });
  return { ...r, context, page, open, shot, requests };
}
export async function fillProfile(page) {
  await page.locator('#nickname').fill('小宇');
  for (const [id, value] of [['school','ncu'],['grade','大一']]) {
    await page.locator('#' + id).click();
    await page.locator('[data-select-value="' + value + '"]').click();
  }
}


export async function assertPending(button, label) {
  assert.equal(await button.isDisabled(), true);
  assert.equal(await button.innerText(), label);
  assert.equal(await button.evaluate(el => getComputedStyle(el).cursor), 'not-allowed');
  assert.equal(await button.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(238, 241, 245)');
  assert.equal(await button.evaluate(el => Boolean(el.closest('[aria-busy="true"]'))), true);
}
