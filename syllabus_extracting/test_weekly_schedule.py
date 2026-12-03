"""Offline checks for weekly estimates and regeneration behavior."""

import copy
import json
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

import extract
import personal_course
import storage
import user_state


FIELDS = {"課號": "CE3007-B", "授課週數": "16", "授課內容": "網路概論、應用層、傳輸層"}
URL = "https://cis.ncu.edu.tw/Course/main/query/byKeywords?serialNo=52016&outline=52016&semester=1151"


def model_result(count=16, confirmed=()):
    return {
        "textbook": {"title": None, "authors": [], "edition": None, "chapters": []},
        "grading": [], "assessments": [], "source_topics": ["網路概論"],
        "weekly_schedule": [
            {"week": n, "date_range": [], "topics": [f"網路概論（{n}）" if count > 1 else "網路概論"], "chapters": [],
             "status": "confirmed" if n in confirmed else "estimated"}
            for n in range(1, count + 1)
        ],
    }


def build(fields, data):
    return extract.build_result("1151", "52016", extract.DEFAULT_MODEL, fields, {}, URL, URL, data)


class WeeklyScheduleTests(unittest.TestCase):
    def test_exam_week_is_not_an_explicit_lesson_week(self):
        fields = {"授課週數": "16", "評量配分比重": "第 9 週期中考", "授課內容": "日語基礎"}
        self.assertEqual(extract.explicitly_scheduled_weeks(fields), set())
        self.assertEqual(extract.explicitly_scheduled_weeks({**fields, "授課進度": "第 9 週：平假名"}), {9})

    def test_explicit_week_ranges_are_recognized_and_validated(self):
        fields = {**FIELDS, "授課內容": (
            "概論 (Week 1) 資料 (Weeks 2-4) 出版 (Weeks 5–7) 期中專題 (Week 8) "
            "科學傳播 (Week 9-11) 開放資源 (第１２週至第１５週) 期末專題 (Week 16)"
        ), "評量配分比重": "第 17 週補考"}
        weeks = set(range(1, 17))
        self.assertEqual(extract.explicitly_scheduled_weeks(fields), weeks)
        result = build(fields, model_result(confirmed=weeks))
        self.assertTrue(all(week["status"] == "confirmed" for week in result["weekly_schedule"]))

    def test_assessment_scope_without_textbook_chapters_is_left_empty(self):
        data = model_result()
        data["assessments"] = [{"id": "midterm", "scope": {
            "value": ["Ch1"], "status": "confirmed", "evidence": "模型推測"}}]
        data["weekly_schedule"][0]["chapters"] = ["Ch1"]
        result = build(FIELDS, data)
        self.assertEqual(result["assessments"][0]["scope"]["value"], [])
        self.assertEqual(result["assessments"][0]["scope"]["status"], "estimated")
        self.assertEqual(result["weekly_schedule"][0]["chapters"], [])

    def test_groq_rate_limit_waits_and_retries(self):
        class APIStatusError(Exception):
            status_code = 429

        class Completions:
            calls = 0

            def create(self, **body):
                self.calls += 1
                if self.calls == 1:
                    raise APIStatusError("Please try again in 12.6525s")
                return types.SimpleNamespace(choices=[types.SimpleNamespace(
                    message=types.SimpleNamespace(content=json.dumps(model_result())))])

        completions = Completions()
        fake = types.SimpleNamespace(Groq=lambda **kwargs: types.SimpleNamespace(
            chat=types.SimpleNamespace(completions=completions)), APIStatusError=APIStatusError,
            APIConnectionError=ConnectionError)
        with patch.dict(sys.modules, {"groq": fake}), patch.object(extract.time, "sleep") as sleep:
            extract.call_groq(FIELDS, {}, "test-key", extract.DEFAULT_MODEL)
        self.assertEqual(completions.calls, 2)
        sleep.assert_called_once()
        self.assertGreater(sleep.call_args.args[0], 12.65)

    def test_groq_request_too_large_retries_with_smaller_output_budget(self):
        class APIStatusError(Exception):
            status_code = 413

        request_bodies = []

        def create(**body):
            request_bodies.append(body)
            if len(request_bodies) == 1:
                raise APIStatusError("on tokens per minute: Limit 8,000, Requested 8,400")
            return types.SimpleNamespace(choices=[types.SimpleNamespace(
                message=types.SimpleNamespace(content=json.dumps(model_result())))])

        fake = types.SimpleNamespace(Groq=lambda **kwargs: types.SimpleNamespace(
            chat=types.SimpleNamespace(completions=types.SimpleNamespace(create=create))),
            APIStatusError=APIStatusError, APIConnectionError=ConnectionError)
        with patch.dict(sys.modules, {"groq": fake}), patch.object(extract.time, "sleep") as sleep:
            self.assertEqual(extract.call_groq(FIELDS, {}, "test-key", extract.DEFAULT_MODEL), model_result())
        first, second = request_bodies
        self.assertEqual(first["max_completion_tokens"], 4600)
        self.assertEqual(second["max_completion_tokens"], 3944)
        self.assertEqual(first["messages"], second["messages"])
        sleep.assert_not_called()

    def test_zero_padded_serial_matches_syllabus_and_search_row(self):
        syllabus = '<table><tr><td>流水號</td><td>1</td></tr><tr><td>學期</td><td>1151</td></tr></table>'
        search = '<table><tr><td>00001<br>LN0025-A</td><td>日文</td><td>教師</td><td>2</td><td>Mon234/TR-A001</td></tr></table>'
        with patch.object(extract, "fetch", side_effect=[syllabus, search]):
            fields, schedule, _, _ = extract.source_data("1151", "00001")
        self.assertEqual(fields["流水號"], "1")
        self.assertEqual(schedule["session"], "Mon234/TR-A001")

    def test_cross_listed_course_uses_official_shared_outline_link(self):
        search = """<table><tr><td>01135<br>PE4301-B</td><td>健身運動</td><td>邱文聲</td>
          <td>1</td><td>Wed34</td><td><a onclick="javascript:open_outline('/Course/main/query/byKeywords?serialNo=01135&amp;outline=1056&amp;semester=1151');">課綱</a></td></tr></table>"""
        syllabus = '<table><tr><td>流水號</td><td>1056</td></tr><tr><td>學期</td><td>1151</td></tr></table>'
        with patch.object(extract, "fetch", side_effect=["查無課綱", search, syllabus]):
            fields, schedule, url, search_url = extract.source_data("1151", "01135")
        self.assertEqual(fields["流水號"], "1056")
        self.assertEqual(schedule["section_code"], "PE4301-B")
        self.assertEqual(schedule["credits"], "1")
        self.assertEqual(schedule["session"], "Wed34")
        self.assertIn("serialNo=01135&outline=1056&semester=1151", url)
        self.assertIn("keyword=1135", search_url)

    def test_sixteen_estimated_weeks_without_dates_or_chapters(self):
        rows = build(FIELDS, model_result())["weekly_schedule"]
        self.assertEqual([row["week"] for row in rows], list(range(1, 17)))
        self.assertTrue(all(row["status"] == "estimated" and row["date_range"] == []
                            and row["chapters"] == [] for row in rows))

    def test_fullwidth_percent_in_grading(self):
        fields = {**FIELDS, "評量配分比重": "作業３０％，期末考７０％"}
        data = model_result()
        data["grading"] = [
            {"category": name, "weight": {"value": value, "status": "confirmed", "evidence": ""}}
            for name, value in (("作業", 30), ("期末考", 70))]
        self.assertEqual(build(fields, data)["grading"][0]["weight"]["value"], 30)

    def test_eleven_topics_spread_over_sixteen_weeks(self):
        topics = [f"主題{i}" for i in range(1, 12)]
        fields = {**FIELDS, "授課內容": "、".join(topics)}
        data = model_result()
        data["source_topics"] = topics
        assigned = []
        for i, topic in enumerate(topics):
            assigned.extend([f"{topic}（1）", f"{topic}（2）"] if i < 5 else [topic])
        for row, topic in zip(data["weekly_schedule"], assigned):
            row["topics"] = [topic]
        build(fields, data)
        data["weekly_schedule"][1]["topics"] = ["複習"]
        with self.assertRaisesRegex(ValueError, "不在課綱主題清單"):
            build(fields, data)

    def test_more_topics_than_weeks_group_adjacent(self):
        fields = {"課號": "CE3007-B", "授課週數": "2", "授課內容": "甲、乙、丙"}
        data = model_result(2)
        data["source_topics"] = ["甲", "乙", "丙"]
        data["weekly_schedule"][0]["topics"] = ["甲", "乙"]
        data["weekly_schedule"][1]["topics"] = ["丙"]
        build(fields, data)

    def test_numbered_topic_allows_space_before_part_label(self):
        fields = {"課號": "IM6055-*", "授課週數": "2", "授課內容": "1.What Is Information Security?"}
        data = model_result(2)
        data["source_topics"] = ["1.What Is Information Security?"]
        data["weekly_schedule"][0]["topics"] = ["1.What Is Information Security? （1）"]
        data["weekly_schedule"][1]["topics"] = ["1.What Is Information Security?（2）"]
        build(fields, data)

    def test_partial_and_complete_explicit_schedule(self):
        partial = {**FIELDS, "授課進度": "第 2 週：應用層；第 5 週：傳輸層"}
        build(partial, model_result(16, {2, 5}))
        with self.assertRaisesRegex(ValueError, "應標為 confirmed"):
            build(partial, model_result())
        complete = {**FIELDS, "授課進度": "；".join(f"第 {n} 週：主題" for n in range(1, 17))}
        build(complete, model_result(16, set(range(1, 17))))

    def test_missing_teaching_weeks_never_invents_total(self):
        fields = {"授課進度": "第 2 週：網路概論"}
        build(fields, {**model_result(0), "weekly_schedule": [
            {"week": 2, "date_range": [], "topics": ["網路概論"], "chapters": [], "status": "confirmed"}]})
        with self.assertRaisesRegex(ValueError, "不可推估"):
            build(fields, model_result())

    def test_bad_week_list_and_invented_chapter(self):
        for change in (lambda rows: rows.pop(),
                       lambda rows: rows[1].update(week=1),
                       lambda rows: rows[0].update(status="confirmed"),
                       lambda rows: rows[0].update(date_range=["2026-09-01"])):
            with self.subTest(change=change):
                data = copy.deepcopy(model_result())
                change(data["weekly_schedule"])
                with self.assertRaises(ValueError):
                    build(FIELDS, data)

    def test_four_invalid_generations_do_not_overwrite(self):
        with tempfile.TemporaryDirectory() as directory:
            original = build(FIELDS, model_result())
            with patch.object(storage, "DB_PATH", Path(directory) / "test.db"), \
                 patch.object(extract, "source_data", return_value=(FIELDS, {}, URL, URL)), \
                 patch.object(extract, "call_groq", side_effect=ValueError("truncated JSON")) as generate:
                storage.put_analysis("1151", "52016", original)
                with self.assertLogs("extract", level="ERROR"), self.assertRaisesRegex(RuntimeError, "AI 回傳格式不符"):
                    extract.extract("1151", "52016", "test-key")
                self.assertEqual(storage.get_analysis("1151", "52016"), original)
            self.assertEqual(generate.call_count, 4)


class ProseSyllabusTests(unittest.TestCase):
    def setUp(self):
        fixture = json.loads((Path(__file__).parent / "testdata" / "ce3007b.json").read_text(encoding="utf-8"))
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.addCleanup(patch.stopall)
        patch.object(storage, "DB_PATH", Path(tmp.name) / "syllabus.sqlite3").start()
        self.fields = fixture["fields"]
        source = self.fields, fixture["search_fields"], fixture["url"], fixture["search_url"]
        patch.object(extract, "source_data", return_value=source).start()
        self.output = fixture["groq_output"]
        self.generate = patch.object(extract, "call_groq", return_value=self.output).start()
        patch.object(extract, "_groq_json", side_effect=RuntimeError("offline fixture")).start()

    def test_empty_topics_save_estimated_plannable_course(self):
        result = extract.extract("1151", "52016", "test-key")
        self.generate.assert_called_once()
        self.assertEqual(storage.get_analysis("1151", "52016"), result)
        self.assertEqual(result["course"]["textbook"]["title"], self.output["textbook"]["title"])
        self.assertEqual(len(result["course"]["textbook"]["chapters"]), 16)
        self.assertEqual(result["assessments"][1]["scope"]["value"], [f"U{i}" for i in range(1, 17)])
        self.assertEqual([(g["category"], g["weight"]["value"]) for g in result["grading"]],
                         [("midterm", 35), ("final exam", 35), ("HWs+mini-tests", 30)])
        self.assertIn("課綱未列出各週主題，週次內容為推估", result["warnings"])
        weeks = result["weekly_schedule"]
        self.assertEqual([row["week"] for row in weeks], list(range(1, 17)))
        for row in weeks:
            self.assertEqual(row["topics"], [f"第 {row['week']} 週課程內容（課綱未列週次主題）"])
            self.assertEqual((row["status"], row["chapters"], row["date_range"]), ("estimated", [f"U{row['week']}"], []))
            self.assertTrue(row["evidence"])

        user_state.initialize_planner_state("demo", {})
        state = user_state.read_state("demo")
        state["user"]["semesters"] = {"115-1": {"start_date": "2026-09-07", "end_date": None}}
        user_state.save_state("demo", state)
        course = personal_course.save_course(personal_course.draft_course(result, "demo"), result)
        self.assertTrue(course["readiness"]["plannable"], course["readiness"]["missing"])
        self.assertEqual(course["warnings"], result["warnings"])

    def test_verbatim_prose_topics_keep_valid_model_distribution(self):
        topics = ["Web", "DNS", "UDP/TCP"]
        self.output["source_topics"] = topics
        labels = [f"{topic}（{i}）" for topic, count in zip(topics, (5, 6, 5)) for i in range(1, count + 1)]
        for row, topic in zip(self.output["weekly_schedule"], labels):
            row["topics"] = [topic]
        result = extract.extract("1151", "52016", "test-key")
        self.generate.assert_called_once()
        self.assertEqual([row["topics"] for row in result["weekly_schedule"]], [[t] for t in labels])

    def test_invalid_distribution_reuses_only_verified_topics_in_source_order(self):
        self.output["source_topics"] = ["UDP/TCP", "Web", "DNS", "Web", "未列的主題"]
        for count, expected in [(4, [["Web（1）"], ["Web（2）"], ["DNS"], ["UDP/TCP"]]),
                                (2, [["Web", "DNS"], ["UDP/TCP"]])]:
            with self.subTest(count=count):
                self.fields["授課週數"] = str(count)
                self.output["weekly_schedule"] = self.output["weekly_schedule"][:count]
                result = extract.extract("1151", "52016", "test-key")
                self.assertEqual([row["topics"] for row in result["weekly_schedule"]], expected)

    def test_unverified_grading_with_empty_topics_saves_for_review(self):
        self.output["grading"][0]["weight"]["value"] = 5
        with self.assertLogs("extract", level="WARNING") as logs:
            result = extract.extract("1151", "52016", "test-key")
        self.assertIn("已知評分比例加總不等於 100", "\n".join(logs.output))
        weight = result["grading"][0]["weight"]
        self.assertEqual((weight["value"], weight["status"]), (None, "estimated"))
        self.assertIn("5%", weight["evidence"])
        self.assertEqual(self.generate.call_count, 4)
        self.assertEqual(storage.get_analysis("1151", "52016"), result)
        prepared = personal_course.prepare_course(result, {"user": {"semesters": {
            "115-1": {"start_date": "2026-09-07"}}}})
        self.assertEqual(prepared["grading"][0]["weight"]["value"], 35)
        self.assertEqual(prepared["grading"][0]["weight"]["status"], "estimated")
        self.assertTrue(prepared["readiness"]["plannable"], prepared["readiness"]["missing"])

    def test_server_schema_failure_is_logged_and_localized(self):
        self.generate.side_effect = ValueError("Generated JSON does not match the expected schema")
        with self.assertLogs("extract", level="ERROR") as logs, self.assertRaises(RuntimeError) as error:
            extract.extract("1151", "52016", "test-key")
        self.assertIn("Generated JSON", logs.output[0])
        self.assertEqual(str(error.exception), "課綱分析失敗：AI 回傳格式不符，請重試")
        self.assertEqual(self.generate.call_count, 4)
        self.assertIsNone(storage.get_analysis("1151", "52016"))

    def test_topic_fallback_preserves_warnings_for_scope_and_week_date(self):
        self.output["textbook"]["chapters"] = [{"id": "Ch1", "title": "Web"}]
        self.output["assessments"][0]["scope"]["value"] = ["Ch1", "Ch2"]
        self.output["weekly_schedule"][-1]["date_range"] = ["2026-09-07"]
        result = extract.extract("1151", "52016", "test-key")
        self.assertEqual(result["assessments"][0]["scope"]["value"], ["Ch1"])
        self.assertEqual(result["weekly_schedule"][-1]["date_range"], [])
        self.assertIn("Midterm Exam 的評量範圍", "\n".join(result["warnings"]))
        self.assertIn("第 16 週沒有可靠日期", "\n".join(result["warnings"]))


if __name__ == "__main__":
    unittest.main()
