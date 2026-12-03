"""User course storage and validation, independent of the browser UI."""
from __future__ import annotations

import argparse
import copy
import logging
import os
import re
from datetime import date, datetime, timezone
from html import unescape
from threading import Lock, Thread
from time import time

from extract import fetch, fill_analysis_chapters, parse_page, parse_sessions, BASE, DEFAULT_MODEL, PERIOD_TIMES
from course_preparation import UNIT_EVIDENCE, prepare_course, grading_total_ok, can_map_week, validate_chapter_fields
from urllib.parse import parse_qs, urlencode, urlparse
from storage import (connection, get_analysis, get_course, get_semester_catalog, get_user_state,
                     put_course_bundle, put_semester_catalog, put_user_state, recheck_analyses, recheck_courses)
from user_state import build_course_state, read_state, validate_course_preferences, validate_user_id, validate_state, StateConflict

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


def _analysis_course(analysis: dict, user_id: str) -> dict:
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    return {"schema_version": "2.0", "user_id": user_id, "course_key": analysis["course_key"],
            "source": {"analysis_id": analysis["analysis_id"], "sources": analysis["sources"]},
            "start_date": analysis["start_date"], "end_date": analysis["end_date"],
            "course": analysis["course"], "grading": analysis["grading"],
            "assessments": analysis["assessments"], "weekly_schedule": analysis["weekly_schedule"],
            **({"warnings": analysis["warnings"]} if analysis.get("warnings") else {}),
            "created_at": now, "updated_at": now}


def draft_course(analysis: dict, user_id: str = USER_ID) -> dict:
    return prepare_course(_analysis_course(analysis, user_id), read_state(user_id) or {})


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
    if value is not None and (not isinstance(value, str) or date.fromisoformat(value).isoformat() != value):
        raise ValueError("日期格式須為 YYYY-MM-DD")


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
    ids = validate_chapter_fields(course)
    for group in (course["grading"], course["assessments"]):
        for item in group:
            weight = item["weight"]
            value = weight["value"]
            if value is not None and (type(value) not in (int, float) or not 0 <= value <= 100):
                raise ValueError("評分比例須在 0–100 之間")
    weights = [x["weight"]["value"] for x in course["grading"]]
    if weights and all(v is not None for v in weights) and not grading_total_ok(weights):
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


def _official_sessions(analysis):
    semester = analysis["course_key"].split("_", 1)[0].replace("-", "")
    catalog = get_semester_catalog(semester, 0)
    if catalog:
        url = next((s["url"] for s in analysis["sources"] if s["role"] == "syllabus"), "")
        serial = parse_qs(urlparse(url).query).get("serialNo", [None])[0]
        if serial:
            for row in catalog[1]:
                if str(row.get("serial_no", "")).lstrip("0") == serial.lstrip("0"):
                    return row
        matches = [row for row in catalog[1] if row.get("code") == analysis["course"]["code"]
                   and (not serial or not row.get("serial_no"))]
        if len(matches) == 1:
            return matches[0]
    return analysis["course"]


_REVIEW_EDIT = {"status": "user_supplied", "evidence": "使用者覆核修改"}


def _review_scalar(new, shown, raw, field):
    """Restore the original input behind an untouched preview before inferring again."""
    meta = field + "_meta"
    if new[field] == shown[field] or (new[field] == raw.get(field) and new.get(meta) == raw.get(meta)):
        new[field] = raw.get(field)
        new.pop(meta, None)
        if meta in raw:
            new[meta] = raw[meta]
    else:
        new[meta] = _REVIEW_EDIT.copy()


def _review_value(new, shown, raw, field):
    value = new[field]["value"]
    if value == shown[field]["value"] or (new[field] == raw[field]):
        new[field] = copy.deepcopy(raw[field])
    else:
        new[field].update(_REVIEW_EDIT)


def _apply_review_edits(course, shown, raw):
    book = course["course"]["textbook"]
    preview_book = shown["course"]["textbook"]
    if book["chapters"] != preview_book["chapters"]:
        book["chapters_meta"] = _REVIEW_EDIT.copy()
    elif "chapters_meta" in preview_book:
        book["chapters_meta"] = preview_book["chapters_meta"].copy()
    for field in ("start_date", "end_date"):
        _review_scalar(course, shown, raw, field)
    for new, preview, source in zip(course["grading"], shown["grading"], raw["grading"]):
        _review_value(new, preview, source, "weight")
    previews = {item["id"]: item for item in shown["assessments"]}
    sources = {item["id"]: item for item in raw["assessments"]}
    for item in course["assessments"]:
        preview = previews.get(item["id"])
        if preview is None:
            continue
        source = sources.get(item["id"])
        if source is None:
            # A grading-derived exam has no source date or independent weight.
            source = {**preview, "weight": {**preview["weight"], "value": None},
                      "date": {"value": None, "week": None, "status": "estimated",
                               "evidence": "待依開課日及上課時段推算"}}
        for field in ("weight", "date", "scope"):
            _review_value(item, preview, source, field)
    source_weeks = {row["week"]: row for row in raw["weekly_schedule"]}
    preview_weeks = {row["week"]: row for row in shown["weekly_schedule"]}
    for new in course["weekly_schedule"]:
        week = new["week"]
        if week in source_weeks:
            preview = preview_weeks[week]
            _review_scalar(new, preview, source_weeks[week], "date_range")
            if new["chapters"] != preview["chapters"]:
                new["chapters_meta"] = _REVIEW_EDIT.copy()
            elif "chapters_meta" in preview:
                new["chapters_meta"] = preview["chapters_meta"].copy()
            if (new.get("date_range_meta", {}).get("status") == "user_supplied"
                    or any(new[k] != preview[k] for k in ("topics", "chapters"))):
                new["status"] = "user_supplied"
                if "evidence" in new:
                    new["evidence"] = _REVIEW_EDIT["evidence"]


def save_course(course: dict, analysis: dict, preferences: dict | None = None,
                re_review: bool = False, replaced_activities: list | None = None) -> dict:
    user_id = course.get("user_id", "")
    state = read_state(user_id)
    if state is None:
        raise ValueError("請先完成使用者狀態設定")
    preferences = validate_course_preferences(preferences)
    previous = read_course(user_id, analysis)
    course = copy.deepcopy(course)
    raw = previous if previous and not re_review else _analysis_course(analysis, user_id)
    baseline = prepare_course(raw, state)
    allowed = {"start_date", "end_date", "course", "grading", "assessments", "weekly_schedule"}
    derived = {"readiness", "start_date_meta", "end_date_meta"}
    immutable = set(baseline) - allowed - derived - {"updated_at", "created_at"}
    if set(course) - derived != set(baseline) - derived or any(course[k] != baseline[k] for k in immutable):
        raise ValueError("不可修改識別、來源或建立時間")
    if previous:
        course["created_at"] = previous["created_at"]
    validation_analysis = analysis
    if previous and not re_review and analysis_outdated(previous, analysis):
        validation_analysis = {**analysis, "analysis_id": previous["source"]["analysis_id"],
                               "sources": previous["source"]["sources"]}
    official = _official_sessions(analysis)
    course["course"].update(sessions=official.get("sessions", []), sessions_raw=official.get("sessions_raw", ""))
    _apply_review_edits(course, baseline, raw)
    validate_course(course, validation_analysis)
    # A concurrent semester save may have changed the calendar since the preview.
    with connection(immediate=True) as db:
        state = get_user_state(user_id, db)
        # Commit the confirmed activity replacement together with the reviewed course.
        if replaced_activities:
            activities = state["user"].get("fixed_activities", [])
            if any(item not in activities for item in replaced_activities):
                raise StateConflict("固定行程已變更，請重新確認要取代的行程")
            state["user"]["fixed_activities"] = [item for item in activities if item not in replaced_activities]
            validate_state(state, user_id, state)
            state["user"]["updated_at"] = datetime.now(timezone.utc).isoformat()
            put_user_state(state, db)
        course = prepare_course(course, state)
        course["updated_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
        exists = any(item["course_key"] == course["course_key"] for item in state["user_courses"])
        learning = None if exists else build_course_state(user_id, course["course_key"], preferences)
        put_course_bundle(course, learning, db)
    return course


def _chapter_summary(document):
    book = document["course"]["textbook"]
    source = "units" if book.get("chapters_meta", {}).get("evidence") == UNIT_EVIDENCE or not book["chapters"] else "textbook"
    print(f"{document.get('user_id', 'analysis')} {document['course_key']} {source} {len(book['chapters'])}")


def _prepare_from_analysis(course, state, analysis):
    book = course["course"]["textbook"]
    if analysis and not book["chapters"] and book.get("chapters_meta", {}).get("status") not in ("confirmed", "user_supplied"):
        shared = analysis["course"]["textbook"]
        weeks = {r["week"]: r for r in analysis["weekly_schedule"]}
        rows = course["weekly_schedule"]
        if (shared["chapters"] and all(book.get(k) == shared.get(k) for k in ("title", "edition", "authors"))
                and len(weeks) == len(rows) and all(r["week"] in weeks and r["topics"] == weeks[r["week"]]["topics"]
                    and not r["chapters"] and can_map_week(r) for r in rows)):
            course.pop("readiness", None)
            book["chapters"] = copy.deepcopy(shared["chapters"])
            if "chapters_meta" in shared:
                book["chapters_meta"] = shared["chapters_meta"].copy()
            for row in rows:
                source = weeks[row["week"]]
                row["chapters"] = list(source["chapters"])
                if "chapters_meta" in source:
                    row["chapters_meta"] = source["chapters_meta"].copy()
    prepared = prepare_course(course, state)
    _chapter_summary(prepared)
    return prepared


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="重新檢查已儲存個人課程的排程資料")
    parser.add_argument("--recheck", action="store_true", required=True)
    parser.add_argument("--user", help="只處理指定使用者的課程")
    args = parser.parse_args()
    if args.user is not None:
        validate_user_id(args.user)
    def fill_analysis(analysis):
        fill_analysis_chapters(analysis, os.getenv("GROQ_API_KEY", ""), analysis.get("model") or DEFAULT_MODEL)
        _chapter_summary(analysis)

    recheck_analyses(fill_analysis, args.user)
    count = recheck_courses(_prepare_from_analysis, args.user, with_analysis=True)
    print(f"已重新檢查 {count} 門課程")
