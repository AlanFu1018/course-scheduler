import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browserCase, sizes } from './browser.mjs';
import { A, scope } from '../../test/support/release.mjs';

for (const size of sizes) test('today follows Taipei time across activities, study blocks and midnight at ' + size.width, async t => {
  const { page, onboard, edit, get, post, open } = await browserCase(t, size, false, false, 'America/Los_Angeles');
  await onboard();
  await edit(({ user }) => {
    user.original_weekly_slots = user.availability[0].weekly_slots;
    user.fixed_activities = [
      { weekday: 1, start_minutes: 900, end_minutes: 990, title: '圖書館打工' },
      { weekday: 1, start_minutes: 1380, end_minutes: 1410, title: '晚間散步' },
    ];
  });
  await post('plans', { scope });
  await page.clock.install({ time: new Date('2026-09-07T14:58:00+08:00') });
  await page.clock.pauseAt(new Date('2026-09-07T14:59:00+08:00'));
  await open();
  const card = page.locator('.next-task-card');
  const clock = page.locator('[data-today-clock]');
  async function expectCard(time, status, title) {
    assert.equal(await clock.innerText(), time);
    assert.equal(await card.locator('.eyebrow').innerText(), status);
    assert.match(await card.locator('h2').innerText(), title);
  }
  await expectCard('14:59', '接下來', /圖書館打工/);
  await page.clock.fastForward('01:00');
  await expectCard('15:00', '進行中', /圖書館打工/);
  await page.clock.fastForward('01:30:00');
  await expectCard('16:30', '接下來', /閱讀/);
  await page.clock.fastForward('02:30:00');
  await expectCard('19:00', '進行中', /閱讀/);
  const first = await card.locator('button').getAttribute('data-block');
  await card.locator('button').click();
  const form = page.locator('#api-progress');
  await form.locator('[data-progress-slider]').fill('45');
  await page.clock.fastForward('30:00');
  assert.equal(await form.getAttribute('data-block'), first);
  assert.equal(await form.locator('[data-progress-slider]').inputValue(), '45');
  await page.keyboard.press('Escape');
  const second = await card.locator('button').getAttribute('data-block');
  assert.notEqual(second, first);
  await page.clock.fastForward('03:00:00');
  await expectCard('22:30', '尚未完成', /閱讀/);
  assert.equal(await card.locator('button').getAttribute('data-block'), first);
  await card.locator('button').click();
  assert.equal(await form.getAttribute('data-block'), first);
  const save = page.locator('[data-action=api-progress-report]');
  await form.locator('[data-progress-slider]').fill('45');
  await save.click();
  await form.waitFor({state:'hidden'});
  assert.equal(await card.locator('button').getAttribute('data-block'), first);
  await page.clock.fastForward('30:00');
  await expectCard('23:00', '進行中', /晚間散步/);
  await page.clock.fastForward('30:00');
  await expectCard('23:30', '尚未完成', /閱讀/);
  await card.locator('button').click();
  assert.equal(await form.locator('[data-progress-slider]').inputValue(), '45');
  await form.locator('[data-progress-slider]').fill('100');
  await save.click();
  await form.waitFor({state:'hidden'});
  assert.equal(await card.locator('button').getAttribute('data-block'), second);
  await page.clock.fastForward('29:00');
  await page.clock.fastForward('01:00');
  assert.equal(await page.locator('.today-dashboard').getAttribute('data-date'), '2026-09-08');
  assert.equal(await clock.innerText(), '00:00');
  assert.equal(await card.locator('[data-block="' + second + '"]').count(), 0);
  const course = (await get('planning-input')).courses.find(course => course.course_key === A);
  const lesson = course.sessions[0];
  const [hours, minutes] = lesson.start_time.split(':').map(Number);
  const daysAfterTuesday = (lesson.weekday - 2 + 7) % 7;
  await page.clock.fastForward(((daysAfterTuesday * 24 + hours) * 60 + minutes) * 60_000);
  await expectCard(lesson.start_time, '進行中', /網路概論/);
  assert.equal(await card.locator('[data-action="next-block"]').count(), 0);
});
