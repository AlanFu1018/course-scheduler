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

function planReasonsDialog(plan) {
  const { schedule } = plan;
  const warnings = plan.data_warnings || {};
  const notes = plan.notes || [];
  const tasks = plan.tasks.filter(t => !["superseded", "skipped"].includes(t.status));
  const blocks = plan.schedule_blocks.filter(b => b.status !== "cancelled");
  const skipped = warnings.skipped_courses || [];
  const range = planRangeDetails({ startDate: schedule.scope.from, endDate: schedule.scope.to }, false);
  const version = state.historical ? "歷史版本" : "目前版本";
  const dateLabel = range.valid ? range.label.split("，")[0] : "";
  const visibleText = value => escapeHtml(studentPlanText(value));
  const list = items => `<ul class="reasons-list">${items.map(s => `<li>${visibleText(s)}</li>`).join("")}</ul>`;
  const issues = new Set(notes.flatMap(n => n.issues || []));
  for (const task of tasks) {
    if (task.pending_reason && !notes.some(n => n.issue_task_ids?.includes(task.task_id))
      && ![...issues].some(s => s.startsWith(task.title + "（") && s.includes(task.pending_reason))) {
      issues.add(task.title + "：" + task.pending_reason);
    }
  }
  // Current plans embed the dated batch summaries in schedule.summary. Older plans may store them only in notes.
  const summary = schedule.summary || "";
  const reasons = new Set(summary.split(/\r?\n/).filter(Boolean));
  for (const note of notes) {
    if (note.summary && !summary.includes(note.summary)) reasons.add(note.summary);
  }
  for (const item of schedule.allocation || []) {
    if (item.reason) reasons.add(courseName(item.course_key) + "：" + item.reason);
  }
  const explained = new Set((schedule.allocation || []).filter(item => item.reason).map(item => item.course_key));
  const placed = new Set(blocks.map(block => block.task_id));
  for (const task of tasks) {
    if (placed.has(task.task_id) && task.reason && !explained.has(task.course_key)) {
      reasons.add(courseName(task.course_key) + "：" + task.reason);
      explained.add(task.course_key);
    }
  }
  const lines = [...reasons];
  const reminders = [];
  function reminder(label, name, detail) {
    reminders.push(`<li><span class="reason-badge">${label}</span> ${visibleText(name)}：${visibleText(detail)}</li>`);
  }
  for (const course of skipped) {
    const problems = courseProblems(course.course_key, course).map(p => p.message);
    reminder("略過", course.name || courseName(course.course_key), problems.join("、") || skippedReason(course));
  }
  for (const [entries, label] of [[warnings.excluded_assessments, "評量略過"], [warnings.adjusted_fields, "資料修正"], [warnings.ignored_mastery, "掌握度"]]) {
    for (const entry of entries || []) {
      const name = courseName(entry.course_key);
      const text = studentPlanText(entry.reason);
      reminder(label, name, text.startsWith(name + "：") ? text.slice(name.length + 1) : text);
    }
  }
  const stats = [["期間", range.valid ? range.days + " 天" : "—"], ["任務", tasks.length + " 項・" + blocks.length + " 段"],
    ["略過", new Set(skipped.map(c => c.course_key)).size + " 門"]];
  return `<dialog class="modal-backdrop reasons-backdrop" aria-modal="true"><section class="modal reasons-dialog">
    <div class="picker-handle" aria-hidden="true"></div>
    <header class="reasons-header"><div><div class="eyebrow">排程依據</div><h2>這份計畫是怎麼排的</h2><p>${[dateLabel, version].filter(Boolean).join("・")}</p></div>
    <button type="button" class="dialog-close" aria-label="關閉" data-action="close-modal">${uiIcon("M6 6l12 12M18 6L6 18")}</button></header>
    <div class="reasons-body"><dl class="reason-stats">${stats.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join("")}</dl>
    <section class="reason-allocation"><h3>怎麼分配的</h3>${lines.length ? list(lines.slice(0, 3)) : "<p>這份計畫沒有分配說明。</p>"}
    ${lines.length > 3 ? `<details><summary>更多分配說明（${lines.length - 3} 則）</summary>${list(lines.slice(3))}</details>` : ""}</section>
    ${issues.size ? `<details class="reason-group"><summary>待排原因<span class="reason-badge">${issues.size} 則</span></summary>${list([...issues])}</details>` : ""}
    ${reminders.length ? `<details class="reason-group" open><summary>逐科資料提醒<span class="reason-badge">${reminders.length} 則</span></summary><ul class="reason-reminders">${reminders.join("")}</ul></details>` : ""}
    </div><footer class="reasons-footer"><button type="button" class="btn primary" data-action="close-modal">我看完了</button></footer></section></dialog>`;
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

function blockCompletionPercent(block) {
  return block.completion_percent ?? (block.status === 'done' ? 100 : 0);
}

function taskCompletionPercent(task, activeBlocks) {
  const reports = task.completions || [];
  const latest = reports.findLast(c => c.cumulative_completion_percent != null || c.block_completion_percent != null);
  if (latest?.cumulative_completion_percent != null) return latest.cumulative_completion_percent;
  if (task.status === 'done') return 100;
  const blocks = activeBlocks || taskBlocks(task.task_id).filter(b => b.status !== 'cancelled');
  const contributions = new Map();
  for (const report of reports) {
    if (report.block_id && report.block_completion_percent != null) {
      contributions.set(report.block_id, (report.estimated_minutes ?? 0) * report.block_completion_percent);
    }
  }
  for (const block of blocks) {
    const duration = minutesFromClock(block.end_time) - minutesFromClock(block.start_time);
    contributions.set(block.block_id, duration * blockCompletionPercent(block));
  }
  const total = [...contributions.values()].reduce((sum, value) => sum + value, 0);
  return Math.min(99, Math.round(total / Math.max(1, task.estimate.minutes)));
}

function canReportProgress(task) {
  return !state.historical && !state.needsRefresh && !['skipped', 'superseded'].includes(task.status);
}

function progressReportForm(task, block, minutes, submitted) {
  const progressField = block ? 'block_completion_percent' : 'cumulative_completion_percent';
  const value = submitted[progressField] ?? (block ? blockCompletionPercent(block) : taskCompletionPercent(task));
  const history = (task.completions || []).filter(c => !block || c.block_id === block.block_id);
  const latestValue = (name, fallback) => {
    if (Object.hasOwn(submitted, name)) return submitted[name] ?? '';
    if (block && history.length) return history.at(-1)[name] ?? '';
    return history.findLast(c => c[name] != null)?.[name] ?? fallback;
  };
  const ratings = [
    ['difficulty', '實際難度', ['很輕鬆', '容易', '普通', '有挑戰', '很困難']],
    ['understanding', '理解程度', ['還不懂', '有點懂', '大致懂', '很清楚', '能教別人']],
  ];
  const fields = ratings.map(([name, label, choices]) => {
    let selected = latestValue(name, 3);
    if (selected && typeof selected === 'object') {
      const scores = Object.values(selected);
      selected = selected._all ?? Math.round(scores.reduce((sum, n) => sum + n, 0) / scores.length);
    }
    return `<label class="field"><span>${label} <small>1 低 – 5 高</small></span>
      <select name="${name}"><option value="" ${selected === '' ? 'selected' : ''}>不填寫</option>${choices.map((text, i) => `<option value="${i + 1}" ${i + 1 === Number(selected) ? 'selected' : ''}>${i + 1}・${text}</option>`).join('')}</select></label>`;
  }).join('');
  const actual = latestValue('actual_minutes', minutes);
  return `<form id="api-progress" class="stack" data-block="${escapeHtml(block?.block_id || '')}" data-request-id="${escapeHtml(submitted.request_id || crypto.randomUUID())}">
      <div class="field report-duration"><label for="actual-minutes">${block ? '這次實際讀了幾分鐘？' : '剩下的部分實際讀了幾分鐘？'}</label>
        <div class="minute-stepper"><button type="button" class="btn secondary" data-action="change-minutes" data-delta="-5" aria-label="減少五分鐘">−</button>
          <label class="report-minutes-value"><input id="actual-minutes" type="number" inputmode="numeric" aria-label="實際分鐘" name="actual_minutes" min="1" max="1440" step="1" value="${escapeHtml(actual)}"><span>分鐘</span></label>
          <button type="button" class="btn secondary" data-action="change-minutes" data-delta="5" aria-label="增加五分鐘">＋</button></div>
        <small>${block ? '已預填這段的長度，可改 1–1440 分鐘' : '可依實際情況調整為 1–1440 分鐘'}</small></div>
      <div class="report-ratings">${fields}</div>
      <div class="report-percent"><div><label for="report-progress-value">完成度</label> <output for="report-progress-value" aria-hidden="true">${escapeHtml(value)}%</output></div>
        <input id="report-progress-value" type="range" name="${progressField}" data-progress-slider min="0" max="100" step="1" value="${escapeHtml(value)}"></div>
    </form>`;
}

function syncProgressInput(slider) {
  const form = slider.form;
  const display = slider.value + '%';
  form.querySelector('.report-percent output').value = display;
  slider.setAttribute('aria-valuetext', display);
  const done = slider.value === '100';
  form.elements.report_submit.textContent = done
    ? (form.dataset.block ? '確認已完成這一段' : '確認已完成整項任務') : '紀錄進度';
}

function apiTaskCard(task, progressRow = false) {
  const blocks = taskBlocks(task.task_id).filter(b => b.status !== "cancelled");
  const next = blocks.find(b => b.status !== "done") || blocks[0];
  const overdue = task.status === "missed" && task.deadline < dateInputValue();
  const status = overdue ? "已逾期" : escapeHtml(statusText(task.status));
  const percent = taskCompletionPercent(task, blocks);
  const progress = `<span>累計完成 ${percent}%</span><span class="mini-progress" aria-hidden="true"><span style="width:${percent}%"></span></span>`;
  const reportButton = canReportProgress(task)
    ? `<button class="btn secondary small-btn task-report" type="button" data-action="progress-report" data-id="${escapeHtml(task.task_id)}">回報進度</button>` : "";
  if (progressRow) return `<article class="task compact progress-task ${task.status === "done" ? "done" : ""}"><button class="task-main" data-action="api-detail" data-id="${escapeHtml(task.task_id)}">
    <span class="task-time">${next ? shortDateLabel(parseDateInput(next.date)) + " " + escapeHtml(next.start_time) : "尚未排入"}</span>
    <span class="task-description"><strong>${escapeHtml(studentPlanText(task.title))}</strong><small>${escapeHtml(courseName(task.course_key))}</small></span>
    <small class="task-estimate">≈ ${escapeHtml(task.estimate.minutes)} 分鐘</small><small class="task-segments">${progress}</small>
    <span class="task-state">${status}</span></button>${reportButton}</article>`;
  return `<article class="task compact ${task.status === "done" ? "done" : ""}"><button class="task-main" data-action="api-detail" data-id="${escapeHtml(task.task_id)}">
    <span class="task-time">${next ? shortDateLabel(parseDateInput(next.date)) + "<br>" + escapeHtml(next.start_time) : "待排時間"}</span>
    <span><strong>${escapeHtml(studentPlanText(task.title))}</strong><small>${escapeHtml(courseName(task.course_key))}・${escapeHtml(task.estimate.minutes)} 分鐘</small>
    <small class="task-segments">${progress}</small></span><span class="task-labels"><span class="task-state">${status}</span></span></button>${reportButton}</article>`;
}

function reportable(task, block) {
  return !state.historical && !state.needsRefresh && !["done", "skipped", "superseded"].includes(task.status)
    && (!block || !["done", "cancelled"].includes(block.status));
}

function taskScopeLabel(task) {
  const course = state.planningInput?.courses.find(c => c.course_key === task.course_key);
  const catalog = course?.chapters ?? Object.values(state.importedSections).find(s => s.course_key === task.course_key)
    ?.syllabus?.course?.textbook?.chapters ?? [];
  const titles = catalog.filter(c => task.chapters?.includes(c.id) && c.title && c.title !== c.id).map(c => c.title);
  return titles.join("、") || studentPlanText(task.title);
}

function overdueTaskFields(task, deadline = "") {
  if (!canReportProgress(task) || task.status !== "missed" || task.deadline >= dateInputValue()) return "";
  const end = state.planningInput?.courses.find(c => c.course_key === task.course_key)?.end_date;
  const id = task.task_id;
  return `<div class="card warning stack"><strong>任務已逾期</strong><button class="btn secondary" data-action="api-skip" data-id="${escapeHtml(id)}">跳過任務</button>
      <label class="field">延後期限<input id="extend-date" type="date" value="${escapeHtml(deadline)}" required min="${dateInputValue()}" max="${escapeHtml(end || "")}"></label>
      <button class="btn secondary" data-action="api-extend" data-id="${escapeHtml(id)}">延後期限</button></div>`;
}

function taskDetailsDialog(id) {
  const task = state.plan.tasks.find(t => t.task_id === id);
  if (!task) return;
  const slots = taskBlocks(id).filter(b => b.status !== "cancelled" || b.released_by_completion);
  const planned = slots.filter(b => b.status !== "cancelled");
  const editable = canReportProgress(task);
  const next = planned.find(b => b.status !== "done");
  const stats = [
    ["總長", task.estimate.minutes + " 分"],
    ["進度", planned.filter(b => b.status === "done").length + " / " + planned.length + " 段"],
    ["截止", shortDateLabel(parseDateInput(task.deadline))],
  ];
  openDynamicModal(`<dialog class="modal-backdrop"><section class="modal task-details-panel"><header class="settings-heading"><div><span class="eyebrow">任務詳情</span>
    <h2>${escapeHtml(studentPlanText(task.title))}</h2><span class="report-course">■ ${escapeHtml(courseName(task.course_key))}</span></div>${dialogCloseButton()}</header>
    <div class="task-details-body"><div class="task-facts">${stats.map(([label, value]) => `<div><small>${label}</small><strong>${escapeHtml(value)}</strong></div>`).join("")}</div>
    <div class="task-scope-note"><strong>本次範圍：${escapeHtml(taskScopeLabel(task))}</strong>${task.reason ? `<p>${escapeHtml(studentPlanText(task.reason))}</p>` : ""}</div>
    <h3>${editable && slots.length ? "選一段回報" : "排定時段"}</h3>
    ${slots.map((block, i) => `<div class="detail-slot"><div><strong>第 ${i + 1} 段・${escapeHtml(shortDateLabel(parseDateInput(block.date)) + " " + blockTime(block))}</strong>
      <small>${block.released_by_completion ? "已釋出" : block === next ? "下一段" : escapeHtml(statusText(block.status))}${block.completion_percent != null ? "・" + blockCompletionPercent(block) + "%" : ""}</small></div>
      ${editable ? `<button type="button" class="btn ${block === next ? "primary" : "secondary"} small-btn" data-action="api-detail" data-id="${escapeHtml(id)}" data-block="${escapeHtml(block.block_id)}">回報這段</button>` : ""}</div>`).join("") || '<p>尚無排定時段</p>'}
    ${overdueTaskFields(task)}${state.needsRefresh ? '<button class="btn primary" data-action="api-latest">載入最新計畫</button>' : ""}</div>
    <footer>${editable ? `<button type="button" class="btn ghost" data-action="progress-report" data-id="${escapeHtml(id)}">回報整項任務</button>` : ""}<button type="button" class="btn secondary" data-action="close-modal">關閉</button></footer></section></dialog>`);
}

function apiTaskDialog(id, blockId, submitted = {}, returnBlock = '') {
  const task = state.plan.tasks.find(t => t.task_id === id);
  if (!task) return;
  const all = taskBlocks(id);
  const blocks = all.filter(b => b.status !== "cancelled");
  const block = all.find(b => b.block_id === blockId);
  if (blockId && !block) { showToast('此時段已變更，請重新選擇。'); return; }
  const duration = b => minutesFromClock(b.end_time) - minutesFromClock(b.start_time);
  const slots = all.filter(b => b.status !== 'cancelled' || b.released_by_completion || b === block);
  const index = block ? slots.indexOf(block) : -1;
  const percent = taskCompletionPercent(task, blocks);
  const minutes = Math.min(1440, Math.max(1, block ? duration(block) : Math.round(task.estimate.minutes * (100 - percent) / 100)));
  const editable = canReportProgress(task);
  const scopeLabel = taskScopeLabel(task);
  const dateTime = b => shortDateLabel(parseDateInput(b.date)) + " " + blockTime(b);
  openDynamicModal(`<dialog class="modal-backdrop"><section class="modal course-picker report-dialog progress-task-dialog" data-report-mode="${block ? 'block' : 'whole'}">
    <header class="report-header"><div><div class="eyebrow">${!editable ? '任務詳情' : block ? '回報這個時段' : '回報整項任務'}</div>
    <h2 class="section-title">${escapeHtml(studentPlanText(task.title))}</h2>
    <span class="report-course">■ ${escapeHtml(courseName(task.course_key))}${block ? '' : '・總長 ' + escapeHtml(task.estimate.minutes) + ' 分'}</span></div>
    <button type="button" class="dialog-close" data-action="close-modal" aria-label="關閉">${uiIcon("M6 6l12 12M18 6L6 18")}</button></header>
    <div class="report-body">${block ? `<section class="report-scope"><div class="report-scope-info">
      <div><small>這次完成的範圍</small><strong>${escapeHtml(scopeLabel)}</strong></div>
      <div><strong>${escapeHtml(dateTime(block))}</strong><span>整項總長 <b>${escapeHtml(task.estimate.minutes)} 分</b></span></div></div>
      <div class="report-segments"><span class="report-segment-track" aria-hidden="true">${slots.map(b => `<i${b === block ? ' class="current"' : ''}></i>`).join('')}</span><span>第 ${index + 1} / ${slots.length} 段</span></div></section>` :
      `<section class="report-scope whole-scope-list"><strong>本次範圍：${escapeHtml(scopeLabel)}</strong>
      ${slots.map((b, i) => `<div class="whole-scope-row"><span>${b.status === 'done' ? '✓' : '○'} 第 ${i + 1} 段・${escapeHtml(dateTime(b))}</span>${b.released_by_completion && b.status === 'cancelled' && editable
        ? `<button type="button" class="btn ghost small-btn" data-action="api-detail" data-id="${escapeHtml(id)}" data-block="${escapeHtml(b.block_id)}">已釋出・查看時段</button>`
        : `<span>${escapeHtml(statusText(b.status))}</span>`}</div>`).join('') || '<span>尚無排定時段</span>'}</section>`}
    ${state.needsRefresh ? '<button class="btn primary" data-action="api-latest">載入最新計畫</button>' : ""}
    ${!editable ? `<p>完成度 ${block ? blockCompletionPercent(block) : percent}%</p>` : ''}
    ${overdueTaskFields(task, submitted.deadline)}
    ${editable ? progressReportForm(task, block, minutes, submitted) : ''}</div>
    <footer class="report-actions">${editable && (block || returnBlock) ? `<button type="button" class="btn ghost report-switch" form="api-progress" data-action="${block ? 'progress-full' : 'report-block'}" data-id="${escapeHtml(id)}" data-block="${escapeHtml(block?.block_id || returnBlock)}">${block ? '改成回報整項任務' : '改成只回報單一時段'}</button>` : ''}
    <div class="report-buttons"><button type="button" class="btn secondary" data-action="close-modal">${editable ? '取消' : '關閉'}</button>
    ${editable ? `<button type="submit" form="api-progress" name="report_submit" class="btn primary" data-action="api-progress-report" data-id="${escapeHtml(id)}" data-block="${escapeHtml(block?.block_id || '')}" data-return-block="${escapeHtml(returnBlock)}">紀錄進度</button>` : ''}</div></footer>
    </section></dialog>`);
  const progressInput = document.querySelector('#api-progress [data-progress-slider]');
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
  const interval = d => `<div class="draft-interval"><strong>${escapeHtml(d.from === d.to ? d.from || "整個規劃期間" : [d.from, d.to].filter(Boolean).join(" ～ "))}</strong>
    <div class="draft-balance"><span>需要 <b>${escapeHtml(d.required_minutes)} 分</b></span><span>可用 <b>${escapeHtml(d.available_minutes)} 分</b></span><span>缺 <b>${escapeHtml(d.missing_minutes)} 分</b></span></div>
    <div class="draft-bar" aria-hidden="true"><i style="width:${Math.min(100, 100 * d.available_minutes / Math.max(1, d.required_minutes))}%"></i></div>
    ${d.courses?.length ? `<div class="draft-affected"><small>受影響的任務${d.task_ids?.length ? "・" + d.task_ids.length + " 項" : ""}</small>
    ${d.courses.map(c => `<strong>${escapeHtml(c.name || courseName(c.course_key))}${c.minutes == null ? "" : "・" + escapeHtml(c.minutes) + " 分鐘"}</strong>`).join("")}</div>` : ""}
    ${d.reason ? `<small>${escapeHtml(studentPlanText(d.reason))}</small>` : ""}</div>`;
  const gap = Math.max(draft.overall?.missing_minutes || 0, ...(draft.overall?.intervals || []).map(d => d.missing_minutes), ...draft.short_term.map(d => d.missing_minutes));
  const shortages = draft.short_term || [];
  return `<header><span class="eyebrow">計畫草稿・時間不足</span><h1 class="page-title">時間不夠，選一個方式處理</h1></header>
    <section class="draft-layout"><div class="stack"><section class="card warning stack"><h2 class="section-title">還差 ${gap} 分鐘</h2>
    ${draft.overall ? "<h3>整體時間不足</h3>" + interval(draft.overall) + (draft.overall.intervals || []).map(interval).join("") : ""}
    ${shortages.map(d => `<div class="draft-interval"><h3>短期時間不足</h3>${interval(d)}</div>`).join("")}</section>
    ${planWarnings(draft.data_warnings, true)}</div><div class="card stack draft-decisions"><h3>怎麼處理？</h3>
    ${shortages.map((d, i) => d.suggestions?.add_time?.availability_rule ? `<button class="btn secondary" data-action="exception-rule" data-index="${i}"><strong>只在這幾天多開時段${shortages.length > 1 ? "・" + escapeHtml(d.from) : ""}</strong><small>設定非常時期，到期自動恢復平常週表</small></button>` : "").join("")}
    <button class="btn secondary" data-action="back-availability"><strong>修改平常時段與偏好</strong><small>調整每週可讀時間、每日上限或單次長度</small></button>
    <button class="btn secondary" data-action="draft-accept"><strong>接受待排任務</strong><small>計畫立即可用，剩餘任務可在進度頁查看</small></button>
    <button class="btn primary" data-action="draft-reschedule">依目前設定重排草稿</button>
    </div></section>`;
}

function weekComparison(usual, replacement) {
  const slots = [...usual, ...replacement];
  const start = Math.min(18 * 60, ...slots.map(s => Math.floor(minutesFromClock(s.start_time) / 60) * 60));
  const end = 24 * 60;
  const track = ranges => `<span class="period-track" aria-hidden="true">${ranges.map(s => {
    const from = minutesFromClock(s.start_time), to = minutesFromClock(s.end_time);
    return `<i style="left:${100 * (from - start) / (end - start)}%;width:${100 * Math.max(0, to - from) / (end - start)}%"></i>`;
  }).join("")}</span>`;
  return `<div class="period-axis"><span>${clockFromMinutes(start)}</span><span>24:00</span></div>` + DAYS.map(([, label], i) => {
    const normal = daySlots(usual, i + 1), period = daySlots(replacement, i + 1);
    return `<div class="period-row"><button type="button" class="btn ghost small-btn" data-action="edit-exception-day" data-index="${i + 1}" aria-label="編輯週${label}的可讀時段">週${label}</button><div><small>平常　${slotSummary(normal)}</small>${track(normal)}
      <small>這段期間　${slotSummary(period)}</small>${track(period)}</div></div>`;
  }).join("");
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
  openDynamicModal(`<dialog class="modal-backdrop" aria-label="設定非常時期時段"><form id="exception-form" class="modal course-picker">
    <header class="row-between"><div><span class="eyebrow">非常時期</span><h2 class="section-title">設定非常時期時段</h2>
    <p>從開始日到結束日，這份每週時段會取代平常時段。結束後恢復平常時段。</p></div><button class="dialog-close" aria-label="關閉" type="button" data-action="close-modal">${uiIcon("M6 6l12 12M18 6L6 18")}</button></header>
    <div class="exception-body"><div class="stack">
    <div class="custom-activity-times"><label class="field">開始日期<input type="date" required id="exception-from" value="${escapeHtml(suggestion.valid_from)}"></label>
    <label class="field">結束日期<input type="date" required id="exception-to" value="${escapeHtml(suggestion.valid_to)}"></label></div>
    <label class="field">每日上限（分鐘）<input id="exception-cap" type="number" min="1" max="1440" value="${escapeHtml(suggestion.daily_max_minutes ?? permanent.daily_max_minutes)}"></label>
    ${slotsEditor(permanent.weekly_slots, "exception")}</div>
    <section class="period-comparison"><h3>平常與非常時期對照</h3><div data-period-preview>${weekComparison(permanent.weekly_slots, permanent.weekly_slots)}</div></section></div>
    <footer class="exception-actions"><button class="btn secondary" type="button" data-action="close-modal">取消</button>
    <button class="btn primary" type="submit" data-action="save-exception" data-index="${index}">儲存並重排</button></footer></form></dialog>`);
  const weekday = parseDateInput(suggestion.valid_from)?.getDay();
  const initiallyOpen = document.querySelector(`#exception-form [data-slot-day="${weekday === 0 ? 7 : weekday}"]`);
  if (initiallyOpen) initiallyOpen.open = true;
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

const taipeiClock = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Taipei", hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
let todayClockTimer;

function scheduleTodayClock() {
  clearTimeout(todayClockTimer);
  if (!document.hidden && app.querySelector(".today-dashboard")) {
    todayClockTimer = setTimeout(refreshTodayClock, 60_000 - Date.now() % 60_000);
  }
}

function refreshTodayClock() {
  const dashboard = app.querySelector(".today-dashboard");
  if (dashboard && !document.hidden) {
    const now = new Date();
    const clock = taipeiClock.format(now);
    const display = dashboard.querySelector("time[data-today-clock]");
    if (dashboard.dataset.date !== dateInputValue(dateForOffset(0, now)) ||
        clock < display.dateTime || clock >= dashboard.dataset.nextChange) {
      const focus = dashboard.contains(document.activeElement) && buttonSelector(document.activeElement);
      dashboard.outerHTML = todayDashboard(now);
      if (focus) app.querySelector(focus)?.focus({ preventScroll: true });
    } else if (clock !== display.dateTime) {
      display.dateTime = clock;
      display.textContent = clock;
    }
  }
  scheduleTodayClock();
}

function todayCard(item, status) {
  const { block, task } = item;
  const segments = block ? taskBlocks(block.task_id).filter(b => b.status !== "cancelled") : [];
  const label = block ? "■ " + courseName(task.course_key) : item.type === "course" ? "■ 課程" : "◆ 固定行程";
  const duration = minutesFromClock(item.end) - minutesFromClock(item.start);
  return `<section class="next-task-card"><div class="next-task-copy"><span class="eyebrow">${status}</span>
    <div class="task-time">${escapeHtml(item.start)}<span>–</span>${escapeHtml(item.end)}</div>
    <h2>${escapeHtml(item.title)}</h2><div class="next-task-meta"><span class="task-course">${escapeHtml(label)}</span>
    <span>${block ? `第 ${segments.indexOf(block) + 1} / ${segments.length} 段・` : ""}${duration} 分鐘</span></div></div>
    ${block ? `<button class="btn primary" data-action="next-block" data-id="${escapeHtml(task.task_id)}" data-block="${escapeHtml(block.block_id)}">查看這段安排</button>` : ""}</section>`;
}

function apiToday() {
  return shell(todayDashboard(new Date()), "今日安排");
}

function todayDashboard(now) {
  const plan = state.plan;
  const day = dateForOffset(0, now);
  const date = dateInputValue(day);
  const clock = taipeiClock.format(now);
  const blocks = plan.schedule_blocks.filter(b => b.date === date && b.status !== "cancelled");
  const tasks = new Map(plan.tasks.map(t => [t.task_id, t]));
  const items = dailyAgenda(dayKeyForDate(day), date).filter(i => i.type === "course" || i.type === "custom").map(item => {
    const [start, end] = item.time.split("–");
    return { ...item, start, end };
  });
  for (const block of blocks) {
    const task = tasks.get(block.task_id);
    items.push({ type: "study", start: block.start_time, end: block.end_time, block, task,
      title: studentPlanText(task?.title || "讀書時段") });
  }
  items.sort((a, b) => a.start.localeCompare(b.start));
  const eligible = state.historical || state.needsRefresh ? [] : items.filter(item =>
    !item.block || (item.task && reportable(item.task, item.block)));
  const remaining = eligible.filter(item => clock < item.end);
  let featured = remaining.filter(item => item.start <= clock);
  let status = "進行中";
  if (!featured.length) {
    const unfinished = eligible.find(item => item.block && item.end <= clock);
    if (unfinished) {
      featured = [unfinished];
      status = "尚未完成";
    } else {
      featured = remaining.filter(item => item.start === remaining[0].start);
      status = "接下來";
    }
  }
  const nextChange = remaining.reduce((soonest, item) => {
    const boundary = item.start > clock ? item.start : item.end;
    return boundary < soonest ? boundary : soonest;
  }, "24:00");
  const done = blocks.filter(b => b.status === "done").length;
  const tomorrowDay = dateForOffset(1, now);
  const tomorrow = dateInputValue(tomorrowDay);
  const tomorrowSlots = plan.schedule_blocks.filter(b => b.date === tomorrow && b.status !== "cancelled").length;
  const allReported = blocks.length > 0 && done === blocks.length;
  const reportedMinutes = blocks.map(b => tasks.get(b.task_id)?.completions?.findLast(c => c.block_id === b.block_id)?.actual_minutes);
  const dayNote = allReported
    ? (reportedMinutes.every(n => Number.isFinite(n)) ? `實際讀了 ${reportedMinutes.reduce((sum, n) => sum + n, 0)} 分鐘。` : `今天的 ${done} 個讀書時段都已回報。`)
    : (tomorrowSlots ? `明天 ${shortDateLabel(tomorrowDay)} 有 ${tomorrowSlots} 段讀書時間。` : "可以從每週計畫查看其他天的安排。");
  const hero = featured.length ? featured.map(item => todayCard(item, status)).join("")
    : `<section class="dashboard-empty card ${allReported ? "all-reported" : ""}">
      <span class="empty-symbol" aria-hidden="true">${uiIcon(allReported ? "m5 12 4 4L19 6" : "M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0")}</span>
      <h2>${state.historical ? "正在查看歷史計畫" : state.needsRefresh ? "請載入最新計畫，確認回報結果。" : allReported ? "今天的讀書都回報完了" : items.length ? "今天接下來沒有其他安排" : "今天沒有安排"}</h2>
      ${!state.historical && !state.needsRefresh ? `<p>${escapeHtml(dayNote)}</p>` : ""}
      ${state.needsRefresh ? '<button class="btn primary" data-action="api-latest">載入最新計畫</button>' : allReported && tomorrow >= plan.schedule.scope.from && tomorrow <= plan.schedule.scope.to ? '<button class="btn secondary" data-action="tomorrow-plan">查看明天的安排</button>'  : '<button class="btn secondary" data-nav="calendar">查看每週計畫</button>'}</section>`;
  const agenda = items.map(item => {
    const badge = featured.includes(item) ? status : "";
    if (!item.block) return agendaRow(item, badge);
    const b = item.block;
    return `<button class="agenda-row study ${badge ? "current" : ""}" data-action="api-detail" data-id="${escapeHtml(b.task_id)}" data-block="${escapeHtml(b.block_id)}">
      <span class="agenda-time">${escapeHtml(b.start_time)}<span class="agenda-end">–${escapeHtml(b.end_time)}</span></span><span class="agenda-copy">
      <strong>${escapeHtml(item.title)}</strong><small>● 讀書・${escapeHtml(courseName(item.task?.course_key))}</small></span>
      <span class="agenda-status">${b.status === "done" ? '<span class="status confirmed" role="status">這段已回報</span>' : badge || escapeHtml(statusText(b.status || "planned"))}</span></button>`;
  }).join("");
  const counts = new Map();
  for (const block of plan.schedule_blocks) {
    if (block.status !== "cancelled") counts.set(block.date, (counts.get(block.date) || 0) + 1);
  }
  const week = currentWeekDays(day).map(day => {
    const key = dateInputValue(day.date);
    return `<div ${key === date ? 'aria-current="date"' : ""}><span>${day.label}</span><strong>${counts.get(key) || 0}</strong></div>`;
  }).join("");
  const assessments = selectedSections().flatMap(section => datedAssessments(section)
    .filter(item => item.date >= date).map(item => ({ section, item })))
    .sort((a, b) => a.item.date.localeCompare(b.item.date)).slice(0, 3);
  const upcoming = assessments.map(({ section, item }) => {
    const due = parseDateInput(item.date);
    if (!due) return "";
    return `<div class="upcoming-item"><time datetime="${escapeHtml(item.date)}"><small>${due.getMonth() + 1} 月</small><strong>${due.getDate()}</strong></time>
      <div><strong>${escapeHtml(item.title || "評量")}</strong><small>${escapeHtml(section.name)}${item.weight == null ? "" : "・" + escapeHtml(item.weight) + "%"}</small></div></div>`;
  }).join("");
  return `<section class="content today-dashboard today-layout" data-date="${date}" data-next-change="${nextChange}"><div class="today-main stack-lg">
    <header class="today-heading"><div><span class="eyebrow"><span class="today-heading-desktop">${escapeHtml(fullDateLabel(day))}・</span>台灣時間 <time data-today-clock datetime="${clock}">${clock}</time></span>
      <h1 class="page-title"><span class="today-heading-desktop">今日安排</span><span class="today-heading-mobile">${escapeHtml(fullDateLabel(day))}</span></h1></div>
      <div class="today-count" ${blocks.length ? "" : "hidden"}><span aria-hidden="true" class="mini-progress"><span style="width:${blocks.length ? 100 * done / blocks.length : 0}%"></span></span>
        <strong>${done} / ${blocks.length} 段<span class="today-heading-desktop">完成</span></strong><small>今天已完成</small></div></header>${hero}
    <section class="stack daily-agenda-section"><header class="row-between" ${items.length ? "" : "hidden"}><h2 class="section-title">今日行程</h2><small>${items.length} 項・依時間排序</small></header>
      ${agenda ? `<div class="daily-agenda">${agenda}</div>` : '<p class="card no-agenda">今日行程：<strong>沒有上課或固定行程</strong></p>'}</section></div>
    <aside class="today-side stack"><section class="card stack"><header class="row-between"><h2 class="section-title">本週</h2><button class="btn ghost" data-nav="calendar">看週表</button></header>
      <div class="today-week">${week}</div><small>數字代表當天的讀書段數</small></section>
      <section class="card stack"><h2 class="section-title">即將到來的評量</h2>${upcoming || "<small>目前沒有已定日期的評量。</small>"}</section></aside></section>`;
}

function apiProgress() {
  const { tasks, schedule_blocks } = state.plan;
  const done = tasks.filter(t => t.status === "done").length;
  const blocks = schedule_blocks.filter(b => b.status !== "cancelled");
  const minutes = tasks.reduce((sum, task) => {
    const byBlock = new Map();
    let wholeMinutes = 0;
    for (const report of task.completions || []) {
      if (report.block_id) byBlock.set(report.block_id, report.actual_minutes ?? 0);
      else wholeMinutes += report.actual_minutes ?? 0;
    }
    return sum + wholeMinutes + [...byBlock.values()].reduce((a, b) => a + b, 0);
  }, 0);
  const metrics = MedalProgress.summarize(MedalProgress.update());
  const scope = state.plan.schedule.scope;
  return shell(`<section class="content progress-page${tasks.length ? "" : " empty-progress-page"}"><div class="stack-lg">
    <header class="row-between"><div><div class="eyebrow">${escapeHtml(scope.from)} – ${escapeHtml(scope.to)}</div>
    <h1 class="page-title">學習進度</h1></div><button type="button" class="btn secondary progress-medals-link" data-nav="medals">獎牌</button></header>
    <section class="review-metrics"><div class="metric-card"><span>已完成任務</span><strong>${done}／${tasks.length} 項</strong>
    <div class="mini-progress"><span style="width:${tasks.length ? done / tasks.length * 100 : 0}%"></span></div></div>
    <div class="metric-card"><span>已完成時段</span><strong>${blocks.filter(b => b.status === "done").length}／${blocks.length} 段</strong>
    <div class="mini-progress"><span style="width:${blocks.length ? blocks.filter(b => b.status === "done").length / blocks.length * 100 : 0}%"></span></div></div>
    <div class="metric-card"><span>已回報的實際時間</span><strong>${minutes} 分鐘</strong></div></section>
    <section class="progress-tasks card stack"><h2 class="section-title">全部任務</h2>
    ${tasks.length ? '<div class="progress-task-head" aria-hidden="true"><span>時間</span><span>任務</span><span>預估</span><span>完成度</span><span>狀態</span></div>' + tasks.map(task => apiTaskCard(task, true)).join("") : '<div class="dashboard-empty card"><span class="empty-symbol" aria-hidden="true">' + uiIcon(navigation[3][2]) + '</span><h2>還沒有任務</h2><p>產生計畫後，每項任務和回報進度都會出現在這裡。</p><button class="btn primary" data-action="plan-scope">確認規劃範圍並產生計畫</button></div>'}</section></div>
    <aside class="progress-medals card stack"><header class="row-between"><h2 class="section-title">獎牌</h2><button class="btn ghost" data-nav="medals">查看全部 6 枚</button></header>
      <div class="progress-medal"><span class="medal-icon medal-tier-0" aria-hidden="true"></span><div><strong>日日報到</strong><small>目前連續 ${metrics.streak} 天</small></div></div>
      <div class="progress-medal"><span class="medal-icon medal-icon-0" aria-hidden="true"></span><div><strong>今日事今日畢</strong><small>累積完成 ${metrics.full} 天</small></div></div>
      <div class="progress-medal"><span class="medal-icon medal-icon-2" aria-hidden="true"></span><div><strong>三科兼顧</strong><small>同日完成三科共 ${metrics.subjects} 天</small></div></div>
    </aside></section>`, "進度");
}

function planToolbar() {
  if (state.historical || state.needsRefresh) return { controls: "", notice: `<div class="history-banner"><strong>${state.historical ? "正在查看歷史版本，可翻週與查看時段內容。" : "請更新計畫，再繼續回報或重排。"}</strong>
    <button class="btn primary" data-action="api-latest">載入最新計畫</button></div>` };
  const reasons = rescheduleReasons();
  const adjust = `<button class="btn ${reasons.length ? "primary" : "secondary"}" data-action="api-adjust">重排剩餘任務</button>`;
  const controls = `<details class="card" data-plan-tools ${state.planToolsOpen ? "open" : ""}><summary>計畫管理</summary><div class="stack">
    <button class="btn secondary" data-action="api-missed">檢查漏做</button>
    <button class="btn secondary mobile-history" data-action="api-history">計畫歷史</button>
    ${reasons.length ? "" : adjust}
    ${state.missedMessage ? `<p class="small" role="status">${escapeHtml(state.missedMessage)}</p>` : ""}
    </div></details>`;
  const notice = reasons.length ? `<section class="card plan-suggestion"><div class="row-between"><strong>計畫管理</strong><small>${reasons.length} 個建議</small></div><div><strong>建議重排剩餘任務</strong>
    <ul>${reasons.map(r => `<li>${escapeHtml(studentPlanText(r))}</li>`).join("")}</ul>${adjust}</div></section>` : "";
  return { controls, notice };
}

const historyTime = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", year: "numeric", month: "numeric",
  day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

async function historyDialog() {
  const records = await PlannerAPI.get("plans", Syllabus.userId());
  openDynamicModal(`<dialog class="modal-backdrop"><section class="modal history-dialog"><header class="row-between"><div><h2 class="section-title">計畫歷史</h2>
    <p>依建立時間排列。選擇版本以查看當時的計畫與排程依據。</p></div><button class="dialog-close" aria-label="關閉" data-action="close-modal">${uiIcon("M6 6l12 12M18 6L6 18")}</button></header>
    <div class="history-records"><div class="history-table-head"><span>規劃區間</span><span>建立時間（台灣）</span></div>
    ${records.map((r, i) => `<button class="history-record${i === 0 ? " latest" : ""}" data-action="${i === 0 ? "api-latest" : "api-version"}" data-id="${escapeHtml(r.plan_id)}">
      <strong>${escapeHtml(r.from)} ～ ${escapeHtml(r.to)}</strong><small>${historyTime.format(new Date(r.created_at))} 建立（台灣時間）</small>
      <span class="status ${i === 0 ? "confirmed" : ""}">${i === 0 ? "目前版本" : "舊版本"}</span></button>`).join("")}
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
          (report.block_id === block.block_id || report.block_id === null)
          && (report.block_completion_percent == null || report.block_completion_percent === 100)
          && date(report.completed_at) === block.date);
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
  const tierNames = ["銅牌", "銀牌", "金牌"];
  const visits = MedalProgress.update().visits || {};
  const all = [["日日報到", metrics.longest, levels.map(([value]) => value), "天", "每天打開就算一天。", levels.map(([, name]) => name)], ...badges];
  const selected = all[state.activeMedal] ? state.activeMedal : 0;
  const cards = all.map(([name, amount, goals, unit], index) => {
    const tier = goals.findLastIndex(goal => amount >= goal);
    const nextGoal = goals[tier + 1];
    const progress = nextGoal ? `${amount}／${nextGoal} ${unit}` : `累積 ${amount} ${unit}`;
    const icon = index ? `medal-icon-${index - 1}` : `medal-tier-${Math.max(level, 0)}`;
    const labels = all[index][5] || tierNames;
    return `<button type="button" class="card medal-card medal-choice" data-action="select-medal" data-index="${index}" aria-pressed="${index === selected}">
      <span aria-hidden="true" class="medal-icon ${icon} ${tier < 0 ? amount > 0 ? "underway" : "locked" : `medal-earned-${tier}` }"></span><strong>${name}</strong>
      <small>${tier < 0 ? amount > 0 ? "進行中" : "未解鎖" : labels[tier]}</small><span>${progress}</span></button>`;
  }).join("");
  const earned = badges.filter(([, amount, goals]) => amount >= goals[0]).length + Number(level >= 0);
  const underway = badges.filter(([, amount, goals]) => amount > 0 && amount < goals[0]).length + Number(metrics.longest > 0 && level < 0);
  const [name, amount, goals, unit, rule, labels = tierNames] = all[selected];
  const nextGoal = goals.find(goal => goal > amount);
  const selectedTier = goals.findLastIndex(goal => amount >= goal);
  const selectedIcon = selected ? `medal-icon-${selected - 1}` : `medal-tier-${Math.max(level, 0)}`;
  return shell(`<section class="content stack-lg medals-page">
    <button class="back-link medal-back" data-nav="progress">‹ 進度</button><header><h1 class="page-title">獎牌</h1><p class="muted">已獲得 ${earned} 枚・進行中 ${underway} 枚</p></header>
    <div class="medals-layout"><div class="medal-grid">${cards}</div><section class="card medal-card streak-card stack" aria-live="polite" tabindex="-1">
      <header class="medal-detail-head"><span class="medal-icon ${selectedIcon} ${selectedTier >= 0 ? `medal-earned-${selectedTier}` : amount > 0 ? "underway" : "locked"}" aria-hidden="true"></span>
      <div><h2 class="section-title">${name}</h2><small>${selectedTier >= 0 ? labels[selectedTier] : amount > 0 ? "進行中" : "未解鎖"}</small></div></header>
      <p>${rule}</p>
      <div class="medal-levels">${goals.map((goal, i) => `<span class="${amount >= goal ? "earned" : ""}"><strong>${labels[i]}</strong><small>${goal} ${unit}</small></span>`).join("")}</div>
      <p>${selected === 0 ? `目前連續 ${metrics.streak} 天・最長 ${metrics.longest} 天` : `累積 ${amount} ${unit}`}${nextGoal ? `・距下一階還差 ${nextGoal - amount} ${unit}` : ""}</p>
      <div class="mini-progress"><span style="width:${nextGoal ? amount / nextGoal * 100 : 100}%"></span></div>
      ${selected === 0 ? `<strong>本週報到紀錄</strong><div class="today-week">${currentWeekDays().map(day => `<div><span>${day.label}</span><strong aria-label="${visits[dateInputValue(day.date)] ? "已報到" : "尚未報到"}">${visits[dateInputValue(day.date)] ? "✓" : "–"}</strong></div>`).join("")}</div>`
        : selected === 1 ? `<ul class="medal-days">${days || "<li>目前還沒有每日紀錄。</li>"}</ul>` : ""}
    </section></div></section>`, "獎牌");
}
