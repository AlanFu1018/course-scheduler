"""SQLite persistence for the current JSON API documents."""
from __future__ import annotations

import json
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path

def _db_path() -> Path:
    if path := os.environ.get("NCU_SYLLABUS_DB"):
        return Path(path)
    module_dir = Path(__file__).resolve().parent
    if path := os.environ.get("SYLLABUS_DB_PATH"):
        return (module_dir.parent / path).resolve()
    return module_dir / "data" / "course_scheduler.sqlite3"


DB_PATH = _db_path()


@contextmanager
def connection(db=None, *, immediate=False):
    """Reuse an enclosing transaction, or open and manage a new connection."""
    if db is not None:
        yield db
        return
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DB_PATH, timeout=10)
    db.execute("PRAGMA foreign_keys = ON")
    db.execute("PRAGMA busy_timeout = 10000")
    db.executescript("""
        CREATE TABLE IF NOT EXISTS semester_catalogs (
            semester TEXT PRIMARY KEY, fetched_at INTEGER NOT NULL, data_json TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS syllabus_analyses (
            semester TEXT NOT NULL, serial_no TEXT NOT NULL,
            course_key TEXT NOT NULL, analysis_id TEXT NOT NULL,
            schema_version TEXT NOT NULL, updated_at TEXT NOT NULL, data_json TEXT NOT NULL,
            PRIMARY KEY (semester, serial_no)
        );
        CREATE TABLE IF NOT EXISTS users (
            user_id TEXT PRIMARY KEY, created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL, data_json TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS courses (
            user_id TEXT NOT NULL, course_key TEXT NOT NULL,
            analysis_id TEXT NOT NULL, schema_version TEXT NOT NULL,
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL, data_json TEXT NOT NULL,
            PRIMARY KEY (user_id, course_key),
            FOREIGN KEY (user_id) REFERENCES users(user_id)
        );
        CREATE TABLE IF NOT EXISTS user_course_states (
            user_id TEXT NOT NULL, course_key TEXT NOT NULL,
            updated_at TEXT NOT NULL, data_json TEXT NOT NULL,
            PRIMARY KEY (user_id, course_key),
            FOREIGN KEY (user_id, course_key) REFERENCES courses(user_id, course_key)
        );
    """)
    try:
        if immediate:
            db.execute("BEGIN IMMEDIATE")
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def get_semester_catalog(semester: str, fetched_since: int) -> tuple[int, list[dict]] | None:
    with connection() as db:
        row = db.execute("SELECT fetched_at, data_json FROM semester_catalogs WHERE semester=? AND fetched_at>=?",
                         (semester, fetched_since)).fetchone()
    return (row[0], json.loads(row[1])) if row else None


def put_semester_catalog(semester: str, fetched_at: int, courses: list[dict]) -> None:
    with connection() as db:
        db.execute("""INSERT INTO semester_catalogs VALUES (?,?,?)
            ON CONFLICT(semester) DO UPDATE SET fetched_at=excluded.fetched_at, data_json=excluded.data_json
            WHERE excluded.fetched_at >= semester_catalogs.fetched_at""",
                   (semester, fetched_at, json.dumps(courses, ensure_ascii=False)))


def get_analysis(semester: str, serial_no: str) -> dict | None:
    with connection() as db:
        row = db.execute("SELECT data_json FROM syllabus_analyses WHERE semester=? AND serial_no=?",
                         (semester, serial_no)).fetchone()
    return json.loads(row[0]) if row else None


def put_analysis(semester: str, serial_no: str, data: dict) -> None:
    with connection() as db:
        db.execute("""INSERT INTO syllabus_analyses VALUES (?,?,?,?,?,?,?)
            ON CONFLICT(semester,serial_no) DO UPDATE SET
            course_key=excluded.course_key, analysis_id=excluded.analysis_id,
            schema_version=excluded.schema_version, updated_at=excluded.updated_at,
            data_json=excluded.data_json""",
            (semester, serial_no, data["course_key"], data["analysis_id"],
             data["schema_version"], data["created_at"], json.dumps(data, ensure_ascii=False)))


def get_user_state(user_id: str, db=None) -> dict | None:
    with connection(db) as db:
        row = db.execute("SELECT data_json FROM users WHERE user_id=?", (user_id,)).fetchone()
        if not row:
            return None
        courses = db.execute("SELECT data_json FROM user_course_states WHERE user_id=? ORDER BY course_key",
                             (user_id,)).fetchall()
    return {"user": json.loads(row[0]), "user_courses": [json.loads(item[0]) for item in courses]}


def put_user_state(data: dict, db=None) -> None:
    user = data["user"]
    with connection(db) as db:
        db.execute("""INSERT INTO users VALUES (?,?,?,?)
            ON CONFLICT(user_id) DO UPDATE SET updated_at=excluded.updated_at, data_json=excluded.data_json""",
            (user["user_id"], user["created_at"], user["updated_at"], json.dumps(user, ensure_ascii=False)))
        for state in data["user_courses"]:
            db.execute("""UPDATE user_course_states SET updated_at=?, data_json=?
                WHERE user_id=? AND course_key=?""",
                (state["updated_at"], json.dumps(state, ensure_ascii=False),
                 state["user_id"], state["course_key"]))


def insert_user_if_missing(user: dict) -> None:
    with connection() as db:
        db.execute("""INSERT INTO users VALUES (?,?,?,?) ON CONFLICT(user_id) DO NOTHING""",
                   (user["user_id"], user["created_at"], user["updated_at"], json.dumps(user, ensure_ascii=False)))


def get_course(user_id: str, course_key: str) -> dict | None:
    with connection() as db:
        row = db.execute("SELECT data_json FROM courses WHERE user_id=? AND course_key=?",
                         (user_id, course_key)).fetchone()
    return json.loads(row[0]) if row else None


def recheck_analyses(fill, user_id=None):
    """Inference can wait for Groq. Hold no write lock during that call."""
    query = "SELECT semester, serial_no FROM syllabus_analyses AS a"
    if user_id is not None:
        query += """ WHERE EXISTS (SELECT 1 FROM courses c WHERE c.analysis_id=a.analysis_id
                                   AND c.course_key=a.course_key AND c.user_id=?)"""
    with connection() as db:
        rows = db.execute(query, (user_id,) if user_id is not None else ()).fetchall()
    for semester, serial in rows:
        with connection() as db:
            row = db.execute("SELECT data_json FROM syllabus_analyses WHERE semester=? AND serial_no=?",
                             (semester, serial)).fetchone()
        if not row:
            continue
        raw, = row
        analysis = json.loads(raw)
        fill(analysis)
        updated = json.dumps(analysis, ensure_ascii=False)
        if updated != raw:
            with connection() as db:
                db.execute("""UPDATE syllabus_analyses SET data_json=? WHERE semester=? AND serial_no=?
                              AND data_json=?""", (updated, semester, serial, raw))


def recheck_courses(prepare, user_id: str | None = None, *, semester=None, db=None, with_analysis=False) -> int:
    """Read current settings and backfill course documents in one write transaction."""
    with connection(db, immediate=True) as db:
        analysis_column = """, (SELECT a.data_json FROM syllabus_analyses a WHERE a.course_key=c.course_key
                               AND a.analysis_id=c.analysis_id LIMIT 1)""" if with_analysis else ""
        query = f"""SELECT c.rowid, c.data_json, u.data_json {analysis_column} FROM courses c
                    JOIN users u ON c.user_id=u.user_id"""
        params = ()
        if user_id is not None:
            query += " WHERE c.user_id=?"
            params = (user_id,)
            if semester is not None:
                query += " AND c.course_key GLOB ?"
                params += (semester + "_*",)
        count = 0
        for rowid, raw, user, *source in db.execute(query, params):
            count += 1
            saved = json.loads(raw)
            state = {"user": json.loads(user)}
            if with_analysis:
                course = prepare(saved, state, json.loads(source[0]) if source[0] else None)
            else:
                course = prepare(saved, state)
            if json.dumps(course, ensure_ascii=False) == raw:
                continue
            course["updated_at"] = course["readiness"]["checked_at"]
            db.execute("UPDATE courses SET data_json=?, updated_at=? WHERE rowid=?",
                       (json.dumps(course, ensure_ascii=False), course["updated_at"], rowid))
        return count


def put_course_bundle(course: dict, state: dict | None, db=None) -> None:
    """Commit course and its initial learning state together."""
    with connection(db) as db:
        existing = db.execute("SELECT 1 FROM courses WHERE user_id=? AND course_key=?",
                              (course["user_id"], course["course_key"])).fetchone()
        if existing is None and state is None:
            raise ValueError("新增個人課程時必須同時建立學習狀態")
        db.execute("""INSERT INTO courses VALUES (?,?,?,?,?,?,?)
            ON CONFLICT(user_id,course_key) DO UPDATE SET
            analysis_id=excluded.analysis_id, schema_version=excluded.schema_version,
            updated_at=excluded.updated_at, data_json=excluded.data_json""",
            (course["user_id"], course["course_key"], course["source"]["analysis_id"],
             course["schema_version"], course["created_at"], course["updated_at"],
             json.dumps(course, ensure_ascii=False)))
        if state is not None:
            db.execute("INSERT INTO user_course_states VALUES (?,?,?,?)",
                       (state["user_id"], state["course_key"], state["updated_at"],
                        json.dumps(state, ensure_ascii=False)))
