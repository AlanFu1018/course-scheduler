import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browserCase } from './browser.mjs';

test('viewport changes switch the layout in place even with a saved manual preference', async t => {
  const { page, open } = await browserCase(t, { width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('ncu-study-planner-view-mode', 'desktop'));
  await open();
  const name = page.locator('#nickname');
  await name.fill('尚未儲存的暱稱');
  const sidebar = page.locator('.sidebar-drawer');
  for (const [width, mode] of [[390, 'mobile'], [900, 'desktop'], [899, 'mobile']]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForFunction(expected => document.documentElement.dataset.viewMode === expected, mode);
    assert.equal(await sidebar.isVisible(), mode === 'desktop');
    assert.equal(await page.getByRole('button', { name: /^(網頁版|手機版)$/ }).count(), 0);
    assert.equal(await name.inputValue(), '尚未儲存的暱稱');
    assert.ok(await name.evaluate(el => el === document.activeElement));
  }
});
