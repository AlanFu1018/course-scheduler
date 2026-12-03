import copy
import unittest
from datetime import datetime

from personal_course import prepare_course


def sourced(value, status="estimated"):
    return {"value": value, "status": status, "evidence": "覆核前的依據"}


def assessment(title, kind, weight=None):
    return {"id": title, "title": title, "type": kind, "weight": sourced(weight),
            "date": {**sourced(None), "week": None}, "scope": sourced([]), "note": None}


class PreparationTests(unittest.TestCase):
    def setUp(self):
        self.period = {"start_date": "2026-09-09", "end_date": None}  # Wednesday
        self.state = {"user": {"semesters": {"115-1": self.period}}, "user_courses": []}
        self.course = {"course_key": "115-1_CE3005", "start_date": None, "end_date": None,
                       "course": {"sessions": [{"weekday": 4}, {"weekday": 5}]},
                       "grading": [{"category": "作業", "weight": sourced(100, "confirmed")}],
                       "assessments": [assessment("作業一", "homework", 20),
                                       assessment("作業二", "homework"),
                                       assessment("作業三", "homework")],
                       "weekly_schedule": [
                           {"week": i, "topics": ["概論"], "chapters": [], "date_range": [],
                            "status": "confirmed"} for i in range(1, 17)]}

    def test_calendar_remaining_weights_and_project_week(self):
        before = copy.deepcopy(self.course)
        result = prepare_course(self.course, self.state)
        self.assertEqual(self.course, before)
        self.assertEqual(result["start_date"], "2026-09-09")
        self.assertEqual(result["end_date"], "2026-12-29")
        first, last = result["weekly_schedule"][0], result["weekly_schedule"][-1]
        self.assertEqual(first["date_range"], ["2026-09-07", "2026-09-13"])
        self.assertEqual(last["date_range"], ["2026-12-21", "2026-12-27"])
        self.assertEqual(first["status"], "confirmed")
        self.assertEqual(first["date_range_meta"]["status"], "estimated")
        self.assertEqual([a["weight"]["value"] for a in result["assessments"]], [20, 40, 40])
        for a in result["assessments"]:
            self.assertEqual((a["date"]["week"], a["date"]["value"]), (16, "2026-12-24"))
            self.assertEqual(a["date"]["status"], "estimated")
        self.assertEqual(result["readiness"]["missing"], [])
        self.assertTrue(result["readiness"]["plannable"])
        self.assertIsNotNone(datetime.fromisoformat(result["readiness"]["checked_at"]).tzinfo)

    def test_semester_default_explicit_end_and_clamp(self):
        self.period["end_date"] = "2026-12-20"
        self.assertEqual(prepare_course(self.course, self.state)["end_date"], "2026-12-20")
        self.course["weekly_schedule"] = []
        self.assertEqual(prepare_course(self.course, self.state)["end_date"], "2026-12-20")
        self.period["end_date"] = None
        result = prepare_course(self.course, self.state)
        self.assertEqual(result["end_date"], "2027-01-12")
        self.assertEqual(result["assessments"][0]["date"]["week"], 18)
        self.course["start_date"] = "2026-09-11"
        self.assertEqual(prepare_course(self.course, self.state)["start_date"], "2026-09-11")

    def test_exam_categories_weights_spacing_and_monday_fallback(self):
        self.course["course"]["sessions"] = []
        self.course["grading"] = [{"category": label, "weight": sourced(weight)}
                                  for label, weight in [("期中考", 40), ("final", 30), ("測驗", 30)]]
        self.course["assessments"] = [assessment("Midterm I", "exam"), assessment("Midterm II", "exam"),
                                      assessment("Quiz A", "quiz"), assessment("Quiz B", "quiz")]
        result = prepare_course(self.course, self.state)
        exams = result["assessments"]
        self.assertEqual(len(exams), 5)
        self.assertEqual([a["weight"]["value"] for a in exams], [20, 20, 15, 15, 30])
        self.assertEqual([a["date"]["week"] for a in exams], [5, 11, 8, 16, 16])
        self.assertEqual(exams[-1]["date"]["value"], "2026-12-21")
        self.assertEqual((exams[-1]["type"], exams[-1]["scope"]["value"]), ("exam", []))
        again = prepare_course(result, self.state)
        self.assertEqual(again["assessments"], exams)
        self.assertEqual(again["weekly_schedule"], result["weekly_schedule"])

    def test_new_end_recomputes_legacy_exam_week_but_keeps_syllabus_week(self):
        self.course["weekly_schedule"] = []
        self.course["assessments"] = [assessment("final", "exam", 50), assessment("quiz", "quiz", 50)]
        self.course["assessments"][1]["date"]["week"] = 4
        saved = prepare_course(self.course, self.state)
        final, quiz = [a["date"] for a in saved["assessments"]]
        self.assertEqual((final["week"], quiz["week"]), (18, 4))
        del final["week_meta"]  # Previously only the date evidence identified an inferred week.
        self.period["end_date"] = "2026-11-15"
        updated = prepare_course(saved, self.state)
        final, quiz = [a["date"] for a in updated["assessments"]]
        self.assertEqual((final["week"], final["value"]), (10, "2026-11-12"))
        self.assertEqual((quiz["week"], quiz["value"]), (4, "2026-10-01"))
        removed = prepare_course(updated, {"user": {}})
        self.assertIsNone(removed["start_date"])
        self.assertIsNone(removed["end_date"])
        self.assertEqual([a["date"]["value"] for a in removed["assessments"]], [None, None])
        self.assertFalse(removed["readiness"]["plannable"])

    def prepare_exams(self, categories, evidence, existing=()):
        self.course["grading"] = [{"category": name, "weight": {**sourced(total), "evidence": evidence}}
                                  for name, total in categories]
        self.course["assessments"] = list(existing)
        result = prepare_course(self.course, self.state)
        self.assertEqual(prepare_course(result, self.state)["assessments"], result["assessments"])
        return result["assessments"]

    def test_ce2006_b_three_exams(self):
        self.course["course_key"] = "115-1_CE2006-B"
        self.course["course"]["textbook"] = {"title": None, "chapters": []}
        for row in self.course["weekly_schedule"]:
            row["topics"] = [f"主題{row['week']}"]
        exams = self.prepare_exams([("作業", 15), ("平時分數", 10), ("考試", 75)],
                                   "1. 作業: 15 % 2. 平時分數:10% 3.考試 * 3 = 75 %")
        self.assertEqual([a["title"] for a in exams], ["考試 1", "考試 2", "考試 3"])
        self.assertEqual(len({a["id"] for a in exams}), 3)
        self.assertEqual([a["date"]["week"] for a in exams], [5, 11, 16])
        self.assertEqual([a["scope"]["value"] for a in exams],
                         [[f"U{i}" for i in range(start, end)] for start, end in [(1, 6), (6, 12), (12, 17)]])
        self.assertEqual([a["date"]["value"] for a in exams], ["2026-10-08", "2026-11-19", "2026-12-24"])
        for item in exams:
            self.assertEqual(item["weight"]["value"], 25)
            for field in (item, item["weight"]):
                self.assertEqual(field["status"], "estimated")
                self.assertIn("考試 * 3", field["evidence"])
            self.assertEqual(item["date"]["status"], "estimated")

    def test_separate_midterm_and_final_clauses(self):
        for categories, evidence, weights in [
            ([("期中考試", 50), ("期末考試", 30)], "期中考試(25%,25%) 期末考試(30%)", [25, 25, 30]),
            ([("期中考", 50), ("期末考", 30)], "期中考 2 次 期末考(30%)", [25, 25, 30]),
            ([("midterm", 60), ("final", 35)], "midterm 30% * 2 = 60% + final 35%", [30, 30, 35]),
            ([("Exams", 95)], "Exams * 3 : midterm 30% * 2 = 60% + final 35%", [30, 30, 35]),
            ([("期中考試(25%,25%) 期末考試(30%)", 80)], "", [25, 25, 30]),
        ]:
            with self.subTest(evidence=evidence, categories=categories):
                exams = self.prepare_exams(categories, evidence)
                self.assertEqual([a["weight"]["value"] for a in exams], weights)
                self.assertEqual([a["date"]["week"] for a in exams], [5, 11, 16])

    def test_weight_list_in_evidence_and_count_in_label(self):
        exams = self.prepare_exams([("期中考 × 2", 50)], "期中考(20%,30%)")
        self.assertEqual([(a["title"], a["weight"]["value"]) for a in exams],
                         [("期中考 1", 20), ("期中考 2", 30)])
        exams = self.prepare_exams([("期中考試", 50)], "期中考試 依課綱配分推算：20% + 30% = 50%")
        self.assertEqual([a["weight"]["value"] for a in exams], [20, 30])

    def test_count_spellings_and_single_final(self):
        for label, evidence, count in [
            ("考試×3", "", 3), ("考試", "x3", 3), ("考試", "3 次", 3), ("考試", "三次", 3),
            ("期中考 2 次", "", 2), ("考試", "考試十次", 10), ("Midterms", "two midterms", 2),
            ("考試", "3 exams", 3), ("期末考", "期末考 40%", 1),
            ("期末考", "three midterms + final 40%", 1),
            ("期末考", "期末考 40% + 作業 x3", 1),
        ]:
            with self.subTest(label=label, evidence=evidence):
                exams = self.prepare_exams([(label, 40)], evidence)
                self.assertEqual(len(exams), count)
                self.assertEqual([e["weight"]["value"] for e in exams], [40 / count] * count)
                if count == 1:
                    self.assertEqual((exams[0]["id"], exams[0]["title"], exams[0]["date"]["week"]),
                                     ("exam-期末考", "期末考", 16))

    def test_partial_and_complete_groq_assessments(self):
        second = assessment("期中考 2", "exam")
        second["weight"] = sourced(30, "confirmed")
        second["date"] = {**sourced("2026-11-19", "user_supplied"), "week": 11}
        exams = self.prepare_exams([("期中考", 50)], "期中考(20%,30%)", [second])
        self.assertEqual([a["weight"]["value"] for a in exams], [20, 30])
        self.assertEqual(exams[0]["date"]["week"], 5)
        self.assertEqual(exams[1], second)
        first = {**copy.deepcopy(second), "id": "groq-first", "title": "Midterm I"}
        first["weight"] = sourced(20, "user_supplied")
        exams = self.prepare_exams([("期中考", 50)], "期中考(20%,30%)", [first, second])
        self.assertEqual(exams, [first, second])

    def test_edited_legacy_and_confirmed_rows_keep_all_fields_on_recheck(self):
        legacy, = self.prepare_exams([("考試", 75)], "考試 75%")
        for edit in ({"weight": sourced(40, "user_supplied")}, {"note": "自訂"},
                     {"title": "校外考試"}, {"status": "confirmed"}):
            with self.subTest(edit=edit):
                protected = {**legacy, **edit}
                exams = self.prepare_exams([("考試", 75)], "考試 * 3 = 75%", [protected])
                self.assertEqual(exams[0], protected)
                self.assertEqual([a["title"] for a in exams[1:]], ["考試 2", "考試 3"])

    def test_shared_rubric_matches_specific_category_before_generic_exam(self):
        existing = assessment("期中考試 1", "exam", 20)
        exams = self.prepare_exams([("考試", 60), ("期中考試", 40)], "考試×3 期中考試×2", [existing])
        self.assertEqual(len(exams), 5)
        self.assertEqual([a["date"]["week"] for a in exams], [5, 5, 11, 16, 11])

    def test_preserve_protected_values_and_correct_week_even_if_date_protected(self):
        a, b, c = self.course["assessments"]
        a["date"] = {**sourced("2026-10-11", "confirmed"), "week": 77}
        b["date"] = {**sourced("2026-10-12", "user_supplied"), "week": 1}
        c["date"]["week"] = 12
        c["weight"] = sourced(None, "user_supplied")
        week = self.course["weekly_schedule"][0]
        week.update(date_range=["2026-09-09", "2026-09-11"], status="user_supplied")
        result = prepare_course(self.course, self.state)
        for actual, original, expected in zip(result["assessments"], [a, b], [5, 6]):
            self.assertEqual(actual["date"]["week"], expected)
            for key in ("value", "status", "evidence"):
                self.assertEqual(actual["date"][key], original["date"][key])
        self.assertEqual(result["weekly_schedule"][0], week)
        self.assertEqual(result["assessments"][2]["weight"], c["weight"])
        self.assertEqual(result["assessments"][2]["date"]["week"], 12)
        self.assertFalse(result["readiness"]["plannable"])

    def test_exam_spacing_counts_dated_siblings_and_matches_combined_grading(self):
        self.course["grading"] = [{"category": label, "weight": sourced(weight)}
                                  for label, weight in [("Midterms", 40), ("HWs + mini-tests", 40), ("final", 20)]]
        first = assessment("第一次期中考", "exam")
        first["date"] = {**sourced("2026-10-01", "confirmed"), "week": 4}
        self.course["assessments"] = [first, assessment("第二次期中考", "exam"),
                                      assessment("HW 1", "homework"), assessment("Quiz 1", "quiz")]
        result = prepare_course(self.course, self.state)
        assessments = result["assessments"]
        self.assertEqual([a["date"]["week"] for a in assessments], [4, 11, 16, 16, 16])
        self.assertEqual([a["weight"]["value"] for a in assessments], [20] * 5)
        self.assertEqual(assessments[0]["date"], first["date"])
        self.assertTrue(result["readiness"]["plannable"])

    def test_inference_evidence_and_non_exam_deadlines(self):
        for kind in ("report", "project", "presentation"):
            for sessions, due in (([{"weekday": 5}, {"weekday": 3}], "2026-12-23"), ([], "2026-12-21")):
                with self.subTest(kind=kind, sessions=sessions):
                    self.course["course"]["sessions"] = sessions
                    self.course["grading"] = [{"category": kind, "weight": sourced(100)}]
                    self.course["assessments"] = [assessment("交付", kind), assessment("指定日期", kind, 25)]
                    protected = {**sourced("2026-10-01", "user_supplied"), "week": 12}
                    self.course["assessments"][1]["date"] = protected
                    prepared = prepare_course(self.course, self.state)
                    first, second = prepared["assessments"]
                    self.assertEqual((first["date"]["value"], first["date"]["week"], first["weight"]["value"]), (due, 16, 75))
                    self.assertEqual(second["date"]["value"], protected["value"])
                    self.assertEqual(second["date"]["status"], "user_supplied")
                    for meta in [prepared["start_date_meta"], prepared["end_date_meta"],
                                 prepared["weekly_schedule"][0]["date_range_meta"], first["weight"],
                                 first["date"], second["date"]["week_meta"]]:
                        self.assertEqual(meta["status"], "estimated")
                        self.assertRegex(meta["evidence"], "[一-鿿]")

    def test_stable_exam_ids_after_a_second_review(self):
        original = assessment("作業一", "homework", 20)
        original["id"] = "exam-final"
        self.course["grading"] = [{"category": name, "weight": sourced(weight)}
                                  for name, weight in [("final", 50), ("作業", 50)]]
        twin = {**assessment("作業一", "homework"), "id": "legacy-homework"}
        self.course["assessments"] = [original, twin]
        first = prepare_course(self.course, self.state)
        second = prepare_course(first, self.state)
        self.assertEqual(second["assessments"], first["assessments"])
        self.assertEqual([a["id"] for a in second["assessments"]], ["exam-final", "legacy-homework", "exam-final-2"])
        self.assertIn("評分類別", second["assessments"][-1]["evidence"])

    def test_reports_all_gaps_and_out_of_range_dates(self):
        self.course["grading"][0]["weight"] = sourced(None)
        self.course["weekly_schedule"][0]["topics"] = ["   "]
        result = prepare_course(self.course, {"user": {}})
        problems = {p["field"]: p["message"] for p in result["readiness"]["missing"]}
        self.assertIn("115-1 學期開始日", problems["start_date"])
        for field in ["end_date", "grading[0].weight.value", "assessments[1].weight.value",
                      "assessments[0].date.value", "weekly_schedule[0].date_range",
                      "weekly_schedule[0].topics"]:
            self.assertIn(field, problems)
        self.course["weekly_schedule"][0]["chapters"] = ["Ch1"]
        self.course["assessments"][0]["date"] = {**sourced("2027-01-01", "user_supplied"), "week": 1}
        self.course["grading"][0]["weight"]["value"] = 99.99
        result = prepare_course(self.course, self.state)
        self.assertEqual([p["field"] for p in result["readiness"]["missing"]], ["assessments[0].date.value"])
        self.course["grading"][0]["weight"]["value"] = 99.989
        self.assertIn("grading", [p["field"] for p in prepare_course(self.course, self.state)["readiness"]["missing"]])


if __name__ == "__main__":
    unittest.main()
