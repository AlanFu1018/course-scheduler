"""Local user state for onboarding and per-course study preferences."""
from __future__ import annotations

import re
from datetime import date, datetime, timezone
from course_preparation import prepare_course
from storage import connection, get_user_state, insert_user_if_missing, put_user_state, recheck_courses

# New PWA accounts get daytime slots until the person edits them, so nothing lands after midnight.
PLANNER_DEFAULT_HOURS = [("08:00", "23:00")]
DEFAULTS = {"daily_max_minutes": 180, "session_minutes": 50,
            "break_minutes": 10, "exam_buffer_days": 3}
COURSE_DEFAULTS = {"familiarity": 2, "difficulty": 4, "target_grade": 85}


def validate_user_id(user_id: str) -> None:
    if not isinstance(user_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]+", user_id):
        raise ValueError("使用者 ID 只能使用英文字母、數字、底線與連字號")


def read_state(user_id: str) -> dict | None:
    validate_user_id(user_id)
    return get_user_state(user_id)


def new_state(user_id: str) -> dict:
    validate_user_id(user_id)
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    return {"user": {"schema_version": "2.0", "user_id": user_id,
                     "timezone": "Asia/Taipei", "availability": [{
                         "valid_from": None, "valid_to": None, "weekly_slots": [], **DEFAULTS}],
                     "calendar_sources": [], "date_overrides": [], "semesters": {},
                     "created_at": now, "updated_at": now}, "user_courses": []}


def _minutes(value: str) -> int:
    if not isinstance(value, str) or not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[03]0|24:00", value):
        raise ValueError("時段須以 30 分鐘為單位，格式 HH:MM")
    return 1440 if value == "24:00" else int(value[:2]) * 60 + int(value[3:])


def _iso_date(value, label: str) -> str:
    try:
        if not isinstance(value, str) or date.fromisoformat(value).isoformat() != value:
            raise ValueError
    except ValueError:
        raise ValueError(f"請填寫有效的 {label}（YYYY-MM-DD）") from None
    return value


def _validate_semesters(semesters: dict) -> None:
    if not isinstance(semesters, dict):
        raise ValueError("學期設定須為物件")
    for term, period in semesters.items():
        if not isinstance(term, str) or not re.fullmatch(r"[0-9]{3}-[0-9]", term) or not isinstance(period, dict):
            raise ValueError("學期設定請使用 115-1 格式的學期代號")
        for field in ("start_date", "end_date"):
            value = period.get(field)
            if field == "end_date" and value is None:
                continue
            _iso_date(value, f"{term} 學期 {field}")
        if period.get("end_date") and period["end_date"] < period["start_date"]:
            raise ValueError(f"{term} 學期結束日不得早於開始日")
        period.setdefault("end_date", None)


def _validate_slots(slots, *, weekly: bool) -> None:
    if not isinstance(slots, list):
        raise ValueError("時段須為清單")
    if weekly and not slots:
        raise ValueError("請至少選擇一格可讀書時段")
    occupied = set()
    for slot in slots:
        if not isinstance(slot, dict):
            raise ValueError("時段須為物件")
        day = slot.get("weekday") if weekly else None
        if weekly and (type(day) is not int or day not in range(1, 8)):
            raise ValueError("每週時段的星期錯誤")
        start, end = _minutes(slot.get("start_time")), _minutes(slot.get("end_time"))
        if start >= end:
            raise ValueError("時段結束須晚於開始")
        for minute in range(start, end, 30):
            cell = (day, minute)
            if cell in occupied:
                raise ValueError("時段不可重疊")
            occupied.add(cell)


def _validate_rule(rule: dict) -> None:
    _validate_slots(rule.get("weekly_slots"), weekly=True)
    for key, limit in {"daily_max_minutes": 1440, "session_minutes": 1440,
                       "break_minutes": 1440, "exam_buffer_days": 365}.items():
        value = rule.get(key)
        minimum = 0 if key in {"break_minutes", "exam_buffer_days"} else 1
        if type(value) is not int or not minimum <= value <= limit:
            raise ValueError(f"{key} 超出允許範圍")


def _validate_availability(rules) -> None:
    if not isinstance(rules, list) or not rules:
        raise ValueError("請提供永久的每週時段規則")
    periods = []
    for index, rule in enumerate(rules):
        if not isinstance(rule, dict):
            raise ValueError("時段規則須為物件")
        if index == 0:
            if any(key not in rule or rule[key] is not None for key in ("valid_from", "valid_to")):
                raise ValueError("永久規則的 valid_from 與 valid_to 須為 null")
        else:
            start = _iso_date(rule.get("valid_from"), "valid_from")
            end = _iso_date(rule.get("valid_to"), "valid_to")
            if start > end:
                raise ValueError("限期規則結束日不得早於開始日")
            periods.append((start, end))
        _validate_rule(rule)
    periods.sort()
    if any(start <= prior_end for (_, prior_end), (start, _) in zip(periods, periods[1:])):
        raise ValueError("限期規則的日期不可重疊")


def _validate_date_overrides(overrides) -> None:
    if not isinstance(overrides, list):
        raise ValueError("單日覆寫須為清單")
    dates = set()
    for override in overrides:
        if not isinstance(override, dict):
            raise ValueError("單日覆寫須為物件")
        day = _iso_date(override.get("date"), "單日覆寫日期")
        if day in dates:
            raise ValueError("單日覆寫日期不可重複")
        dates.add(day)
        _validate_slots(override.get("slots"), weekly=False)


def _activity_cells(activities):
    if not isinstance(activities, list):
        raise ValueError("固定行程須為清單")
    busy = set()
    for activity in activities:
        if not isinstance(activity, dict) or not isinstance(activity.get("title"), str) or not activity["title"].strip():
            raise ValueError("請填寫固定行程名稱")
        day, start, end = (activity.get(k) for k in ("weekday", "start_minutes", "end_minutes"))
        if (type(day) is not int or day not in range(1, 8) or type(start) is not int or type(end) is not int
                or not 480 <= start < end <= 1440 or start % 60 or end % 5):
            raise ValueError("請確認固定行程的星期及起訖時間")
        cells = {(day, minute) for minute in range(start, end, 30)}
        if busy & cells:
            raise ValueError("固定行程不可重疊")
        busy.update(cells)
    return busy


def _slot_cells(slots):
    return {(slot["weekday"], minute) for slot in slots
            for minute in range(_minutes(slot["start_time"]), _minutes(slot["end_time"]), 30)}


def _weekly_slots(cells):
    slots = []
    previous = None
    for day, start in sorted(cells):
        if previous != (day, start):
            slots.append({"weekday": day, "start_time": f"{start // 60:02}:{start % 60:02}"})
        end = start + 30
        slots[-1]["end_time"] = f"{end // 60:02}:{end % 60:02}"
        previous = (day, end)
    return slots


def _validate_planner_inputs(user, previous):
    for key in ("setup_progress", "fixed_activities", "original_weekly_slots"):
        if key not in user and previous and key in previous["user"]:
            user[key] = previous["user"][key]
    if "setup_progress" in user:
        progress = user["setup_progress"]
        if not isinstance(progress, dict):
            raise ValueError("設定進度格式錯誤")
        stage, highest = progress.get("stage"), progress.get("highest_stage")
        if (type(stage) is not int or type(highest) is not int or not 1 <= stage <= highest <= 4
                or not isinstance(progress.get("plan_id"), (str, type(None)))):
            raise ValueError("設定步驟須介於第一步與已解鎖的步驟之間")
    busy = _activity_cells(user.get("fixed_activities", []))
    if "original_weekly_slots" not in user:
        if busy:
            raise ValueError("請提供扣除固定行程前的可讀時段")
        return
    original = user["original_weekly_slots"]
    _validate_slots(original, weekly=True)
    raw = _slot_cells(original)
    rule = user["availability"][0]
    prior = previous["user"] if previous else {}
    if original == prior.get("original_weekly_slots"):
        # Older clients can edit the effective rule alone. Apply their visible changes
        # to the original hours, preserving the hours hidden by fixed activities.
        before = _slot_cells(prior["availability"][0]["weekly_slots"])
        edited = _slot_cells(rule["weekly_slots"])
        if edited != before:
            raw = (raw - (before - edited)) | (edited - before)
            user["original_weekly_slots"] = _weekly_slots(raw)
    free = raw - busy
    if not free:
        raise ValueError("扣除固定行程後沒有可讀時段，請調整行程或每週可讀時段")
    rule["weekly_slots"] = _weekly_slots(free)


def validate_state(data: dict, user_id: str, previous: dict | None = None) -> None:
    if not isinstance(data, dict) or set(data) != {"user", "user_courses"}:
        raise ValueError("user state 格式錯誤")
    user = data["user"]
    if user.get("user_id") != user_id or user.get("schema_version") != "2.0" or user.get("timezone") != "Asia/Taipei":
        raise ValueError("使用者狀態識別不符")
    if previous and "semesters" not in user and "semesters" in previous["user"]:
        user["semesters"] = previous["user"]["semesters"]
    _validate_semesters(user.get("semesters", {}))
    _validate_availability(user.get("availability"))
    _validate_planner_inputs(user, previous)
    if "date_overrides" not in user:
        user["date_overrides"] = previous["user"].get("date_overrides", []) if previous else []
    _validate_date_overrides(user["date_overrides"])
    if not isinstance(data["user_courses"], list):
        raise ValueError("user_courses 必須是清單")
    for course in data["user_courses"]:
        if not isinstance(course, dict) or course.get("user_id") != user_id:
            raise ValueError("各課學習狀態的使用者識別不符")
        if not isinstance(course.get("active"), bool):
            raise ValueError("active 須為布林值")
        for key in ("familiarity", "difficulty"):
            if type(course.get(key)) is not int or not 1 <= course[key] <= 5:
                raise ValueError(f"{key} 須為 1 至 5 的整數")
        if type(course.get("target_grade")) is not int or not 0 <= course["target_grade"] <= 100:
            raise ValueError("target_grade 須為 0 至 100 的整數")
    if previous:
        if len(data["user_courses"]) != len(previous["user_courses"]):
            raise ValueError("請透過課程儲存功能新增課程狀態")
        editable = {"active", "familiarity", "difficulty", "target_grade", "updated_at"}
        for current, old in zip(data["user_courses"], previous["user_courses"]):
            read_only = old.keys() - editable
            if set(current) != set(old) or any(current[key] != old[key] for key in read_only):
                raise ValueError("課程識別、速度與章節掌握度不能在此修改")
            # Keep stored JSON types even if the client round-trips 1.0 as 1.
            current.update((key, old[key]) for key in read_only)
            if any(current[key] != old[key] for key in editable - {"updated_at"}):
                current["updated_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
        user["created_at"] = previous["user"]["created_at"]
    elif data["user_courses"]:
        raise ValueError("新使用者不能自行建立課程狀態")


class StateConflict(ValueError):
    pass


def save_state(user_id: str, data: dict, expected_updated_at=None) -> dict:
    validate_user_id(user_id)
    with connection(immediate=True) as db:
        previous = get_user_state(user_id, db)
        if expected_updated_at is not None and (not previous or previous["user"]["updated_at"] != expected_updated_at):
            raise StateConflict("其他裝置已更新設定，請再試一次")
        validate_state(data, user_id, previous)
        data["user"]["updated_at"] = datetime.now(timezone.utc).isoformat()
        put_user_state(data, db)
        old = previous["user"].get("semesters", {}) if previous else {}
        new = data["user"].get("semesters", {})
        for term in old.keys() | new.keys():
            if old.get(term) != new.get(term):
                recheck_courses(prepare_course, user_id, semester=term, db=db)
    return data


def initialize_planner_state(user_id: str, settings: dict) -> dict:
    data = new_state(user_id)
    rule = data["user"]["availability"][0]
    for field in DEFAULTS:
        if field in settings:
            rule[field] = settings[field]
    rule["weekly_slots"] = settings.get("weekly_slots", [
        {"weekday": day, "start_time": start, "end_time": end}
        for day in range(1, 8) for start, end in PLANNER_DEFAULT_HOURS
    ])
    validate_state(data, user_id)
    insert_user_if_missing(data["user"])
    return read_state(user_id)


def validate_course_preferences(preferences: dict | None) -> dict:
    preferences = preferences or COURSE_DEFAULTS.copy()
    if not isinstance(preferences, dict) or set(preferences) != set(COURSE_DEFAULTS):
        raise ValueError("請填寫熟悉度、難度與目標成績")
    for key in ("familiarity", "difficulty"):
        if type(preferences[key]) is not int or not 1 <= preferences[key] <= 5:
            raise ValueError(f"{key} 須為 1 至 5 的整數")
    if type(preferences["target_grade"]) is not int or not 0 <= preferences["target_grade"] <= 100:
        raise ValueError("target_grade 須為 0 至 100 的整數")
    return preferences


def build_course_state(user_id: str, course_key: str, preferences: dict | None = None) -> dict:
    preferences = validate_course_preferences(preferences)
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    return {"schema_version": "2.0", "user_id": user_id,
        "course_key": course_key, "active": True, **preferences,
        "created_at": now, "updated_at": now}
