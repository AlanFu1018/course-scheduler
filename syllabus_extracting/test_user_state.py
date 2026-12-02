import copy
import json
import shutil
import subprocess
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.request import Request, urlopen

import storage
import user_state as us
from web import Handler


class UserStateTests(unittest.TestCase):
    def state_with_rules(self):
        state = us.new_state("student")
        permanent = state["user"]["availability"][0]
        permanent["weekly_slots"] = [{"weekday": 1, "start_time": "09:00", "end_time": "10:00"}]
        # Adjacent periods in reverse order, including a historical one-day period.
        state["user"]["availability"].extend([
            {**permanent, "valid_from": "2024-03-01", "valid_to": "2024-03-31"},
            {**permanent, "valid_from": "2024-02-29", "valid_to": "2024-02-29",
             "weekly_slots": [{"weekday": 5, "start_time": "23:30", "end_time": "24:00"}]},
        ])
        return state

    def test_temporary_periods_and_rule_contents(self):
        us.validate_state(self.state_with_rules(), "student")
        for index, changes in [
            (0, {"valid_from": "2024-01-01"}), (0, {"valid_to": "2024-12-31"}),
            (1, {"valid_from": None}), (1, {"valid_to": None}),
            (1, {"valid_to": "2024-02-30"}), (1, {"valid_from": "20240301"}),
            (1, {"valid_to": "2024-02-28"}), (1, {"valid_from": "2024-02-29"}),
            (2, {"valid_to": "2024-04-01"}), (2, {"weekly_slots": []}),
            (1, {"daily_max_minutes": 1441}), (1, {"session_minutes": 0}),
            (1, {"break_minutes": -1}), (1, {"exam_buffer_days": 366}),
            (2, {"weekly_slots": [{"weekday": 8, "start_time": "09:00", "end_time": "10:00"}]}),
            (2, {"weekly_slots": [{"weekday": 1, "start_time": "09:15", "end_time": "10:00"}]}),
            (2, {"weekly_slots": [{"weekday": 1, "start_time": "09:00", "end_time": "10:00"}] * 2}),
        ]:
            with self.subTest(index=index, changes=changes), self.assertRaises(ValueError):
                state = self.state_with_rules()
                state["user"]["availability"][index].update(changes)
                us.validate_state(state, "student")
        for key in ("valid_from", "valid_to"):
            state = self.state_with_rules()
            del state["user"]["availability"][1][key]
            with self.subTest(missing=key), self.assertRaises(ValueError):
                us.validate_state(state, "student")

    def test_date_overrides_validate_dates_and_slots(self):
        state = self.state_with_rules()
        override = {"date": "2024-02-29", "slots": []}
        slot = {"start_time": "23:30", "end_time": "24:00"}
        state["user"]["date_overrides"] = [override, {"date": "2024-03-01", "slots": [slot]}]
        us.validate_state(state, "student")
        invalid = [None, {}, [None], [override, override], [{"slots": []}], [{"date": "2024-02-29"}],
                   [{**override, "date": "2025-02-29"}], [{**override, "date": "20240229"}]]
        for slots in [None, [None], [slot, slot], [{**slot, "start_time": "23:45"}],
                      [{**slot, "start_time": "24:00"}], [{**slot, "end_time": "23:00"}]]:
            invalid.append([{**override, "slots": slots}])
        for bad in invalid:
            with self.subTest(overrides=bad), self.assertRaises(ValueError):
                state["user"]["date_overrides"] = bad
                us.validate_state(state, "student")

    @unittest.skipUnless(shutil.which("node"), "Node required to execute the review page")
    def test_review_save_preserves_temporary_rules_and_date_overrides(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(storage, "DB_PATH", Path(directory) / "test.db"):
            state = self.state_with_rules()
            state["user"]["date_overrides"] = [{"date": "2026-12-03", "slots": [], "note": "busy"}]
            with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
                thread = threading.Thread(target=server.serve_forever)
                thread.start()
                try:
                    base = f"http://127.0.0.1:{server.server_port}"
                    payload = json.dumps({"user_id": "student", "state": state}).encode()
                    request = Request(base + "/api/v1/user-state", data=payload, method="PUT",
                                      headers={"Content-Type": "application/json"})
                    with urlopen(request) as response:
                        self.assertEqual(json.load(response)["state"]["user"]["date_overrides"],
                                         state["user"]["date_overrides"])
                    # Run the page's own click handlers with minimal form elements and real HTTP.
                    script = """
const base = process.argv[1];
const elements = new Map();
globalThis.document = { querySelector(id) {
  if (!elements.has(id)) elements.set(id, { addEventListener() {}, classList: { add() {}, toggle() {} } });
  return elements.get(id);
} };
globalThis.window = { addEventListener() {} };
const http = globalThis.fetch;
globalThis.fetch = (url, options) => http(new URL(url, base), options);
const html = await (await fetch('/')).text();
eval(html.split('<script>')[1].split('</script>')[0]);
const element = id => document.querySelector('#' + id);
element('userId').value = 'student';
await element('switchUser').onclick();
await element('editState').onclick();
element('dailyMax').value = 120;
await element('saveState').onclick();
"""
                    subprocess.run(["node", "--input-type=module", "-e", script, base], check=True, timeout=20)
                finally:
                    server.shutdown()
                    thread.join()
            saved = us.read_state("student")["user"]
            self.assertEqual(saved["availability"][0]["daily_max_minutes"], 120)
            self.assertEqual(saved["availability"][1:], state["user"]["availability"][1:])
            self.assertEqual(saved["date_overrides"], state["user"]["date_overrides"])

    def test_planner_initialization_keeps_existing_settings(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(storage, "DB_PATH", Path(directory) / "test.db"):
            created = us.initialize_planner_state("planner-test", {
                "daily_max_minutes": 120, "session_minutes": 45, "exam_buffer_days": 7,
            })
            rule = created["user"]["availability"][0]
            self.assertEqual(rule["weekly_slots"], [
                {"weekday": day, "start_time": "08:00", "end_time": "23:00"}
                for day in range(1, 8)
            ])
            self.assertEqual(rule["daily_max_minutes"], 120)
            self.assertEqual(us.initialize_planner_state("planner-test", {"daily_max_minutes": 60}), created)

    def test_planner_initialization_accepts_chosen_slots(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(storage, "DB_PATH", Path(directory) / "test.db"):
            slots = [{"weekday": 1, "start_time": "19:00", "end_time": "22:00"}]
            created = us.initialize_planner_state("planner-slots", {"weekly_slots": slots})
            self.assertEqual(created["user"]["availability"][0]["weekly_slots"], slots)
            with self.assertRaises(ValueError):
                us.initialize_planner_state("planner-bad", {"weekly_slots": [
                    {"weekday": 1, "start_time": "19:15", "end_time": "22:00"}]})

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

    def test_fixed_activities_keep_original_slots_and_restore_time_after_removal(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(storage, "DB_PATH", Path(directory) / "test.db"):
            initial = us.initialize_planner_state("student", {})
            user = initial["user"]
            original = copy.deepcopy(user["availability"][0]["weekly_slots"])
            activity = {"title": "打工", "weekday": 1, "start_minutes": 600, "end_minutes": 665}
            progress = {"stage": 2, "highest_stage": 3, "plan_id": None}
            user.update(original_weekly_slots=original, fixed_activities=[activity], setup_progress=progress)
            us.save_state("student", initial)
            saved = us.read_state("student")
            self.assertEqual(saved["user"]["availability"][0]["weekly_slots"][:2], [
                {"weekday": 1, "start_time": "08:00", "end_time": "10:00"},
                {"weekday": 1, "start_time": "11:30", "end_time": "23:00"}])
            for key in ("fixed_activities", "setup_progress", "original_weekly_slots"):
                del saved["user"][key]
            us.save_state("student", saved)
            restored = us.read_state("student")
            self.assertEqual(restored["user"]["original_weekly_slots"], original)
            self.assertEqual(restored["user"]["fixed_activities"], [activity])
            self.assertEqual(restored["user"]["setup_progress"], progress)
            restored["user"]["fixed_activities"] = []
            us.save_state("student", restored)
            self.assertEqual(us.read_state("student")["user"]["availability"][0]["weekly_slots"], original)

    def test_editing_effective_hours_preserves_hours_hidden_by_activities(self):
        state = self.state_with_rules()
        user = state["user"]
        user["original_weekly_slots"] = [{"weekday": 1, "start_time": "09:00", "end_time": "12:00"}]
        user["fixed_activities"] = [{"title": "打工", "weekday": 1, "start_minutes": 600, "end_minutes": 660}]
        us.validate_state(state, "student")
        edited = copy.deepcopy(state)
        del edited["user"]["original_weekly_slots"]
        edited["user"]["availability"][0]["weekly_slots"][1]["end_time"] = "11:30"
        us.validate_state(edited, "student", state)
        self.assertEqual(edited["user"]["original_weekly_slots"], [
            {"weekday": 1, "start_time": "09:00", "end_time": "11:30"}])

    def test_reject_invalid_activities_and_setup_progress(self):
        activity = {"title": "社團", "weekday": 7, "start_minutes": 1380, "end_minutes": 1440}
        progress = {"stage": 2, "highest_stage": 2}
        state = self.state_with_rules()
        user = state["user"]
        user.update(original_weekly_slots=user["availability"][0]["weekly_slots"], fixed_activities=[activity])
        us.validate_state(state, "student")
        invalid = [("fixed_activities", None), ("fixed_activities", [activity, activity]),
                   ("original_weekly_slots", []), ("setup_progress", []), ("setup_progress", {**progress, "stage": 3}),
                   ("setup_progress", {**progress, "stage": True}), ("setup_progress", {**progress, "highest_stage": 5})]
        for key, value in (("title", " "), ("weekday", 0), ("weekday", True), ("start_minutes", 481),
                           ("end_minutes", 1445), ("end_minutes", 1380), ("end_minutes", 1381)):
            invalid.append(("fixed_activities", [{**activity, key: value}]))
        for key, value in invalid:
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                us.validate_state({**state, "user": {**user, key: value}}, "student")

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

    def test_semesters_validate_iso_dates_and_survive_older_clients(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(storage, "DB_PATH", Path(directory) / "test.db"):
            state = us.initialize_planner_state("student", {})
            semesters = {"115-1": {"start_date": "2026-09-09", "end_date": None},
                         "115-2": {"start_date": "2027-02-15", "end_date": "2027-06-20"}}
            state["user"]["semesters"] = semesters
            us.save_state("student", state)
            old_client = us.read_state("student")
            del old_client["user"]["semesters"]
            self.assertEqual(us.save_state("student", old_client)["user"]["semesters"], semesters)
            for period in [None, [], {"1151": semesters["115-1"]}, {"115-1": {}},
                           {"115-1": {"start_date": "2026-02-29"}},
                           {"115-1": {"start_date": "20260909"}},
                           {"115-1": {"start_date": None, "end_date": "2026-09-30"}},
                           {"115-1": {"start_date": "2026-09-09", "end_date": "2026-09-08"}},
                           {"115-1": {"start_date": "2026-09-09", "end_date": "2026-09-32"}}]:
                with self.subTest(period=period), self.assertRaises(ValueError):
                    state["user"]["semesters"] = period
                    us.save_state("student", state)
            self.assertEqual(us.read_state("student")["user"]["semesters"], semesters)
            state["user"]["semesters"] = {"115-1": {"start_date": "2026-09-09"}}
            us.save_state("student", state)
            self.assertIsNone(us.read_state("student")["user"]["semesters"]["115-1"]["end_date"])


if __name__ == "__main__":
    unittest.main()
