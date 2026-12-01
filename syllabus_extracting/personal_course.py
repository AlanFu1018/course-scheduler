"""User course storage and validation, independent of the browser UI."""
from __future__ import annotations

import copy
import logging
import re
from datetime import date, datetime, timezone
from html import unescape
from threading import Lock, Thread
from time import time

from extract import fetch, parse_page, parse_sessions, BASE, PERIOD_TIMES
from urllib.parse import parse_qs, urlencode, urlparse
from storage import get_analysis, get_course, get_semester_catalog, put_course_bundle, put_semester_catalog
from user_state import build_course_state, read_state, validate_course_preferences

USER_ID = "demo_user"
CATALOG_TTL_SECONDS = 30 * 60
CATALOG_RETRY_SECONDS = 60
_catalogs = {}
_catalog_lock = Lock()
_catalog_refresh_locks = {}
_catalog_retry_after = {}
_logger = logging.getLogger(__name__)


def course_query_url(semester: str, keyword: str, page: dict | None = None) -> str:
    return f"{BASE}/Course/main/query/byKeywords?" + urlencode({
        "year": semester[:3], "fall_spring": semester[3], "selectDept": "",
        "keyword": keyword, "week": "", "day": "", "crs_lang_no": "0", "query": "查詢",
        **(page or {}),
    })


def course_rows(semester: str, html: str) -> list[dict]:
    results = []
    for row in parse_page(html).rows:
        if len(row) < 5:
            continue
        match = re.match(r"^(\d+)\s+(.+)$", row[0]["text"])
        if match:
            serial, code = match.groups()
            raw_sessions = row[4]["text"]
            try:
                sessions = parse_sessions(raw_sessions)
            except ValueError:
                sessions = []
            title = row[1]
            results.append({"semester": semester, "serial_no": serial, "code": code,
                            "name": title["plain_text"] or title["english"],
                            "name_en": title["english"], "note": title["note"],
                            "instructor": row[2]["text"],
                            "credits": row[3]["text"], "sessions_raw": raw_sessions, "sessions": sessions})
    return results


def search_courses(semester: str, keyword: str) -> list[dict]:
    if not re.fullmatch(r"\d{4}", semester) or not keyword.strip():
        raise ValueError("請輸入四位數學期與搜尋關鍵字")
    rows = course_rows(semester, fetch(course_query_url(semester, keyword.strip())))
    for row in rows:
        row["analysis_exists"] = get_analysis(semester, row["serial_no"]) is not None
    return rows


def next_catalog_page(html: str, current: int) -> dict | None:
    pager = re.search(r'<div\b[^>]*\bclass="pagelinks"[^>]*>(.*?)</div>', html, re.I | re.S)
    if not pager:
        return None
    link = re.search(r"""<a\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>\s*(?:<strong>\s*)?(?:&raquo;|&#187;|»)""",
                     pager.group(1), re.I | re.S)
    if not link:
        return None
    href = next(group for group in link.groups() if group)
    params = parse_qs(urlparse(unescape(href)).query)
    for name, values in params.items():
        if re.fullmatch(r"d-\d+-p", name) and values == [str(current + 1)]:
            return {name: current + 1}
    raise RuntimeError("中央大學課程分頁格式異常")


def _update_semester_catalog(semester: str) -> list[dict]:
    entries = {}
    page = None
    page_number = 1
    while True:
        html = fetch(course_query_url(semester, "", page))
        rows = course_rows(semester, html)
        if page_number > 1 and not any(int(row["serial_no"]) not in entries for row in rows):
            raise RuntimeError("無法讀取中央大學課程下一頁")
        entries.update((int(row["serial_no"]), row) for row in rows)
        page = next_catalog_page(html, page_number)
        if page is None:
            break
        page_number += 1
    courses = list(entries.values())
    if not courses:
        raise RuntimeError("校方目前未提供這個學期的課程清單")
    fetched_at = int(time())
    put_semester_catalog(semester, fetched_at, courses)
    with _catalog_lock:
        _catalogs[semester] = (fetched_at, courses)
        _catalog_retry_after.pop(semester, None)
    return courses


def _refresh_cached_catalog(semester: str, refresh_lock) -> None:
    try:
        _update_semester_catalog(semester)
    except Exception as exc:
        with _catalog_lock:
            _catalog_retry_after[semester] = int(time()) + CATALOG_RETRY_SECONDS
        _logger.warning("學期 %s 課程更新失敗，繼續使用 SQLite 快取：%s", semester, exc)
    finally:
        refresh_lock.release()


def semester_catalog(semester: str) -> list[dict]:
    if not re.fullmatch(r"\d{4}", semester):
        raise ValueError("請指定四位數學期")
    with _catalog_lock:
        cached = _catalogs.get(semester) or get_semester_catalog(semester, 0)
        now = int(time())
        refresh_lock = _catalog_refresh_locks.setdefault(semester, Lock())
        if cached and cached[1]:
            fetched_at, courses = cached
            _catalogs[semester] = cached
            needs_refresh = now - fetched_at >= CATALOG_TTL_SECONDS or any(
                "name_en" not in course or "note" not in course for course in courses
            )
            if needs_refresh and now >= _catalog_retry_after.get(semester, 0) and refresh_lock.acquire(blocking=False):
                try:
                    Thread(target=_refresh_cached_catalog, args=(semester, refresh_lock), daemon=True).start()
                except RuntimeError:
                    refresh_lock.release()
                    _logger.exception("無法啟動學期 %s 的課程背景更新", semester)
            return courses

    with refresh_lock:
        with _catalog_lock:
            cached = _catalogs.get(semester)
            if cached and cached[1]:
                return cached[1]
        return _update_semester_catalog(semester)


def courses_by_slot(semester: str, weekday: str, period: str) -> list[dict]:
    if not re.fullmatch(r"\d{4}", semester) or weekday not in "1234567" or len(weekday) != 1 or period not in PERIOD_TIMES:
        raise ValueError("請指定四位數學期、星期及有效節次")
    start, end = PERIOD_TIMES[period]
    return [course for course in semester_catalog(semester)
            if any(session["weekday"] == int(weekday) and session["start_time"] < end and start < session["end_time"]
                   for session in course["sessions"])]


def analysis_for(semester: str, serial_no: str, api_key: str = "") -> dict:
    if not re.fullmatch(r"\d{4}", semester) or not re.fullmatch(r"\d+", serial_no):
        raise ValueError("學期或序號格式錯誤")
    data = get_analysis(semester, serial_no)
    if data is not None:
        required = {"analysis_id", "course_key", "sources", "course", "grading", "assessments", "weekly_schedule", "start_date", "end_date"}
        if data.get("schema_version") != "2.0" or not required <= data.keys() or not data.get("analysis_id") or not data.get("course_key") or not isinstance(data["sources"], list) or not isinstance(data["course"], dict):
            raise ValueError("資料庫中的分析不是有效的 2.0 資料")
        return data
    from extract import extract
    return extract(semester, serial_no, api_key)


def draft_course(analysis: dict, user_id: str = USER_ID) -> dict:
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    return {"schema_version": "2.0", "user_id": user_id, "course_key": analysis["course_key"],
            "source": {"analysis_id": analysis["analysis_id"], "sources": copy.deepcopy(analysis["sources"])},
            "start_date": analysis["start_date"], "end_date": analysis["end_date"],
            "course": copy.deepcopy(analysis["course"]), "grading": copy.deepcopy(analysis["grading"]),
            "assessments": copy.deepcopy(analysis["assessments"]),
            "weekly_schedule": copy.deepcopy(analysis["weekly_schedule"]),
            "created_at": now, "updated_at": now}


def read_course(user_id: str, analysis: dict) -> dict | None:
    return get_course(user_id, analysis["course_key"])


def analysis_outdated(course: dict | None, analysis: dict) -> bool:
    if course is None:
        return False
    source = course["source"]
    old_hashes = {(s["role"], s["raw_text_hash"]) for s in source["sources"]}
    new_hashes = {(s["role"], s["raw_text_hash"]) for s in analysis["sources"]}
    return source["analysis_id"] != analysis["analysis_id"] or old_hashes != new_hashes


def _date(value):
    if value is not None:
        date.fromisoformat(value)


def validate_course(course: dict, analysis: dict) -> None:
    if course.get("schema_version") != "2.0" or course.get("course_key") != analysis["course_key"]:
        raise ValueError("個人課程識別不符")
    if course.get("source") != {"analysis_id": analysis["analysis_id"], "sources": analysis["sources"]}:
        raise ValueError("分析來源不可修改")
    for name in ("start_date", "end_date"):
        _date(course[name])
    if course["start_date"] and course["end_date"] and course["start_date"] > course["end_date"]:
        raise ValueError("結束日早於開始日")
    for session in course["course"]["sessions"]:
        if session["weekday"] not in range(1, 8) or not re.fullmatch(r"\d\d:\d\d", session["start_time"]) or not re.fullmatch(r"\d\d:\d\d", session["end_time"]):
            raise ValueError("上課時段格式錯誤")
        start = datetime.strptime(session["start_time"], "%H:%M")
        end = datetime.strptime(session["end_time"], "%H:%M")
        if start >= end:
            raise ValueError("上課時段結束時間須晚於開始時間")
    ids = {c["id"] for c in course["course"]["textbook"]["chapters"]}
    for group in (course["grading"], course["assessments"]):
        for item in group:
            weight = item["weight"]
            value = weight["value"]
            if value is not None and (not isinstance(value, (int, float)) or not 0 <= value <= 100):
                raise ValueError("評分比例須在 0–100 之間")
    weights = [x["weight"]["value"] for x in course["grading"]]
    if weights and all(v is not None for v in weights) and abs(sum(weights) - 100) > .01:
        raise ValueError("評分比例總和須為 100")
    for item in course["assessments"]:
        _date(item["date"]["value"])
        if not set(item["scope"]["value"]) <= ids:
            raise ValueError("評量引用不存在的章節")
    weeks = course["weekly_schedule"]
    if len({item["week"] for item in weeks}) != len(weeks):
        raise ValueError("週次重複")
    for item in weeks:
        if item["week"] < 1 or not set(item["chapters"]) <= ids:
            raise ValueError("週次或章節引用錯誤")
        if len(item["date_range"]) not in (0, 2) or (len(item["date_range"]) == 2 and (not all(item["date_range"]) or item["date_range"][0] > item["date_range"][1])):
            raise ValueError("每週日期須同時填寫開始與結束，且結束不得早於開始")
        for day in item["date_range"]:
            _date(day)


def save_course(course: dict, analysis: dict, preferences: dict | None = None,
                re_review: bool = False) -> dict:
    user_id = course.get("user_id", "")
    state = read_state(user_id)
    if state is None:
        raise ValueError("請先完成使用者狀態設定")
    preferences = validate_course_preferences(preferences)
    previous = read_course(user_id, analysis)
    baseline = previous or draft_course(analysis, user_id)
    allowed = {"start_date", "end_date", "course", "grading", "assessments", "weekly_schedule"}
    immutable = set(baseline) - allowed - {"updated_at", "created_at"}
    if re_review and previous:
        immutable.discard("source")
    if set(course) != set(baseline) or any(course[k] != baseline[k] for k in immutable):
        raise ValueError("不可修改識別、來源或建立時間")
    if previous:
        course["created_at"] = previous["created_at"]
    validation_analysis = analysis
    if previous and not re_review and analysis_outdated(previous, analysis):
        validation_analysis = {**analysis, "analysis_id": previous["source"]["analysis_id"],
                               "sources": previous["source"]["sources"]}
    validate_course(course, validation_analysis)
    for old, new in zip(baseline["grading"], course["grading"]):
        if old["weight"]["value"] != new["weight"]["value"]:
            new["weight"].update(status="user_supplied", evidence="使用者覆核修改")
    for old, new in zip(baseline["assessments"], course["assessments"]):
        for name in ("weight", "date", "scope"):
            if old[name]["value"] != new[name]["value"]:
                new[name].update(status="user_supplied", evidence="使用者覆核修改")
    for old, new in zip(baseline["weekly_schedule"], course["weekly_schedule"]):
        if any(old[k] != new[k] for k in ("topics", "chapters", "date_range")):
            new["status"] = "user_supplied"
    course["updated_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    exists = any(item["course_key"] == course["course_key"] for item in state["user_courses"])
    learning = None if exists else build_course_state(user_id, course["course_key"], preferences)
    put_course_bundle(course, learning)
    return course
