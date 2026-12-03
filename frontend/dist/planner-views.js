function statusText(status) {
  return ({ scheduled: "已安排", pending: "待排", missed: "錯過", skipped: "已跳過", superseded: "已取代",
    planned: "待完成", done: "已完成", cancelled: "已取消" })[status] || status;
}

function planWarnings(warnings, allowRepair = false) {
  if (!warnings) return "";
  const groups = new Map();
  for (const course of warnings.skipped_courses || []) {
    const key = course.course_key;
    const current = state.planningInput?.data_warnings?.skipped_courses?.find(c => c.course_key === key);
    groups.set(key, { summary: allowRepair && !current ? "資料已更新" : "本次略過・" + skippedReason(course),
      details: courseProblems(key, course).map(p => p.label), repair: allowRepair && Boolean(current) });
  }
  for (const entry of [...(warnings.excluded_assessments || []), ...(warnings.adjusted_fields || [])]) {
    const key = entry.course_key, name = courseName(key);
    if (!groups.has(key)) groups.set(key, { summary: "評量提醒", details: [] });
    const text = studentPlanText(entry.reason).replaceAll(entry.assessment_id, "這項評量");
    groups.get(key).details.push(text.startsWith(name + "：") ? text.slice(name.length + 1) : text);
  }
  return groups.size ? `<section class="card soft stack"><strong>課程資料提醒</strong>${[...groups].map(([key, group]) =>
    `<div class="row-between"><details><summary>${escapeHtml(courseName(key))}・${escapeHtml(group.summary)}</summary>
    <ul>${group.details.map(s => `<li>${escapeHtml(s)}</li>`).join("")}</ul></details>
    ${group.repair ? fixButton(key, 0, "去補資料") : ""}</div>`).join("")}</section>` : "";
}

function planNotes(plan) {
  return [plan.schedule.summary, ...(plan.notes || []).flatMap(n => [n.summary, ...(n.issues || [])])].filter(Boolean)
    .map(note => `<p>${escapeHtml(studentPlanText(note))}</p>`).join("");
}

function courseName(key) {
  const input = state.planningInput;
  const section = Object.values(state.importedSections).find(s => s.course_key === key);
  const course = input?.courses.find(c => c.course_key === key) ||
    input?.data_warnings?.skipped_courses?.find(c => c.course_key === key) ||
    state.plan?.data_warnings?.skipped_courses?.find(c => c.course_key === key);
  const name = course?.name && course.name !== key ? course.name : section?.name;
  return Syllabus.sectionName(name, key);
}

// Generated titles and notes can quote the course keys used in the planning request.
function studentPlanText(value) {
  return String(value || "").replace(/\d{3}-\d_[\w.-]+/g, key => courseName(key))
    .replace(/(?:[a-z]+_)?[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/gi, "讀書任務");
}

function taskBlocks(id) {
  return state.plan.schedule_blocks.filter(b => b.task_id === id)
    .sort((a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time));
}

function blockTime(block) {
  return block.start_time + "–" + block.end_time;
}

function blockLabel(block) {
  return block.date + " " + blockTime(block);
}

function taskProgress(blocks) {
  return blocks.length ? `已完成 ${blocks.filter(b => b.status === "done").length}／${blocks.length} 段` : "尚未安排時段";
}

function taskCompletionPercent(task) {
  const reported = [...(task.completions || [])].reverse().find(c => c.cumulative_completion_percent != null);
  if (reported) return reported.cumulative_completion_percent;
  if (task.status === 'done') return 100;
  const blocks = taskBlocks(task.task_id).filter(b => b.status !== 'cancelled');
  const duration = b => minutesFromClock(b.end_time) - minutesFromClock(b.start_time);
  return Math.min(99, Math.round(blocks.filter(b => b.status === 'done').reduce((s, b) => s + duration(b), 0)
    / Math.max(1, task.estimate.minutes) * 100));
}

function canReportProgress(task) {
  return !state.historical && !state.needsRefresh && !['skipped', 'superseded'].includes(task.status);
}

function progressReportForm(task, blockId, submitted = {}) {
  const previous = taskCompletionPercent(task);
  const value = submitted.cumulative_completion_percent ?? previous;
  const latestValue = (name, fallback) => {
    if (Object.hasOwn(submitted, name)) return submitted[name] ?? '';
    return [...(task.completions || [])].reverse().find(c => c[name] != null)?.[name] ?? fallback;
  };
  const fields = ['difficulty', 'understanding'].map((name, i) => {
    let selected = latestValue(name, 3);
    if (selected && typeof selected === 'object') {
      const scores = Object.values(selected);
      selected = selected._all ?? Math.round(scores.reduce((sum, n) => sum + n, 0) / scores.length);
    }
    return `<label class="field">${i ? '理解程度' : '實際難度'}（選填；1 低，5 高）
      <select name="${name}"><option value="" ${selected === '' ? 'selected' : ''}>不填寫</option>${[1, 2, 3, 4, 5].map(n => `<option value="${n}" ${n === Number(selected) ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`;
  }).join('');
  return `<form id="api-progress" class="stack" data-block="${escapeHtml(blockId || '')}" data-request-id="${escapeHtml(submitted.request_id || crypto.randomUUID())}" data-previous="${previous}">
      <label class="field">這項任務目前累計完成多少？<span class="row"><input required type="number" inputmode="numeric" name="cumulative_completion_percent" min="0" max="100" step="1" value="${escapeHtml(value)}" aria-describedby="progress-help">%</span></label>
      <input type="range" data-progress-slider min="0" max="100" step="1" value="${escapeHtml(value)}" aria-label="累計完成度">
      <p id="progress-help" class="small muted">填整項任務目前的累計完成度。例如上次 45%，這次做到 60%，請填 60%。不必填讀書時間。</p>
      <button type="button" class="btn secondary" data-action="progress-full">已全部完成，填入 100%</button>
      <label class="field">這次實際讀了幾分鐘？（選填）<input type="number" inputmode="numeric" name="actual_minutes" min="1" max="1440" step="1" value="${escapeHtml(latestValue('actual_minutes', ''))}"></label>
      ${fields}
      <p data-progress-notice role="status"></p>
      <button type="submit" class="btn primary" data-action="api-progress-report" data-id="${escapeHtml(task.task_id)}">紀錄進度</button>
    </form>`;
}

function syncProgressInput(input) {
  const form = input.closest('#api-progress');
  if (!form) return;
  const number = form.elements.cumulative_completion_percent;
  const slider = form.querySelector('[data-progress-slider]');
  if (input === slider) number.value = slider.value;
  else if (number.value !== '' && number.validity.valid) slider.value = number.value;
  const done = number.value !== '' && Number(number.value) === 100;
  form.querySelector('[data-action=api-progress-report]').textContent = done ? '標記完成' : '紀錄進度';
  form.querySelector('[data-progress-notice]').textContent = done ? '確認後任務會標為完成，並釋出尚未開始的未來安排。'
    : Number(form.dataset.previous) === 100 ? '儲存後任務會重新列為待排，可重排剩餘工作。' : '';
}

function apiTaskCard(task) {
  const blocks = taskBlocks(task.task_id).filter(b => b.status !== "cancelled");
  const next = blocks.find(b => b.status !== "done") || blocks[0];
  const overdue = task.status === "missed" && task.deadline < dateInputValue();
  return `<article class="task compact ${task.status === "done" ? "done" : ""}"><button class="task-main" data-action="api-detail" data-id="${escapeHtml(task.task_id)}">
    <span class="task-time">${next ? shortDateLabel(parseDateInput(next.date)) + "<br>" + escapeHtml(next.start_time) : "待排時間"}</span>
    <span><strong>${escapeHtml(studentPlanText(task.title))}</strong><small>${escapeHtml(courseName(task.course_key))}・${escapeHtml(task.estimate.minutes)} 分鐘</small>
    <small>累計完成 ${taskCompletionPercent(task)}%</small><progress max="100" value="${taskCompletionPercent(task)}" aria-label="任務完成度"></progress></span><span class="task-labels"><span class="task-state">${overdue ? "已逾期" : escapeHtml(statusText(task.status))}</span></span></button>
    ${canReportProgress(task) ? `<button class="btn secondary" data-action="progress-report" data-id="${escapeHtml(task.task_id)}">回報進度</button>` : ''}</article>`;
}

function reportable(task, block) {
  return !state.historical && !state.needsRefresh && !["done", "skipped", "superseded"].includes(task.status)
    && (!block || (!["done", "cancelled"].includes(block.status) && !(task.completions || []).some(c => c.block_id === block.block_id)));
}

function apiTaskDialog(id, blockId, submitted = {}) {
  const task = state.plan.tasks.find(t => t.task_id === id);
  if (!task) return;
  const all = taskBlocks(id);
  const blocks = all.filter(b => b.status !== "cancelled");
  const editable = canReportProgress(task);
  const overdue = editable && task.status === "missed" && task.deadline < dateInputValue();
  const course = state.planningInput?.courses.find(c => c.course_key === task.course_key);
  const end = course?.end_date;
  const catalog = course?.chapters ?? Object.values(state.importedSections).find(s => s.course_key === task.course_key)
    ?.syllabus?.course?.textbook?.chapters ?? [];
  const titles = catalog.filter(c => task.chapters?.includes(c.id) && c.title && c.title !== c.id).map(c => c.title);
  openDynamicModal(`<dialog class="modal-backdrop"><section class="modal course-picker progress-task-dialog stack">
    <div class="row-between"><div><div class="eyebrow">${editable ? '回報進度' : '任務詳情'}</div>
    <h2 class="section-title">${escapeHtml(studentPlanText(task.title))}</h2></div><button class="btn ghost" data-action="close-modal">關閉</button></div>
    <p><strong>${escapeHtml(courseName(task.course_key))}</strong> · 累計完成 ${taskCompletionPercent(task)}%</p>
    ${titles.length ? `<p>本次範圍：${escapeHtml(titles.join("、"))}</p>` : ""}
    <div class="detail-pairs"><span>任務總長<strong>${task.estimate.minutes} 分鐘</strong></span><span>時段進度<strong>${taskProgress(blocks)}</strong></span></div>
    ${state.needsRefresh ? '<button class="btn primary" data-action="api-latest">載入最新計畫</button>' : ""}
    ${editable ? progressReportForm(task, blockId, submitted) : ''}
    <details><summary>排定時段與任務資訊</summary>
      <p class="small muted">${escapeHtml(studentPlanText(task.pending_reason || task.reason))}・${escapeHtml(task.deadline)} 截止</p>
      ${all.map(b => `<p>${escapeHtml(blockLabel(b))} · ${b.released_by_completion && b.status === 'cancelled' ? '完成任務後已釋出' : escapeHtml(statusText(b.status))}</p>`).join('') || '<p>尚無排定時段</p>'}</details>
    <details><summary>進度回報紀錄</summary>${(task.completions || []).filter(c => c.cumulative_completion_percent != null).map((c, i, reports) => `<p>${escapeHtml(new Date(c.completed_at).toLocaleString('zh-TW'))} · ${i && c.cumulative_completion_percent < reports[i - 1].cumulative_completion_percent ? reports[i - 1].cumulative_completion_percent + '% → ' : ''}${c.cumulative_completion_percent}%${c.actual_minutes != null ? ` · ${c.actual_minutes} 分鐘` : ''}${c.difficulty != null ? ` · 難度 ${c.difficulty}` : ''}${c.understanding?._all != null ? ` · 理解 ${c.understanding._all}` : ''}</p>`).join('') || '<p>尚無進度回報</p>'}</details>
    ${overdue ? `<div class="card warning stack"><strong>任務已逾期</strong><button class="btn secondary" data-action="api-skip" data-id="${escapeHtml(id)}">跳過任務</button>
      <label class="field">延後期限<input id="extend-date" type="date" value="${escapeHtml(submitted.deadline || "")}" required min="${dateInputValue()}" max="${escapeHtml(end || "")}"></label>
      <button class="btn secondary" data-action="api-extend" data-id="${escapeHtml(id)}">延後期限</button></div>` : ""}
  </section></dialog>`);
  const progressInput = document.querySelector('#api-progress [name=cumulative_completion_percent]');
  if (progressInput) syncProgressInput(progressInput);
}

function rescheduleReasons() {
  const changes = state.plan.reschedule?.reasons || [];
  const labels = { dates_only: "課程日期已變更", content_changed: "評量或目標成績已變更",
    reactivated: "課程已重新啟用", deactivated: "已退選", source_updated: "課綱已更新" };
  return [...(state.feedback?.reasons || []), ...changes.map(r => courseName(r.course_key) + "・" + (labels[r.kind] || "課程已更新"))];
}

function draftPanel() {
  const draft = state.draft;
  if (!draft) return "";
  if (state.savedException) return `<section class="card warning stack"><h2>非常時期時段已儲存</h2>
    <button class="btn primary" data-action="draft-reschedule">再試重排</button></section>`;
  const interval = d => `<p>${escapeHtml([d.from, d.to].filter(Boolean).join(" ～ "))}　需要 ${escapeHtml(d.required_minutes)} 分鐘，可用 ${escapeHtml(d.available_minutes)} 分鐘，缺 ${escapeHtml(d.missing_minutes)} 分鐘。</p>
    <small>${escapeHtml((d.courses || []).map(c => courseName(c.course_key)).join("、"))} ${escapeHtml(studentPlanText(d.reason))}</small>`;
  const gap = Math.max(draft.overall?.missing_minutes || 0, ...(draft.overall?.intervals || []).map(d => d.missing_minutes), ...draft.short_term.map(d => d.missing_minutes));
  return `<section class="card warning stack"><h2 class="section-title">還差 ${gap} 分鐘，選擇怎麼安排</h2>
    ${draft.overall ? "<h3>整體時間不足</h3>" + interval(draft.overall) + (draft.overall.intervals || []).map(interval).join("") : ""}
    ${(draft.short_term || []).map((d, i) => `<div><h3>短期時間不足</h3>${interval(d)}${d.suggestions?.add_time?.availability_rule
      ? `<button class="btn secondary" data-action="exception-rule" data-index="${i}">設定非常時期時段</button>` : ""}</div>`).join("")}
    ${planWarnings(draft.data_warnings, true)}
    <button class="btn secondary" data-action="back-availability">修改平常時段與偏好</button>
    <button class="btn primary" data-action="draft-reschedule">依目前設定重排草稿</button>
    <button class="btn secondary" data-action="draft-accept">接受待排任務</button></section>`;
}

function weekComparison(usual, replacement) {
  const groups = new Map();
  DAYS.forEach(([, label], i) => {
    const normal = slotSummary(daySlots(usual, i + 1)), period = slotSummary(daySlots(replacement, i + 1));
    const key = normal + "/" + period;
    if (!groups.has(key)) groups.set(key, { normal, period, days: [] });
    groups.get(key).days.push(label);
  });
  return [...groups.values()].map(g => `<div class="small"><strong>${g.days.length === 7 ? "每天" : "週" + g.days.join("、")}</strong>
    <div>平常　${g.normal}</div><div>這段期間　${g.period}</div></div>`).join("");
}

function updateExceptionPreview() {
  const preview = document.querySelector("[data-period-preview]");
  if (preview) preview.innerHTML = weekComparison(state.userState.user.availability[0].weekly_slots, collectSlots("exception"));
}

async function exceptionDialog(index) {
  const { state: snapshot } = await Syllabus.readState();
  acceptUserState(snapshot);
  const permanent = snapshot.user.availability[0];
  const suggestion = state.draft.short_term[index].suggestions.add_time.availability_rule;
  openDynamicModal(`<dialog class="modal-backdrop"><form id="exception-form" class="modal course-picker stack">
    <div class="row-between"><h2 class="section-title">設定非常時期時段</h2><button class="btn ghost" type="button" data-action="close-modal">關閉</button></div>
    <p>從開始日到結束日，這份每週時段會取代平常時段。結束後恢復平常時段。</p>
    <div class="custom-activity-times"><label class="field">開始日期<input type="date" required id="exception-from" value="${escapeHtml(suggestion.valid_from)}"></label>
    <label class="field">結束日期<input type="date" required id="exception-to" value="${escapeHtml(suggestion.valid_to)}"></label></div>
    <label class="field">每日上限（分鐘）<input id="exception-cap" type="number" min="1" max="1440" value="${escapeHtml(suggestion.daily_max_minutes ?? permanent.daily_max_minutes)}"></label>
    ${slotsEditor(permanent.weekly_slots, "exception")}
    <section class="card soft stack"><strong>時段預覽</strong><div class="stack" data-period-preview>${weekComparison(permanent.weekly_slots, permanent.weekly_slots)}</div></section>
    <div class="button-grid"><button class="btn primary" type="submit" data-action="save-exception" data-index="${index}">儲存並重排</button>
    <button class="btn secondary" type="button" data-action="close-modal">取消</button></div></form></dialog>`);
}

async function saveException(index) {
  const weekly_slots = collectSlots("exception", true);
  const valid_from = document.querySelector("#exception-from").value, valid_to = document.querySelector("#exception-to").value;
  const daily_max_minutes = Number(document.querySelector("#exception-cap").value);
  if (!valid_from || !valid_to || valid_to < valid_from || !Number.isInteger(daily_max_minutes) || daily_max_minutes < 1 || daily_max_minutes > 1440)
    throw new Error("請確認起訖日期及每日上限。");
  const suggestion = state.draft.short_term[index].suggestions.add_time.availability_rule;
  acceptUserState(await Syllabus.updateState(({ user }) => {
    if (user.availability.slice(1).some(r => valid_from <= r.valid_to && r.valid_from <= valid_to)) throw new Error("非常時期與既有限期規則重疊。");
    user.availability.push({ ...user.availability[0], ...suggestion, valid_from, valid_to, weekly_slots, daily_max_minutes });
  }));
  state.savedException = true;
  const retry = document.querySelector('[data-action="save-exception"]');
  retry.textContent = "正在重排草稿…";
  const status = document.querySelector("[data-operation-line]");
  if (status) status.textContent = "時段已儲存，正在重排草稿…";
  try {
    await decideDraft("reschedule");
  } catch (error) {
    render();
    throw new Error("時段已儲存。 " + studentError(error));
  }
}

function apiToday() {
  const plan = state.plan;
  const date = dateInputValue();
  const blocks = plan.schedule_blocks.filter(b => b.date === date && b.status !== "cancelled").sort((a,b) => a.start_time.localeCompare(b.start_time));
  const tasks = new Map(plan.tasks.map(t => [t.task_id, t]));
  const next = blocks.find(b => tasks.has(b.task_id) && reportable(tasks.get(b.task_id), b));
  const task = next && tasks.get(next.task_id);
  const done = blocks.filter(b => b.status === "done").length;
  const hero = next ? `<section class="next-task-card"><span class="eyebrow">下一個讀書時段</span><div>
    <div class="task-time">${escapeHtml(blockTime(next))}</div><div class="task-course">${escapeHtml(courseName(task.course_key))}</div>
    <h2>${escapeHtml(studentPlanText(task.title))}</h2></div>
    <button class="btn primary" data-action="next-block" data-id="${escapeHtml(task.task_id)}" data-block="${escapeHtml(next.block_id)}">查看這段安排</button></section>`
    : `<div class="empty-results">${state.historical ? "正在查看歷史計畫" : state.needsRefresh ? "請載入最新計畫，確認回報結果。" : blocks.length ? "今天沒有待回報的讀書時段了。" : "今天沒有安排讀書時段。"}</div>`;
  const items = blocks.map(b => {
    const task = tasks.get(b.task_id);
    return { start: b.start_time, html: `<button class="agenda-row study" data-action="api-detail" data-id="${escapeHtml(b.task_id)}" data-block="${escapeHtml(b.block_id)}">
      <span class="agenda-time">${escapeHtml(blockTime(b))}</span><span class="agenda-kind">讀書</span><span class="agenda-copy">
      <strong>${escapeHtml(studentPlanText(task?.title || "讀書時段"))}</strong><small>${escapeHtml(courseName(task?.course_key))}</small></span>
      <span class="agenda-status">${b.status === "done" ? '<span class="status confirmed" role="status">這段已回報</span>' : escapeHtml(statusText(b.status || "planned"))}</span></button>` };
  });
  for (const item of dailyAgenda(currentDayKey()).filter(i => i.type === "course" || i.type === "custom")) {
    items.push({ start: item.time.split("–")[0], html: agendaRow(item) });
  }
  return shell(`<section class="content stack-lg today-dashboard"><div class="today-heading"><div><h1 class="page-title"><span class="today-heading-desktop">今日安排</span><span class="today-heading-mobile">${escapeHtml(fullDateLabel())}</span></h1>
    <p>今天已完成 ${done}／${blocks.length} 個讀書時段</p></div></div>
    <div class="today-layout"><div class="stack-lg">${hero}${state.needsRefresh ? '<button class="btn primary" data-action="api-latest">載入最新計畫</button>' : ""}</div>
    ${items.length ? `<section class="stack today-side"><h2 class="section-title">今日行程</h2><div class="daily-agenda">${items.sort((a,b) => a.start.localeCompare(b.start)).map(i => i.html).join("")}</div></section>` : ""}</div></section>`, fullDateLabel());
}

function apiProgress() {
  const { tasks, schedule_blocks } = state.plan;
  const done = tasks.filter(t => t.status === "done").length;
  const blocks = schedule_blocks.filter(b => b.status !== "cancelled");
  const minutes = tasks.flatMap(t => t.completions || []).reduce((sum, c) => sum + (c.actual_minutes || 0), 0);
  return shell(`<section class="content stack-lg"><div class="row-between"><h1 class="page-title">學習進度</h1><button type="button" class="btn secondary progress-medals-link" data-nav="medals">獎牌</button></div>
    <section class="review-metrics"><div class="metric-card"><span>已完成任務</span><strong>${done}／${tasks.length} 項</strong>
    <div class="mini-progress"><span style="width:${tasks.length ? done / tasks.length * 100 : 0}%"></span></div></div>
    <div class="metric-card"><span>已完成時段</span><strong>${blocks.filter(b => b.status === "done").length}／${blocks.length} 段</strong></div>
    <div class="metric-card"><span>已回報的實際時間</span><strong>${minutes} 分鐘</strong></div></section>
    <section class="card stack"><h2 class="section-title">全部任務</h2>
    ${tasks.map(apiTaskCard).join("") || '<div class="empty-results">目前沒有讀書任務。</div>'}</section></section>`, "進度");
}

function planToolbar() {
  if (state.historical || state.needsRefresh) return `<div class="card row-between"><strong>${state.historical ? "歷史版本" : "需要更新計畫"}</strong>
    <button class="btn primary" data-action="api-latest">載入最新計畫</button></div>`;
  const reasons = rescheduleReasons();
  const adjust = '<button class="btn secondary" data-action="api-adjust">重排剩餘任務</button>';
  return `<details class="card" data-plan-tools ${state.planToolsOpen ? "open" : ""}><summary>計畫管理</summary><div class="stack">
    <div class="row"><button class="btn secondary" data-action="api-history">計畫歷史</button>
    <button class="btn secondary" data-action="api-missed">檢查漏做</button></div>
    ${reasons.length ? "" : adjust}
    ${state.missedMessage ? `<p class="small" role="status">${escapeHtml(state.missedMessage)}</p>` : ""}
    </div></details>${reasons.length ? `<section class="card soft stack"><strong>建議更新計畫</strong>
      <ul>${reasons.map(r => `<li>${escapeHtml(studentPlanText(r))}</li>`).join("")}</ul>${adjust}</section>` : ""}`;
}

const historyTime = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", year: "numeric", month: "numeric",
  day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

async function historyDialog() {
  const records = await PlannerAPI.get("plans", Syllabus.userId());
  openDynamicModal(`<dialog class="modal-backdrop"><section class="modal course-picker stack"><div class="row-between"><h2 class="section-title">計畫歷史</h2>
    <button class="btn ghost" data-action="close-modal">關閉</button></div><div class="settings-links">
    ${records.map((r, i) => `<button data-action="${i === 0 ? "api-latest" : "api-version"}" data-id="${escapeHtml(r.plan_id)}"><span>
      <strong>${escapeHtml(r.from)} ～ ${escapeHtml(r.to)}</strong><small>${historyTime.format(new Date(r.created_at))} 建立（台灣時間）</small></span>
      ${i === 0 ? '<span class="status confirmed">目前版本</span>' : '<span aria-hidden="true">›</span>'}</button>`).join("")}
    </div></section></dialog>`);
}

const MedalProgress = (() => {
  const dateFormat = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit",
  });
  const date = (value = new Date()) => {
    const stamp = value ? new Date(value) : new Date(NaN);
    return Number.isFinite(stamp.getTime()) ? dateFormat.format(stamp) : "";
  };
  const shift = (day, days) => {
    const stamp = new Date(day + "T00:00:00Z");
    stamp.setUTCDate(stamp.getUTCDate() + days);
    return stamp.toISOString().slice(0, 10);
  };
  const key = () => "ncu-planner-medals-v1:" + Syllabus.userId();
  let fallback = {};
  function read() {
    try {
      return JSON.parse(localStorage.getItem(key())) || fallback[key()] || {};
    } catch {
      return fallback[key()] || {};
    }
  }

  function update(trackVisit = false) {
    const today = date();
    const record = read();
    const previous = JSON.stringify(record);
    if (trackVisit && document.visibilityState === "visible") {
      (record.visits ||= {})[today] = true;
    }
    if (state.plan && !state.historical && !state.needsRefresh) {
      const { tasks, schedule_blocks: blocks } = state.plan;
      const byId = new Map(tasks.map(task => [task.task_id, task]));
      const days = record.days ||= {};
      const examWins = record.exams ||= {};
      const scope = state.plan.schedule.scope;
      const lessonDays = new Map();
      if (today >= scope.from && today <= scope.to) days[today] ||= {};
      for (const block of blocks) {
        if (block.date > today || !byId.has(block.task_id)) continue;
        const task = byId.get(block.task_id);
        const day = days[block.date] ||= {};
        const completed = (task.completions || []).some(report =>
          (report.block_id === block.block_id || report.block_id === null) && date(report.completed_at) === block.date);
        const done = block.status === "done" && completed;
        if (block.status !== "cancelled" || Object.hasOwn(day, block.block_id)) {
          day[block.block_id] = done || day[block.block_id]?.done ? { done: true } : { done: false };
        }
        if (!done) continue;
        const entry = day[block.block_id];
        entry.course = task.course_key;
        const weekday = DAY_SEQUENCE[new Date(block.date + "T00:00:00Z").getUTCDay()];
        if (!lessonDays.has(weekday)) lessonDays.set(weekday, dailyAgenda(weekday).filter(item => item.type === "course"));
        const lessons = lessonDays.get(weekday);
        entry.gap ||= lessons.some(item => item.time.split("–")[1] <= block.start_time)
          && lessons.some(item => item.time.split("–")[0] >= block.end_time);
      }
      const exams = examMetadata.get(key());
      for (const [courseKey, groups] of completedAssessments(tasks)) {
        for (const exam of examData(exams, courseKey)) {
          if (exam.type !== "exam" || !["confirmed", "user_supplied"].includes(exam.date?.status)
              || !/^\d{4}-\d{2}-\d{2}$/.test(exam.date.value)) continue;
          const latest = groups.get(exam.id);
          if (latest && latest <= shift(exam.date.value, -3)) {
            examWins[JSON.stringify([courseKey, exam.id])] = true;
          }
        }
      }
    }
    if (JSON.stringify(record) !== previous) {
      fallback[key()] = record;
      try { localStorage.setItem(key(), JSON.stringify(record)); } catch { /* Storage is optional. */ }
    }
    return record;
  }

  const examMetadata = new Map();
  function examData(cache, courseKey) {
    return cache?.get(courseKey) || state.planningInput?.courses.find(course => course.course_key === courseKey)?.assessments || [];
  }

  function completedAssessments(tasks) {
    const groups = new Map();
    for (const task of tasks) {
      if (!task.assessment_id || ["cancelled", "superseded"].includes(task.status)) continue;
      if (!groups.has(task.course_key)) groups.set(task.course_key, new Map());
      const assessments = groups.get(task.course_key);
      if (!assessments.has(task.assessment_id)) assessments.set(task.assessment_id, []);
      assessments.get(task.assessment_id).push(task);
    }
    for (const [courseKey, assessments] of groups) {
      for (const [id, revision] of assessments) {
        const dates = revision.flatMap(task => (task.completions || []).map(value => date(value.completed_at)));
        if (!dates.length || dates.includes("") || revision.some(task => task.status !== "done" || !task.completions?.length)) {
          assessments.delete(id);
        } else {
          assessments.set(id, dates.sort().at(-1));
        }
      }
      if (!assessments.size) groups.delete(courseKey);
    }
    return groups;
  }

  function loadExamMetadata() {
    if (!state.plan || state.historical || state.needsRefresh) return;
    const currentKey = key();
    if (!examMetadata.has(currentKey)) examMetadata.set(currentKey, new Map());
    const cache = examMetadata.get(currentKey);
    for (const courseKey of completedAssessments(state.plan.tasks).keys()) {
      if (cache.has(courseKey)) continue;
      cache.set(courseKey, null);
      const userId = Syllabus.userId();
      Syllabus.resolveSection(courseKey).then(async section => {
        const query = new URLSearchParams({ semester: section.semester, serial_no: section.serialNo, user_id: userId });
        const response = await fetch("/api/v1/user-courses?" + query, { cache: "no-store" });
        if (!response.ok) throw new Error("無法讀取考試資料");
        const course = await response.json();
        cache.set(courseKey, course.assessments || []);
        if (key() !== currentKey) return;
        sync();
        if (state.route === "medals" && state.setupComplete && !document.querySelector('.modal-backdrop[open]')) render();
      }).catch(() => { cache.delete(courseKey); });
    }
  }

  function summarize(record) {
    const today = date();
    const visits = Object.keys(record.visits || {}).sort();
    let longest = 0, streak = 0, last = "";
    for (const day of visits) {
      streak = last && shift(last, 1) === day ? streak + 1 : 1;
      longest = Math.max(streak, longest);
      last = day;
    }
    if (last !== today && last !== shift(today, -1)) streak = 0;
    const weeks = new Map();
    const daily = Object.entries(record.days || {}).sort(([a], [b]) => b.localeCompare(a)).map(([day, report]) => {
      const blocks = Object.values(report);
      const finished = blocks.filter(block => block.done);
      if (finished.length) {
        const weekday = new Date(day + "T00:00:00Z").getUTCDay();
        const monday = shift(day, -(weekday + 6) % 7);
        weeks.set(monday, (weeks.get(monday) || 0) + 1);
      }
      return { day, count: blocks.length, full: !!blocks.length && blocks.every(block => block.done),
        gap: finished.some(block => block.gap), subjects: new Set(finished.map(block => block.course).filter(Boolean)).size };
    });
    return { streak, longest, daily, full: daily.filter(day => day.full).length,
      gaps: daily.filter(day => day.gap).length, subjects: daily.filter(day => day.subjects >= 3).length,
      weeks: [...weeks.values()].filter(count => count >= 3).length, exams: Object.keys(record.exams || {}).length };
  }
  function sync(trackVisit = false) {
    try { return update(trackVisit); }
    catch { return {}; }
  }
  return { update: sync, summarize, loadExamMetadata };
})();

function medalsPage() {
  MedalProgress.loadExamMetadata();
  const metrics = MedalProgress.summarize(MedalProgress.update());
  const badges = [
    ["今日事今日畢", metrics.full, [10, 30, 90], "天", "當天至少有一項讀書任務，而且全部完成。天數可分開累積。"],
    ["課間有成", metrics.gaps, [10, 25, 60], "天", "當天在兩堂課之間完成至少一個讀書時段。"],
    ["三科兼顧", metrics.subjects, [5, 15, 40], "天", "同一天完成至少 3 門不同科目的讀書任務。"],
    ["四週有序", metrics.weeks, [4, 8, 16], "週", "每週至少有 3 天完成讀書時段。週數可分開累積。"],
    ["考前從容", metrics.exams, [3, 6, 12], "場", "每場考試須有確認日期，且至少提早 3 天完成全部相關複習任務。"],
  ];
  const days = metrics.daily.map(({ day, count, full }) =>
    `<li><time datetime="${day}">${day}</time><span>${full ? "已完成" : count ? "未完成" : "無讀書任務"}</span></li>`).join("");
  const levels = [[7,"銅牌"], [30,"銀牌"], [120,"金牌"], [360,"深紫"], [1000,"冰藍"]];
  const level = levels.findLastIndex(([count]) => metrics.longest >= count);
  const next = levels[level + 1];
  const tierNames = ["銅牌", "銀牌", "金牌"];
  const cards = badges.map(([name, amount, goals, unit, rule], index) => {
    const tier = goals.findLastIndex(goal => amount >= goal);
    const nextGoal = goals[tier + 1];
    const progress = nextGoal ? `${amount}／${nextGoal} ${unit}` : `累積 ${amount} ${unit}`;
    return `
    <details class="card medal-card">
      <summary><span aria-hidden="true" class="medal-icon medal-icon-${index} ${tier < 0 ? "locked" : `medal-earned-${tier}`}"></span>
        <strong>${name}</strong><span>${tier < 0 ? progress : `${tierNames[tier]}・${progress}`}</span></summary>
      <p>銅／銀／金門檻　${goals.join("／")} ${unit}</p><p>${rule}</p>${index === 0 ? `<ul class="medal-days">${days || "<li>目前還沒有每日紀錄。</li>"}</ul>` : ""}
    </details>`;
  }).join("");
  return shell(`<section class="content stack-lg">
    <div><h1 class="page-title">獎牌</h1><p class="muted">你的每一分努力都值得被看見</p></div>
    <div class="medal-grid">${cards}<details class="card medal-card">
      <summary><span aria-hidden="true" class="medal-icon medal-tier-${Math.max(level, 0)}${level < 0 ? " locked" : ""}"></span>
        <strong>日日報到</strong><span>${level < 0 ? "未解鎖" : levels[level][1]}・目前連續 ${metrics.streak.toLocaleString("zh-TW")} 天</span></summary>
      <p>每天打開就算一天。最長紀錄 ${metrics.longest.toLocaleString("zh-TW")} 天${next ? `，下一階 ${next[0].toLocaleString("zh-TW")} 天` : ""}。</p>
      <p>連續報到門檻　${levels.map(([threshold]) => threshold.toLocaleString("zh-TW")).join("／")} 天</p>
    </details></div></section>`, "獎牌");
}
