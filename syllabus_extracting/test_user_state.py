import copy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import storage
import user_state as us


class UserStateTests(unittest.TestCase):
    def test_planner_initialization_keeps_existing_settings(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(storage, "DB_PATH", Path(directory) / "test.db"):
            created = us.initialize_planner_state("planner-test", {
                "daily_max_minutes": 120, "session_minutes": 45, "exam_buffer_days": 7,
            })
            rule = created["user"]["availability"][0]
            self.assertEqual(rule["weekly_slots"], [
                {"weekday": day, "start_time": "00:00", "end_time": "24:00"}
                for day in range(1, 8)
            ])
            self.assertEqual(rule["daily_max_minutes"], 120)
            self.assertEqual(us.initialize_planner_state("planner-test", {"daily_max_minutes": 60}), created)

    def test_setup_edit_and_isolation(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(storage, "DB_PATH", Path(directory) / "test.db"):
            state = us.new_state("user001")
            self.assertEqual(state["user"]["schema_version"], "2.0")
            state["user"]["availability"][0]["weekly_slots"] = [
                {"weekday": 1, "start_time": "23:30", "end_time": "24:00"}]
            us.save_state("user001", state)
            self.assertEqual(us.read_state("user001")["user"]["availability"][0]["weekly_slots"],
                             state["user"]["availability"][0]["weekly_slots"])
            self.assertIsNone(us.read_state("user002"))
            edited = copy.deepcopy(us.read_state("user001"))
            edited["user"]["availability"][0]["session_minutes"] = 60
            us.save_state("user001", edited)
            self.assertEqual(us.read_state("user001")["user"]["availability"][0]["session_minutes"], 60)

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


if __name__ == "__main__":
    unittest.main()
