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
import storage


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
            chat=types.SimpleNamespace(completions=completions)), APIStatusError=APIStatusError)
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
            APIStatusError=APIStatusError)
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
            invalid = model_result(15)
            with patch.object(storage, "DB_PATH", Path(directory) / "test.db"), \
                 patch.object(extract, "source_data", return_value=(FIELDS, {}, URL, URL)), \
                 patch.object(extract, "call_groq", return_value=invalid) as generate:
                storage.put_analysis("1151", "52016", original)
                with self.assertRaisesRegex(RuntimeError, "4 次生成"):
                    extract.extract("1151", "52016", "test-key")
                self.assertEqual(storage.get_analysis("1151", "52016"), original)
            self.assertEqual(generate.call_count, 4)


if __name__ == "__main__":
    unittest.main()
