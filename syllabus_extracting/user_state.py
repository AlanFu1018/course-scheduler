"""Local user state for onboarding and per-course study preferences."""
from __future__ import annotations

import re
from datetime import datetime, timezone
from storage import get_user_state, insert_user_if_missing, put_user_state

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
                     "calendar_sources": [], "date_overrides": [],
                     "created_at": now, "updated_at": now}, "user_courses": []}


def _minutes(value: str) -> int:
    if not isinstance(value, str) or not re.fullmatch(r"(?:[01]\d|2[0-3]):[03]0|24:00", value):
        raise ValueError("時段須以 30 分鐘為單位，格式 HH:MM")
    return 1440 if value == "24:00" else int(value[:2]) * 60 + int(value[3:])


def validate_state(data: dict, user_id: str, previous: dict | None = None) -> None:
    if not isinstance(data, dict) or set(data) != {"user", "user_courses"}:
        raise ValueError("user state 格式錯誤")
    user = data["user"]
    if user.get("user_id") != user_id or user.get("schema_version") != "2.0" or user.get("timezone") != "Asia/Taipei":
        raise ValueError("使用者狀態識別不符")
    if not isinstance(user.get("availability"), list) or len(user["availability"]) != 1:
        raise ValueError("目前只支援一條持續有效的每週時段規則")
    rule = user["availability"][0]
    if rule.get("valid_from") is not None or rule.get("valid_to") is not None:
        raise ValueError("每週時段目前須持續有效")
    slots = rule.get("weekly_slots")
    if not isinstance(slots, list) or not slots:
        raise ValueError("請至少選擇一格可讀書時段")
    occupied = set()
    for slot in slots:
        day = slot.get("weekday")
        start, end = _minutes(slot.get("start_time")), _minutes(slot.get("end_time"))
        if type(day) is not int or day not in range(1, 8) or start >= end or start == 1440:
            raise ValueError("每週時段的星期或起訖時間錯誤")
        for minute in range(start, end, 30):
            cell = (day, minute)
            if cell in occupied:
                raise ValueError("每週時段不可重疊")
            occupied.add(cell)
    for key, limit in {"daily_max_minutes": 1440, "session_minutes": 1440,
                       "break_minutes": 1440, "exam_buffer_days": 365}.items():
        value = rule.get(key)
        minimum = 0 if key in {"break_minutes", "exam_buffer_days"} else 1
        if type(value) is not int or not minimum <= value <= limit:
            raise ValueError(f"{key} 超出允許範圍")
    if not isinstance(data["user_courses"], list):
        raise ValueError("user_courses 必須是清單")
    for course in data["user_courses"]:
        if not isinstance(course, dict) or course.get("user_id") != user_id:
            raise ValueError("各課學習狀態的使用者識別不符")
        for key in ("familiarity", "difficulty"):
            if type(course.get(key)) is not int or not 1 <= course[key] <= 5:
                raise ValueError(f"{key} 須為 1 至 5 的整數")
        if type(course.get("target_grade")) is not int or not 0 <= course["target_grade"] <= 100:
            raise ValueError("target_grade 須為 0 至 100 的整數")
    if previous:
        if len(data["user_courses"]) != len(previous["user_courses"]):
            raise ValueError("請透過課程儲存功能新增課程狀態")
        editable = {"familiarity", "difficulty", "target_grade", "updated_at"}
        for current, old in zip(data["user_courses"], previous["user_courses"]):
            if set(current) != set(old) or any(current[key] != old[key] for key in old.keys() - editable):
                raise ValueError("課程識別、速度與章節掌握度不能在此修改")
            if any(current[key] != old[key] for key in editable - {"updated_at"}):
                current["updated_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
        user["created_at"] = previous["user"]["created_at"]
    elif data["user_courses"]:
        raise ValueError("新使用者不能自行建立課程狀態")


def save_state(user_id: str, data: dict) -> dict:
    previous = read_state(user_id)
    validate_state(data, user_id, previous)
    data["user"]["updated_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    put_user_state(data)
    return data


def initialize_planner_state(user_id: str, settings: dict) -> dict:
    data = new_state(user_id)
    rule = data["user"]["availability"][0]
    for field in ("daily_max_minutes", "session_minutes", "exam_buffer_days"):
        if field in settings:
            rule[field] = settings[field]
    rule["weekly_slots"] = [
        {"weekday": day, "start_time": "00:00", "end_time": "24:00"}
        for day in range(1, 8)
    ]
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
        "speed": {"default": {"factor": 1.0, "samples": 0}, "by_task_type": {}},
        "chapter_mastery": {}, "created_at": now, "updated_at": now}
