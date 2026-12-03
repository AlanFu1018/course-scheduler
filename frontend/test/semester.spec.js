import assert from 'node:assert/strict';
import { test } from 'node:test';
import { action, browserCase, fillProfile, sizes } from './browser.mjs';
import { A, scope } from '../../test/support/release.mjs';

for (const size of sizes) test('semester registration prepares a previously saved course at ' + size.width, async t => {
  const r = await browserCase(t, size);
  const { page } = r;
  await r.open();
  await fillProfile(page);
  const term = page.locator('#school-semester');
  const start = page.getByLabel('學期開始日（必填）');
  const end = page.getByLabel('學期結束日（選填）');
  const next = action(page, 'profile-next');
  const chooseTerm = async value => {
    await term.selectOption(value);
    await term.press('Tab');
  };
  const openCourse = async () => {
    await page.locator('[data-cell="wed-3"]').click();
    await page.locator('[data-course-id="ncu-1151-52015"]').click();
    await page.locator('[data-review-path="start_date"]').waitFor();
  };

  await action(page, 'other-profile-term').click();
  const otherTerm = page.getByRole('dialog');
  await otherTerm.getByLabel('學年度').fill('115');
  await otherTerm.getByRole('radio', { name: '第 2 學期' }).check();
  await action(page, 'choose-semester').click();
  assert.equal(await term.inputValue(), '1152');
  assert.ok(await next.isDisabled());
  assert.ok(await start.evaluate(input => input.validity.valueMissing));
  await start.fill('2027-02-15');
  await end.fill('2027-06-20');
  await next.click();
  await page.locator('.timetable-page').waitFor();
  await chooseTerm('1151');
  await openCourse();
  await page.getByRole('button', {name: '學期開始日',exact: true}).waitFor();
  await action(page, 'save-syllabus-review').click();
  await page.locator('.syllabus-dialog').waitFor({ state: 'detached' });
  assert.deepEqual((await r.get('planning-input')).data_warnings.skipped_courses.map(c => c.course_key), [A]);

  await action(page, 'back-profile').click();
  await page.locator('#profile-form').waitFor();
  await chooseTerm('1152');
  assert.equal(await start.inputValue(), '2027-02-15');
  assert.equal(await end.inputValue(), '2027-06-20');
  await chooseTerm('1151');
  assert.equal(await start.inputValue(), '');
  assert.equal(await end.inputValue(), '');
  await start.fill(scope.from);
  await end.fill('2026-09-06');
  assert.ok(await next.isDisabled());
  assert.ok(await end.evaluate(input => input.validity.rangeUnderflow));
  await end.fill('');
  await end.blur();
  await page.locator('.toast').waitFor({ state: 'hidden' });
  await page.locator('#semester-end-hint').scrollIntoViewIfNeeded();
  await r.shot('semester/profile');
  await next.click();
  await page.locator('.timetable-page').waitFor();
  assert.deepEqual((await r.get('v1/user-state')).state.user.semesters, {
    '115-1': { start_date: scope.from, end_date: null },
    '115-2': { start_date: '2027-02-15', end_date: '2027-06-20' },
  });
  const input = await r.get('planning-input');
  assert.deepEqual(input.courses.map(c => c.course_key), [A]);
  assert.deepEqual(input.data_warnings.skipped_courses, []);
  await openCourse();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('已可排程', { exact: true }).waitFor();
  assert.equal(await dialog.getByLabel('課程開始日期').inputValue(), scope.from);
  assert.equal(await dialog.getByLabel('課程結束日期').inputValue(), '2026-12-27');
  await dialog.locator('[data-review-path=start_date] + .status.warning').getByText('依開學日推估，可修改').waitFor();
  await dialog.getByText('逐週進度', { exact: true }).click();
  const week = dialog.locator('.syllabus-fields').filter({ hasText: '第 1 週' });
  assert.equal(await week.getByLabel('開始日期').inputValue(), scope.from);
  assert.equal(await week.getByLabel('結束日期').inputValue(), '2026-09-13');
  await week.getByText('依開學日推估，可修改').first().waitFor();
});
