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

function apiTaskCard(task) {
  const blocks = taskBlocks(task.task_id).filter(b => b.status !== "cancelled");
  const next = blocks.find(b => b.status !== "done") || blocks[0];
  const overdue = task.status === "missed" && task.deadline < dateInputValue();
  return `<article class="task compact ${task.status === "done" ? "done" : ""}"><button class="task-main" data-action="api-detail" data-id="${escapeHtml(task.task_id)}">
    <span class="task-time">${next ? shortDateLabel(parseDateInput(next.date)) + "<br>" + escapeHtml(next.start_time) : "待排時間"}</span>
    <span><strong>${escapeHtml(studentPlanText(task.title))}</strong><small>${escapeHtml(courseName(task.course_key))}・${escapeHtml(task.estimate.minutes)} 分鐘</small>
    <small>${taskProgress(blocks)}</small></span><span class="task-labels"><span class="task-state">${overdue ? "已逾期" : escapeHtml(statusText(task.status))}</span></span></button></article>`;
}

function reportable(task, block) {
  return !state.historical && !state.needsRefresh && !["done", "skipped", "superseded"].includes(task.status)
    && (!block || (!["done", "cancelled"].includes(block.status) && !(task.completions || []).some(c => c.block_id === block.block_id)));
}

function apiTaskDialog(id, blockId, submitted = {}, whole = false) {
  const task = state.plan.tasks.find(t => t.task_id === id);
  const all = taskBlocks(id);
  const blocks = all.filter(b => b.status !== "cancelled");
  const block = blockId && all.find(b => b.block_id === blockId);
  if (!task) return;
  const detail = !block && !whole;
  const duration = b => minutesFromClock(b.end_time) - minutesFromClock(b.start_time);
  const reportedMinutes = blocks.filter(b => b.status === "done").reduce((sum, b) => sum + duration(b), 0);
  const minutes = block ? duration(block) : Math.max(1, task.estimate.minutes - reportedMinutes);
  const fields = ["difficulty", "understanding"].map((name, i) => `<label class="field">${i ? "理解程度" : "實際難度"}（1 低，5 高）
    <select name="${name}">${[1, 2, 3, 4, 5].map(n => `<option ${n === (submitted[name] ?? 3) ? "selected" : ""}>${n}</option>`).join("")}</select></label>`).join("");
  const overdue = detail && reportable(task) && task.status === "missed" && task.deadline < dateInputValue();
  const end = state.planningInput?.courses.find(c => c.course_key === task.course_key)?.end_date;
  const first = blocks.find(b => reportable(task, b));
  const affected = all.filter(b => b.status !== "done");
  openDynamicModal(`<dialog class="modal-backdrop"><section class="modal course-picker stack">
    <div class="row-between"><div><div class="eyebrow">${detail ? "任務詳情" : whole ? "回報整項任務" : "回報這個時段"}</div>
    <h2 class="section-title">${escapeHtml(studentPlanText(task.title))}</h2></div><button class="btn ghost" data-action="close-modal">關閉</button></div>
    <strong>${escapeHtml(courseName(task.course_key))}</strong>
    <div class="detail-pairs"><span>任務總長<strong>${task.estimate.minutes} 分鐘</strong></span><span>時段進度<strong>${taskProgress(blocks)}</strong></span>
    ${block ? `<span>回報時段<strong>${escapeHtml(blockLabel(block))}</strong></span>` : ""}</div>
    ${detail ? `<p class="small muted">${escapeHtml(studentPlanText(task.pending_reason || task.reason))}・${escapeHtml(task.deadline)} 截止</p>
      ${blocks.map(b => `<button class="btn ${b === first ? "primary" : "secondary"}" data-action="api-detail" data-id="${escapeHtml(id)}" data-block="${escapeHtml(b.block_id)}">
        ${reportable(task, b) ? "回報" : statusText(b.status)}　${escapeHtml(blockLabel(b))}</button>`).join("")}
      ${reportable(task) ? `<button class="btn secondary" data-action="whole-report" data-id="${escapeHtml(id)}">完成整項任務</button>` : ""}` : ""}
    ${whole ? `<div class="card soft"><strong>${affected.length ? "送出後，以下時段會一起標為完成" : "送出後，這項任務會標為完成"}</strong>
      ${affected.length ? `<ul>${affected.map(b => `<li>${escapeHtml(blockLabel(b))}</li>`).join("")}</ul>` : ""}</div>` : ""}
    ${state.needsRefresh ? '<button class="btn primary" data-action="api-latest">載入最新計畫</button>' : ""}
    ${block && block.status === "done" ? '<span class="status confirmed" role="status">這段已回報</span>' : ""}
    ${block && block.status === "cancelled" ? '<span class="status warning">這個時段已取消</span>' : ""}
    ${!detail && reportable(task, block) ? `<form id="api-completion" class="stack"><label class="field">這次實際讀了幾分鐘？<input required type="number" name="actual_minutes" min="1" max="1440" step="1" value="${escapeHtml(submitted.actual_minutes ?? minutes)}"></label>
      ${fields}<button type="submit" class="btn primary" data-id="${escapeHtml(id)}" data-block="${escapeHtml(blockId || "")}" data-action="api-report">確認已完成${block ? "這一段" : "整項任務"}</button></form>` : ""}
    ${overdue ? `<div class="card warning stack"><strong>任務已逾期</strong><button class="btn secondary" data-action="api-skip" data-id="${escapeHtml(id)}">跳過任務</button>
      <label class="field">延後期限<input id="extend-date" type="date" value="${escapeHtml(submitted.deadline || "")}" required min="${dateInputValue()}" max="${escapeHtml(end || "")}"></label>
      <button class="btn secondary" data-action="api-extend" data-id="${escapeHtml(id)}">延後期限</button></div>` : ""}
  </section></dialog>`);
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
  return shell(`<section class="content stack-lg today-dashboard"><div class="today-heading"><div><h1 class="page-title">今日安排</h1>
    <p>今天已完成 ${done}／${blocks.length} 個讀書時段</p></div></div>
    <div class="today-layout"><div class="stack-lg">${hero}${state.needsRefresh ? '<button class="btn primary" data-action="api-latest">載入最新計畫</button>' : ""}</div>
    ${items.length ? `<section class="stack today-side"><h2 class="section-title">今日行程</h2><div class="daily-agenda">${items.sort((a,b) => a.start.localeCompare(b.start)).map(i => i.html).join("")}</div></section>` : ""}</div></section>`, fullDateLabel());
}

function apiProgress() {
  const { tasks, schedule_blocks } = state.plan;
  const done = tasks.filter(t => t.status === "done").length;
  const blocks = schedule_blocks.filter(b => b.status !== "cancelled");
  const minutes = tasks.flatMap(t => t.completions || []).reduce((sum, c) => sum + c.actual_minutes, 0);
  return shell(`<section class="content stack-lg"><h1 class="page-title">學習進度</h1>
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
