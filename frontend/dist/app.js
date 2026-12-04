const STORAGE_KEY = "ncu-study-planner-prototype-v4";

function currentSemester(today = new Date()) {
  const month = today.getMonth() + 1;
  const year = today.getFullYear() - 1911 - (month < 8 ? 1 : 0);
  return String(year) + (month >= 8 || month === 1 ? "1" : "2");
}
const DAYS = [
  ["mon", "一"], ["tue", "二"], ["wed", "三"],
  ["thu", "四"], ["fri", "五"], ["sat", "六"],
  ["sun", "日"],
];

const DAY_SEQUENCE = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY_LABELS = { sun: "日", mon: "一", tue: "二", wed: "三", thu: "四", fri: "五", sat: "六" };

// Ryan's v2 user state uses Asia/Taipei, including deadlines and missed-task checks.
const plannerDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" });
function dateForOffset(offset = 0, now = new Date()) {
  const parts = Object.fromEntries(plannerDate.formatToParts(now).map(p => [p.type, p.value]));
  const date = new Date(Number(parts.year), Number(parts.month) - 1, Number(parts.day), 12);
  date.setDate(date.getDate() + offset);
  return date;
}

function dateInputValue(date = dateForOffset()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseDateInput(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day, 12, 0, 0, 0);
  return Number.isNaN(date.getTime()) ? null : date;
}

function planRangeDetails(range = state?.planRange, creating = !state?.setupComplete) {
  const start = parseDateInput(range?.startDate);
  const end = parseDateInput(range?.endDate);
  if (!start || !end) return { valid: false, days: 0, label: "請選擇完整的開始與結束日期" };
  const days = Math.round((end - start) / 86400000) + 1;
  if (creating && days > 365) return { valid: false, days: 0, label: "規劃期間最多 365 天" };
  if (days < 1) return { valid: false, days: 0, label: "結束日期不能早於開始日期" };
  return {
    valid: true,
    days,
    label: `${start.getFullYear()}/${start.getMonth() + 1}/${start.getDate()}－${end.getFullYear()}/${end.getMonth() + 1}/${end.getDate()}，共 ${days} 天`,
  };
}

function dayKeyForDate(date) {
  return DAY_SEQUENCE[date.getDay()];
}

function currentDayKey() {
  return dayKeyForDate(dateForOffset());
}

function shortDateLabel(date) {
  return `${date.getMonth() + 1}/${date.getDate()}（${DAY_LABELS[dayKeyForDate(date)]}）`;
}

function fullDateLabel(date = dateForOffset()) {
  return `${date.getMonth() + 1}月${date.getDate()}日・星期${DAY_LABELS[dayKeyForDate(date)]}`;
}

function currentWeekDays(today = dateForOffset()) {
  const mondayOffset = today.getDay() === 0 ? -6 : 1 - today.getDay();
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(today);
    date.setDate(today.getDate() + mondayOffset + index);
    return { day: dayKeyForDate(date), label: DAY_LABELS[dayKeyForDate(date)], date, short: `${date.getMonth() + 1}/${date.getDate()}` };
  });
}

function dateLabelForDay(day) {
  const match = currentWeekDays().find(item => item.day === day);
  return match ? shortDateLabel(match.date) : shortDateLabel(dateForOffset());
}

const PERIODS = [
  ["1", "08:00–08:50"], ["2", "09:00–09:50"], ["3", "10:00–10:50"],
  ["4", "11:00–11:50"], ["Z", "12:00–12:50"], ["5", "13:00–13:50"],
  ["6", "14:00–14:50"], ["7", "15:00–15:50"], ["8", "16:00–16:50"],
  ["9", "17:00–17:50"], ["A", "18:00–18:50"], ["B", "19:00–19:50"],
  ["C", "20:00–20:50"], ["D", "21:00–21:50"], ["E", "22:00–22:50"],
  ["F", "23:00–23:50"],
];

function logicalStageForSetupStep(step) {
  if (step === 0) return 1;
  if (step === 1) return 2;
  if (step === 4 || step === 2 || step === 3) return 3;
  if (step === 5) return 4;
  return 1;
}

const defaultState = {
  route: "today",
  setupStep: 0,
  studyPage: 1,
  highestSetupStage: 1,
  setupComplete: false,

  profile: { nickname: "", school: "", department: "", grade: "" },

  timetable: {},
  importedSections: {},
  activeCell: "",

  coursePreferences: {},
  globalStudySettings: {
    sessionMinutes: 50,
    dailyLimitMinutes: 180,
    bufferDays: 3,
    breakMinutes: 10,
  },
  planRange: {
    startDate: dateInputValue(dateForOffset()),
    endDate: dateInputValue(dateForOffset(13)),
  },
  courseSupplements: {},
  supplementCourseId: "",
  supplementUploadError: "",
  excluded: [],
  semester: currentSemester(),

  planWeekPage: 0,

  activeCourseId: "",

  toast: "",
};

function preferenceKey() { return STORAGE_KEY + ":" + Syllabus.userId(); }

function loadState() {
  const initial = structuredClone(defaultState);
  try {
    const old = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    const saved = JSON.parse(localStorage.getItem(preferenceKey()) || "null") || old;
    initial.profile = { ...initial.profile, ...saved.profile };
    initial.courseSupplements = saved.courseSupplements || {};
    initial.semester = saved.semester || initial.semester;
    if (localStorage.getItem(STORAGE_KEY)) {
      localStorage.setItem(preferenceKey(), JSON.stringify({ profile: initial.profile, courseSupplements: initial.courseSupplements }));
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch { /* Invalid browser preferences can be recreated during setup. */ }
  return initial;
}

let state = loadState();
const app = document.querySelector("#app");
let syllabusSearch = null;
let syllabusReview = null;

function save() {
  const { profile, courseSupplements, semester } = state;
  localStorage.setItem(preferenceKey(), JSON.stringify({ profile, courseSupplements, semester }));
}

function setState(patch) {
  state = { ...state, ...patch };
  save();
  render();
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#039;",
  })[character]);
}

const navigation = [
  ["today", "今日", "M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"],
  ["calendar", "計畫", "M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z M4 10h16M8 3v4M16 3v4"],
  ["courses", "課程", "M5 4.5h11a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3z M5 17a3 3 0 0 1 3-3h11"],
  ["progress", "進度", "M5 20V11M12 20V5M19 20v-6"],
  ["medals", "獎牌", "M12 8a6 6 0 1 1 0 12a6 6 0 1 1 0-12z M8.5 3.5L10 8.5M15.5 3.5L14 8.5"],
];
const settingsIcon = "M4 7h9m4 0h3M4 17h3m4 0h9 M17 7a2 2 0 1 1-4 0a2 2 0 1 1 4 0 M11 17a2 2 0 1 1-4 0a2 2 0 1 1 4 0";

function uiIcon(path) {
  return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"></path></svg>`;
}

let sidebarCollapsed = false;
let mascotPaused = false;

function topbar(title, action = "") {
  const pageTitle = !state.setupComplete ? `第 ${logicalStageForSetupStep(state.setupStep)} / 4 步・${title}` : title;
  const settings = `<button type="button" class="topbar-settings" data-target="topbar" data-action="open-settings" aria-label="開啟設定">${uiIcon(settingsIcon)}</button>`;
  return `<header class="topbar${mascotPaused ? " is-paused" : ""}">
    <div class="mascot-track" aria-hidden="true">
      <div class="mascot-runner"><div class="mascot-sprite"></div></div>
      <div class="mascot-flyer"><div class="mascot-bird"></div></div>
    </div>
    <div class="topbar-title">
      <div class="brand">Sqedule 讀書規劃器</div>${sidebarBrand(true)}
      <div class="topbar-details">${title ? `<div class="small muted">${pageTitle}</div>` : ""}${action}</div>
    </div>
    <div class="topbar-actions"><button type="button" class="mascot-toggle" aria-label="${mascotPaused ? "播放頁首動物動畫" : "暫停頁首動物動畫"}" aria-pressed="${mascotPaused}"><span aria-hidden="true">${mascotPaused ? "▶" : "Ⅱ"}</span></button>${settings}</div>
  </header>`;
}

function nav() {
  if (!state.setupComplete) return "";
  const current = state.route === "medals" ? "progress" : state.route;
  return `<nav class="nav" aria-label="主要導覽">${navigation.slice(0, 4).map(([route, label, path]) =>
    `<button class="nav-btn" data-nav="${route}" ${current === route ? 'aria-current="page"' : ""}><span class="nav-pill">${uiIcon(path)}</span>${label}</button>`).join("")}</nav>`;
}

function setupSidebar() {
  if (state.setupComplete) return "";
  const current = logicalStageForSetupStep(state.setupStep);
  const steps = [
    [1, 0, "基本資料"], [2, 1, "課表"], [3, 4, "讀書條件"], [4, 5, "確認範圍"],
  ];
  return `<aside class="setup-sidebar"><div class="sidebar-label">設定步驟</div><nav class="setup-steps" aria-label="設定流程">${steps.map(([stage, target, label]) => {
    const locked = stage > state.highestSetupStage;
    const active = stage === current;
    return `<button type="button" class="setup-step ${active ? "active" : ""} ${stage < current || (!locked && !active) ? "complete" : ""}" data-action="goto-setup-step" data-setup-target="${target}" data-stage="${stage}" aria-label="步驟 ${stage}，${label}" title="${label}" ${locked ? "disabled" : ""} ${active ? `aria-current="step"` : ""}><span class="setup-step-number">${stage}</span><span><strong>${label}</strong></span></button>`;
  }).join("")}</nav><div class="dashboard-sidebar-footer">${sidebarSettingsButton()}</div></aside>`;
}

function sidebarSettingsButton() {
  return `<button class="dashboard-nav-item" data-target="sidebar" data-action="open-settings" aria-label="開啟設定" title="設定">${uiIcon(settingsIcon)}<span>設定</span></button>`;
}

function sidebarProfile() {
  const nickname = state.profile.nickname || "中央學生";
  return `<button type="button" class="dashboard-profile" data-action="open-account" aria-haspopup="dialog" aria-label="${escapeHtml(nickname)}・帳號" title="帳號管理"><span aria-hidden="true">${escapeHtml(Array.from(nickname).at(-1))}</span><span class="dashboard-profile-info"><strong>${escapeHtml(nickname)}・帳號</strong></span></button>`;
}

function dashboardSidebar() {
  if (!state.setupComplete) return "";
  return `<aside class="dashboard-sidebar">
    <nav class="dashboard-nav" aria-label="桌面版主要導覽">
      ${navigation.map(([route, label, path]) => `<button type="button" class="dashboard-nav-item" data-nav="${route}" title="${label}" aria-label="${label}" ${state.route === route ? 'aria-current="page"' : ""}>${uiIcon(path)}<span>${label}</span></button>`).join("")}
    </nav>
    <div class="dashboard-sidebar-footer">
      ${sidebarSettingsButton()}
      ${sidebarProfile()}
    </div>
  </aside>`;
}

function shell(content, title = "", action = "") {
  const setup = setupSidebar();
  const dashboard = dashboardSidebar();
  const frameClass = setup ? "setup-frame" : dashboard ? "dashboard-frame" : "";
  return `<div class="app-frame ${frameClass}" data-sidebar-collapsed="${sidebarCollapsed}">${frameClass ? `<div class="sidebar-drawer"><div class="sidebar-heading">${sidebarBrand(true)}<button type="button" class="sidebar-rail" aria-expanded="${!sidebarCollapsed}" aria-label="${sidebarCollapsed ? "展開側邊欄" : "收合側邊欄"}" aria-controls="planner-sidebar">${uiIcon("M14 6l-6 6 6 6")}</button></div><div id="planner-sidebar">${setup || dashboard}</div></div>` : ""}<div class="shell">${topbar(title, action)}${content}${nav()}</div></div>${state.toast ? `<div class="toast" role="status">${escapeHtml(state.toast)}</div>` : ""}`;
}

function setupProgress(step) {
  return `<div class="stepper" aria-label="設定進度">${[1,2,3,4].map(n => `<span class="step ${n <= step ? "done" : ""}"></span>`).join("")}</div>`;
}

function profileDropdown(id, label, placeholder, options) {
  const current = options.find(([value]) => value === state.profile[id]);
  return `<div class="field profile-select" data-custom-select>
    <span class="label" id="${id}-label">${label}</span>
    <input type="hidden" name="${id}" data-profile-select value="${current?.[0] || ""}" />
    <button id="${escapeHtml(id)}" class="custom-select-trigger" type="button" aria-haspopup="listbox" aria-expanded="false" aria-controls="${id}-options" aria-labelledby="${id}-label ${id}-value">
      <span id="${id}-value" data-select-label>${current?.[1] || placeholder}</span><span class="custom-select-chevron" aria-hidden="true"></span>
    </button>
    <div id="${id}-options" class="custom-select-menu" role="listbox" aria-labelledby="${id}-label" hidden>
      ${options.map(([value, text]) => `<button type="button" role="option" tabindex="-1" class="custom-select-option${current?.[0] === value ? " selected" : ""}" aria-selected="${current?.[0] === value}" data-select-value="${value}">${text}</button>`).join("")}
    </div>
  </div>`;
}

function closeSelectMenu(menu) {
  menu.hidden = true;
  menu.closest("[data-custom-select]").querySelector(".custom-select-trigger").setAttribute("aria-expanded", "false");
}

function openSelectMenu(trigger, menu) {
  document.querySelectorAll(".custom-select-menu:not([hidden])").forEach(closeSelectMenu);
  // Keep the list inside the visible part of the form, including scrollable dialogs.
  const anchor = trigger.getBoundingClientRect();
  let top = 0;
  let bottom = document.documentElement.clientHeight;
  for (let parent = trigger.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    if (getComputedStyle(parent).overflowY === "visible") continue;
    const edge = parent.getBoundingClientRect().top + parent.clientTop;
    top = Math.max(top, edge);
    bottom = Math.min(bottom, edge + parent.clientHeight);
  }
  const below = bottom - anchor.bottom - 6;
  const above = anchor.top - top - 6;
  menu.style.removeProperty("--menu-space");
  menu.hidden = false;
  const opensUp = below < menu.offsetHeight && above > below;
  menu.classList.toggle("opens-up", opensUp);
  menu.style.setProperty("--trigger-height", anchor.height + "px");
  menu.style.setProperty("--menu-space", Math.max(0, opensUp ? above : below) + "px");
  trigger.setAttribute("aria-expanded", "true");
}

function schoolSupportText() {
  return "<strong>目前支援中央大學課程目錄</strong><span>選擇其他學校也會查詢中央大學開設的課程。</span>";
}

function sidebarBrand(light = false) {
  return `<div class="sidebar-brand"><img class="sidebar-wordmark" src="./sqedule-${light ? "white" : "ink"}.png" alt="Sqedule"></div>`;
}

function onboarding() {
  const isNcu = state.profile.school === "ncu";
  const grades = ["大一", "大二", "大三", "大四", "碩士班", "博士班"];
  return shell(`<section class="content profile-page stack-lg">
    ${setupProgress(1)}
    <div class="import-hero">
      <div class="eyebrow"><span>第 1／4 步</span>・基本資料</div>
      <h1 class="page-title">嗨，先認識你一下</h1>
      <p class="muted">學校與學期用來查詢課程目錄，開學日則用來推算每門課的週次。</p>
    </div>
    <form id="profile-form" class="stack-lg">
      <div class="field"><label for="nickname">怎麼稱呼你</label><input id="nickname" name="nickname" type="text" inputmode="text" autocomplete="off" spellcheck="false" placeholder="例如：小宇" value="${escapeHtml(state.profile.nickname)}" /></div>
      <div class="profile-school-row">${profileDropdown("school", "就讀學校", "請選擇學校", [["ncu", "國立中央大學"], ["other", "其他學校"]])}
      ${profileDropdown("grade", "年級", "請選擇年級", grades.map(grade => [grade, grade]))}</div>
      <div id="school-support" class="school-support" aria-live="polite" ${state.profile.school && !isNcu ? "" : "hidden"}>${schoolSupportText()}</div>
      ${Syllabus.local ? semesterFields() : ""}
      <p class="profile-error" role="alert" hidden></p>
      <div class="profile-actions"><button class="btn primary block" type="submit" data-action="profile-next" disabled>下一步，填寫課表</button></div>
    </form>
    <aside class="card setup-preview"><h2 class="section-title">接下來大約 5 分鐘</h2>
      <ol>${[["基本資料","選擇學校與學期。"],["建立課表","加入課程與固定行程。"],["學習狀況","選出可讀時段，調整各科偏好。"],["確認規劃範圍","選擇日期與課程，產生讀書計畫。"]].map(([label, detail]) => `<li><div><strong>${label}</strong><p>${detail}</p></div></li>`).join("")}</ol>
      <p class="small muted">課表與學習偏好會儲存到目前帳號。</p>
    </aside>
  </section>`, "基本資料");
}

function scheduleGrid(rows, label, gridClass = "") {
  const header = `<div class="schedule-row schedule-head"><div class="schedule-corner">時間</div>${DAYS.map(([, label]) => `<div>${label}</div>`).join("")}</div>`;
  return `<div class="schedule-wrap ${gridClass}" style="--timetable-days:${DAYS.length}" aria-label="${label}" role="group">${header}${rows}</div>`;
}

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
    <p class="muted schedule-help">08:00–24:00 都能安排。點空格的「＋」選課，也可以加入固定行程。</p></div>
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

function sectionById(id) {
  return state.importedSections?.[id];
}

function selectedSections() {
  const selectedIds = new Set(Object.values(state.timetable).filter(item => item?.type === "course").map(item => item.sectionId));
  return Object.values(state.importedSections || {}).filter(section => section.active !== false && (section.course_key || selectedIds.has(section.id)));
}

function coursePreference(sectionId) {
  return {
    familiarity: 2,
    difficulty: 4,
    target_grade: 85,
    ...(state.coursePreferences?.[sectionId] || {}),
  };
}

function globalStudySettings() {
  return {
    sessionMinutes: 50,
    dailyLimitMinutes: 180,
    bufferDays: 3,
    breakMinutes: 10,
    ...(state.globalStudySettings || {}),
  };
}

function preferenceDropdown(sectionId, field, id, options, selected) {
  const selectedOption = options.find(([value]) => String(value) === String(selected)) || options[0];
  return `<div class="custom-select" data-custom-select>
    <input type="hidden" data-preference="${field}" data-section-id="${escapeHtml(sectionId)}" value="${selectedOption[0]}" />
    <button id="${escapeHtml(id)}" class="custom-select-trigger" type="button" aria-haspopup="listbox" aria-expanded="false">
      <span data-select-label>${selectedOption[1]}</span><span class="custom-select-chevron" aria-hidden="true"></span>
    </button>
    <div class="custom-select-menu" role="listbox" aria-labelledby="${escapeHtml(id)}" hidden>
      ${options.map(([value, label]) => `<button class="custom-select-option${String(selectedOption[0]) === String(value) ? " selected" : ""}" type="button" role="option" aria-selected="${String(selectedOption[0]) === String(value)}" data-select-value="${value}">${label}</button>`).join("")}
    </div>
  </div>`;
}

function supplementCourseDropdown(sections, selectedId) {
  const selected = sections.find(section => section.id === selectedId) || sections[0];
  if (!selected) return "";
  return `<div class="custom-select supplement-course-select" data-custom-select>
    <button id="supplement-course" class="custom-select-trigger" type="button" aria-haspopup="listbox" aria-expanded="false">
      <span data-select-label>${escapeHtml(selected.name)}・${escapeHtml(selected.teacher)}</span><span class="custom-select-chevron" aria-hidden="true"></span>
    </button>
    <div class="custom-select-menu" role="listbox" aria-labelledby="supplement-course" hidden>
      ${sections.map(section => `<button class="custom-select-option${section.id === selected.id ? " selected" : ""}" type="button" role="option" aria-selected="${section.id === selected.id}" data-supplement-course-id="${escapeHtml(section.id)}"><strong>${escapeHtml(section.name)}</strong><span>${escapeHtml([section.code, section.teacher].filter(Boolean).join("・"))}</span></button>`).join("")}
    </div>
  </div>`;
}

// 補充資料尚未影響排程，先對使用者隱藏；之後改成 true 即可恢復（程式與已存資料保留）。
const SHOW_SUPPLEMENT = false;

function courseSupplementSection(sections) {
  if (!SHOW_SUPPLEMENT) return "";
  if (!sections.length) return "";
  const selectedId = sections.some(section => section.id === state.supplementCourseId)
    ? state.supplementCourseId
    : sections[0].id;
  state.supplementCourseId = selectedId;
  const selected = sections.find(section => section.id === selectedId);
  const supplement = { note: "", images: [], ...(state.courseSupplements?.[selected.course_key || selectedId] || state.courseSupplements?.[selectedId] || {}) };
  const savedCount = Number(Boolean(supplement.note.trim())) + supplement.images.length;
  const previews = supplement.images.map((image, index) => `<article class="supplement-image">
    <img src="${escapeHtml(image.dataUrl)}" alt="${escapeHtml(image.name)}" />
    <div><strong>${escapeHtml(image.name)}</strong><span>已加入 ${escapeHtml(selected.name)}</span></div>
    <button type="button" class="supplement-remove" data-action="remove-supplement-image" data-image-index="${index}" aria-label="移除 ${escapeHtml(image.name)}">移除</button>
  </article>`).join("");
  return `<section class="course-supplement-card" aria-labelledby="course-supplement-title">
    <div class="supplement-heading">
      <div><div class="row supplement-title-row"><h2 id="course-supplement-title">補充課程詳細資料</h2><span class="optional-badge">選填</span></div><p>可上傳老師公告、課綱或考試通知圖片，也可直接輸入文字。</p></div>
      ${savedCount ? `<span class="supplement-count">已補充 ${savedCount} 筆</span>` : ""}
    </div>
    <div class="field supplement-course-field"><label for="supplement-course">要補充哪一門課？</label>${supplementCourseDropdown(sections, selectedId)}</div>
    <div class="supplement-input-grid">
      <div class="field"><span class="label">上傳圖片</span><label class="supplement-upload" for="supplement-images"><strong>＋ 選擇圖片</strong><span>課綱、老師公告、考試或作業通知</span><small>最多 3 張，每張不超過 900 KB</small></label><input id="supplement-images" class="visually-hidden" type="file" accept="image/*" multiple /></div>
      <div class="field"><label for="supplement-note">文字說明</label><textarea id="supplement-note" data-supplement-note placeholder="例如：期中考改到 11/20，範圍是第一章到第四章。">${escapeHtml(supplement.note)}</textarea></div>
    </div>
    ${state.supplementUploadError ? `<div class="supplement-error" role="alert">${escapeHtml(state.supplementUploadError)}</div>` : ""}
    ${previews ? `<div class="supplement-images">${previews}</div>` : ""}
    <div class="supplement-footer"><span>僅供個人參考，不影響排程</span><button class="btn secondary" type="button" data-action="save-course-supplement">儲存補充資料</button></div>
  </section>`;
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
      <div class="picker-actions"><button type="button" class="btn ${selected ? "secondary" : "primary"}" data-course-id="${escapeHtml(course.id)}"><span class="visually-hidden">${escapeHtml(course.name)}，</span>${selected ? "查看課綱" : "選這班，下一步覆核"}</button>${selected ? '<button type="button" class="btn danger" data-action="remove-course">退選</button>' : ""}</div>
    </article>`;
  }).join("") || `<div class="empty-results">${term ? "這個時段找不到符合搜尋條件的課程" : "這個時段沒有課程"}</div>`;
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

function courseCategoryLabel(section) {
  return ({ required: "必修", general: "通識", school: "中央課程" })[section.category];
}

function coursePicker(cell) {
  const [day, period] = cell.split("-");
  const dayLabel = DAYS.find(([value]) => value === day)?.[1];
  const time = PERIODS.find(([value]) => value === period)?.[1];
  const keyword = syllabusSearch?.cell === cell ? syllabusSearch.keyword : "";
  const chosen = sectionById(state.timetable[cell]?.sectionId);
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
      ${chosen ? `<button type="button" class="btn danger" data-offlist-remove data-action="remove-course" hidden>退選「${escapeHtml(chosen.name)}」</button>` : ""}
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

function coursePreferenceCard(section) {
  const preference = coursePreference(section.id);
  return `<article class="preference-card">
    <div class="preference-card-head"><div><div class="row preference-title"><h2>${escapeHtml(section.name)}</h2></div><p>${escapeHtml([section.code, section.teacher].filter(Boolean).join("・"))}</p></div><span class="status confirmed">已排入課表</span></div>
    <div class="preference-grid">
      <div class="field"><label for="${escapeHtml(section.id)}-familiarity">熟悉度</label>${preferenceDropdown(section.id, "familiarity", `${section.id}-familiarity`, [[1,"1 完全不熟悉"],[2,"2 不熟悉"],[3,"3 普通"],[4,"4 熟悉"],[5,"5 非常熟悉"]], preference.familiarity)}</div>
      <div class="field"><label for="${escapeHtml(section.id)}-difficulty">課程難度</label>${preferenceDropdown(section.id, "difficulty", `${section.id}-difficulty`, [[1,"1 非常簡單"],[2,"2 簡單"],[3,"3 普通"],[4,"4 困難"],[5,"5 非常困難"]], preference.difficulty)}</div>
      <div class="field"><label for="${escapeHtml(section.id)}-target-score">目標成績</label><div class="input-unit"><input id="${escapeHtml(section.id)}-target-score" data-preference="target_grade" data-section-id="${escapeHtml(section.id)}" type="number" inputmode="numeric" required step="1" min="0" max="100" value="${escapeHtml(preference.target_grade)}" /><span>分</span></div></div>
    </div>
  </article>`;
}

function sharedStudySettingsCard() {
  const settings = globalStudySettings();
  const fields = [["sessionMinutes","單次讀書長度","分鐘",1,1440,"每段讀多久"],["dailyLimitMinutes","單日安排上限","分鐘",1,1440,"一天最多排多少"],
    ["breakMinutes","休息長度","分鐘",0,1440,"0 代表可連排"],["bufferDays","考前預留","天",0,365,"考前幾天只排複習"]];
  return `<section class="card shared-study-settings" aria-label="共用讀書設定"><div class="shared-study-settings-grid">${fields.map(([key, label, unit, min, max, help]) =>
    `<label class="field">${label}<span class="input-unit"><input aria-label="${label}（${unit}）" aria-describedby="${key}-help ${key}-error" required type="number" min="${min}" max="${max}" data-global-preference="${key}" value="${escapeHtml(settings[key])}"><span aria-hidden="true">${unit}</span></span><small id="${key}-help" class="muted">${help}，${min}–${max}</small><small id="${key}-error" class="field-error" role="alert" hidden></small></label>`).join("")}</div></section>
    <aside class="card shared-summary"><h2 class="section-title">換算成一天</h2><p data-study-summary>${studySettingsSummary(settings)}</p></aside>`;
}

function studySettingsSummary(settings) {
  const {dailyLimitMinutes, sessionMinutes, breakMinutes, bufferDays} = settings;
  if (Object.values(settings).some(value => value === "" || !Number.isInteger(Number(value))) ||
      sessionMinutes < 1 || dailyLimitMinutes < 1 || breakMinutes < 0 || bufferDays < 0 ||
      sessionMinutes > 1440 || dailyLimitMinutes > 1440 || breakMinutes > 1440 || bufferDays > 365) return "請填寫有效的讀書長度、上限、休息與考前預留天數。";
  const full = Math.floor(dailyLimitMinutes / sessionMinutes);
  return `每日最多 ${dailyLimitMinutes} 分鐘，${full ? `可排 ${full} 段 × ${sessionMinutes} 分鐘` : `每段最多 ${dailyLimitMinutes} 分鐘`}。${breakMinutes ? `段落間休息 ${breakMinutes} 分鐘` : "段落間不休息"}，考前預留 ${bufferDays} 天。`;
}

function courseStudySettings() {
  const sections = selectedSections();
  return `${sections.length ? "" : '<div class="card soft">課表裡還沒有課程，可以先繼續。</div>'}
    <div class="preference-cards">${sections.map(coursePreferenceCard).join("")}</div>${courseSupplementSection(sections)}`;
}

function availabilitySetup() {
  const page = state.studyPage;
  const content = [sharedStudySettingsCard, availabilityFields, courseStudySettings][page - 1]();
  const next = ["確認，下一步", "下一步：各科狀況", "儲存設定，繼續"][page - 1];
  const nextButton = `<button class="btn primary" type="submit" data-action="save-study-settings">${next}</button>`;
  const backButton = `<button class="btn secondary" type="button" data-action="study-back">${page === 1 ? "返回課表" : "上一步"}</button>`;
  const titles = ["所有課程共用的讀書規則", "每週哪些時間能讀書？", "每門課目前的狀況"];
  const descriptions = ["這裡決定每天能排多少讀書時間。之後還可以分別調整各科的熟悉度與難度。",
    "點一格可選取或取消半小時。用滑鼠拖曳可選整段；手機可依序點同一天的起點和終點。",
    "熟悉度與難度各 1–5，目標成績 0–100 分。"];
  return shell(`<section class="content stack-lg study-settings-page" data-study-page="${page}">${setupProgress(3)}
    <div class="study-heading"><div class="eyebrow"><span>第 3／4 步</span>・讀書條件</div>
    <h1 class="page-title" ${page === 1 ? 'id="shared-study-settings-title"' : ""} tabindex="-1">${titles[page - 1]}</h1>
    <div class="study-substep">${["3-1 共用設定", "3-2 可讀時段", "3-3 各科"].map((label, i) => `<span ${i + 1 === page ? 'aria-current="step"' : ""}>${label}${i + 1 < page ? " ✓" : ""}</span>`).join("")}</div><p class="setup-description">${descriptions[page - 1]}</p></div>
    <form id="study-settings-form" class="stack-lg">${content}<div class="settings-form-actions">
    ${page === 2 ? '<div class="availability-footer-total">每週已選 <strong data-mobile-selected></strong></div>' : ""}${backButton}${nextButton}</div></form></section>`, "學習狀況設定");
}

async function saveStudySettings(direction = 1) {
  const form = document.querySelector("#study-settings-form");
  if (!form?.reportValidity()) return;
  form.querySelectorAll("[data-preference]").forEach(updateCoursePreference);
  form.querySelectorAll("[data-global-preference]").forEach(updateGlobalStudySetting);
  const page = state.studyPage + direction;
  const step = page === 0 ? 1 : page === 4 ? 5 : 4;
  if (step === 4 && page === 2) await loadMissingMeetings();
  const previous = state.planningInput;
  await persistStudySettings(step, page);
  if (step === 5) await refreshPlanningInput();
  state.setupStep = step;
  state.studyPage = step === 4 ? page : 1;
  state.highestSetupStage = state.userState.user.setup_progress.highest_stage;
  if (state.plan && JSON.stringify(previous) !== JSON.stringify(state.planningInput)) {
    state.feedback = { trigger: "user_adjust", reasons: ["讀書條件已變更。"] };
  }
  save();
  render();
  window.scrollTo(0, 0);
  app.querySelector(".page-title")?.focus({ preventScroll: true });
}

function updatePlanRange(target) {
  const field = target.dataset.planRange;
  if (!field) return false;
  state.planRange = { ...state.planRange, [field]: target.value };
  state.planWeekPage = 0;
  save();
  updateScopeSummary(true);
  return true;
}

function updateScopeSummary(updateOptions = false) {
  const scope = planningScope();
  const form = document.querySelector("#plan-scope-form");
  if (!form) return;
  const summary = form.querySelector("[data-plan-range-summary]");
  summary.textContent = scope.summary;
  form.querySelector("[data-mobile-scope]").textContent = scope.summary;
  summary.className = "plan-range-summary " + (scope.count ? "valid" : "invalid");
  if (updateOptions) form.querySelector("#scope-options").innerHTML = scopeOptions(scope);
  form.querySelector("[data-scope-skipped]").innerHTML = skippedList(scope);
  form.querySelector("[data-scope-hint]").textContent = scope.hint;
  form.querySelector("[data-action=finish-setup]").disabled = !scope.count;
}

function planningLoader(scope) {
  const included = scope && selectedSections().filter(section => !state.excluded.includes(section.course_key) &&
    (!scope.course_keys?.length || scope.course_keys.includes(section.course_key)) && state.planningInput?.courses?.some(course =>
      course.course_key === section.course_key && course.start_date <= scope.to && course.end_date >= scope.from));
  return `<dialog class="planning-loader" aria-label="正在產生讀書計畫">
    <svg class="planning-squirrel" viewBox="0 0 220 166" aria-hidden="true">
      <ellipse cx="111" cy="151" rx="87" ry="7" fill="#eee2d3"/>
      <path d="M101 141C62 150 26 132 16 105c-8-20-7-44 4-61 9-16 24-23 39-22l-3 5c12 2 20 13 20 24 0 12-6 20-15 25 2-7-1-10-5-9-6 1-9 9-8 17 2 17 17 27 37 28l-6 5 20 5z" fill="#b76e46" stroke="#814b36" stroke-width="2.5" stroke-linejoin="round"/>
      <path d="M46 36C29 45 22 66 25 89c2 18 13 30 29 36m-9-78C34 60 33 75 35 85m25 40q11 6 24 5" fill="none" stroke="#df9f72" stroke-width="4" stroke-linecap="round"/>
      <ellipse cx="106" cy="117" rx="35" ry="33" fill="#c78759" stroke="#814b36" stroke-width="2.5"/>
      <ellipse cx="121" cy="124" rx="19" ry="23" fill="#f5d3ab"/>
      <path d="M75 145q10-11 25-4 8 4 6 10H74q-5-2 1-6z" fill="#ad6947" stroke="#814b36" stroke-width="2"/>
      <g class="planning-reader-head">
        <path d="M90 56Q77 40 84 20q13 2 23 25m20 0q3-19 18-25 5 19-1 35" fill="#c78759" stroke="#814b36" stroke-width="2.5"/>
        <path d="M92 45q-8-14-4-16 5-2 11 12m36 2q5-15 9-12 3 3-2 14" fill="none" stroke="#edae9b" stroke-width="4" stroke-linecap="round"/>
        <path d="M83 67q2-14 15-23l-1-5 8 3 4-6 5 4c14-2 29 6 36 20 5 3 15 4 19 10 3 7-1 14-9 19-11 11-37 12-55 6l2-4-12-1 3-4q-17-4-15-19z" fill="#cb8a5c" stroke="#814b36" stroke-width="2.5"/>
        <path d="M102 80c5-7 12-6 21-3 9 3 17-9 28-10 9-1 14 4 14 10-1 11-19 18-36 18-13 0-23-4-27-15z" fill="#ffe1be"/>
        <path d="M126 67q4 6 9 2m15 3q-2 4-6 4" fill="none" stroke="#503228" stroke-width="2.6" stroke-linecap="round"/>
        <ellipse cx="161" cy="71" rx="4.5" ry="3" fill="#503228"/>
        <ellipse cx="116" cy="80" rx="6" ry="3" fill="#e99b88"/>
        <path d="m158 81 15 1m-15 2 14 5" fill="none" stroke="#975c43" stroke-width="1" stroke-linecap="round"/>
        <path d="M159 81q-4 4-8 2" fill="none" stroke="#754532" stroke-width="1.8" stroke-linecap="round"/>
      </g>
      <path d="M98 127c17-6 36-5 53 2 15-9 34-10 51-5l-5 23c-16-2-32 0-45 6-15-6-32-7-48-4z" fill="#547f82" stroke="#31565d" stroke-width="2.5" stroke-linejoin="round"/>
      <path d="M100 121c17-4 34-2 51 5 15-9 33-11 49-6l-5 22c-16-3-31-1-43 6-15-6-31-7-47-4z" fill="#fff6df" stroke="#ad9a7a" stroke-width="1.6" stroke-linejoin="round"/>
      <path d="m151 126 1 22m8-19q15-7 28-5m-27 11q15-7 27-5" fill="none" stroke="#d5bfa1" stroke-width="1.4" stroke-linecap="round"/>
      <path class="planning-ink planning-ink-first" pathLength="1" d="M113 128q3-2 6 0t6 1 6 0 6 1" fill="none" stroke="#527d83" stroke-width="1.5" stroke-linecap="round"/>
      <path class="planning-ink planning-ink-second" pathLength="1" d="M114 135q3-2 6 0t6 1 6 0 6 1" fill="none" stroke="#527d83" stroke-width="1.5" stroke-linecap="round"/>
      <path d="M136 104q11 0 17 8l10 11q5 4 2 8-4 4-11-1l-11-9" fill="#d89565" stroke="#814b36" stroke-width="2" stroke-linecap="round"/>
      <path class="planning-writing-arm" d="M96 105 Q102 109 113 121" fill="none" stroke="#cb8a5c" stroke-width="11" stroke-linecap="round"/>
      <g class="planning-writing-paw">
        <path d="m118 121 12-17" fill="none" stroke="#c38e37" stroke-width="4" stroke-linecap="round"/>
        <path d="m118 121-5 7 7-6z" fill="#55372b"/>
        <ellipse cx="116" cy="120" rx="6" ry="4.5" fill="#cb8a5c" stroke="#814b36" stroke-width="1.3"/>
      </g>
    </svg>
    <h2 class="section-title">正在為你排計畫</h2>
    ${scope ? `<div class="planning-range">${escapeHtml([scope.from + " ～ " + scope.to, ...included.map(section => section.name)].join("・"))}</div>` : ""}
    <ol class="planning-steps">${["分析每週需求", "產生計畫", "前往今日安排"].map((label,i) => `<li data-phase="${i ? "waiting" : "current"}" ${i ? "" : 'aria-current="step"'}><i aria-hidden="true"></i><strong>${label}</strong></li>`).join("")}</ol>
    <p role="status" aria-live="polite" data-planning-progress>讀取課程資料</p>
  </dialog>`;
}

async function finishSetup() {
  const scope = planningScope();
  if (!scope.count) throw new Error(scope.hint);
  const course_keys = scope.keys;
  state.draftBase = state.plan?.schedule.plan_id;
  planningResult(await requestPlan("plans", { scope: {
    from: state.planRange.startDate, to: state.planRange.endDate, course_keys,
  } }));
}

async function saveProfile(form, step = 1) {
  const data = new FormData(form);
  const profile = { nickname: data.get("nickname").trim(), school: data.get("school"), grade: data.get("grade") };
  const required = { nickname: "請輸入你希望使用的稱呼。", school: "請選擇就讀學校。", grade: "請選擇年級。" };
  const missing = Object.keys(required).find(field => !profile[field]);
  if (missing) {
    const error = form.querySelector(".profile-error");
    error.textContent = required[missing];
    error.hidden = false;
    const field = form.querySelector(`#${missing}`);
    field.setAttribute("aria-invalid", "true");
    field.focus();
    return false;
  }
  if (!form.reportValidity()) return false;
  if (Syllabus.local && !/^\d{3}[12]$/.test(form.querySelector("#school-semester").value)) return false;
  if (Syllabus.local && !state.userState) {
    acceptUserState((await Syllabus.create()).state);
  }
  if (Syllabus.local) await persistSemester(form, step);
  state.profile = profile;
  return true;
}

async function saveProfileAndContinue(form = document.querySelector("#profile-form")) {
  if (!form || form.dataset.composing === "true" || !await saveProfile(form)) return;
  state.setupStep = 1;
  state.highestSetupStage = Math.max(state.highestSetupStage, 2);
  save();
  render();
  window.scrollTo(0, 0);
}

function planReady() {
  if (state.draft) return shell(`<section class="content stack-lg draft-page">${draftPanel()}</section>`, "計畫草稿");
  const scope = planningScope();
  return shell(`<section class="content stack-lg plan-preview-page">${setupProgress(4)}
    <div><div class="eyebrow"><span>第 4／4 步</span>・最後確認</div><h1 class="page-title">這次要排哪些天、哪些課？</h1></div>
    <form id="plan-scope-form" class="stack-lg"><section class="plan-range-card stack">
    <div class="plan-range-heading"><h2 class="section-title">計畫日期</h2><span class="range-mobile-summary" data-mobile-scope>${escapeHtml(scope.summary)}</span></div>
    <div class="plan-range-fields">
      <label class="field">開始日期<input id="plan-start-date" type="date" data-plan-range="startDate" value="${escapeHtml(state.planRange.startDate)}"></label>
      <label class="field">結束日期<input id="plan-end-date" type="date" data-plan-range="endDate" value="${escapeHtml(state.planRange.endDate)}"></label></div><p class="small muted">含首尾日，最多 365 天。這裡的日期只套用到本次計畫。</p></section>
    <section class="card stack" id="scope-courses"><h2 class="section-title">這次要安排的課程</h2>
    <div id="scope-options" class="stack">${scopeOptions(scope)}</div>
    <div class="small muted" data-scope-skipped>${skippedList(scope)}</div></section>
    <div class="card stack scope-summary"><div class="eyebrow">這次的規劃範圍</div>
    <strong data-plan-range-summary role="status" class="plan-range-summary ${scope.count ? "valid" : "invalid"}">${escapeHtml(scope.summary)}</strong>
    <p class="small" data-scope-hint>${escapeHtml(scope.hint)}</p>
    <div class="completion-actions"><button class="btn secondary" type="button" data-action="back-availability">返回修改條件</button>
    ${state.plan ? '<button class="btn secondary" type="button" data-action="api-latest">返回目前計畫</button>' : ""}
    <button type="submit" class="btn primary" data-action="finish-setup" ${scope.count ? "" : "disabled"}>產生計畫</button></div></div></form></section>`, "確認規劃範圍");
}

function freeTimeSuggestion(period) {
  if (period === "Z") return { type: "rest", title: "午餐與休息", detail: "暫停讀書，讓下午保持專注" };
  if (period === "A") return { type: "rest", title: "晚餐與休息", detail: "保留用餐和移動時間" };
  if (["E", "F"].includes(period)) return { type: "rest", title: "放鬆與準備休息", detail: "不安排高負荷任務" };
  if (["1", "2"].includes(period)) return { type: "flex", title: "彈性時間", detail: "早餐、通勤或整理今日目標" };
  return { type: "flex", title: "彈性時間", detail: "休息、處理臨時事項或自由運用" };
}

function dailyAgenda(day, date) {
  return PERIODS.flatMap(([period, time]) => {
    const fixed = state.timetable[`${day}-${period}`];
    if (fixed?.type === "course") {
      const section = sectionById(fixed.sectionId);
      if (date && section) {
        const course = state.planningInput?.courses.find(c => c.course_key === section.course_key);
        if (course?.start_date > date || (course?.end_date && course.end_date < date)) return [];
        const sessions = section.meetings.filter(m => m.day === day && m.periods.includes(period) && m.start && m.end);
        if (sessions.length) return sessions.filter(m => m.periods[0] === period).map(m => ({
          period, time: m.start + "–" + m.end, type: "course", title: section.name, detail: section.teacher || "固定課程",
        }));
      }
      return { period, time, type: "course", title: section?.name || "學校課程", detail: section?.teacher || "固定課程" };
    }
    if (fixed?.type === "custom") {
      if (fixed.startCell && fixed.startCell !== `${day}-${period}`) return [];
      return { period, time: customActivityTime(fixed) || time, type: "custom", title: fixed.title, detail: "自訂生活行程" };
    }
    return { period, time, ...freeTimeSuggestion(period) };
  });
}

function agendaRow(item, status = "") {
  const labels = { course: "■ 課程", custom: "◆ 固定行程", study: "● 讀書", rest: "休息", flex: "彈性" };
  const [start, end] = item.time.split("–");
  return `<div class="agenda-row ${item.type} ${status ? "current" : ""}"><span class="agenda-time">${escapeHtml(start)}<span class="agenda-end">–${escapeHtml(end)}</span></span>
    <span class="agenda-copy"><strong>${escapeHtml(item.title)}</strong><small>${labels[item.type]}・至 ${escapeHtml(end)}</small></span>${status ? `<span class="agenda-status">${status}</span>` : ""}</div>`;
}

function minutesFromClock(clock) {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(clock?.trim());
  return match && (+match[1] < 24 || match[1] === "24" && match[2] === "00")
    ? Number(match[1]) * 60 + Number(match[2])
    : NaN;
}

function clockFromMinutes(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function weekBlocksByHour(day, date, releasedHistory) {
  const fixed = PERIODS.flatMap(([period, time]) => {
    const cell = `${day}-${period}`;
    const item = state.timetable[cell];
    if (!item) return [];
    if (item.type === "custom" && item.startCell && item.startCell !== cell) return [];
    const title = item.type === "course"
      ? sectionById(item.sectionId)?.name || "學校課程"
      : item.title;
    return [{ type: item.type, time: item.type === "custom" ? customActivityTime(item) || time : time, title }];
  });
  const tasks = state.plan.schedule_blocks.filter(b => b.date === date && (b.status !== 'cancelled' || b.released_by_completion)).map(block => {
    const task = state.plan.tasks.find(t => t.task_id === block.task_id);
    return { type: "study", time: block.start_time + "–" + block.end_time, title: studentPlanText(task?.title || "讀書時段"), task, block };
  });
  const hours = new Map();
  const visibleItems = [];
  for (const item of [...fixed, ...tasks]) {
    const [startClock, endClock] = String(item.time || "").split(/[–—-]/);
    const start = minutesFromClock(startClock);
    const end = endClock ? minutesFromClock(endClock) : start + Number(item.task?.duration);
    const visibleStart = Math.max(0, start);
    const visibleEnd = Math.min(24 * 60, end);
    if (!(visibleEnd > visibleStart)) continue;
    visibleItems.push({ item, start, end, visibleStart, visibleEnd });
  }
  for (const entry of visibleItems) {
    const { item, start, end, visibleStart, visibleEnd } = entry;
    if (item.block?.status === 'cancelled' && visibleItems.some(other => other !== entry && start < other.end && other.start < end)) {
      releasedHistory.push({ ...item, date });
      continue;
    }
    const hour = Math.floor(visibleStart / 60);
    if (!hours.has(hour)) hours.set(hour, []);
    hours.get(hour).push({ ...item, start, end, offset: (visibleStart % 60) / 60, length: (visibleEnd - visibleStart) / 60 });
  }
  return hours;
}

function weekBlock(item) {
  const time = `${clockFromMinutes(item.start)}–${clockFromMinutes(item.end)}`;
  const done = item.block?.status === "done";
  const completedTask = item.task?.status === "done";
  const released = item.block?.status === "cancelled";
  const status = [completedTask ? "任務已完成" : done && "已完成", released && "時段已釋出"].filter(Boolean).join("・");
  const label = escapeHtml([time, item.task && courseName(item.task.course_key), item.title, status].filter(Boolean).join("・"));
  const compact = item.length < 1 || item.type === "course";
  const style = `class="week-block ${item.type}${compact ? " compact" : ""}${done ? " done" : ""}${released ? " released" : ""}${completedTask ? " task-completed" : ""}" style="--block-offset:${item.offset};--block-length:${item.length}" title="${label}"`;
  const content = `<strong>${released ? '已釋出・' : ''}${escapeHtml(item.title)}</strong>${completedTask ? '<span class="week-task-status">任務已完成</span>' : compact ? "" : `<span class="week-block-time">${time}</span>`}`;
  if (item.block) {
    return `<button type="button" ${style} data-action="api-detail" data-id="${escapeHtml(item.block.task_id)}" data-block="${escapeHtml(item.block.block_id)}" aria-label="${label}">${content}</button>`;
  }
  return `<div ${style}>${content}${compact ? `<span class="visually-hidden">${time}</span>` : ""}</div>`;
}

function calendarPage() {
  const range = planRangeDetails();
  const startDate = parseDateInput(state.planRange?.startDate);
  const planDays = range.valid && startDate
    ? Array.from({ length: range.days }, (_, index) => {
        const date = new Date(startDate);
        date.setDate(startDate.getDate() + index);
        const day = dayKeyForDate(date);
        return { day, label: DAY_LABELS[day], date, short: `${date.getMonth() + 1}/${date.getDate()}` };
      })
    : currentWeekDays();
  const totalWeeks = Math.max(1, Math.ceil(planDays.length / 7));
  const activeWeek = Math.min(Math.max(Number(state.planWeekPage) || 0, 0), totalWeeks - 1);
  const days = planDays.slice(activeWeek * 7, activeWeek * 7 + 7);
  const firstDay = days[0]?.date;
  const lastDay = days.at(-1)?.date;
  const weekRangeLabel = firstDay && lastDay ? `${firstDay.getMonth() + 1}/${firstDay.getDate()}－${lastDay.getMonth() + 1}/${lastDay.getDate()}` : "";
  const today = dateInputValue(dateForOffset());
  const releasedHistory = [];
  const columns = days.map(day => ({ ...day, hours: weekBlocksByHour(day.day, dateInputValue(day.date), releasedHistory) }));
  const header = columns.map(({ date, label, short }) => {
    const isToday = dateInputValue(date) === today;
    return `<th scope="col" tabindex="-1" data-calendar-date="${dateInputValue(date)}" ${isToday ? 'aria-current="date" class="current-day"' : ""}>週${label}<span>${short}</span>${isToday ? '<b class="today-pill">今日</b>' : ""}</th>`;
  }).join("");
  const firstHour = Math.min(8, ...columns.flatMap(c => [...c.hours.keys()]));
  const rows = Array.from({ length: 24 - firstHour }, (_, index) => {
    const hour = index + firstHour;
    const cells = columns.map(({ hours, date }) => `<td${dateInputValue(date) === today ? ' class="current-day"' : ""}><div class="week-hour">${(hours.get(hour) || []).map(weekBlock).join("")}</div></td>`).join("");
    const start = clockFromMinutes(hour * 60);
    return `<tr><th scope="row"><span>${start}</span></th>${cells}</tr>`;
  }).join("");
  const timetable = `<div class="week-table-scroll" role="region" aria-label="週課表，可橫向捲動" tabindex="0"><table class="week-table" aria-label="第 ${activeWeek + 1} 週課表" style="--day-columns:${days.length}"><thead><tr><th scope="col"><span class="visually-hidden">時間</span></th>${header}</tr></thead><tbody>${rows}</tbody></table></div>`;
  const pageButtons = Array.from({ length: totalWeeks }, (_, index) => `<button type="button" class="week-page-number ${index === activeWeek ? "active" : ""}" data-action="go-plan-week" data-week-page="${index}" aria-label="前往第 ${index + 1} 週" aria-current="${index === activeWeek ? "page" : "false"}">${index + 1}</button>`).join("");
  const pagination = `<section class="week-pagination" aria-label="週計畫頁數">
    <button type="button" class="btn secondary" aria-label="上一週" data-action="previous-plan-week" ${activeWeek === 0 ? "disabled" : ""}>‹</button>
    <div class="week-page-numbers">${pageButtons}</div><div class="week-pagination-copy"><strong>第 ${activeWeek + 1} 週／共 ${totalWeeks} 週</strong><small>${weekRangeLabel}</small></div>
    <button type="button" class="btn secondary" aria-label="下一週" data-action="next-plan-week" ${activeWeek === totalWeeks - 1 ? "disabled" : ""}>›</button></section>`;
  const { controls, notice } = planToolbar();
  return shell(`<section class="content stack-lg plan-page"><header class="plan-heading"><div class="week-title"><div class="eyebrow">${range.valid ? range.label : "目前規劃期間"}・${state.historical ? "歷史版本" : "目前版本"}</div><h1 class="page-title">每週計畫</h1></div>
    ${controls}${state.needsRefresh ? "" : `<button class="btn secondary" data-action="api-history">${state.historical ? "其他版本" : "計畫歷史"}</button>`}
    <button class="btn secondary" data-action="show-analysis-reasons"><span class="week-reasons-verb">${state.historical ? "查看當時的" : "查看"}</span>排程依據</button>
    ${state.historical || state.needsRefresh ? "" : '<button class="btn primary" data-action="plan-scope">調整規劃範圍</button>'}</header>
    ${notice}<div class="week-toolbar">${pagination}
    <div class="week-table-legend" aria-label="課表圖例"><span class="course">課程</span><span class="study">讀書</span><span class="custom">行程</span><span class="reported">✓ 已回報</span></div></div>${timetable}
    <small class="week-swipe-hint muted">左右滑動看全週</small>
    ${releasedHistory.length ? `<details class="card"><summary>已釋出的重疊時段（${releasedHistory.length}）</summary><div class="stack">${releasedHistory.map(item =>
      `<button class="btn secondary" data-action="api-detail" data-id="${escapeHtml(item.block.task_id)}" data-block="${escapeHtml(item.block.block_id)}">${escapeHtml(item.date)}・${escapeHtml(item.time)}・${escapeHtml(item.title)}・已釋出</button>`).join("")}</div></details>` : ""}</section>`, "每週計畫");
}

function datedAssessments(section) {
  const course = state.planningInput?.courses.find(c => c.course_key === section.course_key);
  return course?.upcoming_assessments || (section.syllabus?.assessments || [])
    .filter(item => item.date?.value).map(item => ({ title: item.title, date: item.date.value, weight: item.weight?.value }));
}

function courseAssessment(section) {
  if (section.syllabus) {
    const assessments = section.syllabus.assessments;
    const upcoming = assessments.filter(item => item.date.value && item.date.value >= dateInputValue())
      .sort((a, b) => a.date.value.localeCompare(b.date.value));
    const first = upcoming[0] || assessments[0];
    return first ? {
      title: first.title,
      week: first.date.value || (first.date.week ? `第 ${first.date.week} 週` : "日期未確認"),
      weight: first.weight.value == null ? "未確認" : `${first.weight.value}%`,
    } : { title: "課綱未列評量", week: "", weight: "" };
  }
  const upcoming = datedAssessments(section).filter(item => item.date >= dateInputValue()).sort((a, b) => a.date.localeCompare(b.date))[0];
  return upcoming ? { title: upcoming.title || "評量", week: upcoming.date, weight: upcoming.weight == null ? "" : upcoming.weight + "%" }
    : { title: "尚無已定日期的評量", week: "", weight: "" };
}

function courseDataLabel(section) {
  return state.planningInput?.courses.some(c => c.course_key === section.course_key) ? "已可排程" : "待補資料";
}

function savedAssessmentDetails(section) {
  const assessmentList = rows => `<div class="assessment-list">${rows.join("")}</div>${rows.length > 1
    ? `<button class="btn ghost more-assessments" aria-expanded="false" data-action="toggle-assessments" data-count="${rows.length}">查看全部 ${rows.length} 項評量</button>` : ""}`;
  const dateTile = value => {
    const date = value && parseDateInput(value);
    return date ? `<time datetime="${escapeHtml(value)}"><small>${date.getMonth() + 1} 月</small><b>${date.getDate()}</b></time>` : "";
  };
  if (!section.syllabus) {
    const dated = [...datedAssessments(section)].sort((a, b) => a.date.localeCompare(b.date));
    return dated.length ? assessmentList(dated.map(item => `<div class="assessment-highlight">${dateTile(item.date)}<div><strong>${escapeHtml(item.title || "評量")}</strong>
      <span>${escapeHtml(item.date)}${item.weight == null ? "" : "・占比 " + escapeHtml(item.weight) + "%"}</span></div></div>`))
      : "<p>尚無已定日期的評量。</p>";
  }
  const rows = [...section.syllabus.assessments].sort((a,b) => (a.date.value || "9999").localeCompare(b.date.value || "9999")).map(item => {
    const timing = item.date.value || (item.date.week ? `第 ${item.date.week} 週` : "日期未確認");
    const weight = item.weight.value == null ? "" : `・占比 ${item.weight.value}%`;
    const scope = section.syllabus.course.textbook.chapters.filter(c => item.scope.value.includes(c.id)).map(c => c.title).filter(Boolean).join("、");
    return `<div class="assessment-highlight">${dateTile(item.date.value)}<div><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(timing + weight)}</span>${scope ? `<span>範圍 ${escapeHtml(scope)}</span>` : ""}${item.note ? `<span>${escapeHtml(item.note)}</span>` : ""}</div></div>`;
  });
  return `${rows.length ? assessmentList(rows) : "<p>課綱未列評量。</p>"}<div class="source-note">來源 ${Syllabus.sourceLinks(section.syllabus.source.sources) || "中央大學課綱"}・已儲存的個人覆核版</div>`;
}

function coursesPage() {
  const sections = selectedSections();
  const active = sections.find(section => section.id === state.activeCourseId);
  if (active) {
    const preference = coursePreference(active.id);
    const tasks = state.plan.tasks.filter(t => t.course_key === active.course_key);
    const supplement = (state.courseSupplements?.[active.course_key] || state.courseSupplements?.[active.id]);
    const key = active.course_key;
    const status = courseDataLabel(active);
    const problems = courseProblems(key);
    const changed = !state.historical && !state.needsRefresh && state.plan?.reschedule?.reasons?.some(r =>
      r.course_key === key && ["content_changed", "reactivated"].includes(r.kind));
    const list = sections.map(section => `<button class="course-list-choice" data-action="open-course-detail" data-section-id="${escapeHtml(section.id)}" ${section.id === active.id ? 'aria-current="true"' : ""}>
      <strong>${escapeHtml(section.name)}</strong><small>${escapeHtml([section.code, section.teacher, formatSectionTimes(section)].filter(Boolean).join("・"))}</small>
      <small>熟悉度 ${escapeHtml(coursePreference(section.id).familiarity)}／5・待完成 ${state.plan.tasks.filter(t => t.course_key === section.course_key && !['done', 'superseded', 'skipped'].includes(t.status)).length} 項</small>
      <span class="status ${courseDataLabel(section) === "已可排程" ? "confirmed" : "warning"}">${courseDataLabel(section)}</span></button>`).join("");
    return shell(`<section class="content course-detail-page">
      <aside class="course-detail-list stack"><header class="row-between"><div><div class="eyebrow">${semesterLabel(state.semester)}</div><h2 class="section-title">我的課程</h2></div>
        <button class="btn secondary" data-action="add-another">調整課表</button></header>${list}</aside>
      <div class="course-detail-body stack"><button class="back-link" data-action="close-course-detail">‹ 返回所有課程</button>
      <div class="course-detail-hero"><div><span class="course-category ${active.category}">${courseCategoryLabel(active)}</span>
        <h1 class="page-title">${escapeHtml(active.name)}</h1><p>${escapeHtml([active.code, active.teacher, formatSectionTimes(active)].filter(Boolean).join("・"))}</p></div>
        <span class="status ${status === "已可排程" ? "confirmed" : "warning"}">${status}</span>
        <div class="course-hero-actions"><button class="btn secondary withdraw-link" data-action="withdraw-section" data-section-id="${escapeHtml(active.id)}">退選</button>
        ${fixButton(key, -1, "查看與修改課綱", "primary")}</div></div>
      <div class="course-detail-grid"><section class="card stack"><h2 class="section-title">${problems.length ? "需要補齊的資料" : "最近評量"}</h2>
        ${problems.length ? problems.map((p, i) => fixButton(key, i, p.label, i ? "secondary" : "primary")).join("") :
          savedAssessmentDetails(active)}</section>
      <section class="card stack course-learning"><div class="row-between"><h2 class="section-title">我的條件</h2>
        <button class="btn ghost small-btn" data-action="edit-learning-settings">修改條件</button></div><div class="detail-pairs">
        <span>熟悉度<strong>${escapeHtml(preference.familiarity)}</strong></span><span>難度<strong>${escapeHtml(preference.difficulty)}</strong></span>
        <span>目標<strong>${escapeHtml(preference.target_grade)} 分</strong></span><span>單次長度<strong>${escapeHtml(globalStudySettings().sessionMinutes)} 分鐘（共用）</strong></span></div>
        </section>
      <section class="card stack course-task-section"><div class="row-between"><h2 class="section-title">排程任務</h2><span>${tasks.length} 個</span></div>
        ${changed ? `<button class="btn secondary" data-action="regenerate-course" data-id="${escapeHtml(key)}">重新產生這門課的任務</button>` : ""}
        ${tasks.length ? tasks.map(task => apiTaskCard(task)).join("") : '<div class="empty-results">目前沒有這門課的任務</div>'}</section>
      ${SHOW_SUPPLEMENT ? `<section class="card stack"><h2 class="section-title">補充資料</h2><small>僅供個人參考，不影響排程</small>
        <p class="muted">${escapeHtml(supplement?.note || "尚未提供額外文字或圖片。")}</p>
        <button class="btn secondary" data-action="edit-learning-settings">前往補充資料</button></section>` : ""}</div>
      </div></section>`, "課程詳情");
  }
  const cards = sections.map(section => {
    const assessment = courseAssessment(section);
    const preference = coursePreference(section.id);
    const tasks = state.plan.tasks.filter(t => t.course_key === section.course_key && !['done', 'superseded', 'skipped'].includes(t.status));
    return `<article class="course-overview-card"><div class="row-between"><span class="course-category ${section.category}">${courseCategoryLabel(section)}</span><span class="status ${courseDataLabel(section) === "已可排程" ? "confirmed" : "warning"}">${courseDataLabel(section)}</span></div><div><h2>${escapeHtml(section.name)}</h2><p>${escapeHtml([section.code, section.teacher].filter(Boolean).join("・"))}</p></div><div class="course-overview-meta"><span>最近評量<strong>${escapeHtml([assessment.title, assessment.week].filter(Boolean).join("・"))}</strong></span><span>熟悉度<strong>${escapeHtml(preference.familiarity)}</strong></span><span>待完成<strong>${tasks.length} 個任務</strong></span></div><button class="btn secondary block" data-action="open-course-detail" data-section-id="${escapeHtml(section.id)}">查看課程詳情</button></article>`;
  }).join("");
  return shell(`<section class="content stack-lg courses-page"><header class="row-between"><div><div class="eyebrow">${semesterLabel(state.semester)}</div><h1 class="page-title">我的課程 <small>${sections.length} 門</small></h1></div>
    ${sections.length ? '<button class="btn primary" data-action="add-another">調整課表</button>' : ""}</header>
    ${sections.length ? `<div class="course-overview-grid">${cards}</div>` : '<section class="card dashboard-empty"><h2>目前尚未加入課程</h2><p>從課表點空格選課，加入後就能安排讀書。</p><button class="btn primary" data-action="add-another">調整課表</button></section>'}</section>`, "課程");
}

function accountModal() {
  return `<dialog class="modal-backdrop" aria-modal="true"><section class="modal stack-lg settings-modal">
    <div class="row-between"><h2 class="section-title">帳號管理</h2><button class="btn ghost small-btn" data-action="close-modal">關閉</button></div>
    ${accountFields(true)}
  </section></dialog>`;
}

function dialogCloseButton() {
  return `<button type="button" class="dialog-close" aria-label="關閉" data-action="close-modal">${uiIcon("M6 6l12 12M18 6L6 18")}</button>`;
}

function settingsModal() {
  const links = [
    ["profile", "基本資料", "稱呼、學校、年級、學期日期", "M12 12a4 4 0 1 0 0-8a4 4 0 0 0 0 8z M4.5 20a7.5 7.5 0 0 1 15 0"],
    ["timetable", "課表與生活行程", "改動會影響可排的時段", navigation[1][2]],
    ["learning", "學習偏好", "單次長度、可讀時段、各科狀況", settingsIcon],
  ].slice(0, state.setupComplete ? 3 : Math.max(1, state.highestSetupStage));
  const note = "選一項修改，改完可選擇要不要重排計畫。";
  return `<dialog class="modal-backdrop" aria-labelledby="settings-title"><section class="modal settings-panel">
    <header class="settings-heading"><div><h2 id="settings-title">設定</h2><p>${note}</p></div>${dialogCloseButton()}</header>
    <div class="settings-body"><p class="settings-mobile-note">${note}</p><div class="settings-planning">
    <strong class="settings-section-label">規劃資料</strong><div class="settings-links">${links.map(([id, label, hint, icon]) =>
      `<button type="button" data-action="settings-${id}"><i>${uiIcon(icon)}</i><span><strong>${label}</strong><small>${hint}</small></span>${uiIcon("M9 6l6 6-6 6")}</button>`).join("")}</div>
    </div>${accountFields(document.documentElement.dataset.viewMode === "desktop")}
    ${state.setupComplete ? '<button type="button" class="btn ghost restart-settings" data-action="open-reset-planner">重新開始規劃…</button>' : ""}</div></section></dialog>`;
}

function settingsEditConfirmation(target) {
  const timetable = target === "timetable";
  const impacts = [
    ["!", timetable ? "可讀的時段可能變少" : "會影響每科任務的分配", timetable ? "課程和固定行程會占用時間，已排在這些時間的讀書段會受影響。" : "熟悉度、難度、目標和共用讀書設定會影響各科需要的讀書時間。"],
    ["↻", "儲存後可以選擇要不要重排", "重排會沿用目前計畫的任務，只調整時間；也可以先不重排。"],
    ["✓", "已回報的進度會保留", "過去的回報與獎牌紀錄都會保留。"],
  ];
  return `<dialog class="modal-backdrop" aria-labelledby="settings-edit-title"><section class="modal settings-confirm settings-edit-confirmation">
    <header class="settings-heading"><div><span class="eyebrow">修改前確認</span><h2 id="settings-edit-title">要修改${timetable ? "課表與生活行程" : "學習偏好"}嗎？</h2><p>會帶你回到第 ${timetable ? "2 步「建立課表」" : "3 步「讀書條件」"}</p></div>${dialogCloseButton()}</header>
    <div class="settings-confirm-body">${impacts.map(([icon, title, hint]) => `<div class="settings-impact"><b aria-hidden="true">${icon}</b><div><strong>${title}</strong><p>${hint}</p></div></div>`).join("")}</div>
    <footer><button type="button" class="btn secondary" data-action="cancel-settings-edit">取消</button><button type="button" class="btn primary" data-action="confirm-settings-edit" data-settings-target="${target}">確定修改</button></footer></section></dialog>`;
}

function resetPlannerModal() {
  return `<dialog class="modal-backdrop" aria-labelledby="reset-planner-title"><section class="modal settings-confirm reset-planner-modal">
    <header class="settings-heading"><div><span class="eyebrow danger-text">重新開始</span><h2 id="reset-planner-title">要從頭開始規劃嗎？</h2></div>${dialogCloseButton()}</header>
    <div class="settings-confirm-body"><div class="reset-effects"><div><strong>× 會清除（這台裝置）</strong><p>顯示偏好、私人補充</p></div><div><strong>✓ 會保留（伺服器）</strong><p>舊帳號的課表、計畫與回報</p></div></div>
    <p>確認後會另開一個新帳號，從第 1 步開始。想之後找回目前的資料，請先複製帳號代碼。</p>
    ${accountCopyControl("先複製我的帳號代碼")}</div>
    <footer><button type="button" class="btn secondary" data-action="close-modal">保留目前資料</button><button type="button" class="btn danger" data-action="confirm-reset-planner">確認清除並從頭開始</button></footer></section></dialog>`;
}

async function goToSetupTarget(button) {
  const stage = Number(button.dataset.stage);
  if (stage > state.highestSetupStage || stage === logicalStageForSetupStep(state.setupStep)) return;
  const profileForm = document.querySelector("#profile-form");
  if (!profileForm) return enterSetup(Number(button.dataset.setupTarget));
  if (!await saveProfile(profileForm, Number(button.dataset.setupTarget))) return;
  state.setupStep = Number(button.dataset.setupTarget);
  state.setupComplete = false;
  save();
  render();
  window.scrollTo(0, 0);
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
  const remove = picker.querySelector("[data-offlist-remove]");
  if (remove) remove.hidden = search.loading || Boolean(results.querySelector(".course-option.selected"));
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

function closeAndRestore() {
  closeDynamicModal();
  restoreDialogFocus();
}

function cancelSyllabusReview() {
  const review = syllabusReview;
  if (review?.loadController) {
    syllabusReview = null;
    review.loadController.abort();
  }
  if (review?.repair) {
    syllabusReview = null;
    closeAndRestore();
  } else openDynamicModal(coursePicker(state.activeCell));
}

function confirmWithdrawal(section) {
  openDynamicModal(`<dialog class="modal-backdrop"><section class="modal stack-lg withdraw-dialog"><header class="row-between"><div><span class="eyebrow">退選前確認</span><h2 class="section-title">確定要退選這門課嗎？</h2></div><button class="dialog-close" aria-label="關閉" data-action="cancel-withdraw">${uiIcon("M6 6l12 12M18 6L6 18")}</button></header>
    <div class="withdraw-course"><strong>${escapeHtml(section.name)}</strong><small>${escapeHtml([section.code, section.teacher, formatSectionTimes(section)].filter(Boolean).join("・"))}</small></div>
    <p>這門課會從課表移除，之後產生計畫時會略過。${state.plan ? "目前計畫的時段會保留到下次重排。" : ""}</p>
    <div class="button-grid"><button class="btn secondary" data-action="cancel-withdraw">保留課程</button>
    <button class="btn danger" data-action="confirm-withdraw" data-section-id="${escapeHtml(section.id)}">確認退選</button></div></section></dialog>`);
}

async function fixCourse(key, index) {
  syllabusReview = null;
  const problem = courseProblems(key)[index];
  if (problem?.semester) return openFixSemester(key.split("_")[0]);
  const section = await Syllabus.resolveSection(key);
  await openSyllabusReview(section, { message: problem?.message, preferences: problem?.message.includes("個人課程學習設定") });
}

function focusReviewField(path) {
  if (path === "semester") return openFixSemester(syllabusReview.draft.course_key.split("_")[0]);
  const field = path === "grading" ? document.querySelector("[data-grading-group] summary") :
    document.querySelector(`[data-review-path="${CSS.escape(path)}"]`);
  if (!field) return;
  for (let parent = field.parentElement; parent; parent = parent.parentElement) {
    if (parent.tagName === "DETAILS") parent.open = true;
  }
  field.focus();
  field.scrollIntoView({ block: "center" });
}

function openFixSemester(term) {
  const affected = selectedSections().filter(section => section.course_key?.startsWith(term + "_"));
  openDynamicModal(`<dialog class="modal-backdrop setup-dialog" aria-labelledby="fix-semester-title"><form class="modal course-picker stack" id="fix-semester-form" data-term="${escapeHtml(term)}">
    <header><div class="eyebrow">修正學期日期</div><h2 id="fix-semester-title" class="section-title">${semesterLabel(term)}</h2></header>${semesterDates(term)}
    ${affected.length ? `<section class="semester-affected"><strong>會一起更新</strong><ul>${affected.map(section => `<li>${escapeHtml(section.name)}</li>`).join("")}</ul></section>` : ""}
    <div class="button-grid"><button class="btn secondary" type="button" data-action="cancel-fix-semester">取消</button>
    <button class="btn primary" type="submit" data-action="save-fix-semester">儲存學期日期</button></div></form></dialog>`);
  document.querySelector("#fix-semester-form #semester-start").focus();
}

async function saveFixSemester(form) {
  if (!form.reportValidity()) return;
  const start_date = form.querySelector("#semester-start").value, end_date = form.querySelector("#semester-end").value || null;
  const snapshot = await Syllabus.updateState(({ user }) => {
    (user.semesters ??= {})[form.dataset.term] = { start_date, end_date };
  });
  acceptUserState(snapshot);
  try { await refreshSemesterRepair(); }
  catch { savedCourseNotice("學期日期已儲存", "refresh-fix-semester"); }
}

function savedCourseNotice(message, action) {
  openDynamicModal(`<dialog class="modal-backdrop"><section class="modal stack"><h2 class="section-title">${message}</h2>
    <p role="alert">暫時無法顯示更新後的課程資料。</p><button class="btn primary" data-action="${action}">重新載入課程</button></section></dialog>`);
}

async function refreshSemesterRepair() {
  await refreshPlanningInput();
  const review = syllabusReview;
  if (!review) { showToast("學期日期已儲存。"); return; }
  // Reapply edits made before opening the date form to the recalculated course.
  const result = await Syllabus.load(review.section);
  if (review.reReview) result.draft = await Syllabus.latest(review.section);
  Object.assign(review, result);
  showSyllabusReview(review, "學期日期已儲存。");
  for (const [path, value] of review.edits) {
    const input = document.querySelector(`[data-review-path="${CSS.escape(path)}"]`);
    if (input) { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); }
    else {
      const boxes = document.querySelectorAll(`[data-chapter-path="${CSS.escape(path)}"]`);
      boxes.forEach(box => { box.checked = value.includes(box.value); });
      if (boxes.length) Syllabus.edit(review.draft, boxes[0]);
    }
  }
}

function showSyllabusReview(review, message = "") {
  const { section, draft, outdated } = review;
  const { name, nameEn, note } = Syllabus.reviewTitle(section, draft?.course);
  const editor = draft ? `
    ${Syllabus.editor(draft)}
    ${outdated ? '<section class="card soft stack"><p>共用課綱已有更新。切換至最新分析會更換此視窗的草稿。</p><button class="btn secondary" type="button" data-action="latest-syllabus-review">重新覆核最新分析</button></section>' : ""}
    ${review.exists && !review.repair?.preferences ? "" : `<div id="review-preferences">${coursePreferenceCard(section)}</div>`}` : "";
  const sections = [["review-dates", "概要與日期"], ["review-assessments", "評量"], ["review-grading", "評分方式"], ["review-weeks", "逐週進度"]];
  if (!review.exists || review.repair?.preferences) sections.push(["review-preferences", "學習條件"]);
  openDynamicModal(`<dialog class="modal-backdrop course-picker-backdrop syllabus-dialog" role="dialog" aria-modal="true" aria-labelledby="syllabus-review-title"><form id="syllabus-review-form" class="modal course-picker syllabus-review stack" aria-busy="${Boolean(review.busy)}">
    <header class="row-between"><div class="syllabus-course-heading"><span class="eyebrow">覆核課綱</span>
      <h2 id="syllabus-review-title" class="section-title">${escapeHtml(name)}</h2>
      ${nameEn && nameEn !== name ? `<span class="course-name-en" lang="en">${escapeHtml(nameEn)}</span>` : ""}
      <span class="small muted">${escapeHtml([section.code, section.teacher, section.meetings.length && "校方時段 " + formatSectionTimes(section)].filter(Boolean).join("・"))}</span>
      ${note ? `<span class="small muted course-note">備註：${escapeHtml(note)}</span>` : ""}</div>
      <button type="button" class="btn secondary setup-close" data-action="dismiss-syllabus-review" aria-label="關閉覆核課綱">×</button></header>
    <div class="syllabus-workspace">${draft ? `<nav class="syllabus-sections" aria-label="課綱區段">${sections.map(([id,label]) => `<button type="button" data-review-section="${id}">前往${label}</button>`).join("")}</nav>` : ""}<fieldset class="syllabus-editor">${editor}</fieldset></div>
    <p class="small" role="status" data-syllabus-review-status>${escapeHtml(message)}</p>
    <div class="button-grid">
      <button class="btn secondary" type="button" data-action="back-syllabus-picker" ${review.busy && !review.loadController ? "disabled" : ""}>取消</button>
      ${draft ? '<button type="submit" class="btn primary" data-action="save-syllabus-review">儲存課程</button>'
        : `<button type="submit" class="btn primary" data-action="retry-syllabus-review" ${review.busy ? "disabled" : ""}>${review.busy ? "正在取得課綱…" : "重試"}</button>`}
    </div>
  </form></dialog>`);
  const form = document.querySelector("#syllabus-review-form");
  form.querySelector('[data-action="dismiss-syllabus-review"]').onclick = cancelSyllabusReview;
  form.querySelectorAll("[data-review-section]").forEach(button => {
    button.onclick = () => {
      const section = form.querySelector("#" + button.dataset.reviewSection);
      if (section.tagName === "DETAILS") section.open = true;
      section.scrollIntoView({ block: "start" });
      section.querySelector("summary, input, button")?.focus({ preventScroll: true });
    };
  });
}

async function openSyllabusReview(section, repair = null) {
  if (syllabusReview?.section.id === section.id && syllabusReview.draft) {
    showSyllabusReview(syllabusReview);
    return;
  }
  const loadController = new AbortController();
  const review = { section, repair, edits: new Map(), busy: true, loadController };
  syllabusReview = review;
  showSyllabusReview(review, "正在取得課綱。首次擷取可能需要數分鐘。");
  const dialog = document.querySelector(".syllabus-dialog");
  try {
    const result = await Syllabus.load(section, loadController.signal);
    if (syllabusReview !== review || !dialog.isConnected) return;
    if (repair && result.draft.course_key !== section.course_key) throw new Error("班別已變更");
    Object.assign(review, result, { busy: false, loadController: null });
    showSyllabusReview(review);
    if (repair) {
      const missing = result.draft.readiness?.missing || [];
      const item = missing.find(m => m.message === repair.message) || missing[0];
      if (repair.preferences) document.querySelector(".syllabus-dialog .preference-card button")?.focus();
      else if (item) focusReviewField(Syllabus.reviewPath(item.field));
    }
  } catch (error) {
    if (syllabusReview !== review || !dialog.isConnected) return;
    review.busy = false;
    review.loadController = null;
    showSyllabusReview(review, "暫時無法取得課綱，請再試一次。");
  }
}

function setReviewBusy(dialog, busy) {
  dialog.querySelector(".modal").setAttribute("aria-busy", String(busy));
  dialog.querySelector("fieldset").disabled = busy;
  dialog.querySelectorAll(".button-grid button, header button, .syllabus-sections button").forEach(button => { button.disabled = busy; });
}

async function refreshSyllabusReview() {
  const review = syllabusReview;
  const dialog = document.querySelector(".syllabus-dialog");
  if (!review?.draft || review.busy || !dialog) return;
  review.busy = true;
  setReviewBusy(dialog, true);
  const status = dialog.querySelector("[data-syllabus-review-status]");
  status.textContent = "";
  try {
    const draft = await Syllabus.latest(review.section);
    if (!dialog.isConnected) return;
    review.edits.clear();
    Object.assign(review, { draft, outdated: false, reReview: true, busy: false });
    showSyllabusReview(review, "請確認最新分析後再儲存。");
  } finally {
    review.busy = false;
    setReviewBusy(dialog, false);
  }
}

function conflictingActivities(conflicts) {
  const starts = new Set(conflicts.map(cell => state.timetable[cell]?.startCell));
  return (state.userState.user.fixed_activities || []).filter(item => starts.has(activityCell(item)));
}

function removeSectionConflicts(conflicts) {
  const sections = new Set(conflicts.map(cell => state.timetable[cell])
    .filter(item => item?.type === "course").map(item => item.sectionId));
  sections.forEach(removeSection);
  conflicts.forEach(removeCustomActivity);
}

async function refreshSavedCourse() {
  await refreshPlanningInput();
  acceptUserState((await Syllabus.readState()).state);
  if (state.plan && !state.historical) state.plan = await PlannerAPI.get("plans/latest", Syllabus.userId());
}

async function saveSyllabusReview(replace = false) {
  const review = syllabusReview;
  if (!review?.draft || review.busy) return;
  const section = review.section;
  if (!review.repair && !sectionCells(section).includes(state.activeCell)) {
    showSyllabusReview(review, "選取的格子與這個班別的上課時段不符，請重新從對應時段選課。");
    return;
  }
  const conflicts = sectionConflicts(section).filter(cell => sectionById(state.timetable[cell]?.sectionId)?.course_key !== review.draft.course_key);
  if (conflicts.some(cell => sectionById(state.timetable[cell]?.sectionId)?.course_key)) {
    showSyllabusReview(review, "請先退選衝突的課程，再加入本課程。");
    return;
  }
  if (conflicts.length && !replace) {
    openDynamicModal(conflictModal(section, conflicts));
    return;
  }
  if (replace) showSyllabusReview(review);
  const dialog = document.querySelector(".syllabus-dialog");
  if (!dialog) return;
  if ([...dialog.querySelectorAll("input")].some(input => !input.reportValidity())) return;
  const status = dialog.querySelector("[data-syllabus-review-status]");
  review.busy = true;
  setReviewBusy(dialog, true);
  const saveButton = dialog.querySelector('[data-action="save-syllabus-review"]');
  saveButton.textContent = "儲存中…";
  status.textContent = "正在儲存個人課程…";
  let committed = false;
  try {
    const saved = await Syllabus.saveCourse(section, review.draft, coursePreference(section.id), Boolean(review.reReview), replace ? conflictingActivities(conflicts) : []);
    committed = true;
    const previous = state;
    state = {
      ...state,
      timetable: { ...state.timetable },
      importedSections: { ...state.importedSections, [section.id]: { ...section, syllabus: saved, course_key: saved.course_key } },
      activeCell: "",
    };
    try {
      for (const [id, other] of Object.entries(state.importedSections)) {
        if (id !== section.id && other.course_key === saved.course_key) {
          removeSection(id);
          delete state.importedSections[id];
        }
      }
      removeSectionConflicts(conflicts);
      applySection(section);
      save();
    } catch (error) {
      state = previous;
      throw error;
    }
    await refreshSavedCourse();
    if (state.plan) state.feedback = { trigger: "course_update", trigger_ref: saved.course_key, reasons: ["已更新課程資料。"] };
    syllabusReview = null;
    syllabusSearch = null;
    if (review.repair) showToast("課程資料已儲存。");
    else showToast(`已儲存並加入「${section.name}」，共 ${sectionCells(section).length} 個時段。`);
  } catch (error) {
    if (committed) {
      syllabusReview = null;
      state.activeCell = "";
      savedCourseNotice("課程已儲存", "refresh-saved-course");
    } else {
      status.textContent = "儲存失敗。 " + studentError(error);
      status.scrollIntoView({ block: "nearest" });
    }
  } finally {
    review.busy = false;
    setReviewBusy(dialog, false);
    saveButton.textContent = "儲存課程";
  }
}

function handleCourseOption(courseOption) {
  const imported = syllabusSearch?.cell === state.activeCell
    && syllabusSearch.sections.find(section => section.id === courseOption.dataset.courseId);
  if (imported && !operationPending) perform(courseOption, () => openSyllabusReview(imported), "正在取得課綱…");
}

function bindInteractiveControls(root = document) {
  root.querySelectorAll("#nickname:not([data-nickname-bound])").forEach(input => {
    const form = input.form;
    input.dataset.nicknameBound = "true";
    input.addEventListener("compositionstart", () => { form.dataset.composing = "true"; updateProfileNext(form); });
    input.addEventListener("compositionend", () => {
      form.dataset.composing = "false";
      updateProfileDraft(input);
    });
    input.addEventListener("input", event => {
      event.stopPropagation();
      if (!event.isComposing) updateProfileDraft(input, false);
    });
    input.addEventListener("keydown", event => {
      if (event.key === "Enter" && (event.isComposing || event.keyCode === 229 || form.dataset.composing === "true")) {
        event.stopPropagation();
      }
    });
  });
  root.querySelectorAll("[data-custom-activity-input]:not([data-activity-bound])").forEach(input => {
    input.dataset.activityBound = "true";
    ["pointerdown", "click", "input", "compositionstart", "compositionend"].forEach(type => {
      input.addEventListener(type, event => event.stopPropagation());
    });
    input.addEventListener("keydown", event => {
      event.stopPropagation();
      if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      handleFormSubmit(input.closest("form"));
    });
  });
  root.querySelectorAll("[data-action]:not([data-action-bound])").forEach(button => {
    button.dataset.actionBound = "true";
    button.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      handleActionButton(button);
    });
  });
  root.querySelectorAll("[data-course-id]:not([data-course-bound])").forEach(button => {
    button.dataset.courseBound = "true";
    button.addEventListener("click", event => {
      event.stopPropagation();
      handleCourseOption(button);
    });
  });
  root.querySelectorAll("form:not([data-submit-bound])").forEach(form => {
    form.dataset.submitBound = "true";
    form.addEventListener("submit", event => {
      event.preventDefault();
      event.stopPropagation();
      handleFormSubmit(form);
    });
  });
}

function render() {
  MedalProgress.update();
  closeDynamicModal();
  let html;
  if (state.startupError) {
    html = `<div class="app-frame"><div class="shell">
      <header class="topbar">${sidebarBrand()}</header>
      <section class="content empty setup-outage"><div class="card stack"><span class="outage-icon">${uiIcon("M3 3l18 18M3 8c2-1 4-2 6-2m4 0c3 0 6 1 8 3M5 12c2-1 4-2 6-2m5 1 3 2m-12 3 3-2m3 0 3 2m-4 3h.01")}</span>
      <h1 class="section-title">暫時無法載入規劃器</h1><p role="alert">${escapeHtml(state.startupError)} 已儲存的課表與計畫會保留在伺服器。</p>
      <button class="btn primary" data-action="retry-startup">重新載入</button></div></section></div></div>`;
  } else if (!state.setupComplete) {
    const screens = { 0: onboarding, 1: timetablePage, 4: availabilitySetup, 5: planReady };
    html = (screens[state.setupStep] || onboarding)();
  } else {
    html = ({ today: apiToday, calendar: calendarPage, courses: coursesPage, progress: apiProgress, medals: medalsPage }[state.route] || apiToday)();
  }
  // Keep the animation in place when the shared header is rendered again.
  const mascotParts = [".mascot-runner", ".mascot-sprite", ".mascot-flyer", ".mascot-bird"];
  const mascotTimes = mascotParts.map(selector => app.querySelector(selector)?.getAnimations?.()[0]?.currentTime);
  app.removeAttribute("role");
  app.innerHTML = html;
  scheduleTodayClock();
  mascotParts.forEach((selector, index) => {
    const animation = app.querySelector(selector)?.getAnimations?.()[0];
    if (animation && mascotTimes[index] != null) animation.currentTime = mascotTimes[index];
  });
  const rail = app.querySelector(".sidebar-rail");
  rail?.addEventListener("click", () => {
    sidebarCollapsed = !sidebarCollapsed;
    rail.closest(".app-frame").dataset.sidebarCollapsed = String(sidebarCollapsed);
    rail.setAttribute("aria-expanded", String(!sidebarCollapsed));
    rail.setAttribute("aria-label", sidebarCollapsed ? "展開側邊欄" : "收合側邊欄");
  });
  const mascotToggle = app.querySelector(".mascot-toggle");
  mascotToggle?.addEventListener("click", () => {
    mascotPaused = !mascotPaused;
    mascotToggle.closest(".topbar").classList.toggle("is-paused", mascotPaused);
    mascotToggle.setAttribute("aria-pressed", String(mascotPaused));
    mascotToggle.setAttribute("aria-label", mascotPaused ? "播放頁首動物動畫" : "暫停頁首動物動畫");
    mascotToggle.firstElementChild.textContent = mascotPaused ? "▶" : "Ⅱ";
  });
  bindInteractiveControls(app);
  const profileForm = app.querySelector("#profile-form");
  if (profileForm) {
    updateProfileNext(profileForm);
    for (const type of ["input", "change"]) {
      profileForm.addEventListener(type, event => {
        if (event.target.id === "semester-start") {
          profileForm.querySelector("#semester-end").min = event.target.value;
        }
        if (event.target.matches("#semester-start, #semester-end")) updateProfileNext(profileForm);
      });
    }
  }
  app.querySelectorAll(".shared-study-settings input").forEach(validateSharedSetting);
  const grid = app.querySelector(".availability-grid");
  if (grid) bindAvailabilityGrid(grid);
  const tools = app.querySelector("[data-plan-tools]");
  if (tools) tools.ontoggle = () => { if (tools.isConnected) state.planToolsOpen = tools.open; };
  app.querySelectorAll("[data-nav]").forEach(button => {
    button.addEventListener("click", event => {
      event.stopPropagation();
      setState({ route: button.dataset.nav });
    });
  });
  if (!state.startupError && !state.setupComplete && state.setupStep === 1) {
    if (state.activeCell) openDynamicModal(coursePicker(state.activeCell));
  }
  restoreDialogFocus();
  paintPending();
}

function showToast(message) {
  const focus = buttonSelector(document.activeElement);
  state.toast = message;
  save();
  render();
  if (focus) app.querySelector(focus)?.focus({ preventScroll: true });
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => {
    state.toast = "";
    save();
    document.querySelector(".toast")?.remove();
  }, 2600);
}

function updateCoursePreference(target) {
  const sectionId = target.dataset.sectionId;
  const field = target.dataset.preference;
  if (!sectionId || !field) return false;
  state.coursePreferences ||= {};
  state.coursePreferences[sectionId] = { ...coursePreference(sectionId), [field]: target.value === "" ? "" : Number(target.value) };
  save();
  return true;
}

function updateProfileNext(form) {
  const semester = form.querySelector("#school-semester");
  const ready = ["nickname", "school", "grade"].every(name => form.querySelector(`input[name="${name}"]`)?.value.trim())
    && (!semester || /^\d{3}[12]$/.test(semester.value))
    && form.dataset.composing !== "true"
    && form.checkValidity();
  const button = form.querySelector('[data-action="profile-next"]');
  if (!operationPending?.disabled.has(button)) button.disabled = !ready;
}

function updateProfileDraft(input, persist = true) {
  const form = input.form;
  if (form?.id !== "profile-form" || !input.name) return false;
  state.profile = { ...state.profile, [input.name]: input.value };
  form.querySelector(`#${input.name}`)?.removeAttribute("aria-invalid");
  form.querySelector(".profile-error").hidden = true;
  if (input.name === "school") {
    const support = form.querySelector("#school-support");
    const isNcu = input.value === "ncu";
    support.hidden = !input.value || isNcu;
  }
  updateProfileNext(form);
  if (persist) save();
  return true;
}

function validateSharedSetting(input) {
  const valid = input.validity.valid;
  input.setAttribute("aria-invalid", String(!valid));
  const message = input.closest("label").querySelector(".field-error");
  message.hidden = valid;
  message.textContent = valid ? "" : `請填寫 ${input.min} 到 ${input.max} 之間的整數。`;
  if (!operationPending) input.form.querySelector("[data-action=save-study-settings]").disabled = Boolean(input.form.querySelector("input:invalid"));
}

function updateGlobalStudySetting(target) {
  const field = target.dataset.globalPreference;
  if (!field) return false;
  state.globalStudySettings = { ...globalStudySettings(), [field]: target.value === "" ? "" : Number(target.value) };
  const summary = target.form?.querySelector("[data-study-summary]");
  if (summary) summary.textContent = studySettingsSummary(state.globalStudySettings);
  validateSharedSetting(target);
  save();
  return true;
}

function currentSupplement() {
  const selected = sectionById(state.supplementCourseId) || selectedSections()[0];
  const sectionId = selected?.course_key || selected?.id;
  state.courseSupplements ||= {};
  state.courseSupplements[sectionId] = {
    note: "",
    images: [],
    ...(state.courseSupplements[sectionId] || state.courseSupplements[selected?.id] || {}),
  };
  return { sectionId, supplement: state.courseSupplements[sectionId] };
}

function readImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, type: file.type, dataUrl: reader.result });
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function renderAtCurrentScroll() {
  const scrollTop = window.scrollY;
  render();
  window.requestAnimationFrame(() => window.scrollTo(0, scrollTop));
}

let modalOpener = "";
let returnFocus = "";

function closeDynamicModal() {
  const dialog = document.querySelector("dialog.modal-backdrop");
  if (!dialog) return;
  dialog.querySelector("[data-slot-picker]")?.restoreCell?.();
  dialog.close();
  dialog.remove();
  returnFocus = modalOpener;
  modalOpener = "";
}

function restoreDialogFocus() {
  if (returnFocus && !document.querySelector("dialog[open]")) {
    document.querySelector(returnFocus)?.focus({ preventScroll: true });
    returnFocus = "";
  }
}

function openDynamicModal(html) {
  const previous = document.querySelector("dialog.modal-backdrop");
  if (previous) {
    previous.querySelector("[data-slot-picker]")?.restoreCell?.();
    previous.close();
    previous.remove();
  } else {
    modalOpener = buttonSelector(operationPending?.button.isConnected ? operationPending.button : document.activeElement);
  }
  document.body.insertAdjacentHTML("beforeend", html);
  const dialog = document.querySelector("dialog.modal-backdrop");
  const heading = dialog.querySelector("h2");
  heading.id ||= "planner-dialog-title";
  heading.tabIndex = -1;
  dialog.setAttribute("aria-labelledby", heading.id);
  bindInteractiveControls(dialog);
  dialog.showModal();
  heading.focus({ preventScroll: true });
  prepareSlotPicker();
  paintPending();
}

function handleActionButton(actionButton) {
  const action = actionButton.dataset.action;
  if (action === "back-syllabus-picker" && syllabusReview?.loadController && !actionButton.disabled) {
    cancelSyllabusReview();
    return;
  }
  if (operationPending || actionButton.disabled) return;
  if (action === "goto-setup-step" && Number(actionButton.dataset.stage) === logicalStageForSetupStep(state.setupStep)) return;
  const id = actionButton.dataset.id;
  const actions = {
    "retry-startup": startPlanner,
    "switch-account": switchAccount,
    "create-account": async () => {
      const id = "planner-" + crypto.randomUUID();
      await Syllabus.create(id);
      Syllabus.selectUser(id);
      location.reload();
    },
    "plan-scope": () => enterSetup(5),
    "api-adjust": adjustLatest,
    "regenerate-course": async () => {
      state.draftBase = state.plan.schedule.plan_id;
      planningResult(await requestPlan("plans/latest/regenerate-course", { course_key: id }));
    },
    "api-latest": () => loadLatest(true),
    "tomorrow-plan": () => {
      const tomorrow = dateInputValue(dateForOffset(1));
      const days = (Date.parse(tomorrow) - Date.parse(state.plan.schedule.scope.from)) / 86400000;
      setState({ route: "calendar", planWeekPage: Math.max(0, Math.floor(days / 7)) });
      const heading = app.querySelector(`[data-calendar-date="${tomorrow}"]`);
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ block: "nearest", inline: "center" });
    },
    "next-block": () => apiTaskDialog(id, actionButton.dataset.block),
    "change-minutes": () => {
      const input = actionButton.form.elements.actual_minutes;
      input.value = Math.min(Number(input.max), Math.max(Number(input.min), (input.valueAsNumber || 0) + Number(actionButton.dataset.delta)));
    },
    "progress-report": () => apiTaskDialog(id),
    "toggle-assessments": () => {
      const expanded = actionButton.getAttribute("aria-expanded") !== "true";
      actionButton.setAttribute("aria-expanded", String(expanded));
      actionButton.textContent = expanded ? "收合評量" : `查看全部 ${actionButton.dataset.count} 項評量`;
    },
    "edit-exception-day": () => {
      const day = document.querySelector(`#exception-form [data-slot-day="${Number(actionButton.dataset.index)}"]`);
      if (!day) return;
      day.open = true;
      day.querySelector("summary").focus();
    },
    "select-medal": () => {
      state.activeMedal = Number(actionButton.dataset.index);
      render();
      const choice = document.querySelector('.medal-choice[aria-pressed="true"]');
      const target = choice?.offsetWidth ? choice : document.querySelector('.streak-card');
      target?.focus({ preventScroll: true });
      if (target !== choice) target?.scrollIntoView({ block: 'nearest' });
    },
    "progress-full": () => {
      const form = actionButton.form;
      const values = Object.fromEntries(new FormData(form));
      delete values.block_completion_percent;
      if (form.elements.actual_minutes.value === form.elements.actual_minutes.defaultValue) delete values.actual_minutes;
      apiTaskDialog(id, null, { ...values, cumulative_completion_percent: 100 }, form.dataset.block);
    },
    "report-block": () => {
      const form = actionButton.form;
      const values = Object.fromEntries(new FormData(form));
      delete values.cumulative_completion_percent;
      if (form.elements.actual_minutes.value === form.elements.actual_minutes.defaultValue) delete values.actual_minutes;
      apiTaskDialog(id, actionButton.dataset.block, values);
    },
    "api-progress-report": () => taskMutation(action, actionButton),
    "api-detail": () => actionButton.dataset.block ? apiTaskDialog(id, actionButton.dataset.block) : taskDetailsDialog(id),
    "api-report": () => taskMutation(action, actionButton),
    "api-skip": () => taskMutation(action, actionButton),
    "api-extend": () => taskMutation(action, actionButton),
    "api-missed": () => taskMutation(action, actionButton),
    "api-history": historyDialog,
    "api-version": async () => {
      usePlan(await PlannerAPI.get("plans/" + encodeURIComponent(id), Syllabus.userId()), true);
      state.route = "calendar";
      render();
    },
    "draft-reschedule": () => decideDraft("reschedule"),
    "draft-accept": () => decideDraft("accept_pending"),
    "add-slot": () => changeSlot(actionButton, true),
    "remove-slot": () => changeSlot(actionButton, false),
    "add-busy-date": () => {
      actionButton.insertAdjacentHTML("beforebegin", busyDateRow(""));
      actionButton.previousElementSibling.querySelector("input").focus();
      updateBusyDates();
    },
    "remove-busy-date": () => {
      actionButton.closest(".row").remove();
      document.querySelector("[data-action=add-busy-date]").focus();
      updateBusyDates();
    },
    "exception-rule": () => exceptionDialog(Number(actionButton.dataset.index)),
    "save-exception": () => saveException(Number(actionButton.dataset.index)),
    "copy-account": async () => {
      const status = document.querySelector("[data-copy-status]");
      const fallback = document.querySelector("[data-manual-copy]");
      try {
        await navigator.clipboard.writeText(Syllabus.userId());
        fallback.hidden = true;
        fallback.querySelector("input").value = "";
        status.textContent = "已複製帳號代碼。";
      } catch {
        fallback.hidden = false;
        const field = fallback.querySelector("input");
        field.inert = false;
        field.value = Syllabus.userId();
        status.textContent = "無法存取剪貼簿，請選取下方代碼後手動複製。";
        field.focus();
        field.select();
      }
    },
    "open-settings": () => openDynamicModal(settingsModal()),
    "open-account": () => openDynamicModal(accountModal()),
    "open-reset-planner": () => openDynamicModal(resetPlannerModal()),
    "confirm-reset-planner": () => {
      localStorage.removeItem(preferenceKey());
      Syllabus.selectUser("planner-" + crypto.randomUUID());
      location.reload();
    },
    "settings-profile": () => {
      if (document.querySelector("#profile-form")) {
        closeDynamicModal();
        document.querySelector("#nickname").focus();
      } else return enterSetup(0);
    },
    "choose-semester": () => applyOtherSemester(actionButton.form),
    "other-profile-term": () => chooseOtherSemester(actionButton.form.querySelector("#school-semester")),
    "settings-timetable": () => openDynamicModal(settingsEditConfirmation("timetable")),
    "settings-learning": () => openDynamicModal(settingsEditConfirmation("learning")),
    "cancel-settings-edit": () => openDynamicModal(settingsModal()),
    "confirm-settings-edit": () => {
      const target = actionButton.dataset.settingsTarget;
      if (!['timetable', 'learning'].includes(target)) return;
      return enterSetup(target === "timetable" ? 1 : 4);
    },
    "goto-setup-step": () => goToSetupTarget(actionButton),
    "retry-slot-courses": () => loadSlotCourses(actionButton.closest("[data-slot-picker]")),
    "open-custom-activity": () => openActivityDialog(),
    "close-custom-activity": () => actionButton.closest("dialog").close(),
    "open-cell": () => {
      const cell = actionButton.dataset.cell || actionButton.dataset.activityCell;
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
      state.activeCell = cell;
      save();
      openDynamicModal(coursePicker(cell));
    },
    "profile-next": () => saveProfileAndContinue(),
    "cancel-custom-activity": () => {
      const dialog = actionButton.closest("dialog");
      if (dialog) dialog.close();
      else showActivityForm({}, "custom-activity");
    },
    "remove-custom-activity": () => persistActivity(actionButton.form.dataset.editCell),
    "save-study-settings": () => saveStudySettings(),
    "study-back": () => saveStudySettings(-1),
    "back-profile": () => enterSetup(0),
    "timetable-next": () => enterSetup(4),
    "save-course-supplement": () => {
      const { sectionId, supplement } = currentSupplement();
      if (!sectionId) return;
      const note = document.querySelector("[data-supplement-note]")?.value || "";
      state.courseSupplements[sectionId] = { ...supplement, note, updatedAt: new Date().toISOString() };
      state.supplementUploadError = "";
      save();
      showToast(note.trim() || supplement.images.length ? "已儲存這門課的補充資料。" : "這門課目前沒有補充資料。");
    },
    "remove-supplement-image": () => {
      const { sectionId, supplement } = currentSupplement();
      if (!sectionId) return;
      const imageIndex = Number(actionButton.dataset.imageIndex);
      state.courseSupplements[sectionId] = { ...supplement, images: supplement.images.filter((_, index) => index !== imageIndex) };
      state.supplementUploadError = "";
      save();
      renderAtCurrentScroll();
    },
    "withdraw-section": () => confirmWithdrawal(sectionById(actionButton.dataset.sectionId)),
    "remove-course": () => confirmWithdrawal(sectionById(state.timetable[state.activeCell]?.sectionId)),
    "confirm-withdraw": () => withdrawCourse(sectionById(actionButton.dataset.sectionId)),
    "cancel-withdraw": () => state.activeCell ? openDynamicModal(coursePicker(state.activeCell)) : closeAndRestore(),
    "fix-course": () => fixCourse(id, Number(actionButton.dataset.index)),
    "scope-target": () => {
      const input = actionButton.dataset.target === "range" ? document.querySelector("#plan-start-date") :
        document.querySelector(`[data-include="${CSS.escape(id)}"]`);
      if (input.type === "checkbox") input.click();
      input.focus();
    },
    "jump-review": () => focusReviewField(actionButton.dataset.field),
    "refresh-saved-course": async () => {
      await refreshSavedCourse();
      showToast("課程資料已更新。");
    },
    "refresh-fix-semester": refreshSemesterRepair,
    "save-fix-semester": () => saveFixSemester(actionButton.form),
    "cancel-fix-semester": () => syllabusReview ? showSyllabusReview(syllabusReview) : closeAndRestore(),
    "back-syllabus-picker": cancelSyllabusReview,
    "retry-syllabus-review": () => openSyllabusReview(syllabusReview.section, syllabusReview.repair),
    "latest-syllabus-review": () => refreshSyllabusReview(),
    "save-syllabus-review": () => saveSyllabusReview(),
    "cancel-syllabus-conflict": () => showSyllabusReview(syllabusReview),
    "save-conflicting-syllabus": () => saveSyllabusReview(true),
    "back-availability": () => enterSetup(4, state.draft ? 2 : 3),
    "finish-setup": () => finishSetup(),
    "close-modal": () => { state.activeCell = ""; closeDynamicModal(); restoreDialogFocus(); save(); },
    "previous-plan-week": () => {
      state.planWeekPage = Math.max(0, (Number(state.planWeekPage) || 0) - 1);
      save();
      render();
      window.scrollTo(0, 0);
    },
    "next-plan-week": () => {
      const weeks = Math.max(1, Math.ceil((planRangeDetails().days || 7) / 7));
      state.planWeekPage = Math.min(weeks - 1, (Number(state.planWeekPage) || 0) + 1);
      save();
      render();
      window.scrollTo(0, 0);
    },
    "go-plan-week": () => {
      const weeks = Math.max(1, Math.ceil((planRangeDetails().days || 7) / 7));
      state.planWeekPage = Math.min(weeks - 1, Math.max(0, Number(actionButton.dataset.weekPage) || 0));
      save();
      render();
      window.scrollTo(0, 0);
    },
    "show-analysis-reasons": () => openDynamicModal(planReasonsDialog(state.plan)),
    "open-course-detail": () => { state.activeCourseId = actionButton.dataset.sectionId; save(); render(); window.scrollTo(0, 0); },
    "close-course-detail": () => setState({ activeCourseId: "" }),
    "edit-learning-settings": () => enterSetup(4, 3),
    "add-another": () => enterSetup(1),
  };
  if (networkLabels[action]) return perform(actionButton, actions[action], networkLabels[action]);
  actions[action]?.();
}

function handleFormSubmit(formElement) {
  if (operationPending) return;
  const submit = formElement.elements.report_submit || formElement.querySelector('button[type="submit"][data-action]');
  if (submit) return handleActionButton(submit);
  if (formElement.id === "custom-activity-form") {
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
    return;
  }
}

document.addEventListener("submit", (event) => {
  event.preventDefault();
  handleFormSubmit(event.target);
});

document.addEventListener("change", async (event) => {
  if (event.target.hasAttribute("data-activity-day")) {
    const values = new FormData(event.target.form);
    showActivityForm({ editCell: event.target.form.dataset.editCell, day: values.get("day"), title: values.get("title") }, event.target.id);
    return;
  }
  if (event.target.dataset.include) {
    const key = event.target.dataset.include;
    state.excluded = state.excluded.filter(k => k !== key);
    if (!event.target.checked) state.excluded.push(key);
    updateScopeSummary();
    return;
  }
  if (event.target.id === "school-semester") {
    if (event.target.value === "other") { chooseOtherSemester(event.target); return; }
    if (!event.target.validity.valid) {
      if (event.target.form) event.target.reportValidity();
      else showToast("請輸入四位數學期代號。");
      return;
    }
    state.semester = event.target.value;
    syllabusSearch = null;
    save();
    if (event.target.form?.id === "profile-form") {
      const period = state.userState?.user.semesters?.[semesterKey(state.semester)];
      const start = document.querySelector("#semester-start"), end = document.querySelector("#semester-end");
      start.value = period?.start_date || "";
      end.min = start.value;
      end.value = period?.end_date || "";
      event.target.form.querySelector("#semester-end-hint").textContent = semesterEndHint(start.value, end.value);
      updateProfileNext(event.target.form);
    } else render();
    return;
  }
  if (event.target.id === "semester-start") {
    event.target.closest("form").querySelector("#semester-end").min = event.target.value;
    return;
  }
  if (event.target.id === "supplement-images") {
    const { sectionId, supplement } = currentSupplement();
    if (!sectionId) return;
    const availableSlots = Math.max(0, 3 - supplement.images.length);
    const chosen = [...event.target.files].slice(0, availableSlots);
    const oversized = chosen.filter(file => file.size > 900 * 1024);
    const valid = chosen.filter(file => file.type.startsWith("image/") && file.size <= 900 * 1024);
    state.supplementUploadError = oversized.length
      ? `有 ${oversized.length} 張圖片超過 900 KB，請先壓縮後再上傳。`
      : availableSlots === 0
        ? "每門課最多上傳 3 張圖片。"
        : "";
    try {
      const images = await Promise.all(valid.map(readImageFile));
      state.courseSupplements[sectionId] = { ...supplement, images: [...supplement.images, ...images] };
      save();
      renderAtCurrentScroll();
    } catch {
      state.courseSupplements[sectionId] = supplement;
      state.supplementUploadError = "圖片讀取或儲存失敗，請縮小圖片後重新選擇。";
      try { save(); } catch {}
      renderAtCurrentScroll();
    }
    return;
  }
  if (updatePlanRange(event.target)) return;
  if (updateGlobalStudySetting(event.target)) return;
  if (updateCoursePreference(event.target)) return;
  if (updateProfileDraft(event.target)) return;

});

document.addEventListener("input", (event) => {
  if (event.target.matches('[data-progress-slider]')) { syncProgressInput(event.target); return; }
  if (event.target.matches("#semester-start, #semester-end")) {
    const form = event.target.form;
    form.querySelector("#semester-end-hint").textContent = semesterEndHint(form.querySelector("#semester-start").value, form.querySelector("#semester-end").value);
  }
  if (event.target.dataset.clock) { updateSlotEditor(event.target.closest("[data-weekly]")); return; }
  if (event.target.hasAttribute("data-busy-date")) { updateBusyDates(); return; }
  if ((event.target.dataset.reviewPath || event.target.dataset.chapterPath) && syllabusReview?.draft) {
    const input = event.target;
    Syllabus.edit(syllabusReview.draft, input);
    const path = input.dataset.reviewPath || input.dataset.chapterPath;
    syllabusReview.edits.set(path, input.dataset.chapterPath ? [...input.closest("details").querySelectorAll(":checked")].map(el => el.value) : input.value);
    if (input.type === "date" || input.type === "number") {
      let badge = input.parentElement.querySelector("[data-field-status]");
      if (!badge) {
        badge = document.createElement("small");
        badge.dataset.fieldStatus = "";
        input.after(badge);
      }
      badge.className = "status " + (input.value && input.validity.valid ? "confirmed" : "warning");
      badge.textContent = input.value && input.validity.valid ? "已確認" : "待補資料";
    }
    return;
  }
  if (updatePlanRange(event.target)) return;
  if (updateGlobalStudySetting(event.target)) return;
  if (updateCoursePreference(event.target)) return;
  if (event.target.matches("[data-supplement-note]")) {
    const { sectionId, supplement } = currentSupplement();
    if (!sectionId) return;
    state.courseSupplements[sectionId] = { ...supplement, note: event.target.value };
    save();
    return;
  }
  if (updateProfileDraft(event.target)) return;
  if (event.target.id !== "course-search") return;
  if (syllabusSearch?.cell === state.activeCell) {
      syllabusSearch.keyword = event.target.value;
      paintSlotCourses(event.target.closest("[data-slot-picker]"), syllabusSearch);
  }
});

document.addEventListener("click", (event) => {
  const supplementCourseOption = event.target.closest("[data-supplement-course-id]");
  if (supplementCourseOption) {
    state.supplementCourseId = supplementCourseOption.dataset.supplementCourseId;
    state.supplementUploadError = "";
    save();
    renderAtCurrentScroll();
    return;
  }
  const customOption = event.target.closest("[data-select-value]");
  if (customOption) {
    const customSelect = customOption.closest("[data-custom-select]");
    const input = customSelect?.querySelector('input[data-preference], input[data-global-preference], input[data-profile-select], input[data-activity-select]');
    if (!customSelect || !input) return;
    input.value = customOption.dataset.selectValue;
    customSelect.querySelector("[data-select-label]").textContent = customOption.textContent.trim();
    customSelect.querySelectorAll("[data-select-value]").forEach(option => {
      const selected = option === customOption;
      option.classList.toggle("selected", selected);
      option.setAttribute("aria-selected", String(selected));
    });
    const menu = customSelect.querySelector(".custom-select-menu");
    const trigger = customSelect.querySelector(".custom-select-trigger");
    closeSelectMenu(menu);
    if (input.dataset.activitySelect !== undefined && input.name !== "endMinutes") {
      const values = new FormData(input.form);
      showActivityForm({
        editCell: input.form.dataset.editCell,
        day: values.get("day"),
        startCell: values.get("startCell"),
        title: values.get("title"),
      }, trigger.id);
      return;
    }
    updateProfileDraft(input) || updateGlobalStudySetting(input) || updateCoursePreference(input);
    trigger.focus();
    return;
  }
  const customTrigger = event.target.closest(".custom-select-trigger");
  if (customTrigger) {
    const customSelect = customTrigger.closest("[data-custom-select]");
    const menu = customSelect.querySelector(".custom-select-menu");
    if (menu.hidden) {
      openSelectMenu(customTrigger, menu);
      menu.querySelector(".selected")?.focus();
    } else closeSelectMenu(menu);
    return;
  }
  if (!event.target.closest("[data-custom-select]")) {
    document.querySelectorAll(".custom-select-menu:not([hidden])").forEach(closeSelectMenu);
  }
  const navButton = event.target.closest("[data-nav]");
  if (navButton) return setState({ route: navButton.dataset.nav });
  const courseOption = event.target.closest("[data-course-id]");
  if (courseOption) {
    handleCourseOption(courseOption);
    return;
  }
  const actionButton = event.target.closest("[data-action]");
  if (!actionButton) return;
  handleActionButton(actionButton);
});

document.addEventListener("keydown", (event) => {
  const dialog = document.querySelector("dialog[open]");
  if (dialog && event.key === "Tab") {
    const focusable = [...dialog.querySelectorAll("button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary")]
      .filter(el => (el.tabIndex >= 0 || el.tagName === "SUMMARY") && !el.closest("[inert]") && el.checkVisibility() &&
        !(el.tagName === "SUMMARY" ? el.parentElement.parentElement : el).closest("details:not([open])"));
    if (!focusable.length || (event.shiftKey ? [focusable[0], dialog.querySelector("h2")].includes(document.activeElement) : document.activeElement === focusable.at(-1))) {
      event.preventDefault();
      (event.shiftKey ? focusable.at(-1) : focusable[0])?.focus();
    }
  }
  if (event.key === "Escape" && dialog?.matches(".syllabus-dialog") && syllabusReview?.loadController) {
    event.preventDefault();
    cancelSyllabusReview();
    return;
  }
  if (event.key === "Escape" && operationPending && dialog) {
    event.preventDefault();
    return;
  }
  if (event.key === "Escape" && document.querySelector("[data-syllabus-conflict]")) {
    showSyllabusReview(syllabusReview);
    event.preventDefault();
    return;
  }
  if (event.key === "Escape" && document.querySelector("#fix-semester-form") && syllabusReview) {
    event.preventDefault();
    showSyllabusReview(syllabusReview);
    return;
  }
  if (event.key === "Escape" && document.querySelector(".syllabus-dialog")) {
    if (!syllabusReview.busy) cancelSyllabusReview();
    event.preventDefault();
    return;
  }
  const customSelect = event.target.closest?.("[data-custom-select]");
  const menu = customSelect?.querySelector(".custom-select-menu");
  if (event.key === "Escape" && menu && !menu.hidden) {
    closeSelectMenu(menu);
    customSelect.querySelector(".custom-select-trigger").focus();
    event.preventDefault();
    return;
  }
  if (event.key === "Escape" && event.target.closest?.("#mobile-activity-dialog")
      && !customSelect?.querySelector(".custom-select-menu:not([hidden])")) return;
  if (event.key === "Escape" && document.querySelector(".modal-backdrop")) {
    state.activeCell = "";
    closeDynamicModal(); restoreDialogFocus();
    save();
    event.preventDefault();
    return;
  }
  if (!customSelect) return;
  const trigger = customSelect.querySelector(".custom-select-trigger");
  const options = [...customSelect.querySelectorAll("[data-select-value], [data-supplement-course-id]")];
  if (event.target === trigger && ["ArrowDown", "ArrowUp"].includes(event.key)) {
    openSelectMenu(trigger, menu);
    (menu.querySelector(".selected") || options[0])?.focus();
    event.preventDefault();
    return;
  }
  if (!event.target.matches?.("[data-select-value], [data-supplement-course-id]") || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
  const currentIndex = options.indexOf(event.target);
  const direction = event.key === "ArrowDown" ? 1 : -1;
  options[(currentIndex + direction + options.length) % options.length]?.focus();
  event.preventDefault();
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js?v=148", { updateViaCache: "none" })
      .then(registration => registration.update())
      .catch(() => {});
  });
}

app.setAttribute("role", "status");
app.innerHTML = `<section class="startup-screen">${sidebarBrand()}<p role="status">正在載入帳號與計畫…</p><div class="loading-line" aria-hidden="true"></div></section>`;
MedalProgress.update(true);
document.addEventListener("visibilitychange", () => {
  refreshTodayClock();
  if (document.visibilityState !== "visible") return;
  MedalProgress.update(true);
  if (state.route === "medals" && state.setupComplete) render();
});
startPlanner();
