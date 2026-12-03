"""Deterministic calendar and grading rules for personal course documents."""
import copy
import re
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import NamedTuple


def _estimated(reason):
    return {"status": "estimated", "evidence": reason}


def _can_fill(metadata):
    return metadata.get("status") not in ("confirmed", "user_supplied")


def _day(value):
    try:
        parsed = date.fromisoformat(value) if isinstance(value, str) else None
        return parsed if parsed and parsed.isoformat() == value else None
    except ValueError:
        return None


def _clear_estimate(row, field, empty):
    meta = field + "_meta"
    if row.get(meta, {}).get("status") == "estimated":
        row[field] = empty
        del row[meta]


def _calendar(course, semester, period):
    _clear_estimate(course, "start_date", None)
    _clear_estimate(course, "end_date", None)
    start = _day(course.get("start_date"))
    semester_start = _day(period.get("start_date"))
    semester_end = _day(period.get("end_date"))
    if semester_start and not semester_end:
        semester_end = semester_start + timedelta(weeks=18, days=-1)
    if not course.get("start_date") and semester_start and _can_fill(course.get("start_date_meta", {})):
        start = semester_start
        course["start_date"] = start.isoformat()
        course["start_date_meta"] = _estimated(f"採用 {semester} 學期開始日")

    weeks = course["weekly_schedule"]
    last_week = max((row["week"] for row in weeks), default=0)
    end = _day(course.get("end_date"))
    if not course.get("end_date") and _can_fill(course.get("end_date_meta", {})):
        if start and last_week:
            end = start + timedelta(weeks=last_week, days=-1)
            reason = f"從開課日起算 {last_week} 週，至最後一天"
            if semester_end and end > semester_end:
                end = semester_end
                reason += f"，以 {semester} 學期結束日為上限"
        else:
            end = semester_end
            reason = f"採用 {semester} 學期結束日"
            if not period.get("end_date"):
                reason += "（從學期開始日起算 18 週）"
        if end:
            course["end_date"] = end.isoformat()
            course["end_date_meta"] = _estimated(reason)
    monday = start - timedelta(days=start.weekday()) if start else None
    for row in weeks:
        # The row status describes its topics. Dates have independent provenance.
        week = row["week"]
        _clear_estimate(row, "date_range", [])
        if monday and not row.get("date_range") and _can_fill(row.get("date_range_meta", {})):
            first = monday + timedelta(weeks=week - 1)
            row["date_range"] = [first.isoformat(), (first + timedelta(days=6)).isoformat()]
            row["date_range_meta"] = _estimated(f"以開課當週為第 1 週，取第 {week} 週的週一至週日")
    if not last_week and start and end and end >= start:
        last_week = (end - start).days // 7 + 1
    return monday, last_week


def _exam_kind(label):
    if re.search(r"期中|mid[- ]?term", label, re.I):
        return "midterm"
    if re.search(r"期末|final", label, re.I):
        return "final"
    if re.search(r"小考|測驗|quiz|test", label, re.I):
        return "quiz"
    if re.search(r"考|exam", label, re.I):
        return "exam"
    return None


def _grading_exam_kind(label):
    kind = _exam_kind(label)
    if kind == "midterm" and re.search(r"期末|final", label, re.I):
        return "exam"
    return kind


_NON_EXAM_TYPES = (
    r"homeworks?|assignments?|\bhws?\b|作業", r"projects?|專題|專案",
    r"presentations?|簡報|口頭報告", r"reports?|報告",
)


_EXAM_NAME = (r"(?:期中|期末)(?:考試?)?|(?:mid[- ]?terms?|finals?)(?:\s+exams?)?"
              r"|平時考試|考試|小考|測驗|exams?|quizzes|quiz|tests?")
_WORDS = "one two three four five six seven eight nine ten".split()
_COUNTS = {word: i for words in (_WORDS, "一二三四五六七八九十")
           for i, word in enumerate(words, 1)}
_NUMBER = r"(?:[1-9]\d?(?![\d.])|[一二三四五六七八九十]|" + "|".join(_WORDS) + r")(?![a-z])"
_PCT = r"\d+(?:\.\d+)?\s*[%％]"
_PERCENT_VALUE = re.compile(r"(\d+(?:\.\d+)?)\s*[%％]")
_LIST = re.compile(rf"{_PCT}(?:\s*[,，、]\s*{_PCT})+")
_SAVED_SUM = re.compile(rf"依課綱配分推算：({_PCT}(?:\s*\+\s*{_PCT})+)\s*=")
_PRODUCT = re.compile(rf"(?:({_PCT})\s*)?[*×x]\s*({_NUMBER})(?!\s*[%％])", re.I)
_TIMES = re.compile(rf"(?<![\d.])({_NUMBER})\s*(?:次|場|times?\b)", re.I)


def _exam_parts(label, evidence, categories):
    """Yield only the rubric clause belonging to each named category or exam."""
    names = sorted({name for name in categories if name}, key=len, reverse=True)
    marker = re.compile("|".join([_EXAM_NAME, *map(re.escape, names), *_NON_EXAM_TYPES]), re.I)
    parts = []
    previous_end = None
    for match in marker.finditer(evidence):
        start = match.start()
        # In "two midterms" the count belongs to the following exam name.
        prefix = re.search(rf"(?<![\w.*×])({_NUMBER})\s*(?:次|場)?\s*$", evidence[:start], re.I)
        if prefix:
            before = evidence[previous_end:prefix.start()].strip()
            if (previous_end is None or before) and not before.casefold().endswith(("*", "×", "x")):
                start = prefix.start()
        parts.append((match[0], start))
        previous_end = match.end()
    if not parts:
        yield label, evidence
    for (name, start), end in zip(parts, [p[1] for p in parts[1:]] + [len(evidence)]):
        yield name, evidence[start:end].strip()


def _exam_terms(name, clause):
    """Return the per-exam weights (None means divide the category) and source quote."""
    listed = _LIST.search(clause)
    if listed:
        return [float(n) for n in _PERCENT_VALUE.findall(listed[0])], listed[0]
    # Earlier extracted midterm/final lists kept the addition but lost the source parentheses.
    saved_sum = _SAVED_SUM.search(clause)
    if saved_sum and _exam_kind(name) in ("midterm", "final"):
        return [float(n) for n in _PERCENT_VALUE.findall(saved_sum[1])], saved_sum[1]
    product = _PRODUCT.search(clause)
    times = _TIMES.search(clause)
    prefix = re.match(rf"({_NUMBER})\s*(?:次|場)?\s*{re.escape(name)}", clause, re.I)
    match = product or times or prefix
    if match:
        number = (product[2] if product else match[1]).casefold()
        count = int(number) if number.isdigit() else _COUNTS[number]
        value = float(_PERCENT_VALUE.fullmatch(product[1])[1]) if product and product[1] else None
        return [value] * count, clause[:match.end()]
    literal = _PERCENT_VALUE.search(clause)
    return [float(literal[1]) if literal else None], clause


class _ExamSlot(NamedTuple):
    name: str
    number: int
    count: int
    weight: float | None
    quote: str


def _stated_exams(row, categories):
    label = row["category"]
    kind = _grading_exam_kind(label)
    if not kind:
        return []
    direct = []
    for source in (label, row["weight"].get("evidence") or ""):
        subtypes = []
        for name, clause in _exam_parts(label, source, categories):
            part_kind = _exam_kind(name)
            if part_kind != kind and not (kind == "exam" and part_kind in ("midterm", "final")):
                continue
            weights, quote = _exam_terms(name, clause)
            title = name
            if part_kind == kind and source != label:
                title = direct[0].name if direct else label
            slots = [_ExamSlot(title, i, len(weights), w, quote) for i, w in enumerate(weights, 1)]
            if part_kind == kind and len(weights) > 1:
                if not direct or weights[0] is not None:
                    direct = slots
            elif part_kind != kind:
                subtypes.extend(slots)
        # A single Exams category can explicitly break down into midterms and a final.
        if len({_exam_kind(slot.name) for slot in subtypes}) > 1:
            weights = [slot.weight for slot in subtypes]
            if None not in weights and abs(sum(weights) - (row["weight"]["value"] or 0)) < 0.01:
                return subtypes
    return direct


def _assessment_exam_kind(item):
    if any(re.fullmatch(pattern, item["type"], re.I) for pattern in _NON_EXAM_TYPES):
        return None
    return _exam_kind(f"{item['title']} {item['id']} {item['type']}")


def _match_score(category, assessment):
    # Prefer a named assessment, then a specific exam, then its broader type.
    if (assessment.get("evidence") or "").startswith(f"依評分類別「{category}」"):
        return 6
    label = category.strip().casefold()
    kind = assessment["type"].strip().casefold()
    title = assessment["title"].casefold()
    identifier = assessment["id"].casefold()
    if label in (title, identifier):
        return 5
    exam = _grading_exam_kind(label)
    item_exam = _assessment_exam_kind(assessment)
    if exam == "exam" and item_exam in ("midterm", "final", "quiz"):
        return 1
    if label and (not exam or item_exam) and (label in title or label in identifier) and label != "exam":
        return 4
    if exam and exam != "exam" and exam == item_exam:
        return 3
    if label == kind or any(re.search(pattern, label) and re.fullmatch(pattern, kind) for pattern in _NON_EXAM_TYPES):
        return 2
    if exam == "exam" and item_exam:
        return 1
    return 0


def _new_exam(title, reason, used_ids):
    base = "exam-" + re.sub(r"[^\w]+", "-", title.casefold()).strip("-")
    identifier = base
    suffix = 2
    while identifier in used_ids:
        identifier = f"{base}-{suffix}"
        suffix += 1
    used_ids.add(identifier)
    return {"id": identifier, "title": title, "type": "exam", **_estimated(reason),
            "weight": {"value": None, **_estimated(reason)},
            "date": {"value": None, "week": None, **_estimated("待依開課日及上課時段推算")},
            "scope": {"value": [], **_estimated("評分類別未列考試範圍")}, "note": None}


def _match_exam_slots(slots, group):
    candidates = []
    for item in group:
        kind = _assessment_exam_kind(item)
        ordinal = re.search(r"(\d+)$", item["title"])
        for index, slot in enumerate(slots):
            slot_kind = _exam_kind(slot.name)
            if kind != slot_kind and "exam" not in (kind, slot_kind):
                continue
            # Named kinds, explicit ordinals and known weights take precedence over input order.
            score = (kind == slot_kind, bool(ordinal and int(ordinal[1]) == slot.number),
                     slot.weight is not None and slot.weight == item["weight"]["value"])
            candidates.append((score, index, item))
    matched = {}
    used = set()
    for _, index, item in sorted(candidates, key=lambda candidate: candidate[0], reverse=True):
        if index not in matched and item["id"] not in used:
            matched[index] = item
            used.add(item["id"])
    return matched


def _complete_exams(row, slots, group, assessments, used_ids):
    label, total = row["category"], row["weight"]["value"]
    matched = _match_exam_slots(slots, group)
    protected = set()
    for i, slot in enumerate(slots):
        title = f"{slot.name} {slot.number}" if slot.count > 1 else slot.name
        reason = f"依評分類別「{label}」及「{slot.quote}」建立考試評量"
        item = matched.get(i)
        if item is None:
            item = _new_exam(title, reason, used_ids)
            following = next((matched[j] for j in range(i + 1, len(slots)) if j in matched), None)
            assessments.insert(assessments.index(following) if following else len(assessments), item)
        legacy = item.get("evidence") == f"依評分類別「{label}」建立考試評量"
        fields = [item[key] for key in ("date", "weight", "scope")] + [item["date"].get("week_meta", {})]
        edited_scope = item["scope"]["value"] and item["scope"].get("evidence") != EXAM_SCOPE
        edited_placeholder = legacy and (item["title"] != label or item.get("note") or edited_scope
                                         or any(not _can_fill(field) for field in fields))
        if not _can_fill(item) or edited_placeholder:
            protected.add(item["id"])
            continue
        if item["date"].get("value") and any(field.get("status") == "user_supplied" for field in fields):
            protected.add(item["id"])
        if legacy:
            item.update(title=title, **_estimated(reason))
        weight = item["weight"]
        # Previously a partial Groq group could receive the entire remaining share.
        evidence = weight.get("evidence") or ""
        old_share = (evidence.startswith(f"「{label}」共 ") and evidence.endswith("項評量均分")
                     or evidence == f"依評分類別「{label}」建立考試評量，沿用該類別配分")
        if _can_fill(weight) and (weight["value"] is None or legacy or old_share):
            value, basis = slot.weight, "採用所列單次配分"
            if value is None and total is not None:
                value, basis = total / slot.count, f"將 {total:g}% 由 {slot.count} 次考試均分"
            weight.update(value=value, **_estimated(f"依「{slot.quote}」{basis}" if value is not None else reason))
    return protected


def _prepare_grading(course):
    grading = course["grading"]
    assessments = course["assessments"]
    # The shared analysis keeps an unverified category null. One missing share is determined
    # by the other categories, before allocating their weights to individual assessments.
    missing_categories = [row["weight"] for row in grading if row["weight"]["value"] is None]
    if len(grading) > 1 and len(missing_categories) == 1 and _can_fill(missing_categories[0]):
        known = sum(row["weight"]["value"] or 0 for row in grading)
        if known <= 100:
            previous = missing_categories[0].get("evidence") or ""
            reason = f"總配分 100% 扣除其餘類別共 {known:g}%"
            missing_categories[0].update(value=100 - known, **_estimated(f"{previous}；{reason}" if previous else reason))
    groups = [[] for _ in grading]
    for item in assessments:
        scores = [_match_score(row["category"], item) for row in grading]
        best = max(scores, default=0)
        if best and scores.count(best) == 1:
            groups[scores.index(best)].append(item)

    used_ids = {item["id"] for item in assessments}
    categories = [row["category"] for row in grading]
    protected = set()
    for row, group in zip(grading, groups):
        label = row["category"]
        total = row["weight"]["value"]
        specs = _stated_exams(row, categories)
        if specs:
            protected.update(_complete_exams(row, specs, group, assessments, used_ids))
            continue
        if not group and _exam_kind(label) and not any(a["title"] == label for a in assessments):
            reason = f"依評分類別「{label}」建立考試評量"
            item = _new_exam(label, reason, used_ids)
            item["weight"].update(value=total, **_estimated(reason + "，沿用該類別配分"))
            assessments.append(item)
            continue
        missing = [item["weight"] for item in group if item["weight"]["value"] is None]
        if total is None or not missing:
            continue
        assigned = sum(item["weight"]["value"] or 0 for item in group)
        if assigned <= total:
            share = (total - assigned) / len(missing)
            reason = f"「{label}」共 {total:g}%，扣除已知的 {assigned:g}% 後，由 {len(missing)} 項評量均分"
            for weight in missing:
                if _can_fill(weight):
                    weight.update(value=share, **_estimated(reason))
    return protected


def _assessment_dates(course, monday, weeks, protected):
    weekday = min((s["weekday"] for s in course["course"]["sessions"]), default=1)
    groups = {"midterm": [], "final": [], "other_exam": [], "other": []}
    for item in course["assessments"]:
        exam = _assessment_exam_kind(item)
        group = {"quiz": "other_exam", "exam": "other_exam", None: "other"}.get(exam, exam)
        groups[group].append(item)
    for group, items in groups.items():
        for i, item in enumerate(items, 1):
            if item["id"] in protected:
                continue
            when = item["date"]
            if when.get("value") and when.get("status") == "estimated":
                # Older prepared dates recorded the origin of the week only in the evidence.
                evidence = when.get("evidence") or ""
                legacy_week = "，取第" in evidence and evidence.startswith(("將 ", "依課程最後一週安排"))
                if when.get("week_meta", {}).get("status") == "estimated" or legacy_week:
                    when["week"] = None
                    when.pop("week_meta", None)
                when.update(value=None, **_estimated("待依開課日及上課時段推算"))
            if monday is None:
                continue
            if when.get("value"):
                day = _day(when["value"])
                if day:
                    week = (day - monday).days // 7 + 1
                    if when.get("week") != week:
                        when["week"] = week
                        when["week_meta"] = _estimated("依評量日期與開課當週的週一換算週次")
                continue
            if not _can_fill(when) or not weeks:
                continue
            if when.get("week") is not None:
                week, reason = when["week"], "採用課綱已列的評量週次"
            elif group == "midterm":
                week = max(1, round(weeks * i / (len(items) + 1)))
                reason = f"將 {len(items)} 次期中考均勻安排在 {weeks} 週課程中"
            elif group == "other_exam":
                week = max(1, round(weeks * i / len(items)))
                reason = f"將 {len(items)} 次考試平均分布在 {weeks} 週內"
            else:
                week, reason = weeks, "依課程最後一週安排"
            day = monday + timedelta(weeks=week - 1, days=weekday - 1)
            session = "最早的上課日" if course["course"]["sessions"] else "週一（未列上課時段）"
            if when.get("week") is None:
                when["week_meta"] = _estimated(reason)
            when.update(value=day.isoformat(), week=week,
                        **_estimated(f"{reason}，取第 {week} 週的{session}"))


def grading_total_ok(weights):
    return all(v is not None for v in weights) and abs(
        sum(Decimal(str(v)) for v in weights) - 100) <= Decimal("0.01")


UNIT_EVIDENCE = "依逐週主題整理為學習單元"
BOOK_EVIDENCE = "依授課主題與教材推估"
EXAM_SCOPE = "依考試前各週進度推估"
OTHER_SCOPE = "依同類評量間各週進度推估"


def topic_title(topic):
    text = topic.strip()
    return re.sub(r"(?:\s*[（(]\d+[）)]|\s+\d+(?:/\d+)?)$", "", text).strip() or text


def can_map_week(row):
    meta = row.get("chapters_meta", {})
    return _can_fill(meta) and (bool(meta) or row.get("status") != "user_supplied")


def validate_chapter_fields(course):
    book = course["course"]["textbook"]
    ids = set()
    for chapter in book["chapters"]:
        identifier = chapter.get("id")
        if not isinstance(identifier, str) or not identifier.strip() or identifier in ids:
            raise ValueError("教材章節代號必須是唯一且非空的字串")
        ids.add(identifier)
    for row in [book, *course["weekly_schedule"]]:
        if "chapters_meta" in row:
            meta = row["chapters_meta"]
            if (not isinstance(meta, dict) or meta.get("status") not in ("confirmed", "estimated", "user_supplied")
                    or not isinstance(meta.get("evidence"), str) or not meta["evidence"].strip()):
                raise ValueError("章節來源或依據格式錯誤")
    return ids


def fill_chapters(course, mapping=None):
    """Apply a validated textbook mapping, or build stable units in teaching order."""
    book = course["course"].get("textbook")
    if book is None:
        return
    weeks = sorted(course["weekly_schedule"], key=lambda row: row["week"])
    if mapping is not None:
        chapters, by_week = mapping
        book.update(chapters=chapters, chapters_meta=_estimated(BOOK_EVIDENCE))
        for row in weeks:
            ids = by_week.get(row["week"])
            if ids and not row["chapters"] and can_map_week(row):
                row.update(chapters=ids.copy(), chapters_meta=_estimated(BOOK_EVIDENCE))
    else:
        _map_weekly_topics(book, weeks)
    _fill_scopes(course["assessments"], weeks)


def _map_weekly_topics(book, weeks):
    chapters = book["chapters"]
    meta = book.get("chapters_meta", {})
    units = _can_fill(meta) and (not chapters or meta.get("evidence") == UNIT_EVIDENCE)
    if chapters and not meta:
        book["chapters_meta"] = {"status": "confirmed", "evidence": "課綱列出的教材章節"}

    by_title = {c["title"]: c["id"] for c in chapters if c.get("title")}
    if units:
        next_unit = 1 + max((int(c["id"][1:]) for c in chapters if re.fullmatch(r"U\d+", c["id"])), default=0)
        for row in weeks:
            for topic in row["topics"]:
                title = topic_title(topic)
                if title and title not in by_title:
                    by_title[title] = f"U{next_unit}"
                    next_unit += 1
                    chapters.append({"id": by_title[title], "title": title})
        if chapters:
            book["chapters_meta"] = _estimated(UNIT_EVIDENCE)
    for row in weeks:
        if not can_map_week(row):
            continue
        if row["chapters"] and not (units and row.get("chapters_meta") == _estimated(UNIT_EVIDENCE)):
            continue
        ids = []
        for topic in row["topics"]:
            title = topic_title(topic)
            if not title:
                continue
            if title in by_title:
                ids.append(by_title[title])
            elif not units:
                ids.extend(c["id"] for c in chapters
                           if re.search(r"(?<![A-Za-z0-9])" + re.escape(c["id"]) + r"(?![A-Za-z0-9])", topic, re.I))
        if ids or row["chapters"]:
            row.update(chapters=list(dict.fromkeys(ids)),
                       chapters_meta=_estimated(UNIT_EVIDENCE if units else BOOK_EVIDENCE))


def _fill_scopes(assessments, weeks):
    """Assessments of the same kind in the same week share a window."""
    last_week = weeks[-1]["week"] if weeks else 0
    windows = {}
    for item in assessments:
        exam = _assessment_exam_kind(item) if item["type"].lower() != "other" else None
        when = item["date"]
        scope = item["scope"]
        if scope.get("status") == "estimated" and scope.get("evidence") in (EXAM_SCOPE, OTHER_SCOPE):
            scope["value"] = []
        end = when.get("week")
        if end is None and when.get("value"):
            end = next((r["week"] for r in weeks if len(r["date_range"]) == 2
                        and r["date_range"][0] <= when["value"] <= r["date_range"][1]), None)
        if end is None and exam == "final":
            end = last_week
        if end is not None:
            group = "exam" if exam else item["type"]
            windows.setdefault(group, {}).setdefault(end, []).append((item, exam))
    for by_end in windows.values():
        start = 0
        for end, items in sorted(by_end.items()):
            for item, exam in items:
                scope = item["scope"]
                if not _can_fill(scope) or scope["value"]:
                    continue
                limit = last_week if exam == "final" else end
                ids = list(dict.fromkeys(c for r in weeks if start < r["week"] <= limit for c in r["chapters"]))
                if ids:
                    scope.update(value=ids, **_estimated(EXAM_SCOPE if exam else OTHER_SCOPE))
            start = end


def _readiness(course, semester):
    missing = []

    def need(field, message):
        missing.append({"field": field, "message": message})

    start, end = (_day(course.get(field)) for field in ("start_date", "end_date"))
    if not start:
        need("start_date", f"請在覆核頁填寫 {semester} 學期開始日，或填寫課程開始日")
    if not end or (start and end < start):
        need("end_date", "請在覆核頁填寫有效的課程結束日，且不得早於開始日")
    weights = []
    for i, row in enumerate(course["grading"]):
        weight = row["weight"]["value"]
        weights.append(weight)
        if weight is None:
            need(f"grading[{i}].weight.value", f"請填寫評分類別「{row['category']}」的配分")
    if not grading_total_ok(weights):
        need("grading", "請在覆核頁填寫各評分類別的配分，使合計為 100%")
    for i, item in enumerate(course["assessments"]):
        day = _day(item["date"]["value"])
        if not day or (start and day < start) or (end and day > end):
            need(f"assessments[{i}].date.value", f"請為「{item['title']}」填寫課程起訖範圍內的日期")
        if item["weight"]["value"] is None:
            need(f"assessments[{i}].weight.value", f"請填寫「{item['title']}」的配分")
    for i, row in enumerate(course["weekly_schedule"]):
        span = row.get("date_range") or []
        if len(span) != 2 or not all(_day(d) for d in span) or span[0] > span[1]:
            need(f"weekly_schedule[{i}].date_range", f"請填寫第 {row['week']} 週的起訖日期")
        if not any(s.strip() for s in row["topics"] + row["chapters"]):
            need(f"weekly_schedule[{i}].topics", f"請填寫第 {row['week']} 週的授課主題或教材章節")
    return {"plannable": not missing, "missing": missing,
            "checked_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}


def prepare_course(course: dict, state: dict) -> dict:
    """Fill missing planning inputs on an independent personal course copy."""
    previous = course
    course = copy.deepcopy(course)
    semester = course["course_key"].split("_", 1)[0]
    period = state.get("user", {}).get("semesters", {}).get(semester, {})
    monday, weeks = _calendar(course, semester, period)
    protected = _prepare_grading(course)
    _assessment_dates(course, monday, weeks, protected)
    fill_chapters(course)
    course["readiness"] = _readiness(course, semester)
    checked = previous.get("readiness", {}).get("checked_at")
    if checked and {**course, "readiness": {**course["readiness"], "checked_at": checked}} == previous:
        course["readiness"]["checked_at"] = checked
    return course
