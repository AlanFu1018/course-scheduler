import assert from 'node:assert/strict';
import { test } from 'node:test';
import { action, browserCase, fillProfile, sizes } from './browser.mjs';
import { scope } from '../../test/support/release.mjs';

for (const size of sizes) test('move a fixed activity and review a course conflict at ' + size.width, async t => {
  const r = await browserCase(t, size);
  const { page } = r;
  const shot = name => r.shot('redesign-setup/' + name);
  const loaded = Promise.withResolvers();
  await page.route('**/api/plans/latest?*', async route => {
    await loaded.promise;
    await route.fulfill({ status: 503, body: 'offline' });
  }, { times: 1 });
  await page.goto(r.base + '/planner/');
  try {
    await page.locator('.startup-screen').waitFor();
    await shot('00-loading');
  } finally { loaded.resolve(); }
  await action(page, 'retry-startup').waitFor();
  await shot('00-service');
  await action(page, 'retry-startup').click();
  await fillProfile(page);
  await page.locator('#semester-start').fill(scope.from);
  await shot('01-profile');
  await action(page, 'other-profile-term').click();
  await shot('01-other-semester');
  await action(page, 'close-modal').click();
  await action(page, 'profile-next').click();
  await page.locator('.timetable-page').waitFor();
  await r.edit(({user}) => {
    user.original_weekly_slots = user.availability[0].weekly_slots;
    user.fixed_activities = [{title:'圖書館打工', weekday:1, start_minutes:480, end_minutes:540}];
  });
  await r.open();
  await page.locator('[data-cell="mon-1"]').click();
  const form = page.locator('#custom-activity-form:visible');
  if (size.width < 900) await form.getByRole('radio', {name:'二', exact:true}).check();
  else {
    await form.locator('#custom-activity-day').click();
    await form.locator('[data-select-value="tue"]').click();
  }
  await form.locator('#custom-activity-startCell').click();
  await form.locator('[data-select-value="tue-3"]').click();
  await form.locator('#custom-activity-endMinutes').click();
  await form.locator('[data-select-value="690"]').click();
  await shot('02-edit-activity');
  await form.locator('[type=submit]').click();
  await page.locator('[data-cell="tue-3"].custom').waitFor();
  assert.equal(await page.locator('[data-cell="mon-1"].filled').count(), 0);
  assert.deepEqual((await r.get('v1/user-state')).state.user.fixed_activities,
    [{title:'圖書館打工',weekday:2,start_minutes:600,end_minutes:690}]);

  // Give the catalog fixture an additional meeting; it overlaps the saved activity for two grid cells.
  await page.route('**/api/v1/courses/by-slot?*', async route => {
    const response = await route.fetch();
    const rows = await response.json();
    rows[0].sessions.push({weekday:2,start_time:'10:00',end_time:'11:50'});
    await route.fulfill({response, json:rows});
  });
  await page.locator('[data-cell="wed-3"]').click();
  const course = page.locator('[data-course-id]').first();
  await course.waitFor();
  await shot('02-courses');
  await course.click();
  await page.locator('[data-review-path="assessments.0.title"]').waitFor();
  await shot('02-review');
  await action(page, 'save-syllabus-review').click();
  const warning = page.locator('[data-syllabus-conflict]');
  await warning.waitFor();
  assert.equal(await warning.locator('li').count(), 1);
  assert.match(await warning.innerText(), /10:00–11:30/);
  await shot('02-conflict');
  await action(page, 'cancel-syllabus-conflict').click();
  await action(page, 'back-syllabus-picker').click();
  await action(page, 'close-modal').click();
  assert.ok(await page.locator('[data-cell="tue-3"].custom').isVisible());
});
