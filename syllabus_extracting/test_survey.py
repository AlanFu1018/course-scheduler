"""Replay the semester 1151 Groq survey without contacting NCU or Groq."""
import copy
from itertools import cycle
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import extract
import personal_course
import storage
import user_state


class SurveyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cases = json.loads((Path(__file__).parent / "testdata" / "survey_1151.json").read_text("utf-8"))

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        db = patch.object(storage, "DB_PATH", Path(folder.name) / "survey.sqlite3")
        db.start()
        self.addCleanup(db.stop)

    def replay(self, serial, responses):
        case = self.cases[serial]
        source = tuple(case[k] for k in ("fields", "search_fields", "url", "search_url"))
        with patch.object(extract, "source_data", return_value=source), \
             patch.object(extract, "_groq_json", side_effect=RuntimeError("offline fixture")), \
             patch.object(extract, "call_groq", side_effect=responses), self.assertLogs("extract", level="WARNING"):
            result = extract.extract("1151", serial, "fixture")
        self.assertEqual(storage.get_analysis("1151", serial), result)
        return result

    def test_each_recording_can_start_the_retry_cycle_and_save_a_plannable_course(self):
        expected = {"52006": [95, 5], "52007": [90, 10], "21001": [20, 50, 30],
                    "09042": [60, 20, 20], "51006": [30, 40, 30], "52001": [25, 25, 50]}
        self.assertEqual(self.cases.keys(), expected.keys())
        for serial, case in self.cases.items():
            outputs = case["groq_outputs"]
            self.assertEqual(len(outputs), 2)
            for i in range(len(outputs)):
                with self.subTest(serial=serial, recording=i):
                    analysis = self.replay(serial, cycle(outputs[i:] + outputs[:i]))
                    self.assertEqual([g["weight"]["value"] for g in analysis["grading"]], expected[serial])
                    warnings = "\n".join(analysis["warnings"])
                    if serial in ("52006", "21001"):
                        category, expression = ("Exams", "60% + 35%") if serial == "52006" else ("期中考試", "25% + 25%")
                        weight = next(g["weight"] for g in analysis["grading"] if g["category"] == category)
                        self.assertEqual(weight["status"], "estimated")
                        self.assertIn(expression, weight["evidence"])
                        self.assertIn(expression, warnings)
                    if serial == "52001":
                        lab = analysis["related_rubric"]
                        self.assertEqual([r["weight"]["value"] for r in lab["grading"]], [30, 30, 40])
                        self.assertEqual(len(lab["assessments"]), 3)
                        self.assertIn("200%", warnings)
                    if serial in ("09042", "51006") or (serial == "52007" and i == 1):
                        self.assertIn("已修正逐週進度", warnings)
                    user = f"survey_{serial}_{i}"
                    user_state.initialize_planner_state(user, {})
                    state = user_state.read_state(user)
                    state["user"]["semesters"] = {"115-1": {"start_date": "2026-09-07", "end_date": None}}
                    user_state.save_state(user, state)
                    course = personal_course.save_course(personal_course.draft_course(analysis, user), analysis)
                    self.assertTrue(course["readiness"]["plannable"], course["readiness"]["missing"])
                    if serial == "52006":
                        exams = [a for a in course["assessments"] if a["type"] == "exam"]
                        self.assertCountEqual([(a["weight"]["value"], a["date"]["week"]) for a in exams],
                                              [(30, 5), (30, 11), (35, 16)])
                    self.assertEqual(storage.get_course(user, course["course_key"]), course)

    def test_last_parseable_attempt_repairs_topics_after_format_errors(self):
        output = self.cases["52007"]["groq_outputs"][1]
        result = self.replay("52007", [ValueError("truncated JSON")] * 3 + [output])
        self.assertIn("logic 跨週標號錯誤", "\n".join(result["warnings"]))
        self.assertEqual(result["weekly_schedule"][0]["topics"], ["logic（1）"])

    def test_later_bad_json_preserves_earlier_verified_fields_and_total_warning(self):
        output = self.cases["52006"]["groq_outputs"][1]
        result = self.replay("52006", [output] + [ValueError("truncated JSON")] * 3)
        self.assertEqual([g["weight"]["value"] for g in result["grading"]], [30, 35, 5])
        self.assertIn("合計 70%", "\n".join(result["warnings"]))

    def test_unverified_assessment_fields_are_independently_downgraded(self):
        output = copy.deepcopy(self.cases["21001"]["groq_outputs"][0])
        item = output["assessments"][0]
        item["weight"]["value"] = 30  # Literal for the final only.
        item["date"].update(value="2026-02-31", week=99, status="confirmed")
        item["scope"]["value"] = ["Ch99"]
        broken = self.replay("21001", cycle([output]))
        first = broken["assessments"][0]
        self.assertEqual(first["id"], item["id"])
        for field, empty in (("weight", None), ("date", None), ("scope", [])):
            self.assertEqual((first[field]["value"], first[field]["status"]), (empty, "estimated"))
            self.assertIn(first[field]["evidence"], broken["warnings"])
        self.assertIsNone(first["date"]["week"])
        self.assertEqual(broken["assessments"][1], output["assessments"][1])

    def test_multiplication_without_printed_subtotal_and_malformed_field(self):
        case = self.cases["52006"]
        fields = {**case["fields"], "評量配分比重": "Exams 30% × 2, Homework 40%"}
        output = copy.deepcopy(case["groq_outputs"][0])
        output["grading"][0]["weight"]["value"] = 60
        output["grading"][1]["weight"]["value"] = 40
        del output["assessments"][0]["weight"]
        with patch.dict(case, fields=fields):
            result = self.replay("52006", cycle([output]))
        weight = result["grading"][0]["weight"]
        self.assertEqual((weight["value"], weight["status"]), (60, "estimated"))
        self.assertIn("30% × 2 = 60%", weight["evidence"])
        missing = result["assessments"][0]["weight"]
        self.assertEqual((missing["value"], missing["status"]), (None, "estimated"))
        self.assertIn("assessments[0].weight", "\n".join(result["warnings"]))

    def test_invalid_week_keeps_a_verified_assessment_date(self):
        case = self.cases["21001"]
        fields = {**case["fields"], "授課進度": "期中考試 1 於 2026/10/20 舉行；第 7 週函數"}
        output = copy.deepcopy(case["groq_outputs"][0])
        output["assessments"][0]["date"].update(value="2026-10-20", week=7, status="confirmed",
                                                evidence="期中考試 1 於 2026/10/20 舉行")
        with patch.dict(case, fields=fields):
            result = self.replay("21001", cycle([output]))
        when = result["assessments"][0]["date"]
        self.assertEqual((when["value"], when["week"], when["status"]), ("2026-10-20", None, "confirmed"))
        self.assertIn(when["week_meta"]["evidence"], result["warnings"])
