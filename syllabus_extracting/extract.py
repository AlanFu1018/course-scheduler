"""NCU syllabus -> syllabus_analysis.json. Python standard library only."""

from __future__ import annotations

import argparse
import copy
import http.cookiejar
import hashlib
import json
import os
import re
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import unicodedata
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser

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
    syllabus_html = fetch(syllabus_url, opener)
    syllabus_rows = parse_page(syllabus_html).rows
    fields = {row[0]["text"]: row[1]["text"] for row in syllabus_rows if len(row) == 2}
    if "Instructor" in fields and "授課教師" not in fields:
        # The site starts in English for some clients. /lang toggles the
        # session locale; retain its cookie and fetch the original Chinese page.
        fetch(f"{BASE}/Course/main/lang", opener)
        syllabus_html = fetch(syllabus_url, opener)
        syllabus_rows = parse_page(syllabus_html).rows
        fields = {row[0]["text"]: row[1]["text"] for row in syllabus_rows if len(row) == 2}
    page_serial = field_value(fields, "流水號", "Serial No.")
    page_semester = field_value(fields, "學期", "Semester")
    same_serial = bool(page_serial and page_serial.isdecimal() and int(page_serial) == int(serial_no))
    if not same_serial or page_semester != semester:
        raise ValueError(f"課綱頁識別不符：預期學期 {semester}、序號 {serial_no}；"
                         f"頁面回傳學期 {page_semester or '未取得'}、序號 {page_serial or '未取得'}")

    year, term = semester[:3], semester[3]
    search_url = f"{BASE}/Course/main/query/byKeywords?" + urllib.parse.urlencode({
        "year": year, "fall_spring": term, "selectDept": "", "keyword": serial_no,
        "week": "", "day": "", "crs_lang_no": "0", "query": "查詢",
    })
    search_page = parse_page(fetch(search_url, opener))
    matching = [row for row in search_page.rows if row and row[0]["text"].split()
                and row[0]["text"].split()[0].isdecimal()
                and int(row[0]["text"].split()[0]) == int(serial_no)]
    search_fields: dict[str, str] = {}
    if matching:
        row = matching[0]
        if len(row) >= 5:
            search_fields["course_code_and_serial"] = row[0]["text"]
            search_fields["course_name"] = row[1]["text"]
            search_fields["instructor"] = row[2]["text"]
            search_fields["credits"] = row[3]["text"]
            search_fields["session"] = row[4]["text"]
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
    count = int(match.group())
    if count < 1:
        raise ValueError("授課週數必須大於 0")
    return count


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
    body = {"model": model, "temperature": 0, "max_completion_tokens": GROQ_COMPLETION_TOKENS, "messages": [
        {"role": "system", "content": system},
        {"role": "user", "content": json.dumps({
            "syllabus_fields": {key: value for key, value in fields.items() if value},
            "search_result": {key: value for key, value in search_fields.items() if value},
        }, ensure_ascii=False)},
    ], "response_format": {"type": "json_schema", "json_schema": {
        "name": "syllabus_extraction", "strict": True, "schema": model_schema()}}}
    if model in {"openai/gpt-oss-20b", "openai/gpt-oss-120b"}:
        body["reasoning_effort"] = "low"
    if feedback:
        body["messages"].append({"role": "user", "content":
            f"The previous generation failed validation: {feedback}. Regenerate the complete JSON using only the supplied source."})
    try:
        from groq import Groq, APIStatusError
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
            raise RuntimeError(f"Groq HTTP {exc.status_code}: {detail[:600]}") from exc
    content = response.choices[0].message.content
    if not content:
        raise ValueError("Groq 沒有回傳 JSON 內容")
    return json.loads(content)


def validate(result: dict, fields: dict, source_topics: list[str] | None = None) -> None:
    required = {"schema_version", "analysis_id", "course_key", "sources", "model", "created_at", "start_date", "end_date", "course", "grading", "assessments", "weekly_schedule"}
    if not required <= result.keys():
        raise ValueError(f"缺少欄位：{sorted(required - result.keys())}")
    if not isinstance(result["sources"], list) or not result["sources"]:
        raise ValueError("sources 必須是非空清單")
    grading = result["grading"]
    values = [g["weight"]["value"] for g in grading]
    if all(v is not None for v in values) and grading and abs(sum(values) - 100) > 0.01:
        raise ValueError("已知評分比例加總不等於 100")
    grading_text = field_value(fields, "評量配分比重", "Grading") or ""
    normalized_grading = unicodedata.normalize("NFKC", grading_text)
    for item in grading:
        weight = item["weight"]
        if weight["value"] is not None and weight["status"] == "confirmed":
            # The model may paraphrase its evidence. Accept a confirmed number
            # only when that percentage appears in the source, then store the
            # exact source sentence as the auditable evidence.
            number = f"{weight['value']:g}"
            if not re.search(rf"(?<![\d.]){re.escape(number)}(?:\.0+)?\s*(?:%|percent\b)", normalized_grading, re.IGNORECASE):
                raise ValueError(f"評分 {item['category']} 的 {number}% 不在課綱評分原文中；擷取到的原文：{grading_text[:180]!r}")
            weight["evidence"] = grading_text
    chapter_ids = {c["id"] for c in result["course"]["textbook"]["chapters"]}
    for item in result["assessments"]:
        if not set(item["scope"]["value"]) <= chapter_ids:
            raise ValueError(f"評量 {item['id']} 引用不存在的章節")
    weeks = result["weekly_schedule"]
    total = teaching_weeks(fields)
    numbers = [item["week"] for item in weeks]
    if len(set(numbers)) != len(numbers):
        raise ValueError("weekly_schedule 的週次重複")
    if total is not None and numbers != list(range(1, total + 1)):
        raise ValueError(f"weekly_schedule 必須依序包含第 1 至 {total} 週")
    explicit = explicitly_scheduled_weeks(fields)
    if total is not None and not explicit and source_topics is not None:
        def topic_parts(value: str) -> tuple[str, int | None]:
            text = unicodedata.normalize("NFKC", value).strip()
            match = re.search(r"\s*\(([1-9]\d*)\)$", text)
            ordinal = int(match.group(1)) if match else None
            if match:
                text = text[:match.start()].strip()
            text = re.sub(r"^\d+[.)]\s*", "", text)
            return text.casefold(), ordinal

        if not source_topics or len(set(source_topics)) != len(source_topics):
            raise ValueError("課綱授課主題清單為空或重複")
        source_text = " ".join(fields.values())
        if any(topic not in source_text for topic in source_topics):
            raise ValueError("推估主題清單含課綱原文未列的主題")
        assignments = []
        for item in weeks:
            if not item["topics"]:
                raise ValueError(f"第 {item['week']} 週沒有主題")
            indexes = []
            for topic in item["topics"]:
                matches = [i for i, source in enumerate(source_topics)
                           if topic_parts(topic)[0] == topic_parts(source)[0]]
                if len(matches) != 1:
                    raise ValueError(f"第 {item['week']} 週主題不在課綱主題清單中：{topic}；清單：{source_topics[:12]}")
                indexes.append(matches[0])
            assignments.extend(indexes)
        if assignments != sorted(assignments) or set(assignments) != set(range(len(source_topics))):
            raise ValueError("推估主題順序錯誤或漏掉原文主題")
        counts = [assignments.count(i) for i in range(len(source_topics))]
        if max(counts) - min(counts) > 1:
            raise ValueError("推估主題分配不均勻")
        for index, source in enumerate(source_topics):
            labels = [topic_parts(topic)[1] for item in weeks for topic in item["topics"]
                      if topic_parts(topic)[0] == topic_parts(source)[0]]
            expected = [None] if len(labels) == 1 else list(range(1, len(labels) + 1))
            if labels != expected:
                raise ValueError(f"主題 {source} 跨週標號錯誤")
    for item in weeks:
        if not item["topics"]:
            raise ValueError(f"第 {item['week']} 週沒有主題")
        if item["week"] < 1 or (total is not None and item["week"] > total):
            raise ValueError(f"週次超出授課範圍：{item['week']}")
        if item["status"] == "confirmed" and item["week"] not in explicit:
            raise ValueError(f"第 {item['week']} 週未在課綱明載，不可標為 confirmed")
        if item["week"] in explicit and item["status"] != "confirmed":
            raise ValueError(f"第 {item['week']} 週已在課綱明載，應標為 confirmed")
        if total is None and item["week"] not in explicit:
            raise ValueError(f"未提供授課週數，不可推估第 {item['week']} 週")
        if result["start_date"] is None and item["date_range"]:
            raise ValueError(f"第 {item['week']} 週沒有可靠日期，date_range 應為空陣列")
        if not set(item["chapters"]) <= chapter_ids:
            raise ValueError(f"第 {item['week']} 週引用不存在的教材章節")


def build_result(semester: str, serial_no: str, model: str, fields: dict,
                 search_fields: dict, url: str, search_url: str, extracted: dict) -> dict:
    if not isinstance(extracted, dict):
        raise ValueError("Groq 回傳的資料不是 JSON 物件")
    expected = {"textbook": dict, "grading": list, "assessments": list, "weekly_schedule": list}
    for name, kind in expected.items():
        if not isinstance(extracted.get(name), kind):
            raise ValueError(f"Groq 回傳欄位 {name} 缺失或類型錯誤")
    extracted = copy.deepcopy(extracted)
    if extracted["textbook"].get("chapters") == []:
        for assessment in extracted["assessments"]:
            scope = assessment["scope"]
            if scope["value"]:
                scope.update(value=[], status="estimated",
                             evidence="課綱未列教材章節，無法確認章節範圍")
        for week in extracted["weekly_schedule"]:
            week["chapters"] = []
    now = datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds")
    code = field_value(fields, "課號", "Course Code") or ""
    result = {
        "schema_version": SCHEMA_VERSION, "analysis_id": "sa_" + hashlib.sha256((url + json.dumps(fields, ensure_ascii=False, sort_keys=True)).encode()).hexdigest()[:12],
        "course_key": f"{semester[:3]}-{semester[3]}_{code}_{int(serial_no)}",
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
                   "credits": int(credit) if (credit := field_value(fields, "學分", "Credit") or "").isdigit() else None,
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
    validate(result, fields, extracted.get("source_topics"))
    return result


def extract(semester: str, serial_no: str, api_key: str, model: str = DEFAULT_MODEL) -> dict:
    if not api_key:
        raise ValueError("首次擷取這門課需要在本機後端設定 GROQ_API_KEY")
    fields, search_fields, url, search_url = source_data(semester, serial_no)
    feedback = None
    for attempt in range(MAX_REGENERATIONS + 1):
        try:
            extracted = call_groq(fields, search_fields, api_key, model, feedback)
            result = build_result(semester, serial_no, model, fields, search_fields,
                                  url, search_url, extracted)
            break
        except (ValueError, TypeError, KeyError) as exc:
            if attempt == MAX_REGENERATIONS:
                raise RuntimeError(f"Groq 回傳格式經 {MAX_REGENERATIONS + 1} 次生成仍無法通過驗證：{exc}") from exc
            feedback = str(exc)[:300]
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
