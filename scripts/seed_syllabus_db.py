"""Seed the syllabus SQLite database from the planner's local test fixtures."""
import argparse
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "test" / "data"
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / "syllabus_extracting"))
import personal_course
import storage
import user_state


def half_hour(time, *, round_up):
    hour, minute = map(int, time.split(":"))
    minutes = (hour * 60 + minute + (29 if round_up else 0)) // 30 * 30
    return f"{minutes // 60:02}:{minutes % 60:02}"


def course_bundle(path, user_id, states, *, incomplete=False):
    raw = path.read_bytes()
    fixture = json.loads(raw)
    key = "self_incomplete" if incomplete else fixture["course_key"]
    analysis = {
        **fixture, "course_key": key, "analysis_id": f"fixture_{key}",
        "sources": [{"type": "manual_upload", "role": "syllabus",
                     "url": path.relative_to(ROOT).as_posix(), "fetched_at": fixture["updated_at"],
                     "raw_text_hash": "sha256:" + hashlib.sha256(raw).hexdigest()}],
    }
    course = personal_course.draft_course(analysis, user_id)
    course.update(created_at=fixture["created_at"], updated_at=fixture["updated_at"])
    if incomplete:
        course.update(start_date=None, end_date=None)
        course["course"].update(code="TEST-INCOMPLETE", name="缺少開課日期的測試課程")
        course["weekly_schedule"] = []
        course["assessments"] = []
    elif key == "self_networks":
        homework = next(a for a in course["assessments"] if a["id"] == "hw-1")
        # The reviewer explicitly left these pending until the instructor announces them.
        homework["date"].update(value=None, week=None, status="user_supplied", evidence="覆核時保留空白，待教師公告作業日期")
        homework["weight"].update(value=None, status="user_supplied", evidence="覆核時保留空白，待教師公告作業配分")
    personal_course.validate_course(course, analysis)
    state = {**states[fixture["course_key"]], "course_key": key,
             "schema_version": "2.0", "user_id": user_id}
    state.pop("speed", None)
    state.pop("chapter_mastery", None)
    user_state.validate_course_preferences({k: state[k] for k in user_state.COURSE_DEFAULTS})
    return course, state


def seed(db_path, user_id, reset):
    storage.DB_PATH = db_path
    fixture = json.loads((FIXTURES / "3_user_state.json").read_text(encoding="utf-8"))
    user = {**fixture["user"], "schema_version": "2.0", "user_id": user_id}
    user["semesters"] = {"115-1": {"start_date": "2026-09-07", "end_date": "2026-12-25"}}
    rule = user["availability"][0]
    rule.update(valid_from=None, valid_to=None)
    slots = []
    for slot in rule["weekly_slots"]:
        start = half_hour(slot["start_time"], round_up=True)
        end = half_hour(slot["end_time"], round_up=False)
        if start < end:
            slots.append({**slot, "start_time": start, "end_time": end})
    rule["weekly_slots"] = slots
    user["availability"] = [rule]
    onboarding = {"user": user, "user_courses": []}
    user_state.validate_user_id(user_id)
    user_state.validate_state(onboarding, user_id)
    states = {s["course_key"]: s for s in fixture["user_courses"]}
    bundles = [course_bundle(path, user_id, states) for path in sorted(FIXTURES.glob("2_course.*.json"))]
    bundles.append(course_bundle(FIXTURES / "2_course.networks.json", user_id, states, incomplete=True))
    state = {"user": user, "user_courses": [preferences for _, preferences in bundles]}
    bundles = [(personal_course.prepare_course(course, state), preferences) for course, preferences in bundles]

    previous = storage.get_user_state(user_id)
    if previous and not reset:
        raise ValueError(f"{user_id} already exists in {db_path}. Use --reset to restore the fixtures.")
    existing = {s["course_key"] for s in previous["user_courses"]} if previous else set()
    # put_user_state updates existing preferences; put_course_bundle inserts new ones.
    storage.put_user_state({"user": user, "user_courses": [s for _, s in bundles if s["course_key"] in existing]})
    for course, state in bundles:
        storage.put_course_bundle(course, None if course["course_key"] in existing else state)
    print(f"Seeded {db_path} for {user_id}: {len(slots)} weekly slots, "
          f"{len(bundles)} courses and course preferences.")
    for course, _ in bundles:
        if not course["readiness"]["plannable"]:
            messages = [item["message"] for item in course["readiness"]["missing"]]
            print(f"Skipped {course['course_key']}: " + "；".join(messages))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=ROOT / ".local" / "syllabus-test.sqlite3")
    parser.add_argument("--user", default="u_0001")
    parser.add_argument("--reset", action="store_true", help="Restore this user's fixture courses and preferences.")
    args = parser.parse_args()
    try:
        seed(args.db, args.user, args.reset)
    except ValueError as error:
        parser.exit(1, f"{error}\n")
