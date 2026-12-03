import assert from 'node:assert/strict';
import { test } from 'node:test';
import { A, scope } from '../../test/support/release.mjs';
import { action, browserCase, nav, sizes } from './browser.mjs';

const internalText = /\d{3}-\d_[\w.-]+|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}|\d{4}-\d\d-\d\dT\d\d:\d\d/i;
const timeRange = block => block.start_time + '–' + block.end_time;

for (const size of sizes) test('planning choices and block reporting at ' + size.width, async t => {
  const r = await browserCase(t, size);
  const { page } = r;
  const dialog = page.getByRole('dialog');
  const shot = async name => {
    assert.doesNotMatch(await page.locator('body').innerText(), internalText, name);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      name + ' should fit the viewport horizontally');
    await r.shot('ux-wp2/after/' + name);
  };
  await r.onboard();
  for (const [index, screen] of ['profile', 'timetable', 'preferences', 'scope'].entries()) {
    const stage = index + 1;
    await r.edit(({ user }) => { user.setup_progress = { stage, highest_stage: 4, plan_id: null }; });
    await r.open();
    await page.getByText('第 ' + stage + '／4 步', { exact: true }).first().waitFor();
    await shot(screen);
  }
  const summary = page.locator('[data-plan-range-summary]');
  const generate = action(page, 'finish-setup');
  assert.match(await summary.innerText(), /共 14 天，將安排 2 門/);
  assert.match(await page.locator('[data-scope-skipped]').innerText(), /網路概論 C.*待補 \d+ 項配分/);
  const check = page.getByRole('checkbox', { name: /網路概論 A/ });
  const second = page.getByRole('checkbox', { name: /網路概論 B/ });
  for (const box of [check, second]) {
    assert.ok(await box.isChecked());
    const near = await box.evaluate(input => {
      const checkbox = input.getBoundingClientRect();
      const text = input.labels[0].querySelector('span').getBoundingClientRect();
      const gap = text.left - checkbox.right;
      return checkbox.width <= 24 && gap >= 0 && gap <= 16 && checkbox.top < text.bottom && text.top < checkbox.bottom;
    });
    assert.ok(near, 'checkbox is on the same line and adjacent to its label');
  }
  await check.uncheck();
  assert.match(await summary.innerText(), /將安排 1 門/);
  assert.match(await page.locator('[data-scope-skipped]').innerText(), /網路概論 A.*本次未勾選/);
  await second.uncheck();
  assert.match(await summary.innerText(), /將安排 0 門/);
  assert.ok(await generate.isDisabled());
  await page.getByText('請至少勾選一門課程。').waitFor();
  await check.check();
  await second.check();
  await page.locator('#plan-end-date').fill('2027-06-20');
  await page.locator('#plan-start-date').fill('2027-06-07');
  assert.match(await summary.innerText(), /將安排 0 門/);
  assert.ok(await generate.isDisabled());
  assert.match(await page.locator('[data-scope-skipped]').innerText(), /網路概論 B.*與規劃日期沒有重疊/);
  assert.match(await page.locator('[data-scope-hint]').innerText(), /沒有可安排的課程/);
  await page.locator('#plan-scope-form').evaluate(form => form.requestSubmit());
  assert.ok(!r.requests.some(req => req.method() === 'POST' && req.url().endsWith('/api/plans')));
  await page.locator('#plan-start-date').fill(scope.from);
  await page.locator('#plan-end-date').fill(scope.to);
  await generate.click();
  const hero = page.locator('.next-task-card .btn.primary');
  await hero.waitFor();
  const plan = await r.get('plans/latest');
  const task = plan.tasks.find(t => t.course_key === A && t.estimate.minutes === 60);
  const blocks = plan.schedule_blocks.filter(b => b.task_id === task.task_id).sort((a, b) => a.start_time.localeCompare(b.start_time));
  const [first, next] = blocks;
  assert.equal(await hero.getAttribute('data-block'), first.block_id);
  assert.equal(await page.locator('.content .btn.primary:visible').count(), 1);
  assert.ok(await hero.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= innerHeight && el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
  }), 'the hero action is visible above the navigation without scrolling');
  assert.equal(await page.locator('[data-plan-tools], [data-action=api-adjust], [data-action=whole-report]').count(), 0);
  await shot('today');
  await hero.click();
  assert.match(await dialog.innerText(), /回報這個時段/);
  assert.ok((await dialog.innerText()).includes(timeRange(first)));
  assert.equal(await dialog.locator('[name=actual_minutes]').inputValue(), '30');
  assert.ok(await dialog.locator('.report-actions').evaluate(row => {
    const bounds = row.getBoundingClientRect();
    return [...row.children].every(button => {
      const rect = button.getBoundingClientRect();
      return rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1;
    });
  }), 'both report actions fit within the dialog');
  await dialog.getByRole('button', { name: '增加五分鐘' }).click();
  assert.equal(await dialog.locator('[name=actual_minutes]').inputValue(), '35');
  await dialog.getByRole('button', { name: '減少五分鐘' }).click();
  assert.equal(await dialog.locator('[name=actual_minutes]').inputValue(), '30');
  assert.equal(await action(page, 'api-report').getAttribute('data-block'), first.block_id);
  assert.equal(await page.locator('[data-action=whole-report]').count(), 0);
  await shot('block-report');
  await action(page, 'close-modal').click();
  await nav(page, 'calendar');
  assert.equal(await page.locator('[data-nav=calendar]:visible').getAttribute('aria-current'), 'page');
  assert.equal(await page.locator('[data-action=api-adjust]:visible, [data-action=whole-report]').count(), 0);
  assert.equal(await page.getByText('左右滑動看全週').isVisible(), size.width === 390);
  await shot('plan');
  await page.locator('[data-plan-tools] > summary').click();
  assert.equal(await page.locator('[data-action=api-adjust]:visible').count(), 1);
  await action(page, 'api-history').click();
  await dialog.waitFor();
  const history = await dialog.innerText();
  assert.ok(history.includes(scope.from) && history.includes(scope.to));
  assert.match(history, /2026\/9\/7 07:00 建立（台灣時間）/);
  assert.match(history, /目前版本/);
  await shot('history');
  await action(page, 'close-modal').click();
  await nav(page, 'progress');
  assert.equal(await page.locator('[data-plan-tools], [data-action=whole-report]').count(), 0);
  const detail = page.locator('.task-main[data-id="' + task.task_id + '"]');
  await detail.click();
  assert.equal(await page.locator('#api-completion').count(), 0);
  await shot('task-detail');
  await action(page, 'whole-report').click();
  const affected = dialog.locator('li');
  const label = block => block.date + ' ' + timeRange(block);
  assert.deepEqual(await affected.allInnerTexts(), blocks.map(label));
  await shot('whole-report');
  await action(page, 'close-modal').click();
  await nav(page, 'today');
  await hero.click();
  const submit = async () => {
    const sent = page.waitForResponse(res => res.url().endsWith('/completions'));
    await action(page, 'api-report').click();
    const response = await sent;
    assert.equal(response.status(), 200);
    await dialog.waitFor({ state: 'detached' });
    return response.request().postDataJSON();
  };
  assert.equal((await submit()).block_id, first.block_id);
  assert.equal(await hero.getAttribute('data-block'), next.block_id);
  await nav(page, 'progress');
  assert.match(await detail.innerText(), /已完成 1／2 段/);
  assert.match(await page.locator('.review-metrics').innerText(), /30 分鐘/);
  await shot('progress');
  await detail.click();
  await action(page, 'whole-report').click();
  assert.deepEqual(await affected.allInnerTexts(), [label(next)]);
  assert.equal(await dialog.locator('[name=actual_minutes]').inputValue(), '30');
  assert.equal((await submit()).block_id, undefined);
  assert.match(await detail.innerText(), /已完成 2／2 段/);
  assert.match(await page.locator('.review-metrics').innerText(), /60 分鐘/);
  await r.edit(({ user }) => {
    user.availability[0].weekly_slots[0].end_time = '19:30';
    user.setup_progress = { stage: 4, highest_stage: 4, plan_id: plan.schedule.plan_id };
  });
  await r.open();
  await generate.click();
  await action(page, 'exception-rule').waitFor();
  assert.match(await page.locator('.content h2').first().innerText(), /還差 \d+ 分鐘，選擇怎麼安排/);
  await shot('shortfall');
});
