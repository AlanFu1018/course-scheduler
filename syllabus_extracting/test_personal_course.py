import copy
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import extract
import personal_course as pc
import storage
import user_state as us
from test_weekly_schedule import FIELDS, URL, model_result


class PersonalCourseTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_patch = patch.object(storage, "DB_PATH", Path(self.tmp.name) / "test.sqlite3")
        self.db_patch.start()
        self.analysis = extract.build_result("1151", "52016", extract.DEFAULT_MODEL, FIELDS,
            {"session": "Mon234/E6-A204"}, URL, URL, model_result())
        storage.put_analysis("1151", "52016", self.analysis)

    def tearDown(self):
        self.db_patch.stop()
        self.tmp.cleanup()

    def onboard(self, user_id):
        state = us.new_state(user_id)
        state["user"]["availability"][0]["weekly_slots"] = [
            {"weekday": 1, "start_time": "19:00", "end_time": "20:00"}]
        us.save_state(user_id, state)

    def test_search_keeps_section_serials_separate(self):
        html = "<table><tr><td>52015<br>CE3007-A</td><td>Network</td><td>A</td><td>3</td><td>Mon123/R1</td></tr><tr><td>52016<br>CE3007-B</td><td>Network</td><td>B</td><td>3</td><td>Mon234/R2</td></tr></table>"
        with patch.object(pc, "fetch", return_value=html):
            rows = pc.search_courses("1151", "Network")
        self.assertEqual([row["serial_no"] for row in rows], ["52015", "52016"])
        self.assertEqual([row["analysis_exists"] for row in rows], [False, True])
        self.assertEqual(rows[1]["sessions"][0]["start_time"], "09:00")

    def test_course_key_is_semester_and_section_code(self):
        # NCU section codes already carry the class suffix (CE3007-A, CE3007-B).
        other = extract.build_result("1151", "52015", extract.DEFAULT_MODEL, {**FIELDS, "課號": "CE3007-A"},
            {"session": "Mon789/E6-A204"}, URL, URL, model_result())
        self.assertEqual(other["course_key"], "115-1_CE3007-A")
        self.assertNotEqual(self.analysis["course_key"], other["course_key"])

    def test_catalog_reloads_unsplit_course_titles(self):
        storage.put_semester_catalog("1151", int(pc.time()), [{"name": "舊課名"}])
        html = ('<table><tr><td>00001<br>LN1001-A</td>'
                '<td>日文(一)A<br><span class="engclass">Japanese(I) A</span>'
                '<span class="notice"><br>零<span>起點</span>初級課程。大學部課程。</span>'
                '<span class="descript"><br></span></td>'
                '<td>老師</td><td>3</td><td>Mon3/R1</td></tr></table>')
        with patch.dict(pc._catalogs, clear=True), patch.object(pc, "fetch", return_value=html) as fetch, patch.object(pc, "Thread") as thread:
            self.assertEqual(pc.semester_catalog("1151"), [{"name": "舊課名"}])
            self.assertEqual(pc.semester_catalog("1151"), [{"name": "舊課名"}])
            fetch.assert_not_called()
            thread.assert_called_once()
            worker = thread.call_args.kwargs
            worker["target"](*worker["args"])
            course, = pc.semester_catalog("1151")
            self.assertEqual((course["name"], course["name_en"], course["note"]),
                             ("日文(一)A", "Japanese(I) A", "零起點初級課程。大學部課程。"))
            self.assertEqual(pc.semester_catalog("1151"), [course])
            fetch.assert_called_once()
        self.assertEqual(storage.get_semester_catalog("1151", 0)[1], [course])

    def test_slot_catalog_loads_all_pages_and_reuses_them_for_other_slots(self):
        first = """<table><tr><td>52015 CE3007-A</td><td>First</td><td>A</td><td>3</td>
          <td>Mon123/R1 WedF/R2</td></tr></table>
          <div class="pagelinks"><a href=/Course/main/query/byKeywords?year=115&d-49489-p=2><strong>»</strong></a></div>"""
        second = """<table><tr><td>52016 CE3007-A</td><td>Second</td><td>B</td><td>3</td>
          <td>Mon234/R3</td></tr></table><div class="pagelinks"><strong>»</strong></div>"""
        with patch.object(pc, "_catalogs", {}), patch.object(pc, "fetch", side_effect=[first, second]) as fetch:
            self.assertEqual([row["serial_no"] for row in pc.courses_by_slot("1151", "1", "2")], ["52015", "52016"])
            self.assertEqual([row["serial_no"] for row in pc.courses_by_slot("1151", "3", "F")], ["52015"])
            self.assertEqual(pc.courses_by_slot("1151", "2", "2"), [])
            self.assertEqual(fetch.call_count, 2)
            self.assertIn("d-49489-p=2", fetch.call_args.args[0])

    def test_catalog_survives_restart_and_refreshes_after_expiry(self):
        first = "<table><tr><td>52015 CE3007-A</td><td>First</td><td>A</td><td>3</td><td>Mon1/R1</td></tr></table>"
        second = "<table><tr><td>52016 CE3007-B</td><td>Second</td><td>B</td><td>3</td><td>Tue2/R2</td></tr></table>"
        with patch.object(pc, "time", return_value=10_000), patch.object(pc, "_catalogs", {}), patch.object(pc, "fetch", return_value=first):
            self.assertEqual(pc.semester_catalog("1151")[0]["serial_no"], "52015")
        with patch.object(pc, "time", return_value=10_001), patch.object(pc, "_catalogs", {}), patch.object(pc, "fetch") as fetch:
            self.assertEqual(pc.courses_by_slot("1151", "1", "1")[0]["serial_no"], "52015")
            fetch.assert_not_called()
        with patch.object(pc, "time", return_value=10_002 + pc.CATALOG_TTL_SECONDS), patch.object(pc, "_catalogs", {}), patch.object(pc, "fetch", return_value=second), patch.object(pc, "Thread") as thread:
            self.assertEqual(pc.semester_catalog("1151")[0]["serial_no"], "52015")
            worker = thread.call_args.kwargs
            worker["target"](*worker["args"])
            self.assertEqual(pc.semester_catalog("1151")[0]["serial_no"], "52016")
        self.assertEqual(storage.get_semester_catalog("1151", 0)[1][0]["serial_no"], "52016")

    def test_timed_out_catalog_refresh_keeps_legacy_slot_results(self):
        old_course = {
            "name": "日文(一)A Japanese(I) A 零起點初級課程。",
            "serial_no": "52016",
            "sessions": extract.parse_sessions("Mon3/R1"),
        }
        storage.put_semester_catalog("1151", 10_000, [old_course])
        with patch.object(pc, "_catalogs", {}), patch.object(pc, "_catalog_retry_after", {}), patch.object(pc, "Thread") as thread, patch.object(pc, "fetch", side_effect=TimeoutError):
            self.assertEqual(pc.courses_by_slot("1151", "1", "3"), [old_course])
            worker = thread.call_args.kwargs
            with self.assertLogs(pc.__name__, level="WARNING"):
                worker["target"](*worker["args"])
            self.assertEqual(pc.courses_by_slot("1151", "1", "3"), [old_course])
            self.assertEqual(pc.courses_by_slot("1151", "2", "3"), [])
            thread.assert_called_once()
        self.assertEqual(storage.get_semester_catalog("1151", 0), (10_000, [old_course]))

    def test_failed_catalog_is_retried(self):
        html = "<table><tr><td>52016 CE3007-A</td><td>Network</td><td>A</td><td>3</td><td>Mon2/R1</td></tr></table>"
        with patch.object(pc, "_catalogs", {}), patch.object(pc, "fetch", side_effect=[OSError("offline"), html]):
            with self.assertRaises(OSError):
                pc.courses_by_slot("1151", "1", "2")
            self.assertEqual(len(pc.courses_by_slot("1151", "1", "2")), 1)

    def test_existing_analysis_and_missing_generation(self):
        with patch("extract.extract") as generate:
            self.assertEqual(pc.analysis_for("1151", "52016")["analysis_id"], self.analysis["analysis_id"])
            generate.assert_not_called()
        with patch("extract.extract", side_effect=RuntimeError("failed")):
            with self.assertRaises(RuntimeError):
                pc.analysis_for("1151", "99999")
        self.assertIsNone(storage.get_analysis("1151", "99999"))

    def test_save_reload_users_and_validation(self):
        self.onboard("user001")
        self.onboard("user002")
        course = pc.draft_course(self.analysis, "user001")
        course["weekly_schedule"][0]["topics"] = ["我修改的主題"]
        pc.save_course(course, self.analysis, {"familiarity": 3, "difficulty": 5, "target_grade": 90})
        stored = pc.read_course("user001", self.analysis)
        self.assertEqual(stored["weekly_schedule"][0]["status"], "user_supplied")
        self.assertIsNone(pc.read_course("user002", self.analysis))
        state = us.read_state("user001")["user_courses"][0]
        self.assertEqual((state["familiarity"], state["difficulty"], state["target_grade"]), (3, 5, 90))
        self.assertNotIn("speed", state)
        self.assertNotIn("chapter_mastery", state)
        again = copy.deepcopy(stored)
        pc.save_course(again, self.analysis)
        self.assertEqual(len(us.read_state("user001")["user_courses"]), 1)
        stored["course"]["sessions"][0].update(end_time="08:00")
        saved = pc.save_course(stored, self.analysis)
        self.assertEqual(saved["course"]["sessions"], self.analysis["course"]["sessions"])
        for mutate in (lambda c: c["weekly_schedule"][0].update(chapters=["missing"]),
                       lambda c: c.update(start_date="2026-99-99")):
            bad = copy.deepcopy(stored)
            mutate(bad)
            with self.assertRaises(ValueError):
                pc.save_course(bad, self.analysis)

    def test_review_and_save_use_semester_settings_and_official_sessions(self):
        self.onboard("user001")
        self.analysis["grading"] = [{"category": "期末考", "weight": {
            "value": 100, "status": "confirmed", "evidence": "期末考占 100%"}}]
        course = pc.draft_course(self.analysis, "user001")
        self.assertFalse(course["readiness"]["plannable"])
        state = us.read_state("user001")
        state["user"]["semesters"] = {"115-1": {"start_date": "2026-09-07", "end_date": None}}
        us.save_state("user001", state)
        preview = pc.draft_course(self.analysis, "user001")
        self.assertEqual(preview["assessments"][0]["date"]["value"], "2026-12-21")
        self.assertTrue(preview["readiness"]["plannable"])
        wed = extract.parse_sessions("Wed3/R2")
        storage.put_semester_catalog("1151", 10, [
            {"code": "CE3007-A", "serial_no": "52015", "sessions": [], "sessions_raw": ""},
            {"code": "CE3007-B", "serial_no": "52016", "sessions": wed, "sessions_raw": "Wed3/R2"}])
        # The review page can set semester dates after opening the initial draft.
        course["course"].update(sessions="client supplied", sessions_raw="client supplied")
        course["readiness"]["plannable"] = False
        saved = pc.save_course(course, self.analysis)
        self.assertTrue(saved["readiness"]["plannable"])
        self.assertEqual(saved["course"]["sessions"], wed)
        self.assertEqual(saved["course"]["sessions_raw"], "Wed3/R2")
        final = saved["assessments"][0]
        self.assertEqual(final["date"]["value"], "2026-12-23")
        self.assertEqual(final["date"]["status"], "estimated")
        self.assertEqual(final["weight"]["status"], "estimated")
        self.assertEqual(saved["weekly_schedule"][0]["date_range_meta"]["status"], "estimated")
        final["date"]["value"] = "2026-12-14"
        saved["end_date"] = "2026-12-24"
        edited = pc.save_course(saved, self.analysis)
        self.assertEqual(edited["assessments"][0]["date"]["week"], 15)
        self.assertEqual(edited["assessments"][0]["date"]["status"], "user_supplied")
        self.assertEqual(edited["end_date_meta"]["status"], "user_supplied")
        self.assertEqual(edited["assessments"][0]["weight"]["status"], "estimated")
        self.assertEqual(pc.read_course("user001", self.analysis), edited)

    def test_semester_save_reprepares_only_this_users_matching_courses(self):
        self.onboard("student")
        self.onboard("neighbor")
        self.analysis["grading"] = [{"category": "final", "weight": {
            "value": 100, "status": "confirmed", "evidence": "課綱明列"}}]
        def enroll(user, key):
            analysis = {**self.analysis, "course_key": key}
            return pc.save_course(pc.draft_course(analysis, user), analysis)

        first = enroll("student", self.analysis["course_key"])
        other_term = enroll("student", "115-2_other")
        neighbor = enroll("neighbor", first["course_key"])
        second = enroll("student", "115-1_other")
        self.assertFalse(first["readiness"]["plannable"])
        self.assertFalse(second["readiness"]["plannable"])
        state = us.read_state("student")
        period = {"start_date": "2026-09-07", "end_date": None}
        state["user"]["semesters"] = {"115-1": period}
        us.save_state("student", state)
        first = pc.read_course("student", self.analysis)
        self.assertTrue(first["readiness"]["plannable"])
        self.assertEqual(first["assessments"][0]["date"]["value"], "2026-12-21")
        self.assertEqual(first["weekly_schedule"][0]["date_range"], ["2026-09-07", "2026-09-13"])
        first["assessments"][0]["date"]["value"] = "2026-12-15"
        first["weekly_schedule"][0]["date_range"] = ["2026-09-10", "2026-09-12"]
        first["end_date"] = "2026-12-26"
        pc.save_course(first, self.analysis)

        period.update(start_date="2026-09-14", end_date="2027-01-01")
        us.save_state("student", state)
        first = pc.read_course("student", self.analysis)
        self.assertEqual(first["start_date"], "2026-09-14")
        self.assertEqual(first["end_date"], "2026-12-26")
        self.assertEqual(first["weekly_schedule"][0]["date_range"], ["2026-09-10", "2026-09-12"])
        self.assertEqual(first["weekly_schedule"][1]["date_range"], ["2026-09-21", "2026-09-27"])
        self.assertEqual(first["assessments"][0]["date"]["value"], "2026-12-15")
        self.assertTrue(first["readiness"]["plannable"])
        second = storage.get_course("student", second["course_key"])
        self.assertEqual(second["end_date"], "2027-01-01")
        self.assertEqual(second["assessments"][0]["date"]["value"], "2026-12-28")
        self.assertTrue(second["readiness"]["plannable"])
        self.assertEqual(storage.get_course("student", other_term["course_key"]), other_term)
        self.assertEqual(storage.get_course("neighbor", neighbor["course_key"]), neighbor)

    def test_recheck_cli_backfills_only_selected_users_then_all(self):
        for user_id in ("first", "second"):
            self.onboard(user_id)
            legacy = pc.draft_course(self.analysis, user_id)
            legacy.pop("readiness")
            legacy["weekly_schedule"][0].update(status="user_supplied", topics=["自訂進度"])
            state = us.read_state(user_id)
            state["user"]["semesters"] = {"115-1": {"start_date": "2026-09-07", "end_date": None}}
            us.save_state(user_id, state)
            storage.put_course_bundle(legacy, us.build_course_state(user_id, legacy["course_key"]))
        env = {**os.environ, "NCU_SYLLABUS_DB": str(storage.DB_PATH), "PYTHONIOENCODING": "utf-8"}
        cmd = [sys.executable, str(Path(pc.__file__).resolve()), "--recheck"]
        subprocess.run([*cmd, "--user", "first"], env=env, check=True, capture_output=True)
        first = pc.read_course("first", self.analysis)
        self.assertEqual(first["start_date"], "2026-09-07")
        self.assertEqual(first["weekly_schedule"][0]["topics"], ["自訂進度"])
        self.assertEqual(first["weekly_schedule"][0]["status"], "user_supplied")
        self.assertFalse(first["readiness"]["plannable"])  # No grading in this analysis.
        self.assertNotIn("readiness", pc.read_course("second", self.analysis))
        subprocess.run(cmd, env=env, check=True, capture_output=True)
        self.assertEqual(pc.read_course("second", self.analysis)["end_date"], "2026-12-27")
        self.assertIn("readiness", pc.read_course("second", self.analysis))

    def test_recheck_chapters_uses_analysis_once_and_preserves_user_scope(self):
        self.onboard("student")
        self.analysis["course"]["textbook"]["title"] = "Networks"
        item = {"id": "quiz", "title": "小考", "type": "quiz",
                "weight": {"value": 100, "status": "confirmed", "evidence": "100%"},
                "date": {"value": None, "week": 2, "status": "estimated", "evidence": "第 2 週"},
                "scope": {"value": [], "status": "estimated", "evidence": "未列"}, "note": None}
        self.analysis["assessments"] = [item]
        legacy = copy.deepcopy(pc._analysis_course(self.analysis, "student"))
        legacy["assessments"][0]["scope"].update(status="user_supplied", evidence="自訂")
        key = legacy["course_key"]
        storage.put_course_bundle(legacy, us.build_course_state("student", key))
        storage.put_analysis("1151", "52016", self.analysis)
        env = {**os.environ, "NCU_SYLLABUS_DB": str(storage.DB_PATH), "GROQ_API_KEY": "", "PYTHONIOENCODING": "utf-8"}
        cmd = [sys.executable, pc.__file__, "--recheck"]
        run = subprocess.run(cmd, env=env, check=True, capture_output=True, encoding="utf-8")
        self.assertIn(f"analysis {key} units 1", run.stdout)
        self.assertIn(f"student {key} units 1", run.stdout)
        analysis = storage.get_analysis("1151", "52016")
        saved = storage.get_course("student", key)
        self.assertEqual(saved["course"]["textbook"], analysis["course"]["textbook"])
        self.assertEqual(saved["weekly_schedule"][0]["chapters"], ["U1"])
        self.assertEqual(analysis["assessments"][0]["scope"]["value"], ["U1"])
        self.assertEqual(saved["assessments"][0]["scope"], legacy["assessments"][0]["scope"])
        subprocess.run(cmd, env=env, check=True, capture_output=True)
        self.assertEqual(storage.get_course("student", key), saved)
        self.assertEqual(storage.get_analysis("1151", "52016"), analysis)

    def test_personal_copy_uses_shared_textbook_mapping_and_keeps_cleared_week(self):
        self.onboard("student")
        self.analysis["course"]["textbook"]["title"] = "Networks"
        legacy = pc._analysis_course(copy.deepcopy(self.analysis), "student")
        response = {"chapters": [{"id": "Ch3", "title": "Networks (網路概論)"}],
                    "weeks": [{"week": n, "chapters": ["Ch3"]} for n in range(1, 17)]}
        with patch.object(extract, "_groq_json", return_value=response) as client:
            extract.fill_analysis_chapters(self.analysis, "fake")
            course = pc._prepare_from_analysis(legacy, us.read_state("student"), self.analysis)
            self.assertEqual(client.call_count, 1)
        self.assertEqual(course["course"]["textbook"]["chapters"], response["chapters"])
        self.assertTrue(all(r["chapters"] == ["Ch3"] for r in course["weekly_schedule"]))
        course["weekly_schedule"][0]["chapters"] = []
        saved = pc.save_course(course, self.analysis)
        week = pc.prepare_course(saved, us.read_state("student"))["weekly_schedule"][0]
        self.assertEqual(week["chapters"], [])
        self.assertEqual(week["chapters_meta"]["status"], "user_supplied")

    def test_recheck_splits_saved_single_exam_and_keeps_its_id(self):
        self.onboard("student")
        state = us.read_state("student")
        state["user"]["semesters"] = {"115-1": {"start_date": "2026-09-07", "end_date": None}}
        us.save_state("student", state)
        self.analysis["grading"] = [{"category": "考試", "weight": {
            "value": 75, "status": "confirmed", "evidence": "考試 75%"}}]
        self.analysis["assessments"] = []
        legacy = pc.draft_course(self.analysis, "student")
        old, = legacy["assessments"]
        self.assertEqual((old["weight"]["value"], old["date"]["week"]), (75, 16))
        legacy["grading"][0]["weight"]["evidence"] = "考試 * 3 = 75 %"
        storage.put_course_bundle(legacy, us.build_course_state("student", legacy["course_key"]))

        cmd = [sys.executable, str(Path(pc.__file__).resolve()), "--recheck"]
        env = {**os.environ, "NCU_SYLLABUS_DB": str(storage.DB_PATH)}
        subprocess.run(cmd, env=env, check=True, capture_output=True)
        exams = pc.read_course("student", self.analysis)["assessments"]
        self.assertEqual(exams[0]["id"], old["id"])
        self.assertEqual([a["weight"]["value"] for a in exams], [25, 25, 25])
        self.assertEqual([a["date"]["week"] for a in exams], [5, 11, 16])
        subprocess.run(cmd, env=env, check=True, capture_output=True)
        self.assertEqual(pc.read_course("student", self.analysis)["assessments"], exams)

    def test_save_applies_edits_before_assigning_remaining_weight_and_official_date(self):
        state = us.initialize_planner_state("reviewer", {})
        state["user"]["semesters"] = {"115-1": {"start_date": "2026-09-07", "end_date": None}}
        us.save_state("reviewer", state)
        self.analysis["grading"] = [{"category": "exam", "weight": {
            "value": 100, "status": "confirmed", "evidence": "考試占 100%"}}]
        def exam(name):
            absent = {"value": None, "status": "estimated", "evidence": "課綱未列"}
            return {"id": name, "title": name, "type": "exam", "date": {**absent, "week": None},
                    "weight": absent.copy(), "scope": {**absent, "value": []}, "note": None}
        self.analysis["assessments"] = [exam("midterm"), exam("final")]
        draft = pc.draft_course(self.analysis, "reviewer")
        self.assertEqual([a["weight"]["value"] for a in draft["assessments"]], [50, 50])
        draft["assessments"][0]["weight"]["value"] = 65
        storage.put_semester_catalog("1151", 42, [{"serial_no": "052016", "sessions_raw": "Fri2/R2",
                                                   "sessions": extract.parse_sessions("Fri2/R2")}])
        saved = pc.save_course(draft, self.analysis)
        self.assertEqual(saved["assessments"][0]["weight"]["status"], "user_supplied")
        self.assertEqual(saved["assessments"][1]["weight"]["value"], 35)
        self.assertEqual(saved["assessments"][1]["weight"]["status"], "estimated")
        self.assertEqual(saved["assessments"][1]["date"]["value"], "2026-12-25")
        self.assertEqual(saved["assessments"][1]["date"]["status"], "estimated")

    def test_course_preference_edits_preserve_new_and_legacy_row_shapes(self):
        legacy_results = {
            "speed": {"default": {"factor": 2.0, "samples": 4}, "by_task_type": {}},
            "chapter_mastery": {"ch1": {"level": 3, "need_review": True}},
        }
        for user_id, results in (("new", {}), ("legacy", legacy_results)):
            with self.subTest(user_id=user_id):
                self.onboard(user_id)
                course = pc.draft_course(self.analysis, user_id)
                initial = us.build_course_state(user_id, course["course_key"])
                storage.put_course_bundle(course, {**initial, **results})

                edited = us.read_state(user_id)
                row = edited["user_courses"][0]
                row.update(active=False, familiarity=4, difficulty=3, target_grade=92)
                if "speed" in row:
                    row["speed"]["default"]["factor"] = 2  # Browser JSON round trip.
                us.save_state(user_id, edited)
                saved = us.read_state(user_id)
                row = saved["user_courses"][0]
                self.assertIs(row["active"], False)
                self.assertEqual(row, {**initial, **results, "active": False, "familiarity": 4, "difficulty": 3,
                                       "target_grade": 92, "updated_at": row["updated_at"]})
                row["active"] = True
                us.save_state(user_id, saved)
                reloaded = us.read_state(user_id)
                self.assertEqual(reloaded, saved)
                row = reloaded["user_courses"][0]
                self.assertIs(row["active"], True)
                if "speed" in row:
                    self.assertIsInstance(row["speed"]["default"]["factor"], float)

                for key, value in (("speed", {}), ("chapter_mastery", {})):
                    with self.subTest(field=key):
                        bad = copy.deepcopy(saved)
                        bad["user_courses"][0][key] = value
                        with self.assertRaises(ValueError):
                            us.save_state(user_id, bad)
                        if key in results:
                            del bad["user_courses"][0][key]
                            with self.assertRaises(ValueError):
                                us.save_state(user_id, bad)
                for value in (0, 1, "false", None):
                    with self.subTest(active=value):
                        bad = copy.deepcopy(saved)
                        bad["user_courses"][0]["active"] = value
                        with self.assertRaisesRegex(ValueError, "active"):
                            us.save_state(user_id, bad)
                self.assertEqual(us.read_state(user_id), saved)

    def test_bundle_rolls_back_when_learning_state_invalid(self):
        self.onboard("user001")
        course = pc.draft_course(self.analysis, "user001")
        with self.assertRaisesRegex(ValueError, "學習狀態"):
            storage.put_course_bundle(course, None)
        self.assertIsNone(storage.get_course("user001", course["course_key"]))
        state = us.build_course_state("user001", course["course_key"])
        state["user_id"] = "missing_user"
        with self.assertRaises(Exception):
            storage.put_course_bundle(course, state)
        self.assertIsNone(storage.get_course("user001", course["course_key"]))

    def test_analysis_upsert_uses_semester_and_serial(self):
        latest = copy.deepcopy(self.analysis)
        latest["analysis_id"] = "sa_updated"
        storage.put_analysis("1151", "52016", latest)
        self.assertEqual(storage.get_analysis("1151", "52016")["analysis_id"], "sa_updated")
        self.assertIsNone(storage.get_analysis("1152", "52016"))

    def test_analysis_update_keeps_personal_copy_until_review(self):
        self.onboard("user001")
        old = pc.draft_course(self.analysis, "user001")
        old["course"]["name"] = "我的課名"
        pc.save_course(old, self.analysis)
        latest = copy.deepcopy(self.analysis)
        latest["analysis_id"] = "sa_changed"
        latest["sources"][0]["raw_text_hash"] = "sha256:changed"
        storage.put_analysis("1151", "52016", latest)
        self.assertTrue(pc.analysis_outdated(pc.read_course("user001", latest), latest))
        self.assertEqual(pc.read_course("user001", latest)["course"]["name"], "我的課名")
        old_edit = pc.read_course("user001", latest)
        old_edit["course"]["name"] = "我的新課名"
        pc.save_course(old_edit, latest)
        self.assertTrue(pc.analysis_outdated(pc.read_course("user001", latest), latest))
        refreshed = pc.draft_course(latest, "user001")
        pc.save_course(refreshed, latest, re_review=True)
        self.assertFalse(pc.analysis_outdated(pc.read_course("user001", latest), latest))


if __name__ == "__main__":
    unittest.main()
