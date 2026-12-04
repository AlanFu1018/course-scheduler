import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { action, browserCase, fillProfile, sizes } from './browser.mjs';
import { A, B, scope } from '../../test/support/release.mjs';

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
  // Reopen the saved syllabus through the picker after releasing its timetable slot.
  await page.locator('[data-cell="wed-3"]').click();
  await action(page, 'confirm-withdraw').click();
  await page.locator('[data-cell="wed-3"] .cell-add').waitFor();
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

for (const size of sizes) test('withdraw a multi-session course before replacing it in the timetable at ' + size.width, async t => {
  const r = await browserCase(t, size);
  // Give A a Friday meeting in B's slot, keeping both real catalog and enrollment APIs in the test.
  const fixture = new DatabaseSync(r.sourcePath);
  try {
    const rows = JSON.parse(fixture.prepare("SELECT data_json FROM semester_catalogs WHERE semester='1151'").get().data_json);
    const original = rows.find(row => row.serial_no === '52015');
    const replacement = rows.find(row => row.serial_no === '52016');
    original.sessions.push(...replacement.sessions);
    original.sessions_raw += ', ' + replacement.sessions_raw;
    fixture.prepare("UPDATE semester_catalogs SET data_json=? WHERE semester='1151'").run(JSON.stringify(rows));
  } finally { fixture.close(); }

  const { page } = r;
  await r.open();
  await fillProfile(page);
  await page.locator('#semester-start').fill(scope.from);
  await action(page, 'profile-next').click();
  const wed = page.locator('[data-cell="wed-3"]');
  const fri = page.locator('[data-cell="fri-3"]');
  const dialog = page.getByRole('dialog');
  const chooseCourse = async serial => {
    await dialog.locator('[data-course-id="ncu-1151-' + serial + '"]').click();
    await action(page, 'save-syllabus-review').click();
    await dialog.waitFor({state:'hidden'});
  };
  await wed.click();
  await chooseCourse('52015');
  const catalogRequests = () => r.requests.filter(request => new URL(request.url()).pathname === '/api/v1/courses/by-slot').length;
  const before = catalogRequests();
  await fri.click();
  await dialog.getByRole('heading', {name:'確定要退選這門課嗎？'}).waitFor();
  await dialog.getByText('網路概論 A', {exact:false}).first().waitFor();
  await dialog.getByRole('button', {name:'保留課程'}).click();
  await dialog.waitFor({state:'hidden'});
  for (const cell of [wed, fri]) assert.match(await cell.innerText(), /網路概論 A/);
  await fri.click();
  await page.route('**/api/v1/user-state', route => route.fulfill({status:503, body:'offline'}), {times:1});
  await action(page, 'confirm-withdraw').click();
  await dialog.getByRole('alert').waitFor();
  assert.equal((await r.get('v1/user-state')).state.user_courses.find(row => row.course_key === A).active, true);
  for (const cell of [wed, fri]) assert.match(await cell.innerText(), /網路概論 A/);
  await action(page, 'confirm-withdraw').click();
  await dialog.waitFor({state:'hidden'});
  assert.equal(catalogRequests(), before);
  for (const cell of [wed, fri]) await cell.locator('.cell-add').waitFor();
  await page.reload();
  for (const cell of [wed, fri]) await cell.locator('.cell-add').waitFor();
  await fri.click();
  await chooseCourse('52016');
  assert.match(await fri.innerText(), /網路概論 B/);
  await wed.locator('.cell-add').waitFor();
  const { user_courses } = (await r.get('v1/user-state')).state;
  assert.equal(user_courses.find(row => row.course_key === A).active, false);
  assert.equal(user_courses.find(row => row.course_key === B).active, true);
});
