import assert from 'node:assert/strict';
import { test } from 'node:test';
import { action, assertPending, browserCase, fillProfile, sizes } from './browser.mjs';
import { scope, user_id } from '../../test/support/release.mjs';

for (const size of sizes) {
  test('service retry, dialog focus and account timetable at ' + size.width, async t => {
    const r = await browserCase(t, size);
    const { page, context } = r;
    const outage = '**/api/plans/latest?*';
    await page.route(outage, route => route.fulfill({ status: 503, body: 'offline' }));
    await page.goto(r.base + '/planner/');
    const retry = action(page, 'retry-startup');
    await retry.waitFor();
    assert.equal(await page.locator('#profile-form, .demo-generator, .schedule-cell, .agenda-row').count(), 0);
    assert.doesNotMatch(await page.locator('body').innerText(), /示範|mock/i);
    await r.shot('ux-wp1/after/service-down');
    await page.unroute(outage);
    await retry.click();
    await page.locator('#profile-form').waitFor();
    const settings = action(page, 'open-settings');
    await settings.click();
    const dialog = page.getByRole('dialog', { name: '設定', exact: true });
    assert.ok(await dialog.locator('h2').evaluate(el => document.activeElement === el));
    for (const key of ['Shift+Tab', ...Array(8).fill('Tab')]) {
      await page.keyboard.press(key);
      assert.ok(await dialog.evaluate(el => el.contains(document.activeElement)));
    }
    await page.keyboard.press('Escape');
    assert.ok(await settings.evaluate(el => el === document.activeElement));
    await fillProfile(page);
    await page.locator('#semester-start').fill(scope.from);
    await action(page, 'profile-next').click();
    await page.locator('.timetable-page').waitFor();
    if (size.width > 900) {
      const rail = page.locator('.sidebar-rail');
      const width = () => page.locator('.sidebar-drawer').evaluate(el => el.getBoundingClientRect().width);
      assert.equal(await width(), 248);
      await rail.click();
      assert.equal(await rail.getAttribute('aria-expanded'), 'false');
      assert.equal(await width(), 72);
      await rail.click();
      assert.equal(await width(), 248);
      assert.ok(await page.locator('[data-stage="3"]').isDisabled());
      await page.locator('[data-stage="1"]').click();
      await page.locator('#profile-form').waitFor();
      await r.shot('ux-wp1/after/sidebar-back');
      await page.reload();
      await page.locator('[data-stage="2"]').click();
      await page.locator('.timetable-page').waitFor();
    } else {
      await action(page, 'back-profile').click();
      await page.locator('#profile-form').waitFor();
      await r.shot('ux-wp1/after/sidebar-back');
      await action(page, 'profile-next').click();
      await action(page, 'open-custom-activity').click();
    }
    const form = page.locator('#custom-activity-form:visible');
    await form.locator('input[name=title]').fill('打工');
    if (size.width === 390) {
      await form.getByRole('radio', { name: '二', exact: true }).check();
      assert.match(await form.locator('[name=startCell]').inputValue(), /^tue-/);
      await form.getByRole('radio', { name: '一', exact: true }).check();
      assert.equal(await form.locator('input[name=title]').inputValue(), '打工');
    }
    await form.locator('#custom-activity-endMinutes').click();
    await form.locator('[data-select-value="630"]').click();
    const accountWrite = '**/api/v1/user-state';
    const gateSave = Promise.withResolvers();
    await page.route(accountWrite, async route => {
      await gateSave.promise;
      await route.fulfill({ status: 503, body: 'offline' });
    }, { times: 1 });
    await form.locator('input[name=title]').press('Enter');
    try {
      await assertPending(form.locator('button[type=submit]'), '儲存中…');
      await r.shot('ux-wp1/after/activity-saving');
    } finally { gateSave.resolve(); }
    await form.getByRole('alert').filter({ hasText: '請稍後再試' }).waitFor();
    assert.equal(await form.locator('input[name=title]').inputValue(), '打工');
    assert.equal(await page.locator('.schedule-cell.custom').count(), 0);
    await form.locator('input[name=title]').press('Enter');
    const cell = page.locator('.schedule-cell.custom').filter({ hasText: '打工' }).first();
    await cell.waitFor();
    await page.reload();
    await cell.waitFor();
    await r.shot('ux-wp1/after/activity-restored');
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify(localStorage)), /打工|fixed_activities|setup_progress/);
    const other = await context.browser().newContext({ viewport: size, serviceWorkers: 'block' });
    try {
      await other.route(url => url.origin !== r.base, route => route.abort());
      await other.addInitScript(id => localStorage.setItem('ncu-local-syllabus-user', id), user_id);
      const tab = await other.newPage();
      await tab.goto(r.base + '/planner/');
      await tab.locator('.schedule-cell.custom').filter({ hasText: '打工' }).first().waitFor();
      await action(tab, 'timetable-next').click();
      await action(tab, 'save-study-settings').click();
      const occupied = tab.getByRole('button',{name:'週一 10:00–10:30 打工'});
      await occupied.waitFor();
      assert.ok(await occupied.isDisabled());
      assert.equal(await tab.getByRole('button',{name:'週一 10:30–11:00 可讀書'}).getAttribute('aria-pressed'), 'true');
      await action(tab, 'study-back').click();
      await tab.locator('#shared-study-settings-title').waitFor();
      await action(tab, 'study-back').click();
      await tab.locator('[data-cell="mon-3"]').click();
      await action(tab, 'remove-custom-activity').click();
      await tab.locator('.schedule-cell.custom').first().waitFor({ state: 'detached' });
      const saved = (await r.get('v1/user-state')).state.user;
      assert.deepEqual(saved.fixed_activities, []);
      assert.deepEqual(saved.availability[0].weekly_slots, saved.original_weekly_slots);
    } finally { await other.close(); }

    const counts = () => r.requests.filter(req => new URL(req.url()).pathname === '/api/v1/analyses').length;
    const analyses = '**/api/v1/analyses?*';
    await page.route(analyses, route => route.fulfill({ status: 502, body: 'offline' }));
    const catalog = '**/api/v1/courses/by-slot?*';
    await page.route(catalog, route => route.fulfill({ status: 503, body: 'offline' }), { times: 1 });
    await page.locator('[data-cell="wed-3"]').click();
    await page.getByText('無法載入課程，請重新載入課程。').waitFor();
    assert.equal(await page.locator('[data-course-id]').count(), 0);
    await r.shot('ux-wp1/after/catalog-error');
    await action(page, 'retry-slot-courses').click();
    await page.locator('[data-course-id="ncu-1151-52015"]').click();
    await page.getByText('暫時無法取得課綱，請再試一次。').waitFor();
    await r.shot('ux-wp1/after/review-error');
    assert.equal(counts(), 1);
    await page.unroute(analyses);
    const gate = Promise.withResolvers();
    await page.route(analyses, async route => { await gate.promise; await route.continue(); });
    const reviewRetry = action(page, 'retry-syllabus-review');
    const request = page.waitForRequest(req => new URL(req.url()).pathname === '/api/v1/analyses');
    await reviewRetry.focus();
    await page.keyboard.press('Enter');
    try {
      assert.equal((await request).method(), 'GET');
      await assertPending(reviewRetry, '正在取得課綱…');
      assert.ok(await action(page, 'back-syllabus-picker').isEnabled());
      assert.equal(await page.getByText('暫時無法取得課綱，請再試一次。').count(), 0);
      await reviewRetry.dispatchEvent('click', { detail: 2 });
      await page.locator('#syllabus-review-form').evaluate(form => form.requestSubmit());
      await page.keyboard.press('Enter');
      assert.equal(counts(), 2);
      await r.shot('ux-wp1/after/review-pending');
    } finally { gate.resolve(); }
    await action(page, 'save-syllabus-review').waitFor();
    assert.equal(counts(), 2);
    await action(page, 'back-syllabus-picker').click();
    await action(page, 'close-modal').click();
    assert.ok(await page.locator('[data-cell="wed-3"]').evaluate(el => el === document.activeElement));
  });

  test('shortfall period can scroll, cancel and retry only the decision at ' + size.width, async t => {
    const r = await browserCase(t, size);
    const { page } = r;
    await r.onboard();
    await r.edit(({ user }) => {
      user.availability[0].weekly_slots[0].end_time = '19:30';
      user.setup_progress = { stage: 4, highest_stage: 4, plan_id: null };
    });
    await r.open();
    await action(page, 'finish-setup').click();
    const open = action(page, 'exception-rule');
    await open.click();
    const dialog = page.getByRole('dialog', { name: '設定非常時期時段' });
    const save = action(page, 'save-exception');
    const cancel = dialog.getByRole('button', { name: '取消' });
    await dialog.waitFor();
    await r.shot('ux-wp1/after/exception');
    for (const button of [save, cancel]) {
      await button.scrollIntoViewIfNeeded();
      const rect = await button.boundingBox();
      assert.ok(rect.y >= 0 && rect.y + rect.height <= size.height);
      await button.click({ trial: true });
    }
    await r.shot('ux-wp1/after/exception-actions');
    await cancel.click();
    assert.ok(await open.evaluate(el => document.activeElement === el));
    await open.click();
    assert.ok(await dialog.locator('[data-slot-day="1"]').evaluate(el => el.open));
    await dialog.locator('[data-slot-day="1"]').getByLabel('結束').selectOption('21:00');
    await page.route('**/decision', route => route.fulfill({ status: 503, body: 'offline' }), { times: 1 });
    await save.click();
    const retry = page.getByRole('button', { name: '再試重排' });
    await retry.waitFor();
    await page.getByRole('alert').filter({ hasText: '時段已儲存' }).waitFor();
    await r.shot('ux-wp1/after/exception-saved');
    const writes = () => r.requests.filter(req => req.method() === 'PUT' && req.url().endsWith('/api/v1/user-state')).length;
    assert.equal(writes(), 1);
    await retry.click();
    await page.locator('.today-dashboard h1').waitFor();
    assert.equal(writes(), 1);
    assert.equal((await r.get('v1/user-state')).state.user.availability.length, 2);
  });
}
