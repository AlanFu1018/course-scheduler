// Step 2: weekly timetable, course selection and fixed activities.
let syllabusSearch = null;

function timetablePage() {
  const count = Object.keys(state.timetable).length;
  const activities = state.userState?.user.fixed_activities || [];
  const rows = PERIODS.map(([period, time]) => `<div class="schedule-row"><div class="period-label"><strong>${period}</strong><span>${time.replace("–", "–\n")}</span></div>${DAYS.map(([day, dayLabel]) => {
    const key = `${day}-${period}`;
    const item = scheduleItem(state.timetable[key]);
    return `<button type="button" class="schedule-cell ${item ? "filled" : ""} ${item?.custom ? "custom" : ""}" data-action="open-cell" data-cell="${key}" aria-label="星期${dayLabel} ${item?.time || time}${item ? ` ${escapeHtml(item.name)}` : " 空堂"}">${item ? `<strong>${escapeHtml(item.name)}</strong><span>${item.custom ? item.time || "自訂行程" : escapeHtml(item.teacher)}</span>` : `<span class="cell-add">＋</span>`}</button>`;
  }).join("")}</div>`).join("");
  return shell(`<section class="content timetable-page stack-lg">
    ${setupProgress(2)}
    <div class="row-between timetable-heading"><div><div class="eyebrow"><span>第 2／4 步</span>・課表</div><h1 class="page-title">建立你的課表</h1>
    <p class="muted schedule-help">點空格的「＋」選課，點已加入的課程可退選。08:00–24:00 也可以安排固定行程。</p></div>
    <div class="setup-actions"><button class="btn secondary" data-action="back-profile">上一步</button><button class="btn primary" data-action="timetable-next">下一步：讀書條件</button></div></div>
    <dialog id="mobile-activity-dialog" class="mobile-activity-dialog" aria-labelledby="mobile-activity-heading">
      <div class="row-between"><header><span class="eyebrow" data-activity-caption>固定行程</span><h2 id="mobile-activity-heading" class="section-title">新增固定行程</h2></header><button type="button" class="btn secondary setup-close" data-action="close-custom-activity" aria-label="關閉" autofocus>×</button></div>
      <div class="mobile-activity-body"></div>
    </dialog>
    <div class="timetable-workspace"><section class="timetable-board"><div class="timetable-controls">${semesterOptions()}
    <div class="timetable-key"><span>■ 課程</span><span>◆ 行程</span><span class="status ${count ? "confirmed" : ""}">已占 ${count} 格</span></div>
    <button type="button" class="btn secondary mobile-activity-button" data-action="open-custom-activity" aria-haspopup="dialog">＋ 固定行程</button></div>${scheduleGrid(rows, "每週課表")}</section>
    <aside class="timetable-actions"><div class="desktop-activity-panel"><section id="timetable-activities" aria-label="其他行程">${customActivityForm()}</section></div>
    ${activities.length ? `<section class="card fixed-activities"><h2 class="section-title">已加入 ${activities.length} 個固定行程</h2>
      ${activities.map(activity => `<button type="button" data-action="open-cell" data-activity-cell="${escapeHtml(activityCell(activity))}"><strong>◆ ${escapeHtml(activity.title)}</strong>
      <small>週${DAYS[activity.weekday - 1][1]} ${clockFromMinutes(activity.start_minutes)}–${clockFromMinutes(activity.end_minutes)}</small></button>`).join("")}</section>` : ""}</aside></div>
  </section>`, "填寫課表");
}

function scheduleItem(value) {
  if (!value) return null;
  if (typeof value === "object" && value.type === "custom") return { name: value.title, custom: true, time: customActivityTime(value) };
  if (typeof value === "object" && value.type === "course") return sectionById(value.sectionId) || null;
  return null;
}

function sectionCells(section) {
  return section.meetings.flatMap(meeting => meeting.periods.map(period => `${meeting.day}-${period}`));
}

function customActivityRange(startCell, originalCell = startCell) {
  const existing = state.timetable[originalCell];
  const [day, period] = startCell.split("-");
  const startIndex = PERIODS.findIndex(([id]) => id === period);
  if (startIndex < 0) return null;
  const cells = PERIODS.slice(startIndex).map(([id]) => `${day}-${id}`);
  const firstConflict = cells.findIndex(key => {
    const item = state.timetable[key];
    return item && !(item.type === "custom" && (item.startCell || key) === originalCell);
  });
  const start = (startIndex + 8) * 60;
  const limit = start + (firstConflict === -1 ? cells.length : firstConflict) * 60;
  const end = Math.min(limit, originalCell === startCell && existing?.type === "custom" ? existing.endMinutes || start + 50 : start + 60);
  return { startCell, start, end, limit, cells };
}

function customActivityTime(item) {
  if (!item.startCell) return "";
  const period = item.startCell.split("-")[1];
  const first = PERIODS.find(([id]) => id === period)?.[1];
  return first ? `${first.split("–")[0]}–${clockFromMinutes(item.endMinutes)}` : "";
}

function removeCustomActivity(cell) {
  const item = state.timetable[cell];
  if (item?.type !== "custom") return;
  if (!item.startCell) {
    delete state.timetable[cell];
    return;
  }
  for (const [key, entry] of Object.entries(state.timetable)) {
    if (entry?.type === "custom" && entry.startCell === item.startCell) delete state.timetable[key];
  }
}

function formatMeeting(meeting) {
  const day = DAYS.find(([value]) => value === meeting.day)?.[1] || meeting.day;
  const first = PERIODS.find(([value]) => value === meeting.periods[0])?.[1];
  const last = PERIODS.find(([value]) => value === meeting.periods.at(-1))?.[1];
  const start = first?.split("–")[0] || "";
  const end = last?.split("–")[1] || "";
  return `週${day} ${meeting.start || start}–${meeting.end || end}`;
}

function formatSectionTimes(section) {
  return section.meetings.map(formatMeeting).join("、");
}

function removeSection(sectionId) {
  Object.entries(state.timetable).forEach(([cell, item]) => {
    if (item?.type === "course" && item.sectionId === sectionId) delete state.timetable[cell];
  });
}

function applySection(section) {
  removeSection(section.id);
  sectionCells(section).forEach(cell => {
    state.timetable[cell] = { type: "course", sectionId: section.id, subjectId: section.subjectId };
  });
}

function sectionConflicts(section) {
  return sectionCells(section).filter(cell => {
    const item = state.timetable[cell];
    return item && !(item.type === "course" && item.sectionId === section.id);
  });
}

function openTimetableCell(cell) {
  if (state.timetable[cell]?.type === "custom") {
    if (document.documentElement.dataset.viewMode === "mobile") {
      openActivityDialog({ editCell: cell });
      return;
    }
    showActivityForm({ editCell: cell }, "custom-activity");
    document.querySelector("#timetable-activities").scrollIntoView({ block: "nearest" });
    return;
  }
  syllabusSearch = null;
  syllabusReview = null;
  const section = sectionById(state.timetable[cell]?.sectionId);
  if (section) {
    state.activeCell = "";
    return confirmWithdrawal(section);
  }
  state.activeCell = cell;
  save();
  openDynamicModal(coursePicker(cell));
}

function courseResults(query = "", cell = state.activeCell) {
  const term = query.trim().toLowerCase();
  const sections = syllabusSearch?.cell === cell ? syllabusSearch.sections : [];
  const courses = sections.filter(course => [course.code, course.name, course.nameEn, course.note, course.teacher, course.serialNo]
    .some(value => String(value ?? "").toLowerCase().includes(term)));
  return courses.map(course => {
    const selected = Object.values(state.timetable).some(item => item?.type === "course" && item.sectionId === course.id);
    return `<article class="course-option ${selected ? "selected" : ""}">
      <div class="course-option-main">
        <div class="row course-option-title"><strong>${escapeHtml(course.name)}</strong>${selected ? '<span class="status confirmed">已加入</span>' : ""}</div>
        ${course.nameEn && course.nameEn !== course.name ? `<span class="course-name-en" lang="en">${escapeHtml(course.nameEn)}</span>` : ""}
        <span>${escapeHtml(course.code)}・${escapeHtml(course.teacher)}</span>
        <span class="course-times">校方時段　${escapeHtml(formatSectionTimes(course))}</span>
        ${course.note ? `<span class="course-note">備註：${escapeHtml(course.note)}</span>` : ""}
      </div>
      <div class="picker-actions"><button type="button" class="btn ${selected ? "secondary" : "primary"}" data-course-id="${escapeHtml(course.id)}"><span class="visually-hidden">${escapeHtml(course.name)}，</span>${selected ? "查看課綱" : "選這班，下一步覆核"}</button>${selected ? `<button type="button" class="btn danger" data-action="withdraw-section" data-section-id="${escapeHtml(course.id)}">退選</button>` : ""}</div>
    </article>`;
  }).join("") || `<div class="empty-results">${term ? "這個時段找不到符合搜尋條件的課程" : "這個時段沒有課程"}</div>`;
}

function coursePicker(cell) {
  const [day, period] = cell.split("-");
  const dayLabel = DAYS.find(([value]) => value === day)?.[1];
  const time = PERIODS.find(([value]) => value === period)?.[1];
  const keyword = syllabusSearch?.cell === cell ? syllabusSearch.keyword : "";
  return `<dialog class="modal-backdrop course-picker-backdrop" role="dialog" aria-modal="true" aria-labelledby="course-slot-title">
    <section class="modal course-picker slot-picker" data-slot-picker>
      <div class="picker-handle"></div>
      <div class="row-between"><div><div class="eyebrow">選擇班別</div><h2 id="course-slot-title" class="section-title">週${dayLabel}・第 ${period} 節 ${time}</h2></div><button class="btn secondary setup-close" data-action="close-modal" aria-label="關閉">×</button></div>
      <section class="slot-course-panel" aria-label="該時段的課程">
        <div class="search-field"><input id="course-search" type="search" autocomplete="off" value="${escapeHtml(keyword)}" placeholder="搜尋課名、課號、序號或老師" aria-label="搜尋這個時段的課程" /></div>
        <p class="small muted slot-courses-status" role="status" data-slot-courses-status hidden></p>
        <p class="small muted" data-slot-count></p>
        <button class="btn secondary small-btn" type="button" data-action="retry-slot-courses" hidden>重新載入課程</button>
        <div id="course-results" class="course-results"></div>
      </section>
    </section></dialog>`;
}

function conflictModal(section, conflictCells) {
  const seen = new Set();
  const items = conflictCells.map(cell => {
    const [day, period] = cell.split("-");
    const dayLabel = DAYS.find(([value]) => value === day)?.[1];
    const time = PERIODS.find(([value]) => value === period)?.[1];
    const conflict = state.timetable[cell];
    const key = conflict?.startCell || conflict?.sectionId || cell;
    if (seen.has(key)) return "";
    seen.add(key);
    const existingSection = conflict?.type === "course" ? sectionById(conflict.sectionId) : null;
    const name = existingSection ? `${existingSection.name}・${existingSection.teacher}` : conflict?.title || "既有行程";
    return `<li><strong>週${dayLabel}　${escapeHtml(conflict?.type === "custom" ? customActivityTime(conflict) || time : time)}</strong><span>◆ ${escapeHtml(name)}</span><small>整段移除</small></li>`;
  }).join("");
  return `<dialog class="modal-backdrop setup-dialog" data-syllabus-conflict role="dialog" aria-modal="true" aria-labelledby="setup-conflict-title"><section class="modal stack-lg"><header><div class="eyebrow">時段衝突</div><h2 class="section-title" id="setup-conflict-title">這門課和 ${seen.size} 個既有行程重疊</h2><p class="muted">加入「${escapeHtml(section.name)}・${escapeHtml(section.teacher)}」會占用以下時間。</p></header><ul class="conflict-list">${items}</ul><div class="conflict-rule">確認取代後，會移除衝突的整門課程或整段自訂行程。</div><div class="button-grid"><button class="btn secondary" data-action="cancel-syllabus-conflict">取消</button><button class="btn primary" data-action="save-conflicting-syllabus">取代並加入</button></div></section></dialog>`;
}

function paintSlotCourses(picker, search) {
  const status = picker.querySelector("[data-slot-courses-status]");
  status.hidden = !search.loading && !search.error;
  status.textContent = search.loading ? "正在載入這個時段的中央大學課程…" : search.error;
  picker.setAttribute("aria-busy", String(search.loading));
  const retry = picker.querySelector('[data-action="retry-slot-courses"]');
  retry.hidden = !search.error && !search.loading;
  retry.disabled = search.loading;
  retry.textContent = search.loading ? "正在載入課程…" : "重新載入課程";
  const results = picker.querySelector("#course-results");
  results.innerHTML = status.hidden ? courseResults(search.keyword, search.cell) : "";
  const count = picker.querySelector("[data-slot-count]");
  count.hidden = !status.hidden;
  count.textContent = `這個時段有 ${search.sections.length} 個班別`;
  bindInteractiveControls(results);
}

async function loadSlotCourses(picker) {
  const cell = state.activeCell;
  const keyword = picker.querySelector("#course-search").value;
  const cellButton = app.querySelector('[data-cell="' + CSS.escape(cell) + '"]');
  const cellContents = [...cellButton.childNodes];
  function restoreCell() {
    cellButton.disabled = false;
    cellButton.replaceChildren(...cellContents);
    picker.restoreCell = null;
  }
  picker.restoreCell = restoreCell;
  cellButton.disabled = true;
  cellButton.textContent = "載入中…";
  const search = { cell, keyword, sections: [], loading: true, error: "" };
  syllabusSearch = search;
  paintSlotCourses(picker, search);
  try {
    const [day, period] = cell.split("-");
    const rows = await Syllabus.bySlot(state.semester, day, period);
    state.catalogTerms = [...new Set([...(state.catalogTerms || []), ...rows.map(row => row.semester)])];
    search.sections = rows.map(row => Syllabus.toSection(row))
      .filter(section => section && sectionCells(section).includes(cell));
  } catch {
    search.error = "無法載入課程，請重新載入課程。";
  } finally {
    picker.restoreCell?.();
    search.loading = false;
    if (picker.isConnected && syllabusSearch === search && state.activeCell === cell) paintSlotCourses(picker, search);
  }
}

function prepareSlotPicker() {
  const picker = document.querySelector("[data-slot-picker]");
  if (!picker) return;
  if (syllabusSearch?.cell === state.activeCell && !syllabusSearch.loading) {
    paintSlotCourses(picker, syllabusSearch);
  } else {
    loadSlotCourses(picker);
  }
}

function handleCourseOption(courseOption) {
  const imported = syllabusSearch?.cell === state.activeCell
    && syllabusSearch.sections.find(section => section.id === courseOption.dataset.courseId);
  if (imported && !operationPending) perform(courseOption, () => openSyllabusReview(imported), "正在取得課綱…");
}

function confirmWithdrawal(section) {
  openDynamicModal(`<dialog class="modal-backdrop"><section class="modal stack-lg withdraw-dialog"><header class="row-between"><div><span class="eyebrow">退選前確認</span><h2 class="section-title">確定要退選這門課嗎？</h2></div><button class="dialog-close" aria-label="關閉" data-action="cancel-withdraw">${uiIcon("M6 6l12 12M18 6L6 18")}</button></header>
    <div class="withdraw-course"><strong>${escapeHtml(section.name)}</strong><small>${escapeHtml([section.code, section.teacher, formatSectionTimes(section)].filter(Boolean).join("・"))}</small></div>
    <p>這門課會從課表移除，空出的時段可以再選其他課程。之後產生計畫時會略過這門課。${state.plan ? "目前計畫的時段會保留到下次重排。" : ""}</p>
    <div class="button-grid"><button class="btn secondary" data-action="cancel-withdraw">保留課程</button>
    <button class="btn danger" data-action="confirm-withdraw" data-section-id="${escapeHtml(section.id)}">確認退選</button></div></section></dialog>`);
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

function activitySelect(name, label, options, value) {
  const id = `custom-activity-${name}`;
  return `<div class="field custom-select" data-custom-select>
    <input type="hidden" name="${name}" value="${value}" data-activity-select />
    <span class="label" id="${id}-label">${label}</span>
    <button id="${escapeHtml(id)}" class="custom-select-trigger" type="button" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="${id}-label ${id}-value" aria-controls="${id}-options">
      <span id="${id}-value" data-select-label>${options.find(([key]) => key === value)?.[1]}</span><span class="custom-select-chevron" aria-hidden="true"></span>
    </button>
    <div id="${id}-options" class="custom-select-menu" role="listbox" aria-labelledby="${id}-label" hidden>${options.map(([key, text]) => {
      const selected = key === value;
      return `<button type="button" role="option" tabindex="-1" class="custom-select-option${selected ? " selected" : ""}" aria-selected="${selected}" data-select-value="${key}">${text}</button>`;
    }).join("")}</div>
  </div>`;
}

function customActivityForm({ editCell = "", day, startCell, title, mobile = false } = {}) {
  const existing = state.timetable[editCell];
  const editing = existing?.type === "custom";
  const originalCell = editing ? existing.startCell || editCell : "";
  const emptyStarts = DAYS.map(([key, label]) => ({
    key, label,
    slots: PERIODS.filter(([period]) => {
      const cell = `${key}-${period}`, item = state.timetable[cell];
      return !item || (editing && item.type === "custom" && (item.startCell || cell) === originalCell);
    }),
  })).filter(({ slots }) => slots.length);
  const selectedDay = emptyStarts.find(({ key }) => key === (day || originalCell.split("-")[0])) || emptyStarts[0];
  if (!editing && !selectedDay) {
    return `<div class="custom-activity"><strong>其他行程</strong><p>課表已排滿。移除現有項目後即可加入行程。</p></div>`;
  }
  const starts = selectedDay?.slots.map(([period, time]) => [`${selectedDay.key}-${period}`, time.split("–")[0]]) || [];
  const cell = starts.find(([key]) => key === (startCell || originalCell))?.[0] || starts[0][0];
  const range = customActivityRange(cell, originalCell || cell);
  const endOptions = Array.from({ length: (range.limit - range.start) / 5 }, (_, index) => {
    const end = range.start + (index + 1) * 5;
    return [end, clockFromMinutes(end)];
  });
  return `<form id="custom-activity-form" class="custom-activity" data-edit-cell="${originalCell}">
    <div><strong>${editing ? "編輯固定行程" : "新增固定行程"}</strong><span>打工、社團、通勤都算，排程會自動避開。</span></div>
    <label class="label" for="custom-activity">行程名稱</label>
    <input id="custom-activity" data-custom-activity-input type="text" inputmode="text" enterkeyhint="done" name="title" autocomplete="off" autocapitalize="sentences" placeholder="例如：彈鋼琴" value="${escapeHtml(title ?? (editing ? existing.title : ""))}" />
    ${mobile ? `<fieldset class="setup-choice weekday-choice"><legend>星期</legend><div>${DAYS.map(([key, label]) =>
        `<label><input type="radio" id="activity-day-${key}" name="day" data-activity-day value="${key}" ${key === selectedDay.key ? "checked" : ""} ${emptyStarts.some(day => day.key === key) ? "" : "disabled"}><span>${label}</span></label>`).join("")}</div></fieldset>`
      : activitySelect("day", "星期", emptyStarts.map(({ key, label }) => [key, `星期${label}`]), selectedDay.key)}
    <div class="custom-activity-times">
      ${activitySelect("startCell", "開始（整點）", starts, cell)}
      ${activitySelect("endMinutes", "結束時間", endOptions, range.end)}
    </div>
    ${range.limit < 24 * 60 ? `<span>下一個已占用時段從 ${clockFromMinutes(range.limit)} 開始。</span>` : ""}
    <span class="custom-activity-error" role="alert" data-activity-error hidden></span>
    ${editing ? '<p class="activity-note">排程會避開這段時間。已選課程的時段無法加入固定行程。</p>' : ""}
    <div class="activity-edit-actions">${editing ? '<button class="btn danger" type="button" data-action="remove-custom-activity">移除行程</button>' : ""}<button class="btn ${mobile ? "primary" : "secondary"}" type="submit">${editing ? "儲存行程" : "加入行程"}</button>${editing && !mobile ? '<button class="btn ghost" type="button" data-action="cancel-custom-activity">取消</button>' : ""}</div>
  </form>`;
}

function showActivityForm(options, focusId) {
  const panel = document.querySelector("#timetable-activities");
  panel.innerHTML = customActivityForm({ ...options, mobile: Boolean(panel.closest("#mobile-activity-dialog")) });
  bindInteractiveControls(panel);
  document.getElementById(focusId)?.focus({ preventScroll: true });
}

function openActivityDialog(options = {}) {
  const dialog = document.querySelector("#mobile-activity-dialog");
  const panel = document.querySelector("#timetable-activities");
  dialog.querySelector("[data-activity-caption]").textContent = options.editCell ? "編輯固定行程" : "固定行程";
  dialog.querySelector("#mobile-activity-heading").textContent = state.timetable[options.editCell]?.title || "新增固定行程";
  dialog.querySelector(".mobile-activity-body").append(panel);
  showActivityForm(options);
  dialog.onclose = () => {
    if (dialog.open || !dialog.isConnected) return;
    dialog.closest(".timetable-page").querySelector(".desktop-activity-panel").append(panel);
    showActivityForm({});
  };
  dialog.showModal();
}

function submitActivityForm(formElement) {
  const form = new FormData(formElement);
  const title = form.get("title")?.trim();
  const endMinutes = Number(form.get("endMinutes"));
  const editCell = formElement.dataset.editCell;
  const cell = form.get("startCell");
  const current = state.timetable[cell];
  const canSave = (!editCell || state.timetable[editCell]?.type === "custom") && (!current || (current.startCell || cell) === editCell);
  const range = cell && canSave ? customActivityRange(cell, editCell || cell) : null;
  if (!title || !range || endMinutes <= range.start || endMinutes > range.limit || !Number.isInteger(endMinutes) || endMinutes % 5 !== 0) {
    const error = formElement.querySelector("[data-activity-error]");
    error.textContent = title ? "請選擇未與其他項目重疊的結束時間。" : "請輸入其他行程名稱。";
    error.hidden = false;
    return;
  }
  perform(formElement.querySelector('[type="submit"]'), () => persistActivity(range.startCell, title, endMinutes, editCell || cell), "儲存中…");
}

function activityCell(activity) {
  const day = DAY_SEQUENCE[activity.weekday % 7];
  return day + "-" + PERIODS[activity.start_minutes / 60 - 8][0];
}

async function persistActivity(cell, title, endMinutes, originalCell = cell) {
  const [day, period] = cell.split("-");
  const start = (PERIODS.findIndex(([id]) => id === period) + 8) * 60;
  const previous = state.userState.user.fixed_activities?.find(a => activityCell(a) === originalCell);
  const snapshot = await Syllabus.updateState(({ user }) => {
    const activities = user.fixed_activities || [];
    const existing = activities.find(a => activityCell(a) === originalCell);
    if (JSON.stringify(previous) !== JSON.stringify(existing)) throw new Error("這個行程已在其他裝置修改，請重新整理課表。");
    user.original_weekly_slots ??= user.availability[0].weekly_slots;
    user.fixed_activities = activities.filter(a => activityCell(a) !== originalCell);
    const weekday = DAY_SEQUENCE.indexOf(day) || 7;
    if (title && user.fixed_activities.some(a => a.weekday === weekday && a.start_minutes < endMinutes && start < a.end_minutes)) {
      throw new Error("這段時間已有其他固定行程，請調整開始或結束時間。");
    }
    if (title) user.fixed_activities.push({ title, weekday, start_minutes: start, end_minutes: endMinutes });
  });
  acceptUserState(snapshot);
  renderAtCurrentScroll();
  app.querySelector('[data-cell="' + cell + '"]')?.focus({ preventScroll: true });
}
