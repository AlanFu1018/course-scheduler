function daySlots(slots, weekday) {
  return slots.filter(s => s.weekday === weekday).sort((a, b) => a.start_time.localeCompare(b.start_time));
}

function slotSummary(slots) {
  return slots.map(s => s.start_time + "–" + s.end_time).join("、") || "沒有時段";
}

function slotRow(slot) {
  const picker = (label, key, first) => {
    const options = Array.from({ length: 48 }, (_, i) => {
      const value = clockFromMinutes((i + first) * 30);
      return `<option ${value === slot[key] ? "selected" : ""}>${value}</option>`;
    }).join("");
    return `<label class="field">${label}<select data-clock="${key}">${options}</select></label>`;
  };
  return `<div class="custom-activity-times" data-slot-row>${picker("開始", "start_time", 0)}${picker("結束", "end_time", 1)}
    <button type="button" class="btn ghost small-btn" data-action="remove-slot">移除</button></div>`;
}

function slotsEditor(slots, prefix) {
  return DAYS.map(([, label], i) => {
    const ranges = daySlots(slots, i + 1);
    return `<details data-weekly="${prefix}" data-slot-day="${i + 1}"><summary>週${label}　<span data-times>${slotSummary(ranges)}</span></summary>
      <div class="stack">${ranges.map(slotRow).join("")}<button type="button" class="btn secondary small-btn" data-action="add-slot">新增一段</button></div></details>`;
  }).join("");
}

function collectSlots(prefix, validate = false) {
  const slots = [];
  for (const day of document.querySelectorAll(`[data-weekly="${prefix}"]`)) {
    const rows = [...day.querySelectorAll("[data-slot-row]")].map(row => ({
      field: row.querySelector("select"), start_time: row.querySelector("[data-clock=start_time]").value,
      end_time: row.querySelector("[data-clock=end_time]").value,
    })).sort((a, b) => a.start_time.localeCompare(b.start_time));
    let previous = "";
    for (const { field, start_time, end_time } of rows) {
      if (validate && (start_time >= end_time || start_time < previous)) {
        day.open = true;
        field.focus();
        throw Object.assign(new Error(start_time >= end_time ? "結束時間要晚於開始時間。" : "這段時間和同一天的另一段重疊了。"), { field });
      }
      previous = end_time;
      slots.push({ weekday: Number(day.dataset.slotDay), start_time, end_time });
    }
  }
  if (validate && !slots.length) throw new Error("請至少新增一段可讀書的時間。");
  return slots;
}

function updateSlotEditor(day) {
  day.querySelector("[role=status]")?.remove();
  const prefix = day.dataset.weekly;
  const slots = collectSlots(prefix);
  day.querySelector("[data-times]").textContent = slotSummary(daySlots(slots, Number(day.dataset.slotDay)));
  updateExceptionPreview();
}

function changeSlot(button, add) {
  const day = button.closest("[data-weekly]");
  const addButton = day.querySelector("[data-action=add-slot]");
  if (add) {
    const rows = daySlots(collectSlots(day.dataset.weekly), Number(day.dataset.slotDay));
    const preferred = rows.length ? minutesFromClock(rows.at(-1).end_time) : 8 * 60;
    const free = Array.from({ length: 48 }, (_, i) => (preferred + i * 30) % 1440)
      .find(minute => !rows.some(s => minutesFromClock(s.start_time) <= minute && minute < minutesFromClock(s.end_time)));
    if (free == null) {
      let status = day.querySelector("[role=status]");
      if (!status) { status = document.createElement("p"); status.setAttribute("role", "status"); addButton.after(status); }
      status.textContent = "這一天的時間已全部選取。";
      return;
    }
    addButton.insertAdjacentHTML("beforebegin", slotRow({ start_time: clockFromMinutes(free), end_time: clockFromMinutes(free + 30) }));
    addButton.previousElementSibling.querySelector("select").focus();
  } else {
    button.closest("[data-slot-row]").remove();
    addButton.focus();
  }
  updateSlotEditor(day);
}

function busyDateRow(date) {
  return `<div class="row"><label class="field">忙碌日期<input type="date" data-busy-date value="${escapeHtml(date)}"></label>
    <button type="button" class="btn ghost small-btn" data-action="remove-busy-date">移除</button></div>`;
}

function updateBusyDates() {
  state.busyDates = busyDateValues();
  const summary = document.querySelector("[data-busy-dates]").closest("details").querySelector("summary");
  summary.textContent = `整天忙碌的日期（${new Set(state.busyDates.filter(Boolean)).size} 天）`;
}

function busyDateValues() {
  return [...document.querySelectorAll("[data-busy-date]")].map(input => input.value);
}

const setupSteps = [0, 1, 4, 5];

function setupProgressFor(step, user, studyPage = 1) {
  const stage = logicalStageForSetupStep(step);
  const plan_id = state.plan?.schedule.plan_id || null;
  const unlocked = user.setup_progress?.plan_id === plan_id ? user.setup_progress.highest_stage : 1;
  return { stage, highest_stage: Math.max(stage, unlocked, state.highestSetupStage), plan_id,
    ...(stage === 3 ? { study_page: studyPage } : {}) };
}

async function enterSetup(step, studyPage = 1) {
  if (step === 4 && studyPage === 2) await loadMissingMeetings();
  const snapshot = await Syllabus.updateState(({ user }) => { user.setup_progress = setupProgressFor(step, user, studyPage); });
  acceptUserState(snapshot);
  setState({ setupComplete: false, setupStep: step, studyPage, weeklyEdits: null, busyDates: null,
    highestSetupStage: snapshot.user.setup_progress.highest_stage });
  window.scrollTo(0, 0);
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

// A course awaiting syllabus corrections can be missing from planning-input after reload.
async function loadMissingMeetings() {
  for (const section of selectedSections().filter(s => !s.meetings.length && s.course_key)) {
    const saved = await Syllabus.resolveSection(section.course_key);
    section.meetings = saved.meetings;
    applySection(section);
  }
}

const halfHours = Array.from({ length: 48 }, (_, i) => i * 30);
const slotKey = (day, minute) => (day - 1) * 1440 + minute;

function selectedMinutes(slots) {
  const minutes = new Set();
  for (const slot of slots) {
    const end = minutesFromClock(slot.end_time);
    for (let start = minutesFromClock(slot.start_time); start < end; start += 30) {
      minutes.add(slotKey(slot.weekday, start));
    }
  }
  for (const [key, selected] of state.weeklyEdits || []) {
    if (selected) minutes.add(key);
    else minutes.delete(key);
  }
  return minutes;
}

function weeklyRanges(minutes) {
  const ranges = [];
  for (const key of [...minutes].sort((a, b) => a - b)) {
    const weekday = Math.floor(key / 1440) + 1, start = key % 1440;
    const start_time = clockFromMinutes(start), end_time = clockFromMinutes(start + 30);
    const prior = ranges.at(-1);
    if (prior?.weekday === weekday && prior.end_time === start_time) prior.end_time = end_time;
    else ranges.push({ weekday, start_time, end_time });
  }
  return ranges;
}

function availabilityGrid() {
  const user = state.userState.user;
  const selected = selectedMinutes(user.original_weekly_slots ?? user.availability[0].weekly_slots);
  const busy = (user.fixed_activities || []).map(activity => ({ ...activity, kind: "event" }));
  for (const section of selectedSections()) {
    for (const meeting of section.meetings) {
      busy.push({ title: section.name, kind: "course", weekday: DAY_SEQUENCE.indexOf(meeting.day) || 7,
        start_minutes: minutesFromClock(meeting.start), end_minutes: minutesFromClock(meeting.end) });
    }
  }
  const rows = halfHours.map(minute => {
    const start = clockFromMinutes(minute), end = clockFromMinutes(minute + 30);
    const cells = DAYS.map(([, day], i) => {
      const key = slotKey(i + 1, minute);
      const busyHere = busy.filter(b => b.weekday === i + 1 && b.start_minutes < minute + 30 && minute < b.end_minutes);
      const conflict = busyHere.map(b => escapeHtml(b.title)).join("、");
      const pressed = !conflict && selected.has(key);
      return `<button type="button" class="schedule-cell ${pressed ? "filled" : ""}" data-slot="${key}" tabindex="-1"
        aria-pressed="${pressed}" aria-label="週${day} ${start}–${end} ${conflict || "可讀書"}" ${conflict ? `disabled data-occupied="${busyHere[0].kind}"` : ""}>
        ${conflict ? `<strong>${conflict}</strong>` : `<span aria-hidden="true">${pressed ? "✓" : "＋"}</span>`}</button>`;
    }).join("");
    return `<div class="schedule-row"><div class="period-label"><strong>${start}</strong></div>${cells}</div>`;
  }).join("");
  return scheduleGrid(rows, "每週可讀書時段", "availability-grid");
}

function bindAvailabilityGrid(grid) {
  const cells = new Map([...grid.querySelectorAll("button:not(:disabled)")].map(b => [Number(b.dataset.slot), b]));
  const savedSlots = state.userState.user.original_weekly_slots ?? state.userState.user.availability[0].weekly_slots;
  const firstSelected = grid.querySelector('[aria-pressed="true"]');
  const initial = firstSelected || cells.get(480) || cells.values().next().value;
  if (initial) initial.tabIndex = 0;
  if (initial) grid.scrollTop = initial.parentElement.offsetTop - grid.firstElementChild.offsetHeight - initial.offsetHeight * 2;
  const card = grid.closest(".availability-card");
  const status = card.querySelector("[data-range-status]");
  const total = card.querySelector("[data-selected-hours]");
  const mobileTotal = grid.closest("form").querySelector("[data-mobile-selected]");
  function updateTotal() {
    const count = grid.querySelectorAll('[aria-pressed="true"]').length;
    total.textContent = `${count} 格・${count / 2} 小時`;
    mobileTotal.textContent = total.textContent;
  }
  updateTotal();
  let anchor, drag, pointerType, dragged = false;
  const cellAt = target => target?.closest("[data-slot]:not(:disabled)");
  const sameDay = (a, b) => Math.floor(Number(a.dataset.slot) / 1440) === Math.floor(Number(b.dataset.slot) / 1440);

  function paint(start, end, pressed) {
    const a = Number(start.dataset.slot), b = Number(end.dataset.slot);
    state.weeklyEdits ??= new Map();
    for (let key = Math.min(a, b); key <= Math.max(a, b); key += 30) {
      const cell = cells.get(key);
      if (!cell || cell.getAttribute("aria-pressed") === String(pressed)) continue;
      const day = Math.floor(key / 1440) + 1, startTime = clockFromMinutes(key % 1440);
      const saved = savedSlots.some(s => s.weekday === day && s.start_time <= startTime && startTime < s.end_time);
      if (saved === pressed) state.weeklyEdits.delete(key);
      else state.weeklyEdits.set(key, pressed);
      cell.setAttribute("aria-pressed", String(pressed));
      cell.classList.toggle("filled", pressed);
      cell.firstElementChild.textContent = pressed ? "✓" : "＋";
    }
    updateTotal();
  }
  function clearAnchor() {
    anchor?.classList.remove("range-start");
    anchor = null;
    status.textContent = "";
  }
  grid.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0 || operationPending) return;
    pointerType = event.pointerType;
    dragged = false;
    const cell = cellAt(event.target);
    if (event.pointerType !== "mouse" || !cell) return;
    clearAnchor();
    drag = { cell, pressed: cell.getAttribute("aria-pressed") !== "true" };
    cell.setPointerCapture(event.pointerId);
  };
  grid.onpointermove = event => {
    if (!drag || !event.buttons || operationPending) return;
    const end = cellAt(document.elementFromPoint(event.clientX, event.clientY));
    if (end && end !== drag.end && sameDay(drag.cell, end)) {
      dragged ||= end !== drag.cell;
      drag.end = end;
      const a = Number(drag.cell.dataset.slot), b = Number(end.dataset.slot);
      for (const [key, cell] of cells) {
        cell.classList.toggle("range-preview", key >= Math.min(a, b) && key <= Math.max(a, b));
      }
    }
  };
  grid.onpointerup = () => {
    if (drag && dragged && !operationPending) paint(drag.cell, drag.end, drag.pressed);
  };
  grid.onlostpointercapture = grid.onpointercancel = () => {
    drag = null;
    grid.querySelectorAll(".range-preview").forEach(cell => cell.classList.remove("range-preview"));
  };
  grid.onclick = event => {
    const cell = cellAt(event.target);
    if (!cell || operationPending || (event.detail && dragged)) return;
    const touch = event.detail > 0 && (event.pointerType || pointerType) === "touch";
    if (touch && anchor && anchor !== cell && sameDay(anchor, cell)) {
      paint(anchor, cell, anchor.getAttribute("aria-pressed") === "true");
      clearAnchor();
      return;
    }
    clearAnchor();
    paint(cell, cell, cell.getAttribute("aria-pressed") !== "true");
    if (touch) {
      anchor = cell;
      cell.classList.add("range-start");
      const minute = Number(cell.dataset.slot);
      status.textContent = `起點：週${DAYS[Math.floor(minute / 1440)][1]} ${clockFromMinutes(minute % 1440)}。再點同一天的結束格，可套用到整段。`;
    }
  };
  grid.onfocusin = event => {
    const cell = cellAt(event.target);
    if (!cell) return;
    grid.querySelector('[tabindex="0"]')?.setAttribute("tabindex", "-1");
    cell.tabIndex = 0;
  };
  grid.onkeydown = event => {
    const offset = { ArrowUp: -30, ArrowDown: 30, ArrowLeft: -1440, ArrowRight: 1440 }[event.key];
    if (!offset) return;
    event.preventDefault();
    const start = Number(event.target.dataset.slot);
    for (let key = start + offset; key >= 0 && key < 7 * 1440; key += offset) {
      if (Math.abs(offset) === 30 && Math.floor(start / 1440) !== Math.floor(key / 1440)) break;
      if (cells.has(key)) {
        if (event.shiftKey && Math.abs(offset) === 30 && !operationPending) {
          paint(event.target, cells.get(key), event.target.getAttribute("aria-pressed") === "true");
        }
        cells.get(key).focus();
        break;
      }
    }
  };
}

function availabilityFields() {
  const dates = state.busyDates ?? (state.userState?.user.date_overrides || []).filter(d => !d.slots.length).map(d => d.date);
  const periods = state.userState?.user.availability.slice(1) || [];
  return `<section class="availability-card"><div class="availability-calendar"><p class="small" role="status" data-range-status></p>
    ${availabilityGrid()}</div><aside class="availability-aside"><div class="card availability-total"><span>每週已選</span><strong data-selected-hours></strong>
    <p class="slot-legend"><span>✓ 可讀</span><span>◆ 行程占用</span><span>■ 上課占用</span></p></div>
    <details ${dates.length ? "open" : ""}><summary>整天忙碌的日期（${dates.filter(Boolean).length} 天）</summary>
      <div class="stack" data-busy-dates>${dates.map(busyDateRow).join("")}<button type="button" class="btn secondary small-btn" data-action="add-busy-date">新增日期</button></div></details>
    ${periods.map(rule => `<details><summary>非常時期　${escapeHtml(rule.valid_from)} ～ ${escapeHtml(rule.valid_to)}</summary>
      <p>這段期間會以以下時段取代平常時段。</p>${weekComparison(state.userState.user.availability[0].weekly_slots, rule.weekly_slots)}</details>`).join("")}</aside></section>`;
}

function acceptUserState(snapshot) {
  state.userState = snapshot;
  const rule = snapshot.user.availability[0];
  state.globalStudySettings = { sessionMinutes: rule.session_minutes, dailyLimitMinutes: rule.daily_max_minutes, bufferDays: rule.exam_buffer_days, breakMinutes: rule.break_minutes };
  for (const row of snapshot.user_courses) {
    let section = Object.values(state.importedSections).find(s => s.course_key === row.course_key);
    const course = state.planningInput?.courses.find(c => c.course_key === row.course_key);
    if (!section || (section.id === row.course_key && !section.meetings.length && course?.sessions?.length)) {
      section = { id: row.course_key, course_key: row.course_key, subjectId: row.course_key, name: courseName(row.course_key),
        teacher: course?.instructor || "", code: "", category: "school", meetings: [] };
      for (const session of course?.sessions || []) {
        const start = minutesFromClock(session.start_time), end = minutesFromClock(session.end_time);
        section.meetings.push({ day: DAY_SEQUENCE[session.weekday % 7], start: session.start_time, end: session.end_time,
          periods: PERIODS.filter((_, i) => start < (i + 9) * 60 && end > (i + 8) * 60).map(([id]) => id) });
      }
      state.importedSections[section.id] = section;
    }
    section.active = row.active;
    if (row.active) applySection(section);
    else removeSection(section.id);
    state.coursePreferences[section.id] = { familiarity: row.familiarity, difficulty: row.difficulty, target_grade: row.target_grade };
  }
  for (const [key, entry] of Object.entries(state.timetable)) {
    if (entry.type === "custom") delete state.timetable[key];
  }
  for (const activity of snapshot.user.fixed_activities || []) {
    const startCell = activityCell(activity);
    const day = DAY_SEQUENCE[activity.weekday % 7];
    const entry = { type: "custom", title: activity.title, startCell, endMinutes: activity.end_minutes };
    for (let minute = activity.start_minutes; minute < activity.end_minutes; minute += 60) {
      state.timetable[day + "-" + PERIODS[minute / 60 - 8][0]] = entry;
    }
  }
}

async function persistStudySettings(step, page) {
  const editingTimes = state.studyPage === 2;
  const dates = editingTimes ? [...new Set(busyDateValues().filter(Boolean))] : [];
  if (editingTimes && !document.querySelector('.availability-grid [aria-pressed="true"]')) throw new Error("請至少選一格可讀書的時間。");
  if (dates.some(date => !parseDateInput(date) || dateInputValue(parseDateInput(date)) !== date)) throw new Error("請填寫有效的忙碌日期。");
  const previous = state.userState;
  const settings = globalStudySettings();
  const snapshot = await Syllabus.updateState(fresh => {
    const rule = fresh.user.availability[0];
    // Apply only edited fields to the latest server copy.
    const original = previous.user.availability[0];
    fresh.user.setup_progress = setupProgressFor(step, fresh.user, page);
    if (editingTimes) {
      if (state.weeklyEdits?.size) {
        const base = fresh.user.original_weekly_slots ?? rule.weekly_slots;
        fresh.user.original_weekly_slots = weeklyRanges(selectedMinutes(base));
      }
      const previousBusy = previous.user.date_overrides.filter(d => !d.slots.length).map(d => d.date);
      const removed = previousBusy.filter(d => !dates.includes(d));
      const added = dates.filter(d => !previousBusy.includes(d));
      fresh.user.date_overrides = fresh.user.date_overrides.filter(d => !(removed.includes(d.date) && !d.slots.length) && !added.includes(d.date))
        .concat(added.map(date => ({ date, slots: [] })));
    }
    if (state.studyPage === 1) {
      for (const [field, key] of [["session_minutes", "sessionMinutes"], ["daily_max_minutes", "dailyLimitMinutes"], ["exam_buffer_days", "bufferDays"], ["break_minutes", "breakMinutes"]]) {
        if (Number(settings[key]) !== original[field]) rule[field] = Number(settings[key]);
      }
    }
    if (state.studyPage !== 3) return;
    for (const section of selectedSections()) {
      if (!section.course_key) continue;
      const row = fresh.user_courses.find(c => c.course_key === section.course_key);
      const original = previous.user_courses.find(c => c.course_key === section.course_key);
      if (!row || !original) continue;
      const prefs = coursePreference(section.id);
      for (const key of ["familiarity", "difficulty", "target_grade"]) {
        if (prefs[key] !== original[key]) row[key] = prefs[key];
      }
    }
  });
  acceptUserState(snapshot);
  state.weeklyEdits = null;
  state.busyDates = null;
}

function accountCopyControl(label) {
  return `<div class="account-copy"><button type="button" class="btn secondary" data-action="copy-account">${label}</button><span data-copy-status role="status"></span>
    <label class="field" data-manual-copy hidden>手動複製帳號代碼<input readonly type="text" autocomplete="off" spellcheck="false"></label></div>`;
}

function accountFields(expanded = false) {
  const nickname = state.profile.nickname || "中央學生";
  const school = state.profile.school === "ncu" ? "國立中央大學" : state.profile.school ? "其他學校" : "";
  return `<details class="card account-card" ${expanded ? "open" : ""}><summary><span>帳號</span></summary><form id="account-form" class="stack">
    <div class="account-identity"><b aria-hidden="true">${escapeHtml(Array.from(nickname).at(-1))}</b><div><strong>${escapeHtml(nickname)}</strong><small>${escapeHtml([school, state.profile.grade].filter(Boolean).join("・"))}</small></div></div>
    <p class="account-help">在另一台裝置輸入帳號代碼，就能找回同一份課表與進度。</p>
    ${accountCopyControl("複製我的帳號代碼")}
    <div class="account-switch"><label for="switch-id">切換到其他帳號</label><div><input id="switch-id" type="password" autocomplete="off" placeholder="貼上帳號代碼">
    <button type="submit" class="btn secondary" data-action="switch-account">切換</button></div></div>
    <button type="button" class="btn ghost" data-action="create-account">建立新帳號</button></form></details>`;
}

async function switchAccount() {
  const id = document.querySelector("#switch-id").value.trim();
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error("請輸入有效的帳號代碼。");
  const { exists } = await Syllabus.readState(id);
  if (!exists) throw new Error("找不到此帳號。");
  Syllabus.selectUser(id);
  location.reload();
}

function semesterOptions() {
  const year = Number(state.semester.slice(0, 3));
  const known = new Set([state.semester, ...Object.keys(state.userState?.user.semesters || {}).map(term => term.replace("-", "")),
    ...(state.catalogTerms || [])]);
  for (let y = year - 2; y <= year + 2; y++) for (const half of [1, 2]) known.add(String(y).padStart(3, "0") + half);
  return `<label class="field">查詢學期<select id="school-semester">${[...known].sort().reverse().map(term =>
    `<option value="${escapeHtml(term)}" ${term === state.semester ? "selected" : ""}>${semesterLabel(term)}</option>`).join("")}
    <option value="other">其他學期…</option></select></label>`;
}

function semesterLabel(term) {
  return escapeHtml(term.slice(0, 3)) + " 學年度第 " + escapeHtml(term.slice(-1)) + " 學期";
}

function chooseOtherSemester(select) {
  select.value = state.semester;
  openDynamicModal(`<dialog class="modal-backdrop setup-dialog" aria-labelledby="other-term-title"><form class="modal stack semester-picker"><header class="row-between"><div><div class="eyebrow">其他學期</div><h2 class="section-title" id="other-term-title">選擇清單以外的學期</h2></div><button type="button" class="btn secondary setup-close" data-action="close-modal" aria-label="關閉">×</button></header>
    <div class="semester-choice-row"><label class="field">學年度<input name="year" type="number" min="100" max="999" required value="${Number(state.semester.slice(0, 3))}"></label>
    <fieldset class="setup-choice"><legend>學期</legend><div>${["1","2"].map(half => `<label><input type="radio" name="half" aria-label="第 ${half} 學期" value="${half}" ${state.semester.endsWith(half) ? "checked" : ""}><span>第 ${half}</span></label>`).join("")}</div></fieldset></div>
    <p class="small muted">請填三位數學年度。選擇後會查詢這個學期的課程。</p>
    <div class="button-grid"><button class="btn secondary" type="button" data-action="close-modal">取消</button>
    <button class="btn primary" type="submit" data-action="choose-semester">選擇學期</button></div></form></dialog>`);
}

function applyOtherSemester(form) {
  if (!form.reportValidity()) return;
  const term = String(form.elements.year.valueAsNumber) + form.elements.half.value;
  state.catalogTerms = [...new Set([...(state.catalogTerms || []), term])];
  closeAndRestore();
  const select = document.querySelector("#school-semester");
  if (![...select.options].some(option => option.value === term)) select.add(new Option(semesterLabel(term), term));
  select.value = term;
  select.dispatchEvent(new Event("change", { bubbles: true }));
  document.querySelector("#school-semester").focus();
}

function semesterKey(semester) {
  return semester.slice(0, 3) + "-" + semester.slice(3);
}

function semesterFields() {
  return `<div class="profile-term">${semesterOptions()}<button type="button" class="btn ghost" data-action="other-profile-term">選其他學期</button></div>` + semesterDates(semesterKey(state.semester));
}

function semesterEndHint(start, end) {
  const date = parseDateInput(start);
  if (!date || end) return "學期結束日留空時以 18 週計算。";
  date.setDate(date.getDate() + 18 * 7 - 1);
  return `結束日留空會從開學日推 18 週，到 ${dateInputValue(date).replaceAll("-", "/")}。`;
}

function semesterDates(term) {
  const period = state.userState?.user.semesters?.[term];
  const start = escapeHtml(period?.start_date || "");
  return `<div class="field"><div class="plan-range-fields">
    <div class="field"><label for="semester-start">學期開始日（必填）</label>
      <input id="semester-start" type="date" required value="${start}"></div>
    <div class="field"><label for="semester-end">學期結束日（選填）</label>
      <input id="semester-end" type="date" min="${start}" value="${escapeHtml(period?.end_date || "")}" aria-describedby="semester-end-hint"></div></div>
    <small class="muted" id="semester-end-hint">${semesterEndHint(start, period?.end_date)}</small></div>`;
}

async function persistSemester(form, step) {
  const term = semesterKey(form.querySelector("#school-semester").value);
  const start_date = form.querySelector("#semester-start").value;
  const end_date = form.querySelector("#semester-end").value || null;
  const prior = state.userState.user.semesters?.[term];
  const datesChanged = prior?.start_date !== start_date || (prior?.end_date || null) !== end_date;
  const snapshot = await Syllabus.updateState(({ user }) => {
    if (datesChanged) (user.semesters ??= {})[term] = { start_date, end_date };
    user.setup_progress = setupProgressFor(step, user);
  });
  if (snapshot.user_courses.length && datesChanged) await refreshPlanningInput();
  acceptUserState(snapshot);
}
