const Syllabus = (() => {
  let available = false;
  const identityKey = "ncu-local-syllabus-user";

  let selectedId;
  function userId() {
    if (selectedId) return selectedId;
    let id = localStorage.getItem(identityKey);
    if (!id) {
      id = "planner-" + crypto.randomUUID();
      localStorage.setItem(identityKey, id);
    }
    selectedId = id;
    return selectedId;
  }

  async function request(resource, { params, payload, signal } = {}) {
    return PlannerAPI.request("v1/" + resource, { params, method: payload ? "PUT" : "GET", body: payload, signal });
  }

  const readState = (id = userId()) => PlannerAPI.request("v1/user-state", { params: { user_id: id }, signal: AbortSignal.timeout(8000) });

  async function updateState(change) {
    const user_id = userId();
    const { exists, state } = await readState(user_id);
    if (!exists) throw new Error("請先建立使用者。");
    change(state);
    return (await request("user-state", { payload: { user_id, state, expected_updated_at: state.user.updated_at } })).state;
  }

  function courseParams(section) {
    return { semester: section.semester, serial_no: section.serialNo, user_id: userId() };
  }

  async function load(section, signal) {
    const params = courseParams(section);
    await request("analyses", { params, signal });
    const status = await request("user-courses/status", { params, signal });
    const draft = await request(status.exists ? "user-courses" : "user-courses/draft", { params, signal });
    return { draft, exists: status.exists, outdated: status.analysis_outdated };
  }

  async function saveCourse(section, draft, preferences, reReview, replacedActivities) {
    const result = await request("user-courses", { payload: {
      ...courseParams(section), course: draft, study_preferences: preferences, re_review: reReview, replaced_activities: replacedActivities,
    } });
    return result.course;
  }

  function toSection(row) {
    const serial = row.serial_no ?? row.serialNo;
    const meetings = row.sessions.map(session => {
      const day = DAY_SEQUENCE[session.weekday % 7];
      const start = minutesFromClock(session.start_time);
      const end = minutesFromClock(session.end_time);
      if (!day || !(start >= 480 && end <= 1440 && end > start)) return null;
      return {
        day,
        periods: PERIODS.slice(Math.floor(start / 60) - 8, Math.ceil(end / 60) - 8).map(([period]) => period),
        start: session.start_time,
        end: session.end_time,
      };
    });
    if (!meetings.length || meetings.some(meeting => !meeting)) return null;
    const id = "ncu-" + row.semester + "-" + String(serial);
    return {
      id, subjectId: id, semester: row.semester, serialNo: serial,
      category: "school", name: sectionName(row.name, row.code), nameEn: row.name_en, note: row.note, code: row.code,
      teacher: row.instructor || "", meetings, sessions: row.sessions, sessionsRaw: row.sessions_raw,
    };
  }

  function sectionName(name, code = "") {
    const group = code.match(/-([A-Z])(?:_\d+)?$/i)?.[1];
    const title = name && name !== code ? name.trim() : "課程";
    return group && !new RegExp(group + "(?:班|\\s|[（(]|$)", "i").test(title) ? title + " " + group : title;
  }

  function reviewTitle(section, course) {
    const { name, nameEn, note } = section;
    if (nameEn != null || note != null || !course?.name || !course.name_en) return { name, nameEn, note };
    const normalize = text => text.trim().replace(/\s+/g, " ");
    const chinese = normalize(course.name);
    const english = normalize(course.name_en || "");
    const prefix = [chinese, english].filter(Boolean).join(" ");
    const legacyName = normalize(name);
    // Some open pickers still hold the old catalog entry with every field in the title.
    if (prefix && (legacyName === prefix || legacyName.startsWith(prefix + " "))) {
      return { name: chinese, nameEn: english, note: legacyName.slice(prefix.length).trim() };
    }
    return { name, nameEn, note };
  }

  function sourceLinks(sources) {
    return sources.map(source => {
      const label = source.role === "syllabus" ? "中央大學課綱" : "中央大學課程查詢";
      let url;
      try { url = new URL(source.url); } catch { return ""; }
      if (url.protocol !== "https:" || url.hostname !== "cis.ncu.edu.tw") return "";
      return `<a href="${escapeHtml(url.href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    }).filter(Boolean).join("・");
  }

  async function resolveSection(key) {
    const existing = Object.values(state.importedSections).find(s => s.course_key === key);
    if (existing?.serialNo) return existing;
    const [term, ...parts] = key.split("_"), semester = term.replace("-", ""), code = parts.join("_");
    const rows = await request("courses/catalog", { params: { semester } });
    const matches = rows.filter(row => code === row.code || code === row.code + "_" + row.serial_no);
    if (matches.length !== 1) throw new Error("找不到這門課的班別，請到課表確認開課學期。");
    const row = matches[0];
    const section = toSection(row);
    return { category: "school", ...existing, ...section, id: existing?.id || key, course_key: key,
      semester, serialNo: row.serial_no, name: sectionName(row.name, row.code), meetings: section?.meetings || [] };
  }

  function missingLabel(message) {
    return message.replace(/^請在覆核頁填寫 .*學期開始日，或填寫課程開始日$/, "學期開始日")
      .replace(/^請在覆核頁填寫有效的課程結束日.*$/, "課程結束日")
      .replace(/^請在覆核頁填寫各評分類別的配分.*$/, "評分比例合計須為 100%")
      .replace(/^請填寫評分類別/, "").replace(/^請填寫/, "").replace(/^請為(.*?)填寫課程起訖範圍內的日期$/, "$1的日期");
  }

  function reviewPath(field) {
    return field.replace(/\[(\d+)\]/g, ".$1").replace(/\.date_range$/, ".date_range.start");
  }

  function field(label, path, value, type = "text", meta) {
    const attributes = `data-review-path="${path}"`;
    let badge = "";
    if (meta && value != null && value !== "") {
      const estimate = meta.status === "estimated";
      const text = estimate ? (type === "date" ? "依開學日推估，可修改" : "依課綱比例推估，可修改")
        : meta.status === "user_supplied" ? "已確認" : "課綱明載";
      badge = `<small class="status ${estimate ? "warning estimated" : "confirmed"}" data-field-status>${text}</small>`;
    }
    return `<label class="field"><span>${label}</span>${type === "textarea"
      ? `<textarea ${attributes}>${escapeHtml(value ?? "")}</textarea>`
      : `<input ${attributes} type="${type}" ${type === "number" ? 'min="0" max="100" step="any"' : ""} value="${escapeHtml(value ?? "")}" />`}${badge}</label>`;
  }

  function editor(draft) {
    const missing = draft.readiness?.missing || [];
    const chapterFields = (label, path, ids) => {
      const chapters = draft.course.textbook.chapters;
      if (!chapters.length) return "";
      return `<details><summary>${label}</summary>${chapters.map((c, i) =>
        `<label class="row"><input type="checkbox" data-chapter-path="${path}" value="${escapeHtml(c.id)}" ${ids.includes(c.id) ? "checked" : ""}>${escapeHtml(c.title && c.title !== c.id ? c.title : "第 " + (i + 1) + " 章")}</label>`).join("")}</details>`;
    };
    const note = (label, meta) => meta;
    const grades = draft.grading.length ? draft.grading : [{ category: "課程總成績", weight: { value: null } }];
    const grading = grades.map((row, i) => `<div class="syllabus-fields">
      ${field("項目", `grading.${i}.category`, row.category)}
      ${field("比例（%）", `grading.${i}.weight.value`, row.weight.value, "number", note(row.category, row.weight))}</div>`).join("");
    const assessments = draft.assessments.map((row, i) => `<div class="syllabus-fields">
      ${field("評量名稱", `assessments.${i}.title`, row.title)}
      ${field("日期", `assessments.${i}.date.value`, row.date.value, "date", note(row.title + "日期", row.date))}
      ${field("比例（%）", `assessments.${i}.weight.value`, row.weight.value, "number", note(row.title + "配分", row.weight))}
      ${chapterFields("評量範圍", `assessments.${i}.scope.value`, row.scope.value)}
      <details class="assessment-note"><summary>備註</summary>${field("備註", `assessments.${i}.note`, row.note, "textarea")}</details></div>`).join("");
    const weeks = draft.weekly_schedule.map((row, i) => `<div class="syllabus-fields">
      <strong>第 ${escapeHtml(row.week)} 週</strong>
      ${field("主題（每行一項）", `weekly_schedule.${i}.topics`, row.topics.join("\n"), "textarea")}
      ${chapterFields("教材章節", `weekly_schedule.${i}.chapters`, row.chapters)}
      ${field("開始日期", `weekly_schedule.${i}.date_range.start`, row.date_range[0], "date", note("第 " + row.week + " 週", row.date_range_meta))}
      ${field("結束日期", `weekly_schedule.${i}.date_range.end`, row.date_range[1], "date", row.date_range_meta)}</div>`).join("");
    const dates = [["課程開始日期", "start_date"], ["課程結束日期", "end_date"]].map(([label, key]) =>
      field(label, key, draft[key], "date", note(label, draft[key + "_meta"]))).join("");
    const term = draft.course_key.split("_")[0];
    return `${missing.length ? `<section class="card warning stack" data-review-missing><strong>待補資料</strong>${missing.map(m => {
      const path = m.field === "start_date" && !state.userState?.user.semesters?.[term]?.start_date ? "semester" : reviewPath(m.field);
      return `<button class="btn secondary small-btn" type="button" data-action="jump-review" data-missing="${escapeHtml(m.field)}" data-field="${escapeHtml(path)}">${escapeHtml(missingLabel(m.message))}</button>`;
    }).join("")}</section>` : '<span class="status confirmed">已可排程</span>'}
      <div class="syllabus-dates" id="review-dates">${dates}</div>
      ${draft.course.textbook.chapters_meta?.status === "estimated" ? '<p>教材章節與學習單元 <small class="status warning estimated">依授課主題推估，可修改</small></p>' : ""}
      <details id="review-assessments" open><summary>評量</summary>${assessments || "<p>課綱未列評量。</p>"}</details>
      <details data-grading-group id="review-grading"><summary>評分方式</summary><p class="grading-total" data-grading-total role="status">${gradingSummary(draft)}</p>${grading}</details>
      <details id="review-weeks"><summary>逐週進度</summary>${weeks || "<p>課綱未列逐週進度。</p>"}</details>
      <p class="small muted">課綱來源：${sourceLinks(draft.source.sources)}</p>`;
  }

  function gradingSummary(draft) {
    const total = Number(draft.grading.reduce((sum, row) => sum + (row.weight.value || 0), 0).toFixed(2));
    const delta = Number((100 - total).toFixed(2));
    return `目前合計 ${total}%${Math.abs(delta) <= .01 ? "" : `，${delta > 0 ? "還差" : "超出"} ${Math.abs(delta)} 個百分點`}。`;
  }

  function updateMissing(draft, form) {
    const summary = form.querySelector("[data-grading-total]");
    if (summary) summary.textContent = gradingSummary(draft);
    const panel = form.querySelector("[data-review-missing]");
    if (!panel) return;
    const hasValue = input => input?.value.trim() && input.validity.valid;
    const get = path => form.querySelector(`[data-review-path="${CSS.escape(path)}"]`);
    for (const button of panel.querySelectorAll("[data-missing]")) {
      const path = button.dataset.field, input = get(path);
      let filled = hasValue(input);
      if (button.dataset.missing === "grading") {
        filled = draft.grading.length && draft.grading.every(row => row.weight.value != null) &&
          Math.abs(draft.grading.reduce((n, row) => n + row.weight.value, 0) - 100) <= 0.01;
      } else if (path.endsWith(".date_range.start")) {
        const end = get(path.replace(/start$/, "end"));
        filled = filled && hasValue(end) && input.value <= end.value;
      } else if (path === "end_date") {
        filled = filled && input.value >= (draft.start_date || "");
      } else if (path.endsWith(".date.value")) {
        filled = filled && (!draft.start_date || input.value >= draft.start_date) && (!draft.end_date || input.value <= draft.end_date);
      } else if (path.endsWith(".topics")) {
        filled ||= draft.weekly_schedule[Number(path.split(".")[1])].chapters.length;
      }
      button.hidden = Boolean(filled);
    }
    const complete = !panel.querySelector("[data-missing]:not([hidden])");
    panel.querySelector("strong").textContent = complete ? "已填齊，請儲存課程" : "待補資料";
    panel.classList.toggle("warning", !complete);
    panel.classList.toggle("success", complete);
  }

  function edit(draft, input) {
    const path = input.dataset.reviewPath || input.dataset.chapterPath;
    if (path.startsWith("grading.0.") && !draft.grading.length) {
      draft.grading.push({ category: "課程總成績", weight: { value: null, status: "user_supplied", evidence: "自行填寫" } });
    }
    const keys = path.split(".");
    const fieldName = keys.pop();
    const target = keys.slice(0, fieldName === "start" || fieldName === "end" ? -1 : keys.length)
      .reduce((object, key) => object[key], draft);
    const value = input.value;
    if (input.dataset.chapterPath) {
      target[fieldName] = [...input.closest("details").querySelectorAll("input:checked")].map(box => box.value);
    } else if (fieldName === "start" || fieldName === "end") {
      const pair = [target.date_range[0] || "", target.date_range[1] || ""];
      pair[fieldName === "start" ? 0 : 1] = value;
      target.date_range = pair.some(Boolean) ? pair : [];
    } else if (input.type === "number") {
      target[fieldName] = value === "" ? null : Number(value);
    } else if (input.type === "date") {
      target[fieldName] = value || null;
    } else if (fieldName === "topics" || fieldName === "chapters" || keys.at(-1) === "scope") {
      target[fieldName] = value.split(fieldName === "topics" ? "\n" : ",").map(text => text.trim()).filter(Boolean);
    } else {
      target[fieldName] = value;
    }
    updateMissing(draft, input.form);
  }

  const slotRequests = new Map();
  function bySlot(semester, day, period) {
    const key = [semester, day, period].join("/");
    if (!slotRequests.has(key)) {
      const params = { semester, weekday: DAY_SEQUENCE.indexOf(day) || 7, period };
      slotRequests.set(key, request("courses/by-slot", { params }).finally(() => slotRequests.delete(key)));
    }
    return slotRequests.get(key);
  }

  return {
    get local() { return available; },
    setAvailable(value) { available = value; },
    userId, readState, updateState,
    selectUser(id) { localStorage.setItem(identityKey, id); },
    create: (user_id = userId()) => request("planner-user-state", { payload: { user_id, settings: {} } }),
    bySlot,
    load,
    latest: section => request("user-courses/draft", { params: courseParams(section) }),
    saveCourse, toSection, sectionName, reviewTitle, sourceLinks, editor, edit, resolveSection, missingLabel, reviewPath,
  };
})();
