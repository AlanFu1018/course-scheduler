import assert from 'node:assert/strict';
import { test } from 'node:test';
import { action, assertPending, browserCase, sizes } from './browser.mjs';
import { slot } from '../../test/support/release.mjs';

for (const size of sizes) test('study setup, account progress and weekly grid at ' + size.width, async t => {
  const touch = size.width === 390;
  const r = await browserCase(t, size, false, touch);
  const { page } = r;
  const next = action(page, 'save-study-settings'), back = action(page, 'study-back');
  const current = page.locator('.study-substep [aria-current=step]');
  const user = async () => (await r.get('v1/user-state')).state.user;
  const cell = (day, time) => page.getByRole('button', { name: '週' + day + ' ' + time + ' 可讀書', exact: true });
  async function screen(n) {
    await current.filter({ hasText: '3-' + n }).waitFor();
    assert.equal(await page.locator('#study-settings-form .btn.primary').count(), 1);
    assert.equal(await page.getByText('第 3／4 步', {exact:false}).first().isVisible(), true);
  }
  await r.onboard();
  await r.edit(({ user }) => {
    user.setup_progress = { stage: 3, highest_stage: 3, plan_id: null };
    user.original_weekly_slots = [...user.availability[0].weekly_slots, slot(2,'22:00','23:00')];
    user.fixed_activities = [{ title: '打工', weekday: 1, start_minutes: 1080, end_minutes: 1170 }];
  });
  const original = await user();
  await r.open();
  await screen(1);
  await r.shot('step3/after/shared');
  await page.getByLabel('休息長度（分鐘）').fill('5');
  const gate = Promise.withResolvers();
  await page.route('**/api/v1/user-state', async route => {
    await gate.promise;
    await route.continue();
  }, { times: 1 });
  await next.click();
  try {
    await assertPending(next, '儲存中…');
    assert.ok(await back.isDisabled());
    await page.locator('#study-settings-form').evaluate(form => form.requestSubmit());
  } finally { gate.resolve(); }
  await screen(2);
  await page.reload();
  await screen(2);
  const busy = page.getByRole('button', {name:'週一 19:00–19:30 打工'});
  const selected = cell('一', '19:30–20:00');
  const grid = page.locator('.availability-grid');
  assert.equal(await grid.locator('button').count(), 7 * 48);
  assert.ok(await busy.isDisabled());
  assert.equal(await busy.getAttribute('aria-pressed'), 'false');
  for (const [day, name] of [['三','A'], ['二','C']]) {
    const lesson = grid.getByRole('button', {name: new RegExp('週' + day + ' 10:30–11:00 網路概論 ' + name)});
    assert.ok(await lesson.isDisabled());
  }
  assert.equal(await selected.getAttribute('aria-pressed'), 'true');
  assert.equal(await cell('二','22:30–23:00').getAttribute('aria-pressed'), 'true');
  await r.shot('step3/after/times');
  if (touch) {
    const corner = grid.locator('.schedule-corner');
    const left = (await corner.boundingBox()).x;
    await grid.evaluate(el => { el.scrollLeft = el.scrollWidth; });
    assert.ok(await grid.evaluate(el => el.scrollLeft > 0 && document.documentElement.scrollWidth === innerWidth));
    assert.equal((await corner.boundingBox()).x, left);
    await grid.evaluate(el => { el.scrollLeft = 0; });
  }
  await next.click();
  await screen(3);
  assert.deepEqual((await user()).original_weekly_slots, original.original_weekly_slots);
  assert.deepEqual((await user()).availability[0].weekly_slots, original.availability[0].weekly_slots);
  await page.reload();
  await screen(3);
  await r.shot('step3/after/courses');
  await back.click();
  await screen(2);
  // Grow Monday across a locked activity. Only the free cells should change.
  const start = cell('一','16:30–17:00');
  if (touch) {
    await start.tap();
    await selected.tap();
  } else {
    await grid.scrollIntoViewIfNeeded();
    await start.evaluate(el => { el.closest('.availability-grid').scrollTop = el.parentElement.offsetTop - 40; });
    const a = await start.boundingBox(), b = await selected.boundingBox();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
    await page.mouse.up();
  }
  assert.equal(await start.getAttribute('aria-pressed'), 'true');
  assert.equal(await busy.getAttribute('aria-pressed'), 'false');
  const gap = cell('一','17:00–17:30');
  await gap.click();
  assert.equal(await gap.getAttribute('aria-pressed'), 'false');
  const two = cell('二', '21:00–21:30');
  await two.click();
  await two.press('ArrowDown');
  const adjacent = cell('二', '21:30–22:00');
  assert.ok(await adjacent.evaluate(el => el === document.activeElement));
  await adjacent.press('Space');
  await page.route('**/api/v1/user-state', route => route.fulfill({status:503,body:'offline'}), {times:1});
  await back.click();
  await page.getByRole('alert').filter({hasText:'請稍後再試'}).waitFor();
  await screen(2);
  assert.equal(await adjacent.getAttribute('aria-pressed'), 'true');
  await back.click();
  await screen(1);
  assert.equal(await page.getByLabel('休息長度（分鐘）').inputValue(), '5');
  const saved = await user();
  assert.deepEqual(saved.availability[0].weekly_slots.filter(s => s.weekday === 1),
    [slot(1,'16:30','17:00'),slot(1,'17:30','18:00'),slot(1,'19:30','21:00')]);
  assert.deepEqual(saved.availability[0].weekly_slots.filter(s => s.weekday === 2), [slot(2,'19:00','23:00')]);
  assert.equal(saved.setup_progress.study_page, 1);
  await next.click();
  await screen(2);
  await page.reload();
  await screen(2);
  assert.equal(await adjacent.getAttribute('aria-pressed'), 'true');
  await next.click();
  await screen(3);
  const card = page.locator('.preference-card').first();
  for (const field of ['familiarity', 'difficulty']) {
    const trigger = card.locator('button[id$="-' + field + '"]');
    const height = await card.evaluate(el => el.offsetHeight);
    await trigger.press('ArrowDown');
    const list = card.getByRole('listbox');
    await list.waitFor();
    assert.equal(await card.evaluate(el => el.offsetHeight), height);
    await list.getByRole('option').last().click();
    await list.waitFor({ state: 'hidden' });
  }
  await next.click();
  await page.locator('#scope-options').waitFor();
  await action(page,'back-availability').click();
  await screen(3);
});
