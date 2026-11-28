import copy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import user_state as us


class UserStateTests(unittest.TestCase):
    def test_first_setup_and_course_defaults(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(us, "STATE_DIR", Path(directory)):
            state = us.new_state("user001")
            state["user"]["availability"][0]["weekly_slots"] = [
                {"weekday": 1, "start_time": "23:30", "end_time": "24:00"}]
            us.save_state("user001", state)
            us.ensure_course_state("user001", "115-1_IM6055-*", {"familiarity": 3, "difficulty": 5, "target_grade": 90})
            saved = us.read_state("user001")
            course = saved["user_courses"][0]
            self.assertEqual((course["familiarity"], course["difficulty"], course["target_grade"]), (3, 5, 90))
            self.assertEqual(course["speed"]["default"], {"factor": 1.0, "samples": 0})
            self.assertEqual(course["speed"]["by_task_type"], {})
            self.assertEqual(course["chapter_mastery"], {})
            us.ensure_course_state("user001", "115-1_IM6055-*")
            self.assertEqual(len(us.read_state("user001")["user_courses"]), 1)
            other = us.new_state("user002")
            other["user"]["availability"][0]["weekly_slots"] = [
                {"weekday": 2, "start_time": "09:00", "end_time": "10:00"}]
            us.save_state("user002", other)
            self.assertEqual(us.read_state("user002")["user_courses"], [])
            edited = copy.deepcopy(saved)
            edited["user"]["availability"][0]["session_minutes"] = 60
            edited["user_courses"][0]["familiarity"] = 4
            us.save_state("user001", edited)
            self.assertEqual(us.read_state("user001")["user"]["availability"][0]["session_minutes"], 60)
            self.assertEqual(us.read_state("user001")["user_courses"][0]["familiarity"], 4)
            invalid = copy.deepcopy(us.read_state("user001"))
            invalid["user_courses"][0]["speed"]["default"]["samples"] = 9
            with self.assertRaisesRegex(ValueError, "速度"):
                us.save_state("user001", invalid)

    def test_invalid_slots_and_parameters(self):
        state = us.new_state("user001")
        with self.assertRaisesRegex(ValueError, "至少"):
            us.validate_state(state, "user001")
        state["user"]["availability"][0]["weekly_slots"] = [
            {"weekday": 1, "start_time": "09:00", "end_time": "09:30"}]
        us.validate_state(state, "user001")
        state["user"]["availability"][0]["break_minutes"] = -1
        with self.assertRaisesRegex(ValueError, "break_minutes"):
            us.validate_state(state, "user001")
        state["user"]["availability"][0]["break_minutes"] = 10
        state["user"]["availability"][0]["weekly_slots"].append(
            {"weekday": 1, "start_time": "09:00", "end_time": "10:00"})
        with self.assertRaisesRegex(ValueError, "重疊"):
            us.validate_state(state, "user001")
        with self.assertRaisesRegex(ValueError, "familiarity"):
            us.validate_course_preferences({"familiarity": 0, "difficulty": 4, "target_grade": 85})


if __name__ == "__main__":
    unittest.main()
