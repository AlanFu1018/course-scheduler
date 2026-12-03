function usePlan(plan, historical = false) {
  if (!plan?.schedule || !Array.isArray(plan.tasks) || !Array.isArray(plan.schedule_blocks)) throw new Error("排程器回傳了無效的計畫。");
  if (historical || state.historical || plan.schedule.plan_id !== state.plan?.schedule.plan_id) state.planWeekPage = 0;
  state.plan = plan;
  state.historical = historical;
  state.needsRefresh = false;
  state.planRange = { startDate: plan.schedule.scope.from, endDate: plan.schedule.scope.to };
  state.setupComplete = true;
  state.highestSetupStage = 4;
}

function planningResult(result) {
  state.feedback = null;
  state.savedException = false;
  state.planToolsOpen = false;
  state.missedMessage = "";
  if (result?.status === "needs_decision" && result.draft_id) {
    state.draft = result;
    state.setupComplete = false;
    state.setupStep = 5;
  } else {
    usePlan(result);
    state.draft = null;
    state.route = "today";
  }
  render();
}

async function requestPlan(path, body) {
  document.body.insertAdjacentHTML("beforeend", planningLoader(body.scope));
  const loader = document.body.lastElementChild;
  const status = loader.querySelector("[data-planning-progress]");
  const generic = "產生計畫中…";
  function show(title, stage) {
    if (status.textContent !== title) status.textContent = title;
    const phase = { input: 0, outline: 0, tasks: 1, schedule: 1, done: 3 }[stage];
    loader.querySelectorAll(".planning-steps li").forEach((row, i) => {
      row.dataset.phase = i < phase ? "done" : i === phase ? "current" : "waiting";
      if (i === phase) row.setAttribute("aria-current", "step"); else row.removeAttribute("aria-current");
    });
  }
  loader.oncancel = event => event.preventDefault();
  loader.showModal();
  try {
    const result = await PlannerAPI.analyzePlan({ user_id: Syllabus.userId(), ...body }, (_, snapshot) => {
      // Only the POST confirms completion. The last run's done snapshot may still be available.
      if (snapshot.stage === "done") return;
      show(snapshot.stages?.find(step => step.key === snapshot.stage)?.label || generic, snapshot.stage);
    }, path);
    // Placement is synchronous and can finish between two polls.
    if (status.textContent !== generic && status.textContent !== "排入可讀時段") {
      show("排入可讀時段", "schedule");
      await new Promise(resolve => setTimeout(resolve, 550));
    }
    show("完成", "done");
    await new Promise(resolve => setTimeout(resolve, 650));
    return result;
  } finally {
    loader.close();
    loader.remove();
  }
}

async function loadLatest(exitSetup = false) {
  const latest = await PlannerAPI.get("plans/latest", Syllabus.userId());
  if (exitSetup && !state.setupComplete && latest && state.userState?.user.setup_progress?.plan_id === latest.schedule.plan_id) {
    acceptUserState(await Syllabus.updateState(({ user }) => { user.setup_progress.plan_id = null; }));
  }
  if (latest) usePlan(latest);
  else Object.assign(state, { plan: null, historical: false, setupComplete: false, setupStep: 0 });
  render();
}

async function decideDraft(action) {
  const path = "plans/drafts/" + encodeURIComponent(state.draft.draft_id) + "/decision";
  try {
    planningResult(await requestPlan(path, { action }));
  } catch (error) {
    if (error.status === 404 || error.status === 409) {
      await loadLatest();
      if (error.status === 404 || state.plan?.schedule.plan_id !== state.draftBase) state.draft = null;
      render();
    }
    throw error;
  }
}

async function adjustLatest() {
  const { trigger = "user_adjust", trigger_ref = null } = state.feedback || {};
  state.draftBase = state.plan?.schedule.plan_id;
  planningResult(await requestPlan("plans/latest/adjust", { trigger, trigger_ref }));
}

async function taskMutation(action, button) {
  if (state.historical || state.needsRefresh) throw new Error("請先載入最新計畫。");
  const id = button.dataset.id;
  let path = "tasks/" + encodeURIComponent(id) + "/";
  const body = { user_id: Syllabus.userId() };
  if (action === "api-progress-report") {
    const form = button.form;
    if (!form.reportValidity()) return;
    const slider = form.querySelector('[data-progress-slider]');
    if (form.dataset.block) body.block_id = form.dataset.block;
    body[slider.name] = Number(slider.value);
    for (const name of ['actual_minutes', 'difficulty', 'understanding']) {
      body[name] = form.elements[name].value === '' ? null : Number(form.elements[name].value);
    }
    body.request_id = form.dataset.requestId;
    return submitIndependentProgress(id, body, form.dataset.block, button.dataset.returnBlock);
  } else if (action === "api-report") {
    const form = button.form;
    if (!form.reportValidity()) return;
    for (const key of ['actual_minutes', 'difficulty', 'understanding']) body[key] = Number(form.elements[key].value);
    if (button.dataset.block) body.block_id = button.dataset.block;
    path += "completions";
  } else if (action === "api-extend") {
    const input = document.querySelector("#extend-date");
    if (!input.reportValidity()) return;
    body.deadline = input.value;
    path += "extend";
  } else if (action === "api-skip") path += "skip";
  else path = "plans/latest/missed";
  // An interrupted report may already have committed. Require a fresh snapshot before retrying.
  state.needsRefresh = true;
  let alreadyReported = false;
  try {
    const result = await PlannerAPI.post(path, body);
    if (action === "api-missed") {
      state.missedMessage = result.reschedule?.reasons?.length ? "已檢查並更新錯過的時段。" : "沒有發現漏做的時段。";
      state.planToolsOpen = true;
    }
    if (action !== "api-missed" || result.reschedule?.needed) {
      state.feedback = result.reschedule || { trigger: "user_adjust", trigger_ref: id, reasons: ["任務已更新，可重排剩餘任務。"] };
    }
  } catch (error) {
    alreadyReported = action === "api-report" && error.status === 409 && error.message === "這段已回報過";
    if (!alreadyReported) {
      await refreshReportedTask(id, button.dataset.block, body);
      throw error;
    }
  }
  await refreshReportedTask(id, button.dataset.block);
  if (alreadyReported) showToast("這段已經回報完成，已為你更新計畫。");
}

async function submitIndependentProgress(id, body, blockId, returnBlock) {
  const field = blockId ? 'block_completion_percent' : 'cumulative_completion_percent';
  try {
    const result = await PlannerAPI.post('tasks/' + encodeURIComponent(id) + '/completions', body);
    state.feedback = result.reschedule;
    await loadLatest();
    showToast(`進度已更新為 ${body[field]}%`);
  } catch (error) {
    try { await loadLatest(); } catch { /* The request ID makes a retry safe even when reloading fails. */ }
    state.needsRefresh = false;
    const task = state.plan?.tasks.find(t => t.task_id === id);
    const saved = task?.completions?.find(c => c.request_id === body.request_id);
    if (saved && error.status !== 409) {
      showToast(`進度已更新為 ${saved[field]}%`);
      return;
    }
    apiTaskDialog(id, blockId, { ...body, ...(saved && { request_id: crypto.randomUUID() }) }, returnBlock);
    throw error;
  }
}

async function refreshReportedTask(id, block, submitted) {
  try {
    await loadLatest();
    if (submitted && state.plan?.tasks.some(task => task.task_id === id)) apiTaskDialog(id, block, submitted);
  } catch {
    state.needsRefresh = true;
    render();
    if (state.plan?.tasks.some(task => task.task_id === id)) apiTaskDialog(id, block);
    throw new Error("請先載入最新計畫，確認這次回報的結果。");
  }
}

async function withdrawCourse(section) {
  if (section?.course_key) {
    acceptUserState(await Syllabus.updateState(data => {
      const course = data.user_courses.find(c => c.course_key === section.course_key);
      if (!course) throw new Error("找不到此帳號的課程。");
      course.active = false;
    }));
    state.feedback = { trigger: "course_update", trigger_ref: section.course_key, reasons: ["已退選課程。"] };
  }
  if (section) removeSection(section.id);
  state.activeCell = "";
  render();
}

function courseProblems(key, warning = state.planningInput?.data_warnings?.skipped_courses?.find(c => c.course_key === key)) {
  const term = key.split("_")[0];
  return (warning?.reasons || []).map(reason => {
    const message = reason.startsWith(warning.name + "：") ? reason.slice(warning.name.length + 1) : reason;
    const semester = message.includes("學期開始日") && !state.userState?.user.semesters?.[term]?.start_date;
    const label = semester ? "學期開始日" : message.includes("學期開始日") ? "課程開始日" :
      /課綱覆核頁|課程識別|--recheck/.test(message) ? "重新確認課綱" : Syllabus.missingLabel(message);
    return { label, message, semester };
  });
}

function skippedReason(warning) {
  const problems = warning ? courseProblems(warning.course_key, warning) : [];
  if (problems.some(p => p.semester)) return "待補學期開始日";
  if (problems.length && problems.every(p => /配分|比例/.test(p.label))) {
    const count = problems.filter(p => p.label !== "評分比例合計須為 100%").length;
    return count ? `待補 ${count} 項配分` : "待調整評分比例";
  }
  return problems.length ? `待補 ${problems.length} 項資料` : "待補課綱資料";
}

function fixButton(key, index, label, style = "secondary", target = "field") {
  return `<button type="button" class="btn ${style} small-btn" data-action="fix-course" data-target="${target}" data-id="${escapeHtml(key)}" data-index="${index}">${escapeHtml(label)}</button>`;
}

function planningScope() {
  const range = planRangeDetails();
  const { courses = [], data_warnings } = state.planningInput || {};
  const skipped = [], choices = [];
  const active = selectedSections();
  const warnings = data_warnings?.skipped_courses || [];
  for (const section of active) {
    const key = section.course_key;
    const name = courseName(key);
    const course = courses.find(c => c.course_key === key);
    if (!course) skipped.push({ key, name, reason: skippedReason(warnings.find(c => c.course_key === key)) });
    else if (range.valid && (course.start_date > state.planRange.endDate || course.end_date < state.planRange.startDate)) {
      skipped.push({ key, name, target: "range", reason: "與規劃日期沒有重疊" });
    } else {
      choices.push({ key, name });
      if (state.excluded.includes(key)) skipped.push({ key, name, target: "include", reason: "本次未勾選" });
    }
  }
  for (const warning of warnings) {
    if (!state.userState?.user_courses.some(c => c.course_key === warning.course_key))
      skipped.push({ key: warning.course_key, name: courseName(warning.course_key), reason: skippedReason(warning) });
  }
  const included = choices.filter(c => !state.excluded.includes(c.key));
  const count = range.valid ? included.length : 0;
  const summary = range.valid ? `共 ${range.days} 天，將安排 ${count} 門` : range.label;
  const hint = !range.valid ? range.label : count ? "" : choices.length ? "請至少勾選一門課程。" :
    !active.length && !skipped.length ? "請先在課表加入一門課程。" : "這段期間沒有可安排的課程，請調整日期或補齊課程資料。";
  return { choices, skipped, count, summary, hint,
    keys: choices.length === included.length ? [] : included.map(c => c.key) };
}

function scopeOptions(scope) {
  return scope.choices.map(c => `<label class="row"><input type="checkbox" data-include="${escapeHtml(c.key)}" ${state.excluded.includes(c.key) ? "" : "checked"}>
    <span>${escapeHtml(c.name)}</span></label>`).join("");
}

function skippedList(scope) {
  if (!scope.skipped.length) return "";
  return `<strong class="small">本次略過</strong>${scope.skipped.map(c => {
    const title = escapeHtml(c.name + "・" + c.reason);
    if (c.target) return `<div class="row-between"><span>${title}</span>
      <button type="button" class="btn ghost small-btn" data-action="scope-target" data-id="${escapeHtml(c.key)}" data-target="${c.target}">${c.target === "range" ? "調整日期" : "選取課程"}</button></div>`;
    const problems = courseProblems(c.key);
    return `<div class="row-between"><details><summary>${title}</summary>${problems.map((p, i) =>
      fixButton(c.key, i, p.label, "ghost")).join("")}</details>${fixButton(c.key, 0, "去補資料", "secondary", "first")}</div>`;
  }).join("")}`;
}

async function refreshPlanningInput() {
  state.planningInput = await PlannerAPI.get("planning-input", Syllabus.userId());
}

async function startPlanner() {
  const id = Syllabus.userId();
  try {
    const [account, latest] = await Promise.all([
      Syllabus.readState(id), PlannerAPI.get("plans/latest", id, AbortSignal.timeout(8000)),
    ]);
    if (account.exists) await refreshPlanningInput();
    if (latest) usePlan(latest);
    if (account.exists) {
      acceptUserState(account.state);
      const progress = account.state.user.setup_progress;
      if (progress && progress.plan_id === (latest?.schedule.plan_id || null)) {
        state.setupComplete = false;
        state.setupStep = setupSteps[progress.stage - 1];
        state.highestSetupStage = progress.highest_stage;
        state.studyPage = [2, 3].includes(progress.study_page) ? progress.study_page : 1;
        if (progress.stage === 3 && state.studyPage === 2) await loadMissingMeetings();
      }
    }
    Syllabus.setAvailable(true);
    state.startupError = "";
  } catch {
    state.startupError = "無法連上帳號或排程服務，請稍後重新載入。";
  }
  render();
}

const networkLabels = {
  "retry-startup": "載入中…", "switch-account": "切換中…", "create-account": "建立中…",
  "profile-next": "儲存中…", "goto-setup-step": "切換中…", "timetable-next": "儲存中…",
  "plan-scope": "載入中…", "settings-profile": "載入中…", "confirm-settings-edit": "載入中…",
  "study-back": "儲存中…", "back-profile": "切換中…", "back-availability": "切換中…",
  "edit-learning-settings": "載入中…", "add-another": "載入中…",
  "save-study-settings": "儲存中…", "remove-custom-activity": "移除中…",
  "retry-slot-courses": "正在載入課程…", "retry-syllabus-review": "正在取得課綱…",
  "latest-syllabus-review": "正在取得最新課綱…", "save-syllabus-review": "儲存中…",
  "save-conflicting-syllabus": "儲存中…", "confirm-withdraw": "退選中…", "fix-course": "正在開啟課程…",
  "refresh-saved-course": "正在更新課程…", "refresh-fix-semester": "正在更新日期…",
  "save-fix-semester": "儲存中…", "copy-account": "複製中…",
  "finish-setup": "產生中…", "api-latest": "載入中…", "api-history": "正在載入計畫歷史…",
  "api-version": "正在載入版本…", "api-adjust": "正在重排任務…", "regenerate-course": "正在產生這門課的計畫…",
  "api-progress-report": "正在儲存進度…", "api-report": "正在回報…", "api-skip": "正在跳過任務…", "api-extend": "正在延後期限…",
  "api-missed": "正在檢查漏做任務…", "draft-reschedule": "正在重排草稿…",
  "draft-accept": "正在儲存計畫…", "exception-rule": "正在載入時段…", "save-exception": "儲存中…",
};

function serviceUnavailable(error) {
  return error.status >= 500 || error.status === 429 || error.missingRoute ||
    error instanceof TypeError || ["AbortError", "TimeoutError"].includes(error.name);
}

function studentError(error, action) {
  if (error.status === 413) {
    if (/本機設定的單次輸入上限|超過供應商允許的請求大小/.test(error.message)) return error.message;
    return "這次要安排的資料較多，請減少課程或縮短日期後再試。";
  }
  const unavailable = serviceUnavailable(error);
  if (unavailable && ["finish-setup", "regenerate-course"].includes(action)) {
    if (/^請在 \.env 設定|^請將 PLANNER_LLM/.test(error.message)) return "AI 服務尚未設定，請聯絡管理者。";
    const status = error.status ? `（HTTP ${error.status}）` : "";
    return `暫時無法產生計畫${status}，已保留設定。請稍後再試。`;
  }
  if (unavailable) return "暫時無法連上服務，請稍後再試。";
  return studentPlanText(error.message)
    .replace("這個任務目前是 skipped，不能再回報完成", "這項任務已跳過，無法回報完成。")
    .replace("這個任務目前是 done，不能再回報完成", "這項任務已完成。")
    .replace("這個任務目前是 superseded，不能再回報完成", "這項任務已由新安排取代。");
}

let operationPending = null;

function buttonSelector(button) {
  if (!button) return "";
  return ["action", "cell", "block", "id", "stage", "course-id", "section-id", "index", "field", "target"].map(key => {
    const value = button.getAttribute("data-" + key);
    return value == null ? "" : '[data-' + key + '="' + CSS.escape(value) + '"]';
  }).join("");
}

function operationGroup(button) {
  return button?.closest("dialog")?.querySelector(".modal") || button?.closest("dialog, form, .card, .course-detail-hero, .timetable-actions, .setup-steps, .content");
}

function operationLine(button, group, role) {
  const line = document.createElement("p");
  line.dataset.operationLine = "";
  line.className = role === "alert" ? "card warning" : "small muted";
  line.setAttribute("role", role);
  const accountSwitch = button?.closest(".account-switch");
  if (accountSwitch) {
    line.className = "account-switch-status";
    accountSwitch.append(line);
    return line;
  }
  const reportBody = group.querySelector('.report-body');
  if (reportBody) {
    reportBody.append(line);
    return line;
  }
  const anchor = button?.closest(".button-grid, .settings-form-actions, .completion-actions, .activity-edit-actions, .row") || button;
  if (anchor?.isConnected) anchor.before(line);
  else group.append(line);
  return line;
}

function paintPending() {
  const op = operationPending;
  if (!op) return;
  const button = op.button.isConnected ? op.button : op.selector && document.querySelector(op.selector);
  if (!button || op.painted === button) return;
  const group = operationGroup(button);
  if (!group) return;
  op.painted = button;
  op.groups.add(group);
  if (button.form) op.groups.add(button.form);
  for (const region of op.groups) region.setAttribute("aria-busy", "true");
  const controls = new Set(group.querySelectorAll("button:not(:disabled)"));
  // Keep form values available to FormData while preventing edits during the request.
  const form = button.form;
  if (form) {
    for (const field of form.querySelectorAll("input:not([inert]), select:not([inert]), textarea:not([inert]), summary:not([inert])")) {
      op.locked.add(field);
      field.inert = true;
    }
    form.querySelectorAll("button:not(:disabled)").forEach(el => controls.add(el));
  }
  if (op.action === "finish-setup") {
    for (const field of button.form.querySelectorAll("input:not(:disabled)")) controls.add(field);
  }
  if (!button.closest("dialog")) {
    for (const control of app.querySelectorAll("[data-action]:not(:disabled), [data-nav], [data-view-mode]")) controls.add(control);
  }
  for (const control of controls) {
    if (control.matches('[data-action="back-syllabus-picker"]') && syllabusReview?.loadController) continue;
    op.disabled.add(control);
    control.disabled = true;
  }
  // Preserve sidebar icons, numbers and titles on completion.
  const label = button.querySelector("strong") || button;
  op.labels.set(label, [...label.childNodes]);
  label.textContent = op.label;
  button.classList.add("is-pending");
  // Generation, catalog loading and syllabus submission already own a live progress line.
  const ownStatus = ["finish-setup", "regenerate-course", "api-adjust", "draft-reschedule", "draft-accept", "retry-slot-courses", "retry-syllabus-review", "save-syllabus-review"];
  if (!ownStatus.includes(op.action) && !button.hasAttribute("data-course-id")) {
    op.line = operationLine(button, group, "status");
    op.line.textContent = op.label;
  }
}

async function perform(button, operation, label) {
  if (operationPending || button.disabled) return;
  const op = { button, selector: buttonSelector(button), action: button.dataset.action, label,
    groups: new Set(), disabled: new Set(), locked: new Set(), labels: new Map() };
  operationPending = op;
  state.toast = "";
  document.querySelector(".toast")?.remove();
  document.querySelectorAll("[data-operation-line]").forEach(line => line.remove());
  operationGroup(button)?.querySelectorAll('[role="alert"]').forEach(line => { line.hidden = true; });
  paintPending();
  try {
    await operation();
  } catch (error) {
    const current = button.isConnected ? button : op.selector && document.querySelector(op.selector)
      || (op.action === "save-exception" ? document.querySelector('[data-action="draft-reschedule"]') : null);
    const group = operationGroup(current) || document.querySelector("dialog[open] .modal") || document.querySelector(".content");
    op.errorField = error.field;
    const line = operationLine(error.field || current, group, "alert");
    line.textContent = studentError(error, op.action);
    if (op.action === "finish-setup" && serviceUnavailable(error)) {
      op.labels.set(button, [document.createTextNode("再試產生計畫")]);
    }
    line.scrollIntoView({ block: "nearest" });
  } finally {
    op.locked?.forEach(el => { el.inert = false; });
    op.line?.remove();
    op.disabled.forEach(control => control.classList.remove("is-pending"));
    op.groups.forEach(group => group.removeAttribute("aria-busy"));
    op.disabled.forEach(control => { control.disabled = false; });
    op.labels.forEach((children, item) => item.replaceChildren(...children));
    operationPending = null;
    op.errorField?.focus();
  }
}
