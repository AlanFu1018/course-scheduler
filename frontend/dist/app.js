const STORAGE_KEY = "ncu-study-planner-prototype-v4";
const VIEW_MODE_KEY = "ncu-study-planner-view-mode";
const desktopMedia = window.matchMedia("(min-width: 900px)");
const storedViewPreference = localStorage.getItem(VIEW_MODE_KEY);
let viewPreference = ["desktop", "mobile"].includes(storedViewPreference)
  ? storedViewPreference
  : (desktopMedia.matches ? "desktop" : "mobile");
localStorage.setItem(VIEW_MODE_KEY, viewPreference);

function resolvedViewMode() {
  return viewPreference;
}

function applyViewMode() {
  document.documentElement.dataset.viewMode = resolvedViewMode();
}

applyViewMode();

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
function dateForOffset(offset = 0) {
  const parts = Object.fromEntries(plannerDate.formatToParts(new Date()).map(p => [p.type, p.value]));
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

function currentWeekDays() {
  const today = dateForOffset();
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

function viewSwitcher() {
  const mode = resolvedViewMode();
  return `<div class="view-switcher" aria-label="版面模式"><button type="button" class="view-mode-btn ${mode === "desktop" ? "active" : ""}" data-view-mode="desktop" aria-pressed="${mode === "desktop"}">網頁版</button><button type="button" class="view-mode-btn ${mode === "mobile" ? "active" : ""}" data-view-mode="mobile" aria-pressed="${mode === "mobile"}">手機版</button></div>`;
}

let mascotPaused = false;

function topbar(title, action = "") {
  const settings = `<button type="button" class="topbar-settings" data-action="open-settings" aria-label="開啟設定">設定</button>`;
  return `<header class="topbar${mascotPaused ? " is-paused" : ""}">
    <div class="mascot-track" aria-hidden="true">
      <div class="mascot-runner"><div class="mascot-sprite"></div></div>
      <div class="mascot-flyer"><div class="mascot-bird"></div></div>
    </div>
    <div class="topbar-title">
      <div class="brand">NCU AI 智慧讀書規劃器</div>${sidebarBrand("topbar-logo-alpha")}
      <div class="topbar-details">${title ? `<div class="small muted">${title}</div>` : ""}${action}</div>
    </div>
    <div class="topbar-actions">${settings}<button type="button" class="mascot-toggle" aria-label="暫停頁首動物動畫" aria-pressed="${mascotPaused}"><span aria-hidden="true">${mascotPaused ? "▶" : "Ⅱ"}</span></button>${viewSwitcher()}</div>
  </header>`;
}

function nav() {
  if (!state.setupComplete) return "";
  const items = [
    ["today", "今日"], ["calendar", "計畫"], ["courses", "課程"], ["progress", "進度"],
  ];
  return `<nav class="nav" aria-label="主要導覽">${items.map(([route, label]) => `<button class="nav-btn ${state.route === route ? "active" : ""}" data-nav="${route}">${label}</button>`).join("")}</nav>`;
}

function setupSidebar() {
  if (state.setupComplete) return "";
  const current = logicalStageForSetupStep(state.setupStep);
  const steps = [
    [1, 0, "基本資料", "學校與年級"],
    [2, 1, "建立課表", "課程與固定行程"],
    [3, 4, "學習狀況", "共用與各科條件"],
    [4, 5, "確認規劃範圍", "日期與課程"],
  ];
  return `<aside class="setup-sidebar">${state.profile.nickname.trim() ? sidebarProfile() : ""}<div class="sidebar-label">設定流程</div><nav class="setup-steps" aria-label="設定流程">${steps.map(([stage, target, label, description]) => {
    const locked = stage > state.highestSetupStage;
    const active = stage === current;
    return `<button type="button" class="setup-step ${active ? "active" : ""} ${stage < current || (!locked && !active) ? "complete" : ""}" data-action="goto-setup-step" data-setup-target="${target}" data-stage="${stage}" ${locked ? "disabled" : ""} ${active ? `aria-current="step"` : ""}><span class="setup-step-number">${stage}</span><span><strong>${label}</strong><small>${description}</small></span></button>`;
  }).join("")}</nav><div class="sidebar-note">已完成的步驟可以返回修改，尚未完成的步驟會保持鎖定。</div></aside>`;
}

function sidebarProfile() {
  const nickname = state.profile.nickname || "中央學生";
  const schoolAndGrade = `${state.profile.school === "ncu" ? "國立中央大學" : "其他學校"}${state.profile.grade ? `・${state.profile.grade}` : ""}`;
  return `<button type="button" class="dashboard-profile" data-action="open-account" aria-haspopup="dialog"><span aria-hidden="true">${escapeHtml(nickname).slice(0, 1)}</span><span class="dashboard-profile-info"><strong>${escapeHtml(nickname)}</strong><small>${escapeHtml(schoolAndGrade)}</small></span></button>`;
}

function dashboardSidebar() {
  if (!state.setupComplete) return "";
  const items = [
    ["today", "今日"],
    ["calendar", "計畫"],
    ["courses", "課程"],
    ["progress", "進度"],
    ["medals", "獎牌"],
  ];
  return `
    <aside class="dashboard-sidebar">
      ${sidebarProfile()}
      <div class="sidebar-label">主要功能</div>
      <nav class="dashboard-nav" aria-label="桌面版主要導覽">
        ${items.map(([route, label]) => `<button type="button" class="dashboard-nav-item ${state.route === route ? "active" : ""}" data-nav="${route}" ${state.route === route ? `aria-current="page"` : ""}>${label}</button>`).join("")}
      </nav>
      <div class="sidebar-label dashboard-settings-label">設定</div>
      <div class="dashboard-settings">
        <button type="button" data-action="settings-timetable">課表與行程</button>
        <button type="button" data-action="settings-learning">學習偏好</button>
      </div>
      <div class="dashboard-sidebar-footer">
        <button type="button" class="restart-planner" data-action="open-reset-planner">從頭開始</button>
      </div>
    </aside>`;
}

function shell(content, title = "", action = "") {
  const setup = setupSidebar();
  const dashboard = dashboardSidebar();
  const frameClass = setup ? "setup-frame" : dashboard ? "dashboard-frame" : "";
  return `<div class="app-frame ${frameClass}">${frameClass ? `<div class="sidebar-drawer"><div class="sidebar-rail" tabindex="0" aria-label="展開側邊欄"></div>${sidebarBrand()}${setup || dashboard}</div>` : ""}<div class="shell"><div class="shell-mist" aria-hidden="true"></div>${topbar(title, action)}${content}${nav()}</div></div>${state.toast ? `<div class="toast" role="status">${escapeHtml(state.toast)}</div>` : ""}`;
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

function schoolSupportText() {
  return "<strong>目前支援中央大學課程目錄</strong><span>選擇其他學校也會查詢中央大學開設的課程。</span>";
}

function sidebarBrand(filterId = "sidebar-logo-alpha") {
  return `<div class="sidebar-brand"><svg class="sidebar-wordmark" viewBox="63 159 1608 578" role="img" aria-label="Sqedule">
    <defs><filter id="${filterId}" color-interpolation-filters="sRGB">
      <feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -.2126 -.7152 -.0722 0 1"/>
      <feComponentTransfer><feFuncA type="linear" slope="1.12" intercept="-.06"/></feComponentTransfer>
    </filter></defs>
    <image filter="url(#${filterId})" width="1706" height="960" href="data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAASABIAAD/4QCMRXhpZgAATU0AKgAAAAgABQESAAMAAAABAAEAAAEaAAUAAAABAAAASgEbAAUAAAABAAAAUgEoAAMAAAABAAIAAIdpAAQAAAABAAAAWgAAAAAAAABIAAAAAQAAAEgAAAABAAOgAQADAAAAAQABAACgAgAEAAAAAQAABqqgAwAEAAAAAQAAA8AAAAAA/+0AOFBob3Rvc2hvcCAzLjAAOEJJTQQEAAAAAAAAOEJJTQQlAAAAAAAQ1B2M2Y8AsgTpgAmY7PhCfv/AABEIA8AGqgMBIgACEQEDEQH/xAAfAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgv/xAC1EAACAQMDAgQDBQUEBAAAAX0BAgMABBEFEiExQQYTUWEHInEUMoGRoQgjQrHBFVLR8CQzYnKCCQoWFxgZGiUmJygpKjQ1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4eLj5OXm5+jp6vHy8/T19vf4+fr/xAAfAQADAQEBAQEBAQEBAAAAAAAAAQIDBAUGBwgJCgv/xAC1EQACAQIEBAMEBwUEBAABAncAAQIDEQQFITEGEkFRB2FxEyIygQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqCg4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/2wBDAAICAgICAgQCAgQGBAQEBggGBgYGCAoICAgICAoMCgoKCgoKDAwMDAwMDAwODg4ODg4QEBAQEBISEhISEhISEhL/2wBDAQMDAwUEBQgEBAgTDQsNExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExP/3QAEAGv/2gAMAwEAAhEDEQA/AP38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/0P38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/0f38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/0v38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/0/38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/1P38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/1f38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/1v38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/1/38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/0P38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/0f38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKhmkMablr5c+Ln7aP7NnwM1lPD3xN8WWljftndbRJNdzR4/wCekdskrR5HTeFzQB9U0V8Af8PRP2Gf+h4/8pupf/I1H/D0T9hn/oeP/KbqX/yNQB9/0V8Af8PRP2Gf+h4/8pupf/I1H/D0T9hn/oeP/KbqX/yNQB9/0V8Af8PRP2Gf+h4/8pupf/I1WLH/AIKa/sT6pfxafZeOIleZgitPY38MYJ6FpJLdUVfUsQB3oA+96Kw/D/iDSfE+lwa5oF1DfWN0gkhuLd1kjkU9CrqSrD3BrcoAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigD/0v38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigBruEGTXzT+0h+1B8Kf2Z/CTeK/iHfbZpFb7HYREG6u3QgFYUJAwCRudiEUdT2N39qn9oDQf2Z/gvqfxU1qMXMttthsrXdsNzdSnEUW4AkDqzEDhFJr+O340/Gb4gfHP4h33xG+It8bzUrw444jhjU/JDCnRI0HCgdeSSWJJAPqX9pP/gop8ef2gNXntdO1Kfwv4cJKxaZp0rR5XnBnmXbJMxGAwJCcfKoya+A5pDK5cnNR0UAFFFFABRRRQAUoJ7UlKOtAH9Dv/BFL4keI9U0Pxn8LryTzNL0l7a/tVbrE92ZElRf9hvKVsdmye5r92q/nk/4Igf8jX8Rf+vXTP8A0ZcV/Q3QAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFAH/9P9/KKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigApD0pa8c+PvxMj+D/AMGPFXxMd0VtD0y4uog5Ch5ljPkx5IYZeQqoyDyw4NAH82v/AAVZ/aKHxc+PB+G+gyh9F8EmSxG07hJfE/6U+f8AYIWEDnmNj3wPy0q7f6hd6ldy3t6++WZ2kc9MsxJY4HAySeBxVKgAooooAKKKKACiiigApR1pKUdaAP3c/wCCIH/I1/EX/r10z/0ZcV/Q3X88n/BED/ka/iL/ANeumf8Aoy4r+hugAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/9T9/KKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAr8if+CxXxQbwj+z1p/w8tNwn8V6iiORkKLayHnSZIPJMhiG0ggjJ4Kiv12r+Zj/gtPrmpy/tH+HPDskmbO18OR3EceBxJcXdwshz1+YQp+VAH43UUUUAFFFFABRRRQAUUUUAFKOtJSjrQB+7n/BED/ka/iL/ANeumf8Aoy4r+huv55P+CIH/ACNfxF/69dM/9GXFf0N0AFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQB/9X9/KKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAr+YL/gtH/wAnU6J/2Ktr/wClt7X9PtfzBf8ABaP/AJOp0T/sVbX/ANLb2gD8hKKKKACiiigAooooAKKKKAClHWkpR1oA/dz/AIIgf8jX8Rf+vXTP/RlxX9Ddfzyf8EQP+Rr+Iv8A166Z/wCjLiv6G6ACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooA//1v38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACv5gv+C0f/ACdTon/Yq2v/AKW3tf0+1/MF/wAFo/8Ak6nRP+xVtf8A0tvaAPyEooooAKKKKACiiigAooooAKUdaSlHWgD93P8AgiB/yNfxF/69dM/9GXFf0N1/PJ/wRA/5Gv4i/wDXrpn/AKMuK/oboAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigD//X/fyiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAK/mC/4LR/8AJ1Oif9ira/8Apbe1/T7X8wX/AAWj/wCTqdE/7FW1/wDS29oA/ISiiigAooooAKKKKACiiigApR1pKUdaAP3c/wCCIH/I1/EX/r10z/0ZcV/Q3X88n/BED/ka/iL/ANeumf8Aoy4r+hugAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/9D9/KKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAr+YL/gtH/wAnU6J/2Ktr/wClt7X9PtfzBf8ABaP/AJOp0T/sVbX/ANLb2gD8hKKKKACiiigAooooAKKKKAClHWkpR1oA/dz/AIIgf8jX8Rf+vXTP/RlxX9Ddfzyf8EQP+Rr+Iv8A166Z/wCjLiv6G6ACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooA//0f38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACv5gv+C0f/ACdTon/Yq2v/AKW3tf0+1/MF/wAFo/8Ak6nRP+xVtf8A0tvaAPyEooooAKKKKACiiigAooooAKUdaSlHWgD93P8AgiB/yNfxF/69dM/9GXFf0N1/PJ/wRA/5Gv4i/wDXrpn/AKMuK/oboAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigD//S/fyiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAK/mC/4LR/8AJ1Oif9ira/8Apbe1/T7X8wX/AAWj/wCTqdE/7FW1/wDS29oA/ISiiigAooooAKKKKACiiigApR1pKUdaAP3c/wCCIH/I1/EX/r10z/0ZcV/Q3X88n/BED/ka/iL/ANeumf8Aoy4r+hugAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/9P9/KKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAr+YL/gtH/wAnU6J/2Ktr/wClt7X9PtfzBf8ABaP/AJOp0T/sVbX/ANLb2gD8hKKKKACiiigAooooAKKKKAClHWkpR1oA/dz/AIIgf8jX8Rf+vXTP/RlxX9Ddfzyf8EQP+Rr+Iv8A166Z/wCjLiv6G6ACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooA//1P38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiivLfij8Z/hh8GNGPiH4na9Z6LajoblwGc+iIMu59lU0AeokgDJqMzICAe/8An61+Fvxt/wCC0OgaZeyaR8BvDZ1VBkC/1MtDGT6pAnzkf7zL9K/N/wCIn/BTj9sD4g272P8Awka6LbuxJTSoVtmx6eZ80mP+BZoA/rwmure2iM1w4jReSzHaB+J4ry/WPjt8FfD8rQa34t0e1deqy3sKkfXL1/E54g+KvxN8WO0nijxFqeol+W+03c0mfwZyK4Qvu5IBoA/uDb9pv9nVOW8d6AP+4jb/APxdN/4ae/Zy/wCh88P/APgxt/8A4uv4fM+woz9PyoA/uD/4ae/Zy/6Hzw//AODG3/8Ai6P+Gnv2cv8AofPD/wD4Mbf/AOLr+HzP0/KjP0/KgD+4P/hp79nL/ofPD/8A4Mbf/wCLo/4ae/Zy/wCh88P/APgxt/8A4uv4fM/T8qM/T8qAP7g/+Gnv2cv+h88P/wDgxt//AIuj/hp79nL/AKHzw/8A+DG3/wDi6/h8z9Pyoz9PyoA/uD/4ae/Zy/6Hzw//AODG3/8Ai6af2oP2cR/zPnh//wAGNv8A/F1/D9n6flRn6flQB/cEP2n/ANnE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igAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAK/mC/wCC0f8AydTon/Yq2v8A6W3tf0+1/MF/wWj/AOTqdE/7FW1/9Lb2gD8hKKKKACiigdeaACur8FeB/FvxE8SWnhDwNYTapql64SC2t13SOfp0AHcnAHc163+zn+zT8Sf2nPiDF4C+HluMLh7y8lyILOEnBklI/JUHzMeB6j+r/wDZU/Y++Fn7Kng5dG8Iwi81a4X/AE7VZ0UXFw3cA8mOMfwxg47nJyaAPza/ZX/4JC6Jpa23jL9pyVdRuSA6aJauVhjPBxczKQ0hHQohC+rHpX7a+GvC3h/wdolv4c8K2MGmWFsoWO3tkWONAOyqoA+p710KqFp1ABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQBHJggAjvX8T37YviVfF/7U3j7xBHIZEl1q6RGPXbE5jUcegUCv7Yn5wPev4VvjSAvxj8Wgf9Bq/wD/AEokoA8zooooAKKKKACiiigAooooAK/oi/4Ih/8AIl+P/wDr9sf/AEXJX87tf0Qf8EQz/wAUb8QB/wBPlj/6LkoA/diiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/0P38ooooAKKKKACiiigAooooAKKKKAGsQBk1/NR/wWM+Pcviv4r6b8C9LkIs/DEYurvb0e8uUBUf9s4sfixr+kDxDrFp4d0K81/UDtt7GGS4lI/uRKXb9BX8Pfx5+J938aPjH4j+Kd4hjOt3slyiNyViJ2xqf91AB+FAHklFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRS4NGDQAlFLg0mDQAUUUUAFFFFABRRRg0AFFFH1oAUDJxX72f8Ej/wBkMXDN+1B4/tt0aFodAicdWUkS3WD6EbIzjrk+lfld+y9+y38RP2ofiDD4S8H2zLYROh1DUG4htYSRuLMeC5XIRByTX9l3gjwfongTwfpngnw5CLew0m2jtYEXjCRKFGcd+596AOuooooAKKKKACiiigAooooAKKKKACiis+/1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jAVEUBVUDoAo4AHtQA63gjtolghUIkYCqqjAAAwAB2wOKnoooAKKKKACiiigAooooAKKKKACiiigD//Q/fyiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAOO134f+CfE0hl8Q6NYagzcE3VtFLn8XUmvCtf/AGKP2UvE7tJrPgDRmZupitxD/wCiitfU1FAHwxff8E2v2Lb6Mx/8IPbQ57xTXCn8/NNefXv/AASd/YxvJzMuh3sOf4Y7+cKPwJNfpRRQB+Zn/DpL9jP/AKBOon/uITUo/wCCSf7GY/5hGo/+DCf/ABr9MqKAPzVi/wCCTX7GMbbjol8/HQ6hPj9DWVrX/BI39j/UrN7fTrDUdOlb7s0N9IzL9BIGU/iK/T+igD+Zr9o3/gkD8T/h7YXHiX4KaiPFWnwqXaylUQ3yqASdgGY5cY7FWPYV+O1xYXdncyWV3G0U0LFXjcFWVl+8CDyCO4Nf32OgcYPbmvyE/wCCm/7Fng/4h/DPVfjl4HsFtfFWhRfarkwIF+226f6zzAMAyIuWDdTgg5oA/mEooooAKKKKACiiigAooooAKKKKAPoL9lH/AJOW8Cf9huz/APRq1/bqOlfxFfso/wDJy3gT/sN2f/o1a/t1HSgBaKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooA/9H9/KKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACszVdLtdYsLjTL5d8F1E8Mi+qSAqw/EGtOg0Afwk/FnwlH4A+J3iLwPE29NI1K6tEPqkMrIp/ECvPa99/aq4/aV8eAf9B6/wD/AEe1eBUAFFFFABRRRQAUUUUAFFFFAH0D+yiVX9pbwIW6f25Zf+jVr+3Ye1fxNfse6bLq/wC1J4B0+H7z63aH8FcMf0Ff2ygYoAWiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/0v38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKDRQaAP4iP2r0Mf7TPj1Tx/xPr/AP8ARzV8/V9HftfTQT/tQePng+6ddvP0kIP61840AFFFFABRRRQAUUUUAFFFKAScDmgD9M/+CTnw/Txf+13p+tXKb4fDtjdagSD0faIUP/fUn6V/WCmcHPqa/Lz/AIJgfsl6l+z78Lbnxv45i8nxJ4sWOWSAj5rW1QZiiY/3mzvcduB1FfqKq7RigBaKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooA//0/38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKDRQelAH8af7f8A8O9U+HH7WXjHT9RiMUWoXh1G1J6SQXXzhh+OR9RXxnX9c37en7EWlftaeEoNW8PSpYeLNGjf7FO4xHOh5MEx6hcjKt/CfYmv5b/if8Efir8HNcm0H4k6FeaRLC5TfPEwiYjukoGx1PUEE0AeU0UUUAFFFFABRV7TtN1DVroWemQSXMp5EcSs7H6BQTX0z8L/ANiz9pv4uapHp3hXwdqMUchGbm9ha0t0B/iaWUAY+mTQB8thGJIHbmv2r/4Jj/sF3XjzV7b9oH4wWBTQrBxJpVnOmPtsw5E7BusMfVezt7CvtD9lP/glF8M/hVJF4q+OLweLdbADpbFCLG3YEEEK3MrD1YBf9mv1ygtILaFLe2URxxgKqqAFCgYAAHAA7CgCcDHSloooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooA//U/fyiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKydW0XS9dtmsdZtYbyBusc6LIh/4CwIrWooA8f/AOGf/geCWHg/Rcnr/oMH/wARS/8ACgfgh38H6L/4Awf/ABFev0UAeQRfAD4HQtvi8HaKp9rGD/4irEnwN+DMq+XJ4R0Yr6fYYP8A4ivV6KAON0T4feCfDBVvDej2OnlehtreKIj8VUGuwRSB8xzTqKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooA//1f38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/1v38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/1/38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/0P38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/0f38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/0v38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/0/38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/1P38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/1f38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/1v38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/1/38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/0P38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/0f38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/0v38ooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/2Q=="/>
  </svg></div>`;
}

function onboarding() {
  const isNcu = state.profile.school === "ncu";
  const grades = ["大一", "大二", "大三", "大四", "碩士班", "博士班"];
  return shell(`<section class="content profile-page stack-lg">
    ${setupProgress(1)}
    <div class="import-hero">
      <div class="eyebrow">第 1／4 步</div>
      <h1 class="page-title">先認識你一點</h1>

    </div>
    <form id="profile-form" class="stack-lg">
      <div class="field"><label for="nickname">怎麼稱呼你</label><input id="nickname" name="nickname" type="text" inputmode="text" autocomplete="off" spellcheck="false" placeholder="例如：小宇" value="${escapeHtml(state.profile.nickname)}" /></div>
      ${profileDropdown("school", "就讀學校", "請選擇學校", [["ncu", "國立中央大學"], ["other", "其他學校"]])}
      <div id="school-support" class="school-support ${isNcu ? "supported" : ""}" aria-live="polite">${schoolSupportText(isNcu)}</div>
      ${profileDropdown("grade", "年級", "請選擇年級", grades.map(grade => [grade, grade]))}
      ${Syllabus.local ? semesterFields() : ""}
      <div class="privacy-note">課表與學習偏好會儲存到目前帳號。</div>
      <p class="profile-error" role="alert" hidden></p>
      <button class="btn primary block" type="submit" data-action="profile-next" disabled>下一步，填寫課表</button>
    </form>
  </section>`, fullDateLabel());
}

function scheduleGrid(rows, label, gridClass = "") {
  const header = `<div class="schedule-row schedule-head"><div class="schedule-corner">時間</div>${DAYS.map(([, label]) => `<div>${label}</div>`).join("")}</div>`;
  return `<div class="schedule-wrap ${gridClass}" style="--timetable-days:${DAYS.length}" aria-label="${label}" role="group">${header}${rows}</div>`;
}

function timetablePage() {
  const count = Object.keys(state.timetable).length;
  const rows = PERIODS.map(([period, time]) => `<div class="schedule-row"><div class="period-label"><strong>${period}</strong><span>${time.replace("–", "–\n")}</span></div>${DAYS.map(([day, dayLabel]) => {
    const key = `${day}-${period}`;
    const item = scheduleItem(state.timetable[key]);
    return `<button type="button" class="schedule-cell ${item ? "filled" : ""} ${item?.custom ? "custom" : ""}" data-action="open-cell" data-cell="${key}" aria-label="星期${dayLabel} ${item?.time || time}${item ? ` ${escapeHtml(item.name)}` : " 空堂"}">${item ? `<strong>${escapeHtml(item.name)}</strong><span>${item.custom ? item.time || "自訂行程" : escapeHtml(item.teacher)}</span>` : `<span class="cell-add">＋</span>`}</button>`;
  }).join("")}</div>`).join("");
  return shell(`<section class="content timetable-page stack-lg">
    ${setupProgress(2)}
    <div class="row-between timetable-heading"><div><div class="eyebrow">第 2／4 步</div><h1 class="page-title">建立你的課表</h1></div><span class="status ${count ? "confirmed" : ""}">${count} 格</span></div>
    ${semesterOptions()}
    <p class="muted schedule-help">08:00–24:00 都能安排。點選課表的「＋」加入課程，也可以直接新增其他行程。</p>
    <button type="button" class="btn secondary mobile-activity-button" data-action="open-custom-activity" aria-haspopup="dialog">＋ 加入其他行程</button>
    <dialog id="mobile-activity-dialog" class="mobile-activity-dialog" aria-labelledby="mobile-activity-heading">
      <div class="row-between"><h2 id="mobile-activity-heading" class="section-title">加入其他行程</h2><button type="button" class="btn ghost" data-action="close-custom-activity" autofocus>關閉</button></div>
      <div class="mobile-activity-body"></div>
    </dialog>
    <div class="timetable-workspace">${scheduleGrid(rows, "每週課表")}
    <aside class="timetable-actions"><div class="desktop-activity-panel"><section id="timetable-activities" aria-label="其他行程">${customActivityForm()}</section></div><div class="desktop-action-summary"><strong>課表設定</strong><span>確認課程與固定行程後，再設定各科讀書條件。</span></div><button class="btn primary block" data-action="timetable-next">確認課表，繼續</button><button class="btn secondary block" data-action="back-profile">返回基本資料</button></aside></div>
  </section>`, fullDateLabel());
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

function customActivityRange(cell) {
  const existing = state.timetable[cell];
  const startCell = existing?.type === "custom" && existing.startCell ? existing.startCell : cell;
  const [day, period] = startCell.split("-");
  const startIndex = PERIODS.findIndex(([id]) => id === period);
  if (startIndex < 0) return null;
  const cells = PERIODS.slice(startIndex).map(([id]) => `${day}-${id}`);
  const firstConflict = cells.findIndex(key => {
    const item = state.timetable[key];
    return item && !(item.type === "custom" && (item.startCell || key) === startCell);
  });
  const start = (startIndex + 8) * 60;
  const limit = start + (firstConflict === -1 ? cells.length : firstConflict) * 60;
  const end = Math.min(limit, existing?.type === "custom" ? existing.endMinutes || start + 50 : start + 60);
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
    return `<button class="course-option ${selected ? "selected" : ""}" data-course-id="${escapeHtml(course.id)}">
      <div class="course-option-main">
        <div class="row course-option-title"><span class="course-category ${course.category}">${courseCategoryLabel(course)}</span><strong>${escapeHtml(course.name)}</strong>${selected ? '<span class="status confirmed">已加入</span>' : ""}</div>
        ${course.nameEn && course.nameEn !== course.name ? `<span class="course-name-en" lang="en">${escapeHtml(course.nameEn)}</span>` : ""}
        <span>${escapeHtml(course.code)}・${escapeHtml(course.teacher)}</span>
        <span class="course-times">${escapeHtml(formatSectionTimes(course))}</span>
        ${course.note ? `<span class="course-note">備註：${escapeHtml(course.note)}</span>` : ""}
      </div>
    </button>`;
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

function customActivityForm({ editCell = "", day, startCell, title } = {}) {
  const emptyStarts = DAYS.map(([key, label]) => ({
    key, label,
    slots: PERIODS.filter(([period]) => !state.timetable[`${key}-${period}`]),
  })).filter(({ slots }) => slots.length);
  const editing = state.timetable[editCell]?.type === "custom";
  const selectedDay = emptyStarts.find(({ key }) => key === day) || emptyStarts[0];
  if (!editing && !selectedDay) {
    return `<div class="custom-activity"><strong>其他行程</strong><p>課表已排滿。移除現有項目後即可加入行程。</p></div>`;
  }
  const starts = selectedDay?.slots.map(([period, time]) => [`${selectedDay.key}-${period}`, time.split("–")[0]]) || [];
  const cell = editing ? (state.timetable[editCell].startCell || editCell) : starts.find(([key]) => key === startCell)?.[0] || starts[0][0];
  const range = customActivityRange(cell);
  const endOptions = Array.from({ length: (range.limit - range.start) / 5 }, (_, index) => {
    const end = range.start + (index + 1) * 5;
    return [end, clockFromMinutes(end)];
  });
  const existing = state.timetable[cell];
  return `<form id="custom-activity-form" class="custom-activity" data-edit-cell="${editing ? cell : ""}">
    <div><strong>${editing ? "編輯其他行程" : "其他行程"}</strong><span>行程會占用這段時間，讀書排程會自動避開。</span></div>
    <label class="visually-hidden" for="custom-activity">其他行程名稱</label>
    <input id="custom-activity" data-custom-activity-input type="text" inputmode="text" enterkeyhint="done" name="title" autocomplete="off" autocapitalize="sentences" placeholder="例如：彈鋼琴" value="${escapeHtml(title ?? (editing ? existing.title : ""))}" />
    ${editing
      ? `<span>星期${DAY_LABELS[range.startCell.split("-")[0]]}・開始時間 ${clockFromMinutes(range.start)}</span>`
      : activitySelect("day", "星期", emptyStarts.map(({ key, label }) => [key, `星期${label}`]), selectedDay.key)}
    <div class="custom-activity-times">
      ${editing ? "" : activitySelect("startCell", "開始時間", starts, cell)}
      ${activitySelect("endMinutes", "結束時間", endOptions, range.end)}
    </div>
    ${range.limit < 24 * 60 ? `<span>下一個已占用時段從 ${clockFromMinutes(range.limit)} 開始。</span>` : ""}
    <span class="custom-activity-error" role="alert" data-activity-error hidden></span>
    <button class="btn secondary block" type="submit">${editing ? "儲存行程" : "加入行程"}</button>
    ${editing ? `<div class="activity-edit-actions"><button class="btn danger" type="button" data-action="remove-custom-activity">移除行程</button><button class="btn ghost" type="button" data-action="cancel-custom-activity">取消</button></div>` : ""}
  </form>`;
}

function showActivityForm(options, focusId) {
  const panel = document.querySelector("#timetable-activities");
  panel.innerHTML = customActivityForm(options);
  bindInteractiveControls(panel);
  document.getElementById(focusId)?.focus({ preventScroll: true });
}

function openActivityDialog(options = {}) {
  const dialog = document.querySelector("#mobile-activity-dialog");
  const panel = document.querySelector("#timetable-activities");
  dialog.querySelector("#mobile-activity-heading").textContent = options.editCell ? "編輯其他行程" : "加入其他行程";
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
  const current = state.timetable[cell];
  const currentSection = current?.type === "course" ? sectionById(current.sectionId) : null;
  const removeLabel = currentSection ? `${currentSection.course_key ? "退選" : "移除"}「${currentSection.name}」` : "";
  const keyword = syllabusSearch?.cell === cell ? syllabusSearch.keyword : "";
  const remove = removeLabel ? `<button class="btn ghost block" data-action="remove-course">${escapeHtml(removeLabel)}</button>` : "";
  return `<dialog class="modal-backdrop course-picker-backdrop" role="dialog" aria-modal="true" aria-labelledby="course-slot-title">
    <section class="modal course-picker slot-picker" data-slot-picker>
      <div class="picker-handle"></div>
      <div class="row-between"><div><div class="eyebrow">星期${dayLabel}・第 ${period} 節</div><h2 id="course-slot-title" class="section-title">${time}</h2></div><button class="btn ghost small-btn" data-action="close-modal">關閉</button></div>
      <section class="slot-course-panel" aria-label="該時段的課程">
        <div class="search-field"><input id="course-search" type="search" autocomplete="off" value="${escapeHtml(keyword)}" placeholder="搜尋課名、課號、序號或老師" aria-label="搜尋這個時段的課程" /></div>
        <p class="small muted slot-courses-status" role="status" data-slot-courses-status hidden></p>
        <button class="btn secondary small-btn" type="button" data-action="retry-slot-courses" hidden>重新載入課程</button>
        <div id="course-results" class="course-results"></div>
      </section>
      ${remove}
    </section></dialog>`;
}

function conflictModal(section, conflictCells) {
  const items = conflictCells.map(cell => {
    const [day, period] = cell.split("-");
    const dayLabel = DAYS.find(([value]) => value === day)?.[1];
    const time = PERIODS.find(([value]) => value === period)?.[1];
    const conflict = state.timetable[cell];
    const existingSection = conflict?.type === "course" ? sectionById(conflict.sectionId) : null;
    const name = existingSection ? `${existingSection.name}・${existingSection.teacher}` : conflict?.title || "既有行程";
    return `<li><strong>週${dayLabel} ${time}</strong><span>${escapeHtml(name)}</span></li>`;
  }).join("");
  return `<dialog class="modal-backdrop" data-syllabus-conflict role="dialog" aria-modal="true"><section class="modal stack-lg"><div><div class="eyebrow">時段衝突</div><h2 class="page-title">要取代原有行程嗎？</h2><p class="muted">加入「${escapeHtml(section.name)}・${escapeHtml(section.teacher)}」會與以下內容重疊。</p></div><ul class="conflict-list">${items}</ul><div class="conflict-rule">確認取代後，會移除衝突的整門課程或整段自訂行程。</div><div class="button-grid"><button class="btn secondary" data-action="cancel-syllabus-conflict">取消</button><button class="btn primary" data-action="save-conflicting-syllabus">取代並加入</button></div></section></dialog>`;
}

function coursePreferenceCard(section) {
  const preference = coursePreference(section.id);
  return `<article class="preference-card">
    <div class="preference-card-head"><div><div class="row preference-title"><span class="course-category ${section.category}">${courseCategoryLabel(section)}</span><h2>${escapeHtml(section.name)}</h2></div><p>${escapeHtml([section.code, section.teacher].filter(Boolean).join("・"))}</p></div><span class="status confirmed">已排入課表</span></div>
    <div class="preference-grid">
      <div class="field"><label for="${escapeHtml(section.id)}-familiarity">熟悉度</label>${preferenceDropdown(section.id, "familiarity", `${section.id}-familiarity`, [[1,"1 完全不熟悉"],[2,"2 不熟悉"],[3,"3 普通"],[4,"4 熟悉"],[5,"5 非常熟悉"]], preference.familiarity)}</div>
      <div class="field"><label for="${escapeHtml(section.id)}-difficulty">課程難度</label>${preferenceDropdown(section.id, "difficulty", `${section.id}-difficulty`, [[1,"1 非常簡單"],[2,"2 簡單"],[3,"3 普通"],[4,"4 困難"],[5,"5 非常困難"]], preference.difficulty)}</div>
      <div class="field"><label for="${escapeHtml(section.id)}-target-score">目標成績</label><div class="input-unit"><input id="${escapeHtml(section.id)}-target-score" data-preference="target_grade" data-section-id="${escapeHtml(section.id)}" type="number" inputmode="numeric" required step="1" min="0" max="100" value="${escapeHtml(preference.target_grade)}" /><span>分</span></div></div>
    </div>
  </article>`;
}

function sharedStudySettingsCard() {
  const settings = globalStudySettings();
  return `<section class="shared-study-settings" aria-labelledby="shared-study-settings-title">
    <div class="shared-study-settings-head"><div><span class="shared-badge">套用全部科目</span><h2 id="shared-study-settings-title">共用讀書設定</h2><p>在這裡調整一次，所有課程與之後新增的課程都會使用相同設定。</p></div></div>
    <div class="shared-study-settings-grid">
      <label class="field">單次讀書長度（分鐘）<input required type="number" min="1" max="1440" data-global-preference="sessionMinutes" value="${escapeHtml(settings.sessionMinutes)}"></label>
      <label class="field">單日安排上限（分鐘）<input required type="number" min="1" max="1440" data-global-preference="dailyLimitMinutes" value="${escapeHtml(settings.dailyLimitMinutes)}"></label>
      <label class="field">休息長度（分鐘）<input required type="number" min="0" max="1440" data-global-preference="breakMinutes" value="${escapeHtml(settings.breakMinutes)}"></label>
      <label class="field">考前預留天數<input required type="number" min="0" max="365" data-global-preference="bufferDays" value="${escapeHtml(settings.bufferDays)}"></label>
    </div>
  </section>`;
}

function courseStudySettings() {
  const sections = selectedSections();
  return `<div class="settings-summary"><h2 class="section-title">各科學習狀況</h2><span>${sections.length ? "調整每門課的熟悉度、難度與目標成績。" : "課表裡還沒有課程，可以先繼續。"}</span></div>
    <div class="preference-cards">${sections.map(coursePreferenceCard).join("")}</div>${courseSupplementSection(sections)}`;
}

function availabilitySetup() {
  const page = state.studyPage;
  const content = [sharedStudySettingsCard, availabilityFields, courseStudySettings][page - 1]();
  const next = ["下一步，選可讀書時段", "下一步，設定各科狀況", "儲存設定，繼續"][page - 1];
  const back = ["返回課表", "返回共用讀書設定", "返回可讀書時段"][page - 1];
  return shell(`<section class="content stack-lg study-settings-page">${setupProgress(3)}
    <div><div class="eyebrow"><span>第 3／4 步</span><span class="study-substep">${["3-1", "3-2", "3-3"].map((label, i) => i + 1 === page ? `<strong aria-current="step">${label}</strong>` : label).join("／")}</span></div>
    <h1 class="page-title" tabindex="-1">調整讀書條件</h1></div>
    <form id="study-settings-form" class="stack-lg">${content}<div class="settings-form-actions">
    <button class="btn primary" type="submit" data-action="save-study-settings">${next}</button>
    <button class="btn secondary" type="button" data-action="study-back">${back}</button></div></form></section>`, "學習狀況設定");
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
  summary.className = "plan-range-summary " + (scope.count ? "valid" : "invalid");
  if (updateOptions) form.querySelector("#scope-options").innerHTML = scopeOptions(scope);
  form.querySelector("[data-scope-skipped]").innerHTML = skippedList(scope);
  form.querySelector("[data-scope-hint]").textContent = scope.hint;
  form.querySelector("[data-action=finish-setup]").disabled = !scope.count;
}

function planningLoader() {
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
    <p role="status" data-planning-progress>分析每週需求</p>
  </dialog>`;
}

async function finishSetup() {
  const scope = planningScope();
  if (!scope.count) throw new Error(scope.hint);
  const course_keys = scope.keys;
  const loader = document.querySelector(".planning-loader");
  const progress = loader.querySelector("[data-planning-progress]");
  loader.oncancel = event => event.preventDefault();
  loader.showModal();
  try {
    state.draftBase = state.plan?.schedule.plan_id;
    const result = await PlannerAPI.analyzePlan({ user_id: Syllabus.userId(), scope: {
      from: state.planRange.startDate, to: state.planRange.endDate, course_keys,
    } }, message => {
      if (message.startsWith("產生任務") && progress.textContent !== "產生計劃中") {
        progress.textContent = "產生計劃中";
      }
    });
    planningResult(result);
  } finally {
    loader.close();
    progress.textContent = "分析每週需求";
  }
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
  const scope = planningScope();
  return shell(`<section class="content stack-lg plan-preview-page">${setupProgress(4)}
    <div><div class="eyebrow">第 4／4 步</div><h1 class="page-title">確認規劃範圍</h1></div>
    ${state.draft ? draftPanel() : `<form id="plan-scope-form" class="stack-lg"><section class="plan-range-card stack">
    <div class="plan-range-heading"><h2 class="section-title">計畫日期</h2><span data-plan-range-summary role="status" class="plan-range-summary ${scope.count ? "valid" : "invalid"}">${escapeHtml(scope.summary)}</span></div>
    <div class="plan-range-fields">
      <label class="field">開始日期<input id="plan-start-date" type="date" data-plan-range="startDate" value="${escapeHtml(state.planRange.startDate)}"></label>
      <label class="field">結束日期<input id="plan-end-date" type="date" data-plan-range="endDate" value="${escapeHtml(state.planRange.endDate)}"></label></div></section>
    <section class="card stack" id="scope-courses"><h2 class="section-title">這次要安排的課程</h2>
    <div id="scope-options" class="stack">${scopeOptions(scope)}</div>
    <div class="small muted" data-scope-skipped>${skippedList(scope)}</div></section>
    <div class="stack"><p class="small" data-scope-hint>${escapeHtml(scope.hint)}</p>
    <div class="completion-actions"><button type="submit" class="btn primary" data-action="finish-setup" ${scope.count ? "" : "disabled"}>產生計畫</button>
    ${state.plan ? '<button class="btn secondary" type="button" data-action="api-latest">返回目前計畫</button>' : ""}
    <button class="btn secondary" type="button" data-action="back-availability">返回修改條件</button></div></div></form>${planningLoader()}`}</section>`, "確認規劃範圍");
}

function freeTimeSuggestion(period) {
  if (period === "Z") return { type: "rest", title: "午餐與休息", detail: "暫停讀書，讓下午保持專注" };
  if (period === "A") return { type: "rest", title: "晚餐與休息", detail: "保留用餐和移動時間" };
  if (["E", "F"].includes(period)) return { type: "rest", title: "放鬆與準備休息", detail: "不安排高負荷任務" };
  if (["1", "2"].includes(period)) return { type: "flex", title: "彈性時間", detail: "早餐、通勤或整理今日目標" };
  return { type: "flex", title: "彈性時間", detail: "休息、處理臨時事項或自由運用" };
}

function dailyAgenda(day) {
  return PERIODS.flatMap(([period, time]) => {
    const fixed = state.timetable[`${day}-${period}`];
    if (fixed?.type === "course") {
      const section = sectionById(fixed.sectionId);
      return { period, time, type: "course", title: section?.name || "學校課程", detail: section?.teacher || "固定課程" };
    }
    if (fixed?.type === "custom") {
      if (fixed.startCell && fixed.startCell !== `${day}-${period}`) return [];
      return { period, time: customActivityTime(fixed) || time, type: "custom", title: fixed.title, detail: "自訂生活行程" };
    }
    return { period, time, ...freeTimeSuggestion(period) };
  });
}

function agendaRow(item) {
  const labels = { course: "課程", custom: "行程", study: "讀書", rest: "休息（非任務）", flex: "彈性（非任務）" };
  return `<div class="agenda-row ${item.type}"><span class="agenda-time">${escapeHtml(item.time)}</span><span class="agenda-kind">${labels[item.type]}</span><span class="agenda-copy"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.detail)}</small></span></div>`;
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

function weekBlocksByHour(day, date) {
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
  const tasks = state.plan.schedule_blocks.filter(b => b.date === date && b.status !== "cancelled").map(block => {
    const task = state.plan.tasks.find(t => t.task_id === block.task_id);
    return { type: "study", time: block.start_time + "–" + block.end_time, title: studentPlanText(task?.title || "讀書時段"), task, block };
  });
  const hours = new Map();
  for (const item of [...fixed, ...tasks]) {
    const [startClock, endClock] = String(item.time || "").split(/[–—-]/);
    const start = minutesFromClock(startClock);
    const end = endClock ? minutesFromClock(endClock) : start + Number(item.task?.duration);
    const visibleStart = Math.max(0, start);
    const visibleEnd = Math.min(24 * 60, end);
    if (!(visibleEnd > visibleStart)) continue;
    const hour = Math.floor(visibleStart / 60);
    if (!hours.has(hour)) hours.set(hour, []);
    hours.get(hour).push({ ...item, start, end, offset: (visibleStart % 60) / 60, length: (visibleEnd - visibleStart) / 60 });
  }
  return hours;
}

function weekBlock(item) {
  const time = `${clockFromMinutes(item.start)}–${clockFromMinutes(item.end)}`;
  const name = item.block ? courseName(item.task?.course_key) : item.task?.course || item.title;
  const done = item.block?.status === "done";
  const label = escapeHtml([time, name, item.task && item.title, done && "已完成"].filter(Boolean).join("・"));
  const style = `class="week-block ${item.type}" style="--block-offset:${item.offset};--block-length:${item.length}" title="${label}"`;
  if (item.block) {
    return `<button type="button" ${style} data-action="api-detail" data-id="${escapeHtml(item.block.task_id)}" data-block="${escapeHtml(item.block.block_id)}" aria-label="${label}"><strong>${escapeHtml(name)}</strong><span>${escapeHtml(item.title)}</span>${done ? '<span class="status confirmed" role="status">這段已回報</span>' : ""}</button>`;
  }
  return `<div ${style}><strong>${escapeHtml(name)}</strong><span class="visually-hidden">${time}</span></div>`;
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
  const columns = days.map(day => ({ ...day, hours: weekBlocksByHour(day.day, dateInputValue(day.date)) }));
  const header = columns.map(({ date, label, short }) => {
    const isToday = dateInputValue(date) === today;
    return `<th scope="col" ${isToday ? 'aria-current="date" class="current-day"' : ""}>週${label}<span>${short}${isToday ? "・今日" : ""}</span></th>`;
  }).join("");
  const firstHour = Math.min(8, ...columns.flatMap(c => [...c.hours.keys()]));
  const rows = Array.from({ length: 24 - firstHour }, (_, index) => {
    const hour = index + firstHour;
    const cells = columns.map(({ hours }) => `<td><div class="week-hour">${(hours.get(hour) || []).map(weekBlock).join("")}</div></td>`).join("");
    const start = clockFromMinutes(hour * 60);
    const end = clockFromMinutes((hour + 1) * 60);
    return `<tr><th scope="row"><span>${start}–</span><span>${end}</span></th>${cells}</tr>`;
  }).join("");
  const timetable = `<div class="week-table-scroll" role="region" aria-label="週課表，可橫向捲動" tabindex="0"><table class="week-table" aria-label="第 ${activeWeek + 1} 週課表" style="--day-columns:${days.length}"><thead><tr><th scope="col">時間</th>${header}</tr></thead><tbody>${rows}</tbody></table></div>`;
  const pageButtons = Array.from({ length: totalWeeks }, (_, index) => `<button type="button" class="week-page-number ${index === activeWeek ? "active" : ""}" data-action="go-plan-week" data-week-page="${index}" aria-label="前往第 ${index + 1} 週" aria-current="${index === activeWeek ? "page" : "false"}">${index + 1}</button>`).join("");
  const pagination = `<section class="week-pagination"><div class="week-pagination-copy"><span>週計畫</span><strong>第 ${activeWeek + 1} 週／共 ${totalWeeks} 週</strong><small>${weekRangeLabel}</small></div><div class="week-pagination-actions"><button type="button" class="btn secondary small-btn" data-action="previous-plan-week" ${activeWeek === 0 ? "disabled" : ""}>上一週</button><div class="week-page-numbers" aria-label="週計畫頁數">${pageButtons}</div><button type="button" class="btn secondary small-btn" data-action="next-plan-week" ${activeWeek === totalWeeks - 1 ? "disabled" : ""}>下一週</button></div></section>`;
  return shell(`<section class="content stack-lg plan-page"><div class="row-between plan-heading"><div><div class="eyebrow">${range.valid ? range.label : "目前規劃期間"}</div><h1 class="page-title">每週計畫</h1></div>${state.historical || state.needsRefresh ? "" : '<button class="btn primary" data-action="plan-scope">調整規劃範圍</button>'}</div>${state.plan ? planToolbar() : ""}${pagination}<div class="week-table-tools"><div class="week-table-legend" aria-label="課表圖例"><span class="course">課程</span><span class="study">讀書</span><span class="custom">行程</span><small class="week-swipe-hint muted">左右滑動看全週</small></div><button class="btn secondary small-btn" data-action="show-analysis-reasons">查看排程依據</button></div>${timetable}</section>`, "計畫");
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
  return { title: "查看評量", week: "", weight: "" };
}

function courseDataLabel(section) {
  return state.planningInput?.courses.some(c => c.course_key === section.course_key) ? "已可排程" : "待補資料";
}

function savedAssessmentDetails(section) {
  if (!section.syllabus) {
    return "";
  }
  const rows = section.syllabus.assessments.map(item => {
    const timing = item.date.value || (item.date.week ? `第 ${item.date.week} 週` : "日期未確認");
    const weight = item.weight.value == null ? "" : `・占比 ${item.weight.value}%`;
    const scope = section.syllabus.course.textbook.chapters.filter(c => item.scope.value.includes(c.id)).map(c => c.title).filter(Boolean).join("、");
    return `<div class="assessment-highlight"><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(timing + weight)}</span>${scope ? `<span>範圍 ${escapeHtml(scope)}</span>` : ""}${item.note ? `<span>${escapeHtml(item.note)}</span>` : ""}</div>`;
  });
  return `${rows.join("") || "<p>課綱未列評量。</p>"}<div class="source-note">來源 ${Syllabus.sourceLinks(section.syllabus.source.sources) || "中央大學課綱"}・已儲存的個人覆核版</div>`;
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
    return shell(`<section class="content stack-lg course-detail-page">
      <button class="back-link" data-action="close-course-detail">返回所有課程</button>
      <div class="course-detail-hero"><div><span class="course-category ${active.category}">${courseCategoryLabel(active)}</span>
        <h1 class="page-title">${escapeHtml(active.name)}</h1><p>${escapeHtml([active.teacher, formatSectionTimes(active)].filter(Boolean).join("・"))}</p></div>
        <span class="status ${status === "已可排程" ? "confirmed" : "warning"}">${status}</span></div>
      <div class="course-detail-grid"><section class="card stack"><h2 class="section-title">${problems.length ? "需要補齊的資料" : "最近評量"}</h2>
        ${problems.length ? problems.map((p, i) => fixButton(key, i, p.label, i ? "secondary" : "primary")).join("") :
          savedAssessmentDetails(active) + fixButton(key, -1, "查看與修改課綱", "secondary")}</section>
      <section class="card stack"><h2 class="section-title">個人學習條件</h2><div class="detail-pairs">
        <span>熟悉度<strong>${escapeHtml(preference.familiarity)}</strong></span><span>難度<strong>${escapeHtml(preference.difficulty)}</strong></span>
        <span>目標<strong>${escapeHtml(preference.target_grade)} 分</strong></span><span>單次長度<strong>${escapeHtml(globalStudySettings().sessionMinutes)} 分鐘（共用）</strong></span></div>
        <button class="btn secondary" data-action="edit-learning-settings">修改條件</button></section>
      <section class="card stack course-task-section"><div class="row-between"><h2 class="section-title">排程任務</h2><span>${tasks.length} 個</span></div>
        ${changed ? `<button class="btn secondary" data-action="regenerate-course" data-id="${escapeHtml(key)}">重新產生這門課的任務</button>` : ""}
        ${tasks.length ? tasks.map(apiTaskCard).join("") : '<div class="empty-results">目前沒有這門課的任務</div>'}</section>
      ${SHOW_SUPPLEMENT ? `<section class="card stack"><h2 class="section-title">補充資料</h2><small>僅供個人參考，不影響排程</small>
        <p class="muted">${escapeHtml(supplement?.note || "尚未提供額外文字或圖片。")}</p>
        <button class="btn secondary" data-action="edit-learning-settings">前往補充資料</button></section>` : ""}</div>
      <button class="btn ghost" data-action="withdraw-section" data-section-id="${escapeHtml(active.id)}">退選這門課</button></section>`, "課程詳情");
  }
  const cards = sections.map(section => {
    const assessment = courseAssessment(section);
    const preference = coursePreference(section.id);
    const tasks = state.plan.tasks.filter(t => t.course_key === section.course_key && t.status !== "done");
    return `<article class="course-overview-card"><div class="row-between"><span class="course-category ${section.category}">${courseCategoryLabel(section)}</span><span class="status ${courseDataLabel(section) === "已可排程" ? "confirmed" : "warning"}">${courseDataLabel(section)}</span></div><div><h2>${escapeHtml(section.name)}</h2><p>${escapeHtml([section.code, section.teacher].filter(Boolean).join("・"))}</p></div><div class="course-overview-meta"><span>最近評量<strong>${escapeHtml([assessment.title, assessment.week].filter(Boolean).join("・"))}</strong></span><span>熟悉度<strong>${escapeHtml(preference.familiarity)}</strong></span><span>待完成<strong>${tasks.length} 個任務</strong></span></div><button class="btn secondary block" data-action="open-course-detail" data-section-id="${escapeHtml(section.id)}">查看課程詳情</button></article>`;
  }).join("") || `<div class="card soft">目前尚未加入課程。</div>`;
  return shell(`<section class="content stack-lg courses-page"><div class="row-between"><div><div class="eyebrow">課程中心</div><h1 class="page-title">本學期課程</h1><p class="muted">集中查看評量、學習條件與任務。</p></div><button class="btn primary" data-action="add-another">調整課表</button></div><div class="course-overview-grid">${cards}</div></section>`, "課程");
}

function accountModal() {
  return `<dialog class="modal-backdrop" aria-modal="true"><section class="modal stack-lg settings-modal">
    <div class="row-between"><h2 class="section-title">帳號管理</h2><button class="btn ghost small-btn" data-action="close-modal">關閉</button></div>
    ${accountFields(true)}
  </section></dialog>`;
}

function settingsModal() {
  return `<dialog class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="settings-title"><section class="modal stack-lg settings-modal"><div class="row-between"><div><div class="eyebrow">設定</div><h2 id="settings-title" class="page-title">調整你的規劃資料</h2></div><button class="btn ghost small-btn" data-action="close-modal">關閉</button></div>
    <div class="settings-links"><button type="button" data-action="settings-profile"><span><strong>基本資料</strong><small>學校、年級與學期日期</small></span><span>修改</span></button>${state.setupComplete || state.highestSetupStage >= 2 ? `<button type="button" data-action="settings-timetable"><span><strong>課表與生活行程</strong><small>課程、打工、運動等固定時間</small></span><span>修改</span></button>` : ""}${state.setupComplete || state.highestSetupStage >= 3 ? `<button type="button" data-action="settings-learning"><span><strong>學習偏好</strong><small>共用讀書設定與各科熟悉度、難度、目標</small></span><span>修改</span></button>` : ""}</div>
    ${accountFields()}
  </section></dialog>`;
}

function settingsEditConfirmation(target) {
  const timetable = target === "timetable";
  const title = timetable ? "即將修改課表與行程" : "即將修改學習偏好";
  const description = timetable
    ? "課程或固定行程改變後，原本可用的讀書時段也會改變。"
    : "熟悉度、難度、目標或共用讀書設定改變後，各科任務分配也會改變。";
  return `<dialog class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="settings-edit-title"><section class="modal stack-lg settings-edit-confirmation"><div><div class="eyebrow">修改前確認</div><h2 id="settings-edit-title" class="page-title">${title}</h2><p class="muted">${description}</p></div><div class="card warning small"><strong>儲存後可選擇重新排程。</strong><br>重排會沿用目前計畫的任務。</div><div class="button-grid"><button type="button" class="btn secondary" data-action="cancel-settings-edit">取消</button><button type="button" class="btn primary" data-action="confirm-settings-edit" data-settings-target="${target}">確定修改</button></div></section></dialog>`;
}

function resetPlannerModal() {
  return `<dialog class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="reset-planner-title"><section class="modal stack-lg reset-planner-modal"><div><div class="eyebrow danger-text">重新開始</div><h2 id="reset-planner-title" class="page-title">確定要從頭設定嗎？</h2><p class="muted">這會清除這台裝置上目前帳號的顯示偏好與私人補充資料，並回到新帳號設定。</p></div><div class="card warning small"><strong>原帳號的計畫與回報仍儲存在伺服器。</strong><br>可先在設定的「帳號」複製代碼，以便切換回來。</div><div class="button-grid"><button type="button" class="btn secondary" data-action="close-modal">保留目前資料</button><button type="button" class="btn danger" data-action="confirm-reset-planner">清除並從頭開始</button></div></section></dialog>`;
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
  const remove = picker.querySelector('[data-action="remove-course"]');
  if (remove) remove.disabled = search.loading;
  const results = picker.querySelector("#course-results");
  results.innerHTML = status.hidden ? courseResults(search.keyword, search.cell) : "";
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
  openDynamicModal(`<dialog class="modal-backdrop"><section class="modal stack-lg"><h2 class="page-title">退選「${escapeHtml(section.name)}」嗎？</h2>
    <div class="conflict-rule">這門課會從課表移除，之後產生計畫時會略過。${state.plan ? "目前計畫的時段會保留到下次重排。" : ""}</div>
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
  const field = document.querySelector(`[data-review-path="${CSS.escape(path)}"]`);
  if (!field) return;
  for (let parent = field.parentElement; parent; parent = parent.parentElement) {
    if (parent.tagName === "DETAILS") parent.open = true;
  }
  field.focus();
  field.scrollIntoView({ block: "center" });
}

function openFixSemester(term) {
  openDynamicModal(`<dialog class="modal-backdrop"><form class="modal course-picker stack" id="fix-semester-form" data-term="${escapeHtml(term)}">
    <h2 class="section-title">${semesterLabel(term)}日期</h2>${semesterDates(term)}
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
    ${review.exists && !review.repair?.preferences ? "" : coursePreferenceCard(section)}` : "";
  openDynamicModal(`<dialog class="modal-backdrop course-picker-backdrop syllabus-dialog" role="dialog" aria-modal="true" aria-labelledby="syllabus-review-title"><form id="syllabus-review-form" class="modal course-picker syllabus-review stack" aria-busy="${Boolean(review.busy)}">
    <h2 id="syllabus-review-title" class="page-title">覆核課綱</h2>
    <div class="syllabus-course-heading">
      <strong>${escapeHtml(name)}</strong>
      ${nameEn && nameEn !== name ? `<span class="course-name-en" lang="en">${escapeHtml(nameEn)}</span>` : ""}
      <span class="small muted">${escapeHtml([section.code, section.teacher].filter(Boolean).join("・"))}</span>
      ${note ? `<span class="small muted course-note">備註：${escapeHtml(note)}</span>` : ""}
    </div>
    ${section.meetings.length ? `<p class="small muted">校方開課時段 ${escapeHtml(formatSectionTimes(section))}</p>` : ""}
    <fieldset class="syllabus-editor">${editor}</fieldset>
    <p class="small" role="status" data-syllabus-review-status>${escapeHtml(message)}</p>
    <div class="button-grid">
      <button class="btn secondary" type="button" data-action="back-syllabus-picker" ${review.busy && !review.loadController ? "disabled" : ""}>取消</button>
      ${draft ? '<button type="submit" class="btn primary" data-action="save-syllabus-review">儲存課程</button>'
        : `<button type="submit" class="btn primary" data-action="retry-syllabus-review" ${review.busy ? "disabled" : ""}>${review.busy ? "正在取得課綱…" : "重試"}</button>`}
    </div>
  </form></dialog>`);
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
  dialog.querySelectorAll(".button-grid button").forEach(button => { button.disabled = busy; });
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
    html = `<div class="app-frame"><div class="shell"><div class="shell-mist" aria-hidden="true"></div>
      <header class="topbar"><div class="brand">NCU AI 智慧讀書規劃器</div></header>
      <section class="content empty"><div class="card stack">
      <h1 class="section-title">暫時無法載入規劃器</h1><p role="alert">${escapeHtml(state.startupError)}</p>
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
  mascotParts.forEach((selector, index) => {
    const animation = app.querySelector(selector)?.getAnimations?.()[0];
    if (animation && mascotTimes[index] != null) animation.currentTime = mascotTimes[index];
  });
  const mascotToggle = app.querySelector(".mascot-toggle");
  mascotToggle?.addEventListener("click", () => {
    mascotPaused = !mascotPaused;
    mascotToggle.closest(".topbar").classList.toggle("is-paused", mascotPaused);
    mascotToggle.setAttribute("aria-pressed", String(mascotPaused));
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
  app.querySelectorAll("[data-view-mode]").forEach(button => {
    button.addEventListener("click", event => {
      event.stopPropagation();
      setViewPreference(button.dataset.viewMode);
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

function setViewPreference(mode) {
  viewPreference = mode;
  localStorage.setItem(VIEW_MODE_KEY, mode);
  applyViewMode();
  app.querySelectorAll("button[data-view-mode]").forEach(button => {
    const selected = button.dataset.viewMode === mode;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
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
    support.classList.toggle("supported", isNcu);
    support.innerHTML = schoolSupportText(isNcu);
  }
  updateProfileNext(form);
  if (persist) save();
  return true;
}

function updateGlobalStudySetting(target) {
  const field = target.dataset.globalPreference;
  if (!field) return false;
  state.globalStudySettings = { ...globalStudySettings(), [field]: target.value === "" ? "" : Number(target.value) };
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
      planningResult(await PlannerAPI.post("plans/latest/regenerate-course", { user_id: Syllabus.userId(), course_key: id }));
    },
    "api-latest": () => loadLatest(true),
    "next-block": () => apiTaskDialog(id, actionButton.dataset.block),
    "whole-report": () => apiTaskDialog(id, null, {}, true),
    "api-detail": () => apiTaskDialog(id, actionButton.dataset.block),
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
      try { await navigator.clipboard.writeText(Syllabus.userId()); }
      catch { throw new Error("無法複製，請允許此頁使用剪貼簿後再試。"); }
      status.textContent = "已複製帳號代碼。";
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
      const cell = actionButton.dataset.cell;
      if (state.timetable[cell]?.type === "custom") {
        if (resolvedViewMode() === "mobile") {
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
    "show-analysis-reasons": () => openDynamicModal(`<dialog class="modal-backdrop" role="dialog"><section class="modal course-picker stack"><h2>排程依據</h2>${planNotes(state.plan)}${planWarnings(state.plan.data_warnings)}<button class="btn secondary" data-action="close-modal">關閉</button></section></dialog>`),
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
  const submit = formElement.querySelector('button[type="submit"][data-action]');
  if (submit) return handleActionButton(submit);
  if (formElement.id === "custom-activity-form") {
    const form = new FormData(formElement);
    const title = form.get("title")?.trim();
    const endMinutes = Number(form.get("endMinutes"));
    const editCell = formElement.dataset.editCell;
    const cell = editCell || form.get("startCell");
    const current = state.timetable[cell];
    const canSave = editCell ? current?.type === "custom" : !current;
    const range = cell && canSave ? customActivityRange(cell) : null;
    if (!title || !range || endMinutes <= range.start || endMinutes > range.limit || !Number.isInteger(endMinutes) || endMinutes % 5 !== 0) {
      const error = formElement.querySelector("[data-activity-error]");
      error.textContent = title ? "請選擇未與其他項目重疊的結束時間。" : "請輸入其他行程名稱。";
      error.hidden = false;
      return;
    }
    perform(formElement.querySelector('[type="submit"]'), () => persistActivity(range.startCell, title, endMinutes), "儲存中…");
    return;
  }
}

document.addEventListener("submit", (event) => {
  event.preventDefault();
  handleFormSubmit(event.target);
});

document.addEventListener("change", async (event) => {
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
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    if (input.dataset.activitySelect !== undefined && input.name !== "endMinutes") {
      const values = new FormData(input.form);
      showActivityForm({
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
    const willOpen = menu.hidden;
    document.querySelectorAll(".custom-select-menu:not([hidden])").forEach(openMenu => {
      openMenu.hidden = true;
      openMenu.closest("[data-custom-select]")?.querySelector(".custom-select-trigger")?.setAttribute("aria-expanded", "false");
    });
    menu.hidden = !willOpen;
    customTrigger.setAttribute("aria-expanded", String(willOpen));
    if (willOpen) menu.querySelector(".selected")?.focus();
    return;
  }
  if (!event.target.closest("[data-custom-select]")) {
    document.querySelectorAll(".custom-select-menu:not([hidden])").forEach(menu => {
      menu.hidden = true;
      menu.closest("[data-custom-select]")?.querySelector(".custom-select-trigger")?.setAttribute("aria-expanded", "false");
    });
  }
  const viewModeButton = event.target.closest("[data-view-mode]");
  if (viewModeButton) {
    setViewPreference(viewModeButton.dataset.viewMode);
    return;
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
  const menu = customSelect.querySelector(".custom-select-menu");
  const trigger = customSelect.querySelector(".custom-select-trigger");
  const options = [...customSelect.querySelectorAll("[data-select-value], [data-supplement-course-id]")];
  if (event.key === "Escape") {
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    trigger.focus();
    event.preventDefault();
    return;
  }
  if (event.target === trigger && ["ArrowDown", "ArrowUp"].includes(event.key)) {
    menu.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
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
    navigator.serviceWorker.register("./sw.js?v=126", { updateViaCache: "none" })
      .then(registration => registration.update())
      .catch(() => {});
  });
}

app.setAttribute("role", "status");
app.textContent = "正在載入帳號與計畫…";
MedalProgress.update(true);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  MedalProgress.update(true);
  if (state.route === "medals" && state.setupComplete) render();
});
startPlanner();
