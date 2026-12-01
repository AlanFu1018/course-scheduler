const Syllabus = (() => {
  const local = ["127.0.0.1", "localhost"].includes(location.hostname) && location.pathname === "/planner/";
  const identityKey = "ncu-local-syllabus-user";

  function userId() {
    let id = localStorage.getItem(identityKey);
    if (!id) {
      id = "planner-" + crypto.randomUUID();
      localStorage.setItem(identityKey, id);
    }
    return id;
  }

  async function request(resource, { params, payload } = {}) {
    const query = params ? "?" + new URLSearchParams(params) : "";
    const response = await fetch("/api/v1/" + resource + query, {
      cache: "no-store",
      ...(payload && {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "無法取得課綱資料");
    return data;
  }

  function courseParams(section) {
    return { semester: section.semester, serial_no: section.serialNo, user_id: userId() };
  }

  async function load(section) {
    const params = courseParams(section);
    await request("analyses", { params });
    const status = await request("user-courses/status", { params });
    const draft = await request(status.exists ? "user-courses" : "user-courses/draft", { params });
    return { draft, outdated: status.analysis_outdated };
  }

  async function saveCourse(section, draft, settings, reReview) {
    const params = courseParams(section);
    const { exists } = await request("user-state", { params: { user_id: params.user_id } });
    if (!exists) {
      await request("planner-user-state", { payload: {
        user_id: params.user_id,
        settings: {
          daily_max_minutes: Number(settings.dailyLimitMinutes),
          session_minutes: Number(settings.sessionMinutes),
          exam_buffer_days: Number(settings.bufferDays),
        },
      } });
    }
    const course = { ...draft, course: {
      ...draft.course, sessions: section.sessions, sessions_raw: section.sessionsRaw,
    } };
    const result = await request("user-courses", { payload: { ...params, course, re_review: reReview } });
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
    const id = "ncu-" + row.semester + "-" + String(Number(serial));
    return {
      id, subjectId: id, semester: row.semester, serialNo: serial,
      category: "school", name: row.name, nameEn: row.name_en, note: row.note, code: row.code,
      teacher: row.instructor || "", meetings, sessions: row.sessions, sessionsRaw: row.sessions_raw,
    };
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

  function evidenceStatus(status) {
    return ({ confirmed: "課綱明載", estimated: "推估", user_supplied: "使用者修改" })[status] || "";
  }

  function field(label, path, value, type = "text") {
    const attributes = `data-review-path="${path}"`;
    return `<label class="field"><span>${label}</span>${type === "textarea"
      ? `<textarea ${attributes}>${escapeHtml(value ?? "")}</textarea>`
      : `<input ${attributes} type="${type}" ${type === "number" ? 'min="0" max="100" step="any"' : ""} value="${escapeHtml(value ?? "")}" />`}</label>`;
  }

  function editor(draft) {
    const grading = draft.grading.map((row, i) => `<div class="syllabus-fields">
      ${field("項目", `grading.${i}.category`, row.category)}
      ${field("比例（%）", `grading.${i}.weight.value`, row.weight.value, "number")}
      <small>${evidenceStatus(row.weight.status)}</small></div>`).join("");
    const assessments = draft.assessments.map((row, i) => `<div class="syllabus-fields">
      ${field("評量名稱", `assessments.${i}.title`, row.title)}
      ${field("日期", `assessments.${i}.date.value`, row.date.value, "date")}
      ${field("比例（%）", `assessments.${i}.weight.value`, row.weight.value, "number")}
      ${field("範圍（教材章節代號，以逗號分隔）", `assessments.${i}.scope.value`, row.scope.value.join(", "))}
      ${field("備註", `assessments.${i}.note`, row.note, "textarea")}</div>`).join("");
    const weeks = draft.weekly_schedule.map((row, i) => `<div class="syllabus-fields">
      <strong>第 ${escapeHtml(row.week)} 週・${evidenceStatus(row.status)}</strong>
      ${field("主題（每行一項）", `weekly_schedule.${i}.topics`, row.topics.join("\n"), "textarea")}
      ${field("教材章節代號（以逗號分隔）", `weekly_schedule.${i}.chapters`, row.chapters.join(", "))}
      ${field("開始日期", `weekly_schedule.${i}.date_range.start`, row.date_range[0], "date")}
      ${field("結束日期", `weekly_schedule.${i}.date_range.end`, row.date_range[1], "date")}</div>`).join("");
    const chapters = draft.course.textbook.chapters.map(chapter => `${escapeHtml(chapter.id)} ${escapeHtml(chapter.title || "")}`).join("、");
    return `<p class="muted">來源 ${sourceLinks(draft.source.sources) || "課綱分析"}。推估週次僅供規劃參考。</p>
      ${chapters ? `<p class="muted">教材章節 ${chapters}</p>` : ""}
      <details open><summary>評量</summary>${assessments || "<p>課綱未列評量。</p>"}</details>
      <details><summary>評分方式</summary>${grading || "<p>課綱未列評分比例。</p>"}</details>
      <details><summary>逐週進度</summary>${weeks || "<p>課綱未列逐週進度。</p>"}</details>`;
  }

  function edit(draft, input) {
    const keys = input.dataset.reviewPath.split(".");
    const fieldName = keys.pop();
    const target = keys.slice(0, fieldName === "start" || fieldName === "end" ? -1 : keys.length)
      .reduce((object, key) => object[key], draft);
    const value = input.value;
    if (fieldName === "start" || fieldName === "end") {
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
  }

  return {
    local,
    catalog: semester => request("courses/catalog", { params: { semester } }),
    bySlot: (semester, day, period) => request("courses/by-slot", {
      params: { semester, weekday: DAY_SEQUENCE.indexOf(day) || 7, period },
    }),
    load,
    latest: section => request("user-courses/draft", { params: courseParams(section) }),
    saveCourse, toSection, reviewTitle, sourceLinks, editor, edit,
  };
})();
