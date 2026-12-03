"""NCU syllabus -> syllabus_analysis.json. Python standard library only."""

from __future__ import annotations

import argparse
import copy
import http.cookiejar
import hashlib
import json
import logging
import os
import re
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import unicodedata
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from html.parser import HTMLParser

from course_preparation import fill_chapters, grading_total_ok, topic_title, validate_chapter_fields

BASE = "https://cis.ncu.edu.tw"
DEFAULT_MODEL = "openai/gpt-oss-20b"
SCHEMA_VERSION = "2.0"
MAX_REGENERATIONS = 3
GROQ_COMPLETION_TOKENS = 4600
GROQ_MIN_COMPLETION_TOKENS = 1800
GROQ_TOKEN_HEADROOM = 256
PERIOD_ORDER = "1234Z56789ABCDEF"
# NCU official timetable: https://pdc.adm.ncu.edu.tw/Course/course/COUR_U.pdf
PERIOD_TIMES = {
    "1": ("08:00", "08:50"), "2": ("09:00", "09:50"),
    "3": ("10:00", "10:50"), "4": ("11:00", "11:50"),
    "Z": ("12:00", "12:50"), "5": ("13:00", "13:50"),
    "6": ("14:00", "14:50"), "7": ("15:00", "15:50"),
    "8": ("16:00", "16:50"), "9": ("17:00", "17:50"),
    "A": ("18:00", "18:50"), "B": ("19:00", "19:50"),
    "C": ("20:00", "20:50"), "D": ("21:00", "21:50"),
    "E": ("22:00", "22:50"), "F": ("23:00", "23:50"),
}
WEEKDAYS = {"Mon": 1, "Tue": 2, "Wed": 3, "Thu": 4, "Fri": 5, "Sat": 6, "Sun": 7}
WEEKLY_WARNING = "課綱未列出各週主題，週次內容為推估"
logger = logging.getLogger(__name__)


class WeeklyScheduleError(ValueError):
    """The model's weekly schedule can be rebuilt from the syllabus."""


class WeeklyTopicError(WeeklyScheduleError):
    """Only the inferred topic list or its distribution failed validation."""


class TableParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.rows: list[list[dict[str, str]]] = []
        self.row: list[dict[str, str]] | None = None
        self.cell: dict[str, str] | None = None
        self.cell_spans: list[str] = []
        self.links: list[dict[str, str]] = []
        self.link: dict[str, str] | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr = dict(attrs)
        if tag == "br" and self.cell is not None:
            self.append_cell_text(" ")
        elif tag == "tr":
            self.row = []
        elif tag in {"td", "th"} and self.row is not None:
            self.cell = {"text": "", "plain_text": "", "english": "", "note": ""}
            self.cell_spans.clear()
        elif tag == "span" and self.cell is not None:
            classes = set((attr.get("class") or "").split())
            parent = self.cell_spans[-1] if self.cell_spans else "plain_text"
            field = parent
            if "engclass" in classes:
                field = "english"
            elif classes & {"notice", "descript"}:
                field = "note"
            if field != parent and self.cell[field]:
                self.cell[field] += " "
            self.cell_spans.append(field)
        elif tag == "a" and self.cell is not None:
            self.link = {"text": "", "href": attr.get("href") or "", "onclick": attr.get("onclick") or ""}

    def append_cell_text(self, data: str) -> None:
        if self.cell is not None:
            self.cell["text"] += data
            field = self.cell_spans[-1] if self.cell_spans else "plain_text"
            self.cell[field] += data

    def handle_data(self, data: str) -> None:
        self.append_cell_text(data)
        if self.link is not None:
            self.link["text"] += data

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self.link is not None:
            self.links.append(self.link)
            self.link = None
        elif tag == "span" and self.cell_spans:
            self.cell_spans.pop()
        elif tag in {"td", "th"} and self.cell is not None and self.row is not None:
            for field, value in self.cell.items():
                self.cell[field] = " ".join(value.split())
            self.row.append(self.cell)
            self.cell = None
        elif tag == "tr" and self.row is not None:
            self.rows.append(self.row)
            self.row = None


def fetch(url: str, opener=None) -> str:
    request = urllib.request.Request(url, headers={"User-Agent": "CourseSyllabusExtractor/0.1 (student project)", "Accept": "text/html", "Accept-Language": "zh-TW,zh;q=0.9"})
    context = ssl.create_default_context()
    # Python 3.13 enables OpenSSL's X509_STRICT by default. NCU's certificate
    # chain omits Subject Key Identifier, which strict mode rejects. Keep CA,
    # hostname, expiry, and certificate-chain verification enabled.
    if urllib.parse.urlparse(url).hostname == "cis.ncu.edu.tw":
        context.verify_flags &= ~ssl.VERIFY_X509_STRICT
    if opener is None:
        opener = urllib.request.build_opener(urllib.request.HTTPSHandler(context=context))
    with opener.open(request, timeout=25) as response:
        content_type = response.headers.get_content_charset() or "utf-8"
        return response.read().decode(content_type, errors="replace")


def parse_page(html: str) -> TableParser:
    parser = TableParser()
    parser.feed(html)
    return parser


def source_data(semester: str, serial_no: str) -> tuple[dict, dict, str, str]:
    if not re.fullmatch(r"\d{4}", semester) or not re.fullmatch(r"\d+", serial_no):
        raise ValueError("學期須為四位數（例如 1151），序號須為數字")
    syllabus_url = f"{BASE}/Course/main/query/byKeywords?" + urllib.parse.urlencode({"serialNo": serial_no, "outline": serial_no, "semester": semester})
    context = ssl.create_default_context()
    context.verify_flags &= ~ssl.VERIFY_X509_STRICT
    opener = urllib.request.build_opener(
        urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
        urllib.request.HTTPSHandler(context=context),
    )
    def syllabus_fields(url: str) -> dict[str, str]:
        def read() -> dict[str, str]:
            return {row[0]["text"]: row[1]["text"] for row in parse_page(fetch(url, opener)).rows if len(row) == 2}

        fields = read()
        if "Instructor" in fields and "授課教師" not in fields:
            fetch(f"{BASE}/Course/main/lang", opener)
            fields = read()
        return fields

    def serial_matches(value: str | None, expected: str) -> bool:
        return bool(value and value.isdecimal() and int(value) == int(expected))

    def matching_rows(page: TableParser) -> list[list[dict[str, str]]]:
        return [row for row in page.rows if row and row[0]["text"].split()
                and serial_matches(row[0]["text"].split()[0], serial_no)]

    fields = syllabus_fields(syllabus_url)
    page_serial = field_value(fields, "流水號", "Serial No.")
    page_semester = field_value(fields, "學期", "Semester")
    shared = not serial_matches(page_serial, serial_no) or page_semester != semester

    year, term = semester[:3], semester[3]
    search_url = f"{BASE}/Course/main/query/byKeywords?" + urllib.parse.urlencode({
        "year": year, "fall_spring": term, "selectDept": "", "keyword": str(int(serial_no)) if shared else serial_no,
        "week": "", "day": "", "crs_lang_no": "0", "query": "查詢",
    })
    search_page = parse_page(fetch(search_url, opener))
    matching = matching_rows(search_page)
    if shared and matching:
        for link in search_page.links:
            target = re.search(r"""open_outline\(['"]([^'"]+)['"]\)""", link["onclick"])
            url = urllib.parse.urlparse(target[1] if target else link["href"])
            if url.scheme or url.netloc or url.path != "/Course/main/query/byKeywords":
                continue
            params = urllib.parse.parse_qs(url.query)
            outline = params.get("outline", [""])[0]
            if (params.get("semester") != [semester] or not outline.isdecimal()
                    or not serial_matches(params.get("serialNo", [""])[0], serial_no)):
                continue
            syllabus_url = BASE + url.path + "?" + urllib.parse.urlencode({
                "serialNo": serial_no, "outline": outline, "semester": semester,
            })
            fields = syllabus_fields(syllabus_url)
            page_serial = field_value(fields, "流水號", "Serial No.")
            page_semester = field_value(fields, "學期", "Semester")
            if serial_matches(page_serial, outline) and page_semester == semester:
                break
        else:
            matching = []
    if shared and not matching:
        raise ValueError(f"課綱頁識別不符：預期學期 {semester}、序號 {serial_no}；"
                         f"頁面回傳學期 {page_semester or '未取得'}、序號 {page_serial or '未取得'}")

    search_fields: dict[str, str] = {}
    if matching:
        row = matching[0]
        if len(row) >= 5:
            search_fields["course_code_and_serial"] = row[0]["text"]
            search_fields["course_name"] = row[1]["text"]
            search_fields["instructor"] = row[2]["text"]
            search_fields["credits"] = row[3]["text"]
            search_fields["session"] = row[4]["text"]
            if shared:
                search_fields["section_code"] = row[0]["text"].split(maxsplit=1)[1]
    return fields, search_fields, syllabus_url, search_url


def field_value(fields: dict[str, str], chinese: str, english: str) -> str | None:
    return fields.get(chinese) or fields.get(english)


def teaching_weeks(fields: dict[str, str]) -> int | None:
    raw = field_value(fields, "授課週數", "Teaching Weeks")
    if not raw:
        return None
    match = re.search(r"\d+", raw)
    if not match:
        return None
    return int(match.group()) or None


def explicitly_scheduled_weeks(fields: dict[str, str]) -> set[int]:
    # Exam dates and grading notes may mention a week without giving its lesson plan.
    schedule_keys = {"授課進度", "每週進度", "授課內容", "Teaching Schedule",
                     "Weekly Schedule", "Course Schedule", "Teaching Content"}
    content = unicodedata.normalize("NFKC", " ".join(value for key, value in fields.items() if key in schedule_keys))
    patterns = (
        r"第\s*(\d+)\s*(?:週?\s*[-–—~至到]\s*第?\s*(\d+)\s*)?週",
        r"\b(?:weeks?\s*|W)(\d+)\b(?:\s*[-–—~]\s*(?:weeks?\s*|W)?(\d+)\b)?",
    )
    weeks = set()
    for pattern in patterns:
        for first, last in re.findall(pattern, content, flags=re.IGNORECASE):
            start, end = int(first), int(last or first)
            if 1 <= start <= end <= 53:
                weeks.update(range(start, end + 1))
    return weeks


def parse_sessions(raw: str) -> list[dict]:
    """Convert NCU period codes to occupied time ranges, including short breaks."""
    sessions = []
    for part in re.split(r"\s*[,;；，]\s*|\s+(?=(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[1-9ZA-F]+/)", raw.strip(), flags=re.IGNORECASE):
        part = re.sub(r"\s*\([^)]*\)\s*$", "", part).strip()
        match = re.fullmatch(r"(Mon|Tue|Wed|Thu|Fri|Sat|Sun)([1-9ZA-F]+)/([^/]+)", part, re.IGNORECASE)
        if not match:
            raise ValueError(f"無法辨識上課時段：{part}")
        day, codes, room = match.groups()
        codes = codes.upper()
        if len(set(codes)) != len(codes) or any(code not in PERIOD_ORDER for code in codes):
            raise ValueError(f"上課節次重複或未知：{codes}")
        indexes = [PERIOD_ORDER.index(code) for code in codes]
        if indexes != sorted(indexes):
            raise ValueError(f"上課節次順序錯誤：{codes}")
        room = room.strip()
        if not room:
            raise ValueError("缺少上課教室")
        groups = [[codes[0]]]
        for previous, code in zip(codes, codes[1:]):
            if PERIOD_ORDER.index(code) == PERIOD_ORDER.index(previous) + 1:
                groups[-1].append(code)
            else:
                groups.append([code])
        for group in groups:
            sessions.append({"weekday": WEEKDAYS[day.title()],
                             "start_time": PERIOD_TIMES[group[0]][0],
                             "end_time": PERIOD_TIMES[group[-1]][1], "room": room})
    return sessions


def model_schema() -> dict:
    # Keep the model's task small. Deterministic identity fields are filled by Python.
    nullable_string = {"type": ["string", "null"]}
    evidence_value = lambda value: {"type": "object", "properties": {
        "value": value, "status": {"type": "string", "enum": ["confirmed", "estimated"]},
        "evidence": {"type": "string"}}, "required": ["value", "status", "evidence"], "additionalProperties": False}
    return {"type": "object", "properties": {
        "textbook": {"type": "object", "properties": {
            "title": nullable_string, "authors": {"type": "array", "items": {"type": "string"}},
            "edition": {"type": ["integer", "null"]},
            "chapters": {"type": "array", "items": {"type": "object", "properties": {
                "id": {"type": "string"}, "title": {"type": "string"}},
                "required": ["id", "title"], "additionalProperties": False}},
        }, "required": ["title", "authors", "edition", "chapters"], "additionalProperties": False},
        "grading": {"type": "array", "items": {"type": "object", "properties": {
            "category": {"type": "string"}, "weight": evidence_value({"type": ["number", "null"]})},
            "required": ["category", "weight"], "additionalProperties": False}},
        "assessments": {"type": "array", "items": {"type": "object", "properties": {
            "id": {"type": "string"}, "type": {"type": "string"}, "title": {"type": "string"},
            "weight": evidence_value({"type": ["number", "null"]}),
            "date": {"type": "object", "properties": {
                "value": nullable_string, "week": {"type": ["integer", "null"]},
                "status": {"type": "string", "enum": ["confirmed", "estimated"]}, "evidence": {"type": "string"}},
                "required": ["value", "week", "status", "evidence"], "additionalProperties": False},
            "scope": evidence_value({"type": "array", "items": {"type": "string"}}),
            "note": nullable_string},
            "required": ["id", "type", "title", "weight", "date", "scope", "note"], "additionalProperties": False}},
        "source_topics": {"type": "array", "items": {"type": "string"}},
        "weekly_schedule": {"type": "array", "items": {"type": "object", "properties": {
            "week": {"type": "integer"}, "date_range": {"type": "array", "items": {"type": "string"}},
            "topics": {"type": "array", "items": {"type": "string"}},
            "chapters": {"type": "array", "items": {"type": "string"}},
            "status": {"type": "string", "enum": ["confirmed", "estimated"]}},
            "required": ["week", "date_range", "topics", "chapters", "status"], "additionalProperties": False}},
    }, "required": ["textbook", "grading", "assessments", "source_topics", "weekly_schedule"], "additionalProperties": False}


def call_groq(fields: dict, search_fields: dict, api_key: str, model: str,
              feedback: str | None = None) -> dict:
    if not api_key:
        raise ValueError("請提供 Groq API key，或設定 GROQ_API_KEY 環境變數")
    system = ("Extract syllabus facts and create a clearly estimated weekly study-planning outline. Return JSON matching the schema. "
              "Never invent calendar dates, grading weights, textbook chapters, assessments, or textbook authors. For missing values use null or []. "
              "For date objects with no date, use value:null, week:null, status:estimated, evidence explaining absence. "
              "Keep combined grading categories combined (e.g. HWs+mini-tests 30%); do not split them. "
              "Confirmed requires an exact source quote in evidence. Estimated requires a clear derivation. "
              "Do not treat general teaching topics as textbook chapter IDs. If the textbook has no explicit chapter list, every assessment scope.value and weekly chapters must be []. "
              "If Teaching Weeks states N, return exactly N weekly_schedule entries numbered 1 through N. "
              "First list the explicitly stated teaching topics in source_topics, copying their wording and order. "
              "Without a list, copy topic phrases verbatim in order from the teaching content or course objectives. "
              "Distribute every source topic across all N weeks in order. Each week must have a nonempty topic. "
              "Allocate each source topic either floor(N/M) or ceil(N/M) weeks when M topics fit N weeks; you decide which topics receive the extra weeks. "
              "If one source topic occupies multiple consecutive weeks, label its entries with the original text plus （1）, （2）, etc. "
              "Do not add review, practice, extensions, or other invented activities. If there are more topics than weeks, group adjacent topics in a week. "
              "If some weeks are explicitly scheduled, preserve those exact weeks as confirmed and distribute topics only into the missing weeks. "
              "Mark a week confirmed only if the syllabus assigns its topic to that week, including a stated range such as Weeks 2-4. Mark every inferred week estimated. "
              "A week mentioned only for an exam or grading is not a confirmed teaching topic week. "
              "When no confirmed calendar dates are supplied, set every date_range to []. "
              "Do not invent textbook chapter IDs; use chapters:[] when no matching chapter list exists. "
              "If Teaching Weeks is missing, include only explicitly numbered weeks, with no invented total. "
              "Only include assessments explicitly mentioned. Output JSON only.")
    return _groq_json(api_key, model, "syllabus_extraction", model_schema(), system, {
        "syllabus_fields": {key: value for key, value in fields.items() if value},
        "search_result": {key: value for key, value in search_fields.items() if value},
    }, feedback)


def _groq_json(api_key, model, name, schema, system, payload, feedback):
    body = {"model": model, "temperature": 0, "max_completion_tokens": GROQ_COMPLETION_TOKENS, "messages": [
        {"role": "system", "content": system},
        {"role": "user", "content": json.dumps(payload, ensure_ascii=False)},
    ], "response_format": {"type": "json_schema", "json_schema": {
        "name": name, "strict": True, "schema": schema}}}
    if model in {"openai/gpt-oss-20b", "openai/gpt-oss-120b"}:
        body["reasoning_effort"] = "low"
    if feedback:
        body["messages"].append({"role": "user", "content":
            f"The previous generation failed validation: {feedback}. Regenerate the complete JSON using only the supplied source."})
    try:
        from groq import Groq, APIConnectionError, APIStatusError
    except ImportError as exc:
        raise RuntimeError("請先安裝 Groq 官方套件：python -m pip install groq") from exc
    client = Groq(api_key=api_key, timeout=90.0, max_retries=0)
    rate_retries = 0
    size_retried = False
    while True:
        try:
            response = client.chat.completions.create(**body)
            break
        except APIStatusError as exc:
            detail = str(exc)
            if exc.status_code == 413:
                token_counts = re.search(r"Limit\s+([\d,]+)\s*,\s*Requested\s+([\d,]+)", detail, re.IGNORECASE)
                if token_counts and not size_retried:
                    limit, requested = (int(value.replace(",", "")) for value in token_counts.groups())
                    budget = body["max_completion_tokens"] - (requested - limit) - GROQ_TOKEN_HEADROOM
                    if GROQ_MIN_COMPLETION_TOKENS <= budget < body["max_completion_tokens"]:
                        body["max_completion_tokens"] = budget
                        size_retried = True
                        continue
                raise RuntimeError("這份課綱超過 Groq 的單次 token 額度，需要分段分析。已保留原課表。") from exc
            if exc.status_code == 429:
                if rate_retries == 3:
                    raise RuntimeError("Groq 每分鐘 token 額度仍不足；自動等待重試 3 次後失敗，請稍後再試") from exc
                match = re.search(r"Please try again in\s+([\d.]+)s", detail, re.IGNORECASE)
                delay = min(max(float(match.group(1)) if match else 15.0, 1.0) + 1.0, 60.0)
                rate_retries += 1
                time.sleep(delay)
                continue
            if exc.status_code == 403 and "1010" in detail:
                raise RuntimeError("Groq 的 Cloudflare 拒絕了此程式連線（403／1010）。已改用 Groq 官方 Python 套件；若仍出現此錯誤，請聯絡 Groq 支援並提供錯誤代碼。") from exc
            if exc.status_code == 400 and ("json_validate_failed" in detail or "Generated JSON does not match" in detail):
                message = re.search(r"['\"]message['\"]\s*:\s*['\"]([^'\"]+)", detail)
                reason = message.group(1) if message else detail
                if "max completion tokens reached" in reason:
                    raise ValueError("Groq 輸出達 token 上限，JSON 被截斷；課綱內容可能需要分段生成") from exc
                raise ValueError(f"Groq 的 JSON 不符合格式：{reason[:240]}") from exc
            logger.exception("Groq HTTP %s", exc.status_code)
            raise RuntimeError("課綱分析服務暫時無法完成請求，請稍後重試") from exc
        except APIConnectionError as exc:
            logger.exception("Groq request failed")
            raise RuntimeError("無法連線至課綱分析服務，請稍後重試") from exc
    content = response.choices[0].message.content
    if not content:
        raise ValueError("Groq 沒有回傳 JSON 內容")
    return json.loads(content)


def _chapter_mapping(response, weeks):
    if not isinstance(response, dict) or set(response) != {"chapters", "weeks"}:
        raise ValueError("Expected chapters and weeks")
    chapters, rows = response["chapters"], response["weeks"]
    if not isinstance(chapters, list) or not isinstance(rows, list):
        raise ValueError("Expected two lists")
    ids = set()
    for c in chapters:
        if (not isinstance(c, dict) or set(c) != {"id", "title"} or not isinstance(c["id"], str)
                or not re.fullmatch(r"Ch[1-9]\d*", c["id"]) or c["id"] in ids
                or not isinstance(c["title"], str) or not c["title"].strip()):
            raise ValueError("Expected unique numbered chapter IDs and titles")
        ids.add(c["id"])
    topics = {r["week"]: r["topics"] for r in weeks if r["topics"]}
    by_week = {}
    for row in rows:
        if not isinstance(row, dict) or set(row) != {"week", "chapters"}:
            raise ValueError("Invalid week mapping")
        week, assigned = row["week"], row["chapters"]
        if (type(week) is not int or week not in topics or week in by_week or not isinstance(assigned, list)
                or not assigned or any(not isinstance(c, str) or c not in ids for c in assigned)
                or len(set(assigned)) != len(assigned)):
            raise ValueError("Each teaching week needs a unique list of existing IDs")
        by_week[week] = assigned
    if by_week.keys() != topics.keys() or {c for assigned in by_week.values() for c in assigned} != ids:
        raise ValueError("Map all teaching weeks and use every listed chapter")
    for c in chapters:
        relevant = {topic_title(t) for w in topics if c["id"] in by_week[w] for t in topics[w]}
        if not any(re.fullmatch(r".+\s*[(（]" + re.escape(t) + r"[)）]", c["title"].strip()) for t in relevant):
            raise ValueError("End each chapter title with a matching syllabus topic in parentheses")
    return chapters, by_week


def fill_analysis_chapters(result, api_key="", model=DEFAULT_MODEL):
    book = result["course"]["textbook"]
    weeks = [{"week": r["week"], "topics": r["topics"]} for r in result["weekly_schedule"] if r["topics"]]
    mapping = None
    if (api_key and weeks and (book.get("title") or "").strip() and not book["chapters"]
            and book.get("chapters_meta", {}).get("status") not in ("confirmed", "user_supplied")):
        fields = model_schema()["properties"]
        schema = {"type": "object", "additionalProperties": False, "required": ["chapters", "weeks"],
                  "properties": {"chapters": fields["textbook"]["properties"]["chapters"],
                                 "weeks": {"type": "array", "items": {"type": "object", "additionalProperties": False,
                                           "properties": {"week": {"type": "integer"}, "chapters": {
                                               "type": "array", "items": {"type": "string"}}},
                                           "required": ["week", "chapters"]}}}}
        prompt = ("Map the supplied teaching topics to chapters of this textbook and edition. "
                  "Include only chapters covered by these weeks. Use actual chapter numbers as Ch3 etc. "
                  "Each title must be '<chapter title> (<matching topic>)'. Copy one assigned topic in its "
                  "original syllabus language, omitting its trailing part number. Map every supplied week.")
        feedback = None
        for attempt in range(MAX_REGENERATIONS + 1):
            try:
                response = _groq_json(api_key, model, "chapter_mapping", schema, prompt,
                                      {"textbook": book, "weeks": weeks}, feedback)
                mapping = _chapter_mapping(response, weeks)
                break
            except (ValueError, TypeError, KeyError) as exc:
                feedback = str(exc)[:300]
                logger.warning("Chapter mapping %s attempt %d: %s", result["course_key"], attempt + 1, feedback)
            except Exception as exc:
                logger.warning("Chapter mapping unavailable for %s; using units (%s)", result["course_key"], type(exc).__name__)
                break
    fill_chapters(result, mapping)


_PERCENT = re.compile(r"(?<![\d.-])(\d+(?:\.\d+)?)\s*(?:%|percent\b)", re.I)


def _weight_source(text, labels, category, evidence):
    # Bound a category by the next named category, even when evidence quotes the whole rubric.
    pattern = "|".join(re.escape(s) + (r"(?![a-z])" if s[-1].isascii() and s[-1].isalpha() else "")
                       for s in labels)
    matches = list(re.finditer(pattern, text, re.I)) if pattern else []
    for i, match in enumerate(matches):
        if match[0].casefold() == category.casefold():
            end = next((m.start() for m in matches[i + 1:] if m[0].casefold() != category.casefold()), len(text))
            return text[match.start():end].strip()
    # Translated labels often retain a verbatim excerpt in the model's evidence.
    parts = re.split(r'["“”]|(?:評量配分比重|Grading)\s*:', evidence)
    for part in reversed(parts):
        part = part.strip()
        mentioned = {m[0].casefold() for m in re.finditer(pattern, part, re.I)} if pattern else set()
        if _PERCENT.search(part) and part in text and len(mentioned) <= 1:
            return part
    return ""


def _weight_terms(source):
    # Fold only connected terms. In "30% * 2 = 60% + final 35%" the subtotal counts once.
    matches = list(_PERCENT.finditer(source))
    literals, terms = [], []
    total = Decimal(0)
    for i, match in enumerate(matches):
        end = matches[i + 1].start() if i + 1 < len(matches) else len(source)
        gap = source[match.end():end].strip()
        term = Decimal(match[1])
        literals.append(term)
        product = re.match(r"[*×x]\s*(\d+)\b", gap, re.I)
        if product:
            term *= int(product[1])
            gap = gap[product.end():].strip()
        total += term
        terms.append(match[0] + (f" × {product[1]}" if product else ""))
        if gap == "=" and i + 1 < len(matches):
            if term != Decimal(matches[i + 1][1]):
                return literals, total, ""
            # The next percentage replaces this product with its printed subtotal.
            total -= term
            terms.pop()
        elif not re.fullmatch(r"[,、]|\+\s*[^\d%+]*", gap):
            break
    return literals, total, " + ".join(terms)


def _check_weights(result, fields):
    text = unicodedata.normalize("NFKC", field_value(fields, "評量配分比重", "Grading") or "")
    grading = result["grading"]
    labels = {unicodedata.normalize("NFKC", g["category"]) for g in grading if g["category"]}
    warnings = result.setdefault("warnings", [])
    for item in grading + result["assessments"]:
        weight = item.get("weight")
        if not weight or weight["value"] is None:
            continue
        value = weight["value"]
        category = unicodedata.normalize("NFKC", item.get("category") or item.get("title") or item.get("id") or "未命名項目")
        names = [category]
        boundaries = labels
        if "category" not in item:
            exam_names = r"midterm|final|期中考試?|期末考試?"
            names += re.findall(exam_names, category, re.I)
            names += sorted((s for s in labels if s.casefold() in category.casefold()), key=len, reverse=True)
            boundaries = labels.union(re.findall(exam_names, text, re.I))
        label = next((s for s in names if s.casefold() in text.casefold()), category)
        source = _weight_source(text, sorted(boundaries | {label}, key=len, reverse=True), label,
                                unicodedata.normalize("NFKC", weight["evidence"]))
        if type(value) in (int, float) and 0 <= value <= 100:
            number = Decimal(str(value))
            literals, total, expression = _weight_terms(source)
            if number in literals:
                if "category" in item:
                    weight["evidence"] = source
                continue
            if expression and total == number:
                reason = f"{category} 依課綱配分推算：{expression} = {value}%"
                weight.update(status="estimated", evidence=f"{reason}（原文：{source}）")
                warnings.append(reason)
                continue
        reason = f"{category} 的配分 {value}% 無法由課綱評分原文核對，配分留空"
        weight.update(value=None, status="estimated", evidence=reason)
        warnings.append(reason)
    values = [g["weight"]["value"] for g in grading]
    total = sum(Decimal(str(v)) for v in values if v is not None)
    if values and abs(total - 100) > Decimal("0.01"):
        warnings.append(f"已知評分比例加總不等於 100（合計 {total}%），請覆核")


def _separate_lab_rubric(result, fields):
    # Some lecture syllabi also quote the separately graded lab course.
    text = unicodedata.normalize("NFKC", field_value(fields, "評量配分比重", "Grading") or "")
    heading, sep, body = text.partition(":")
    name = unicodedata.normalize("NFKC", result["course"]["name"] or "")
    if not sep or not heading.strip() or not name.startswith(heading.strip()):
        return
    lab = re.search(r"(?<=\s)([^\s:]*?(?:實習|實驗)(?:課程|課)?)\s*:?\s+", body)
    if not lab:
        return
    lecture_text, lab_text = body[:lab.start()], body[lab.start():]
    sections = [{}, {}]
    for key, label in (("grading", "category"), ("assessments", "title")):
        sections[0][key], sections[1][key] = [], []
        for row in result[key]:
            # Require unambiguous source wording, independent of the order of model rows.
            parts = [row[label], *re.split(r'["“”]|(?:評量配分比重|Grading)\s*:', row["weight"]["evidence"])]
            hits = [any(p.strip() and p.strip() in s for p in parts) for s in (lecture_text, lab_text)]
            if sum(hits) != 1:
                return
            sections[hits.index(True)][key].append(row)
    if any(not grading_total_ok([r["weight"]["value"] for r in group["grading"]]) for group in sections):
        return
    result.update(sections[0])
    result["related_rubric"] = {"name": lab[1], **sections[1]}
    result["warnings"].append(f"原文分列「{heading.strip()}」與「{lab[1]}」兩套 100% 配分，"
                              f"排程採用本課「{heading.strip()}」，實習配分另存於分析供覆核")


def _check_assessments(result, fields, chapter_ids):
    clauses = re.split(r"[\n;。；，,]", unicodedata.normalize("NFKC", "\n".join(fields.values())).casefold())
    weeks = teaching_weeks(fields)
    for item in result["assessments"]:
        name = item.get("title") or item["id"]
        scope = item["scope"]
        valid = [chapter for chapter in scope["value"] if chapter in chapter_ids]
        if valid != scope["value"]:
            reason = f"{name} 的評量範圍引用不存在的教材章節，已移除無法核對的章節"
            scope.update(value=valid, status="estimated", evidence=reason)
            result["warnings"].append(reason)
        when = item.get("date")
        if not when or (when["value"] is None and when["week"] is None):
            continue
        names = [name.casefold(), item["id"].casefold()]
        for aliases in (("midterm", "期中"), ("final", "期末"), ("quiz", "小考")):
            if any(alias in name.casefold() for alias in aliases):
                names.extend(aliases)
        source = "\n".join(s for s in clauses if any(label and label in s for label in names))
        day, week = when["value"], when["week"]
        if day is not None:
            try:
                parsed = date.fromisoformat(day)
                date_pattern = rf"(?<!\d){parsed.year}[-/年]0?{parsed.month}[-/月]0?{parsed.day}(?!\d)"
                valid_day = parsed.isoformat() == day and re.search(date_pattern, source)
            except (ValueError, TypeError):
                valid_day = False
            if not valid_day:
                reason = f"{name} 的評量日期 {day} 無法由課綱核對，日期留空"
                when.update(value=None, status="estimated", evidence=reason)
                result["warnings"].append(reason)
        if week is not None and (type(week) is not int or not 1 <= week <= (weeks or 53)
                or not re.search(rf"第\s*{week}\s*週|\b(?:weeks?\s*|W){week}\b", source, re.I)):
            reason = f"{name} 的評量週次 {week} 無法由課綱核對，週次留空"
            when["week"] = None
            if when["value"] is not None:
                when["week_meta"] = {"status": "estimated", "evidence": reason}
            else:
                when.update(status="estimated", evidence=reason)
            result["warnings"].append(reason)
        if when["value"] is None and when["status"] == "confirmed":
            if when["week"] is not None:
                when["week_meta"] = {"status": "confirmed", "evidence": when["evidence"]}
            reason = f"{name} 缺少確切日期，待依學期日期推估"
            when.update(status="estimated", evidence=reason)
            result["warnings"].append(reason)


def validate(result: dict, fields: dict, source_topics: list[str] | None = None) -> None:
    required = {"schema_version", "analysis_id", "course_key", "sources", "model", "created_at", "start_date", "end_date", "course", "grading", "assessments", "weekly_schedule"}
    if not required <= result.keys():
        raise ValueError(f"缺少欄位：{sorted(required - result.keys())}")
    if not isinstance(result["sources"], list) or not result["sources"]:
        raise ValueError("sources 必須是非空清單")
    chapter_ids = validate_chapter_fields(result)
    weeks = result["weekly_schedule"]
    total = teaching_weeks(fields)
    numbers = [item["week"] for item in weeks]
    if len(set(numbers)) != len(numbers):
        raise WeeklyScheduleError("weekly_schedule 的週次重複")
    if total is not None and numbers != list(range(1, total + 1)):
        raise WeeklyScheduleError(f"weekly_schedule 必須依序包含第 1 至 {total} 週")
    explicit = explicitly_scheduled_weeks(fields)
    inferred = total is not None and not explicit and source_topics is not None
    for item in weeks:
        if not inferred and not item["topics"]:
            raise WeeklyScheduleError(f"第 {item['week']} 週沒有主題")
        if item["week"] < 1 or (total is not None and item["week"] > total):
            raise WeeklyScheduleError(f"週次超出授課範圍：{item['week']}")
        if item["status"] == "confirmed" and item["week"] not in explicit:
            raise WeeklyScheduleError(f"第 {item['week']} 週未在課綱明載，不可標為 confirmed")
        if item["week"] in explicit and item["status"] != "confirmed":
            raise WeeklyScheduleError(f"第 {item['week']} 週已在課綱明載，應標為 confirmed")
        if total is None and item["week"] not in explicit:
            raise WeeklyScheduleError(f"未提供授課週數，不可推估第 {item['week']} 週")
        if result["start_date"] is None and item["date_range"]:
            raise WeeklyScheduleError(f"第 {item['week']} 週沒有可靠日期，date_range 應為空陣列")
        if not set(item["chapters"]) <= chapter_ids:
            raise WeeklyScheduleError(f"第 {item['week']} 週引用不存在的教材章節")
    # Check topics last so repairing them cannot mask another validation error.
    if inferred:
        def topic_parts(value: str) -> tuple[str, int | None]:
            text = unicodedata.normalize("NFKC", value).strip()
            match = re.search(r"\s*\(([1-9]\d*)\)$", text)
            ordinal = int(match.group(1)) if match else None
            if match:
                text = text[:match.start()].strip()
            text = re.sub(r"^\d+[.)]\s*", "", text)
            return text.casefold(), ordinal

        if (not source_topics or any(not topic.strip() for topic in source_topics)
                or len(set(source_topics)) != len(source_topics)):
            raise WeeklyTopicError("課綱授課主題清單為空或重複")
        source_text = " ".join(fields.values())
        if any(topic not in source_text for topic in source_topics):
            raise WeeklyTopicError("推估主題清單含課綱原文未列的主題")
        assignments = []
        for item in weeks:
            if not item["topics"]:
                raise WeeklyTopicError(f"第 {item['week']} 週沒有主題")
            indexes = []
            for topic in item["topics"]:
                matches = [i for i, source in enumerate(source_topics)
                           if topic_parts(topic)[0] == topic_parts(source)[0]]
                if len(matches) != 1:
                    raise WeeklyTopicError(f"第 {item['week']} 週主題不在課綱主題清單中：{topic}；清單：{source_topics[:12]}")
                indexes.append(matches[0])
            assignments.extend(indexes)
        if assignments != sorted(assignments) or set(assignments) != set(range(len(source_topics))):
            raise WeeklyTopicError("推估主題順序錯誤或漏掉原文主題")
        counts = [assignments.count(i) for i in range(len(source_topics))]
        if max(counts) - min(counts) > 1:
            raise WeeklyTopicError("推估主題分配不均勻")
        for index, source in enumerate(source_topics):
            labels = [topic_parts(topic)[1] for item in weeks for topic in item["topics"]
                      if topic_parts(topic)[0] == topic_parts(source)[0]]
            expected = [None] if len(labels) == 1 else list(range(1, len(labels) + 1))
            if labels != expected:
                raise WeeklyTopicError(f"主題 {source} 跨週標號錯誤")


def estimated_topics(topics: list[str], weeks: int) -> list[list[str]]:
    if not topics:
        return [[f"第 {n} 週課程內容（課綱未列週次主題）"] for n in range(1, weeks + 1)]
    assigned = []
    if len(topics) <= weeks:
        count, extra = divmod(weeks, len(topics))
        for i, topic in enumerate(topics):
            span = count + (i < extra)
            for n in range(1, span + 1):
                assigned.append([f"{topic}（{n}）" if span > 1 else topic])
    else:
        count, extra = divmod(len(topics), weeks)
        start = 0
        for i in range(weeks):
            end = start + count + (i < extra)
            assigned.append(topics[start:end])
            start = end
    return assigned


def _repair_weeks(result, fields, topics):
    explicit = explicitly_scheduled_weeks(fields)
    total = teaching_weeks(fields)
    numbers = range(1, total + 1) if total else sorted(explicit)
    old = {row["week"]: row for row in result["weekly_schedule"]}
    text = "\n".join(fields.values())
    verified = sorted(dict.fromkeys(t for t in topics if t.strip() and t in text), key=text.index)
    labels = estimated_topics(verified, len(numbers)) if numbers else []
    chapters = {c["id"] for c in result["course"]["textbook"]["chapters"]}
    rows = []
    for n, fallback in zip(numbers, labels):
        row = old.get(n, {})
        given = row.get("topics", [])
        confirmed = n in explicit and given and all(t.strip() and t in text for t in given)
        reason = "依課綱主題順序與授課週數分配" if verified else "依課綱週次建立，缺少可核對的主題"
        rows.append({"week": n, "topics": given if confirmed else fallback, "date_range": [],
                     "chapters": [c for c in row.get("chapters", []) if c in chapters],
                     "status": "confirmed" if confirmed else "estimated",
                     "evidence": "依課綱明列週次" if confirmed else reason})
    result["weekly_schedule"] = rows


def build_result(semester: str, serial_no: str, model: str, fields: dict,
                 search_fields: dict, url: str, search_url: str, extracted: dict,
                 *, allow_topic_fallback: bool = False) -> dict:
    if not isinstance(extracted, dict):
        raise ValueError("Groq 回傳的資料不是 JSON 物件")
    expected = {"textbook": dict, "grading": list, "assessments": list, "weekly_schedule": list, "source_topics": list}
    for name, kind in expected.items():
        if not isinstance(extracted.get(name), kind):
            raise ValueError(f"Groq 回傳欄位 {name} 缺失或類型錯誤")
    extracted = copy.deepcopy(extracted)
    now = datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds")
    code = search_fields.get("section_code") or field_value(fields, "課號", "Course Code") or ""
    result = {
        "schema_version": SCHEMA_VERSION, "analysis_id": "sa_" + hashlib.sha256((url + json.dumps(fields, ensure_ascii=False, sort_keys=True)).encode()).hexdigest()[:12],
        "course_key": f"{semester[:3]}-{semester[3]}_{code}",
        "sources": [
            {"type": "ncu_syllabus", "role": "syllabus", "url": url, "fetched_at": now,
             "raw_text_hash": "sha256:" + hashlib.sha256(json.dumps(fields, ensure_ascii=False, sort_keys=True).encode()).hexdigest()},
            {"type": "ncu_course_search", "role": "course_schedule", "url": search_url, "fetched_at": now,
             "raw_text_hash": "sha256:" + hashlib.sha256(json.dumps(search_fields, ensure_ascii=False, sort_keys=True).encode()).hexdigest()},
        ],
        "model": model, "created_at": now,
        "start_date": None, "end_date": None,
        "course": {"code": code, "name": field_value(fields, "課程名稱(中文)", "Course Name(Chinese)"),
                   "name_en": field_value(fields, "課程名稱(英文)", "Course Name(English)"),
                   "instructor": field_value(fields, "授課教師", "Instructor"),
                   "credits": int(credit) if (credit := (search_fields.get("credits") if "section_code" in search_fields else field_value(fields, "學分", "Credit")) or "").isdigit() else None,
                   "sessions": [], "textbook": extracted["textbook"]},
        "grading": extracted["grading"], "assessments": extracted["assessments"],
        "weekly_schedule": extracted["weekly_schedule"],
    }
    session = search_fields.get("session", "")
    if session:
        result["course"]["sessions_raw"] = session
        try:
            result["course"]["sessions"] = parse_sessions(session)
        except ValueError as exc:
            result["warnings"] = [str(exc)]
    else:
        result["warnings"] = ["課程查詢結果沒有符合序號的上課時段；sessions 保持空白"]
    topics = extracted["source_topics"]
    if not all(isinstance(topic, str) for topic in topics):
        raise ValueError("課綱授課主題必須為文字")
    _check_weights(result, fields)
    chapter_ids = {c["id"] for c in extracted["textbook"]["chapters"]}
    _check_assessments(result, fields, chapter_ids)
    _separate_lab_rubric(result, fields)
    for row in result["weekly_schedule"]:
        valid = [c for c in row["chapters"] if c in chapter_ids]
        if valid != row["chapters"]:
            result["warnings"].append(f"第 {row['week']} 週引用不存在的教材章節，已移除無法核對的章節")
            row["chapters"] = valid
        if allow_topic_fallback and row["date_range"]:
            result["warnings"].append(f"第 {row['week']} 週沒有可靠日期，週日期範圍留空")
            row["date_range"] = []
    try:
        validate(result, fields, topics)
    except WeeklyScheduleError as exc:
        if not allow_topic_fallback:
            raise
        result["warnings"].append(f"已修正逐週進度：{exc}")
        _repair_weeks(result, fields, topics)
    weeks = result["weekly_schedule"]
    if weeks and all(row["status"] == "estimated" for row in weeks):
        result.setdefault("warnings", []).append(WEEKLY_WARNING)
        for row in weeks:
            row.setdefault("evidence", "依課綱主題順序與授課週數分配")
    return result


def _model_fields(value, schema, path, warnings):
    """Recover intact fields when a parseable response only partially matches the schema."""
    kind = schema["type"]
    if kind == "object":
        if not isinstance(value, dict):
            warnings.append(f"{path} 缺少物件，已補空欄位")
            value = {}
        row = {k: _model_fields(value.get(k), spec, f"{path}.{k}", warnings)
               for k, spec in schema["properties"].items()}
        if "evidence" in row and (not row["evidence"] or
                (row.get("value") is None and not row.get("week") and row["status"] == "confirmed")):
            reason = f"{path} 缺乏可核對的依據"
            row.update(status="estimated", evidence=reason)
            warnings.append(reason)
        return row
    if kind == "array":
        if not isinstance(value, list):
            warnings.append(f"{path} 缺少清單，已留空")
            return []
        return [_model_fields(item, schema["items"], f"{path}[{i}]", warnings) for i, item in enumerate(value)]
    nullable = isinstance(kind, list)
    if nullable and value is None:
        return None
    types = {"integer": (int,), "number": (int, float), "string": (str,)}
    if type(value) in types[kind[0] if nullable else kind] and ("enum" not in schema or value in schema["enum"]):
        return value
    warnings.append(f"{path} 的值格式錯誤，已採用預設值")
    if nullable:
        return None
    if "enum" in schema:
        return "estimated"
    return 0 if kind == "integer" else ""


def extract(semester: str, serial_no: str, api_key: str, model: str = DEFAULT_MODEL) -> dict:
    if not api_key:
        raise ValueError("首次擷取這門課需要在本機後端設定 GROQ_API_KEY")
    try:
        fields, search_fields, url, search_url = source_data(semester, serial_no)
    except OSError as exc:
        logger.exception("Failed to fetch syllabus %s/%s", semester, serial_no)
        raise RuntimeError("無法讀取校方課綱，請稍後重試") from exc
    feedback = best = None
    best_score = None
    for attempt in range(MAX_REGENERATIONS + 1):
        try:
            extracted = call_groq(fields, search_fields, api_key, model, feedback)
            if not isinstance(extracted, dict):
                raise ValueError("Groq 回傳的資料不是 JSON 物件")
            issues = []
            extracted = _model_fields(extracted, model_schema(), "Groq", issues)
            result = build_result(semester, serial_no, model, fields, search_fields,
                                  url, search_url, extracted, allow_topic_fallback=True)
            result["warnings"].extend(issues)
            weights = [g["weight"]["value"] for g in result["grading"]]
            incomplete = not grading_total_ok(weights)
            score = (incomplete, len(issues), sum(v is None for v in weights))
            if best is None or score < best_score:
                best, best_score = result, score
            grading_text = field_value(fields, "評量配分比重", "Grading") or ""
            if not issues and (not incomplete or not _PERCENT.search(unicodedata.normalize("NFKC", grading_text))):
                break
            feedback = (issues[0] if issues else f"請依課綱列出完整評分類別與配分，目前配分為 {weights}")
            logger.warning("Syllabus %s/%s attempt %d: %s", semester, serial_no, attempt + 1, feedback)
        except (ValueError, TypeError, KeyError) as exc:
            if attempt == MAX_REGENERATIONS and best is None:
                logger.exception("Syllabus %s/%s failed validation after %d attempts", semester, serial_no, attempt + 1)
                raise RuntimeError("課綱分析失敗：AI 回傳格式不符，請重試") from exc
            feedback = str(exc)[:300]
            logger.warning("Syllabus %s/%s attempt %d: %s", semester, serial_no, attempt + 1, feedback)
    result = best
    fill_analysis_chapters(result, api_key, model)
    for warning in result["warnings"]:
        logger.warning("Syllabus %s/%s: %s", semester, serial_no, warning)
    from storage import get_analysis, put_analysis
    previous = get_analysis(semester, serial_no)
    if previous:
        result["course_key"] = previous["course_key"]
    put_analysis(semester, serial_no, result)
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description="擷取中央大學課綱並儲存至 SQLite")
    parser.add_argument("--semester", default="1151")
    parser.add_argument("--serial-no", default="52016")
    parser.add_argument("--model", default=DEFAULT_MODEL)
    args = parser.parse_args()
    try:
        output = extract(args.semester, args.serial_no, os.getenv("GROQ_API_KEY", ""), args.model)
        print(f"已儲存課綱分析：{output['course_key']}")
        for warning in output.get("warnings", []):
            print(f"提醒：{warning}", file=sys.stderr)
    except Exception as exc:
        print(f"擷取失敗：{exc}", file=sys.stderr)
        raise SystemExit(1) from exc


if __name__ == "__main__":
    main()
