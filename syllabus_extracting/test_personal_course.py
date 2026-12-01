import copy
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

    def test_section_identity_distinguishes_serials_with_same_code(self):
        other = extract.build_result("1151", "52017", extract.DEFAULT_MODEL, FIELDS,
            {"session": "Mon234/E6-A204"}, URL, URL, model_result())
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
        again = copy.deepcopy(stored)
        pc.save_course(again, self.analysis)
        self.assertEqual(len(us.read_state("user001")["user_courses"]), 1)
        for mutate in (lambda c: c["course"]["sessions"][0].update(end_time="08:00"),
                       lambda c: c["weekly_schedule"][0].update(chapters=["missing"]),
                       lambda c: c.update(start_date="2026-99-99")):
            bad = copy.deepcopy(stored)
            mutate(bad)
            with self.assertRaises(ValueError):
                pc.save_course(bad, self.analysis)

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
