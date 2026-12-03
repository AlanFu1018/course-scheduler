import assert from 'node:assert/strict';
import { test } from 'node:test';
import { action, assertPending, browserCase, nav, sizes } from './browser.mjs';
import { A, C, scope, slot, user_id } from '../../test/support/release.mjs';

for (const size of sizes) test('repair a saved course in place and edit weekly times at ' + size.width, async t => {
  const r = await browserCase(t, size);
  const { page } = r;
  const dialog = page.getByRole('dialog');
  const shot = async name => {
    const text = await page.locator('body').innerText();
    assert.doesNotMatch(text, /\d{3}-\d_[\w.-]+|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}|\bCh\d+\b|readiness|evidence|推估依據/i);
    assert.ok(!text.includes(user_id));
    await r.shot('ux-wp3/after/' + name);
  };
  const stage = async (stage, plan_id = null) => {
    await r.edit(({ user }) => { user.setup_progress = { stage, highest_stage: 4, plan_id }; });
    await r.open();
  };
  const focused = field => field.evaluate(el => el === document.activeElement);
  await r.onboard();
  await stage(1);
  assert.equal(await page.locator('#school-semester option:checked').innerText(), '115 學年度第 1 學期');
  await page.locator('#school').click();
  await page.getByRole('option', { name: '其他學校' }).click();
  assert.match(await page.locator('#school-support').innerText(), /其他學校.*中央大學/);
  await shot('semester');

  await stage(3);
  await action(page,'save-study-settings').click();
  for (const time of ['22:00–22:30','22:30–23:00','23:00–23:30','23:30–24:00']) {
    await page.getByRole('button', {name:'週一 ' + time + ' 可讀書'}).click();
  }
  const busy = page.locator('details').filter({ has: page.locator('[data-busy-dates]') });
  await busy.locator('summary').click();
  await action(page, 'add-busy-date').click();
  await busy.getByLabel('忙碌日期').fill('2026-09-18');
  await action(page, 'save-study-settings').click();
  await page.locator('.preference-cards').waitFor();
  await action(page, 'save-study-settings').click();
  await page.locator('#scope-options').waitFor();
  const user = (await r.get('v1/user-state')).state.user;
  assert.deepEqual(user.availability[0].weekly_slots.filter(s => s.weekday === 1), [slot(1,'19:00','21:00'),slot(1,'22:00','24:00')]);
  assert.deepEqual(user.date_overrides, [{ date: '2026-09-18', slots: [] }]);

  const skipped = page.locator('[data-scope-skipped]');
  await skipped.scrollIntoViewIfNeeded();
  await shot('scope');
  const repair = skipped.locator('[data-action=fix-course][data-target=first]');
  assert.equal(await repair.innerText(), '去補資料');
  const weight = page.locator('[data-review-path="grading.2.weight.value"]');
  const gate = Promise.withResolvers();
  const catalog = '**/api/v1/courses/catalog?*';
  await page.route(catalog, async route => { await gate.promise; await route.fulfill({status:503,body:'offline'}); }, {times:1});
  const requested = page.waitForRequest(catalog);
  await repair.click();
  try {
    await requested;
    await assertPending(repair, '正在開啟課程…');
    assert.ok(await action(page,'finish-setup').isDisabled());
    await repair.dispatchEvent('click');
  } finally { gate.resolve(); }
  await skipped.getByRole('alert').filter({hasText:'請稍後再試'}).waitFor();
  await repair.click();
  await weight.waitFor();
  assert.ok(await focused(weight));
  await dialog.getByText('依授課主題推估，可修改', { exact: true }).waitFor();
  await dialog.locator('.modal').evaluate(el => { el.scrollTop = 0; });
  await shot('review');
  const secondWeight = page.locator('[data-review-path="assessments.1.weight.value"]');
  await dialog.getByRole('button', { name: '「作業 2」的配分' }).click();
  assert.ok(await focused(secondWeight));
  await action(page, 'back-syllabus-picker').click();
  assert.ok(await focused(repair));
  const plan = await r.post('plans', { scope });
  await r.open();
  await action(page,'open-settings').click();
  assert.equal(await dialog.locator('.account-card').evaluate(el => el.open), size.width >= 900);
  assert.equal(await dialog.locator('.settings-planning + .account-card').count(), 1);
  const planning = await dialog.locator('.settings-planning').boundingBox();
  const account = await dialog.locator('.account-card').boundingBox();
  if (size.width >= 900) assert.ok(planning.x + planning.width <= account.x + 1);
  else assert.ok(planning.y + planning.height <= account.y + 1);
  await shot('settings');
  await dialog.getByText('帳號', { exact:true }).click();
  assert.ok(!(await dialog.innerText()).includes(user_id));
  await action(page,'close-modal').click();
  await nav(page,'courses');
  await page.locator('.course-overview-card').filter({hasText:'網路概論 C'}).getByRole('button').click();
  assert.equal(await page.locator('.course-detail-hero .status').innerText(),'待補資料');
  assert.equal(await page.locator('[data-action=regenerate-course]').count(), 0);
  await shot('course');
  await action(page,'withdraw-section').click();
  assert.match(await dialog.innerText(), /從課表移除.*下次重排/);
  await action(page,'cancel-withdraw').click();
  await page.getByRole('button', { name:'「作業 2」的配分' }).click();
  await secondWeight.waitFor();
  assert.ok(await focused(secondWeight));
  await secondWeight.fill('12');
  assert.equal(await secondWeight.locator('..').locator('.status.confirmed').innerText(), '已確認');
  await dialog.getByRole('button', {name:'「作業」的配分', exact:true}).click();
  await weight.fill('20');
  await action(page,'save-syllabus-review').click();
  await dialog.waitFor({state:'detached'});
  assert.equal(await page.locator('.course-detail-hero .status').innerText(),'已可排程');
  assert.equal(await page.locator('.course-task-section [data-action=regenerate-course]').count(),1);
  assert.ok((await r.get('planning-input')).courses.some(c => c.course_key === C));

  await r.edit(({user}) => {
    delete user.semesters['115-1'];
    user.setup_progress = {stage:4, highest_stage:4, plan_id:plan.schedule.plan_id};
  });
  await r.open();
  await skipped.locator('[data-action=fix-course][data-id="' + A + '"]:visible').click();
  const start = dialog.locator('#semester-start');
  assert.ok(await focused(start));
  await start.fill(scope.from);
  await page.route('**/api/planning-input?*', route => route.fulfill({status:503,body:'offline'}), {times:1});
  const writes = () => r.requests.filter(req => req.method() === 'PUT' && req.url().endsWith('/api/v1/user-state')).length;
  const initialWrites = writes();
  await action(page,'save-fix-semester').click();
  await dialog.getByRole('heading', {name:'學期日期已儲存'}).waitFor();
  await action(page,'refresh-fix-semester').click();
  await dialog.waitFor({state:'detached'});
  assert.equal(writes(), initialWrites + 1);
  assert.match(await page.locator('[data-plan-range-summary]').innerText(),/將安排 3 門/);

  await r.edit(({user}) => {
    delete user.original_weekly_slots;
    user.availability[0].weekly_slots = [slot(1,'19:00','19:30'), ...user.availability[0].weekly_slots.filter(s => s.weekday !== 1)];
  });
  await r.open();
  await action(page,'finish-setup').click();
  await action(page,'exception-rule').click();
  const monday = dialog.locator('[data-slot-day="1"]');
  if (!await monday.evaluate(el => el.open)) await monday.locator('summary').click();
  await dialog.locator('[data-slot-day="1"]').getByLabel('結束').selectOption('21:00');
  assert.match(await dialog.innerText(), /取代平常時段/);
  const preview = dialog.locator('[data-period-preview]');
  assert.match(await preview.innerText(), /平常\s+19:00–19:30\s+這段期間\s+19:00–21:00/);
  await preview.scrollIntoViewIfNeeded();
  await shot('exception');
});
