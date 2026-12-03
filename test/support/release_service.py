"""Run the release Handler on loopback with two cached semesters and no external I/O."""
import sys
from datetime import datetime, timezone
from http.server import ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "syllabus_extracting"))
import course_preparation
import extract
import personal_course
import storage
import user_state
import web

instant = datetime.fromisoformat("2026-09-07T07:00:00+08:00")


class Clock(datetime):
    @classmethod
    def now(cls, tz=None):
        return instant.astimezone(tz) if tz else instant.replace(tzinfo=None)


def offline(event, args):
    if event in {"socket.connect", "socket.getaddrinfo"}:
        raise AssertionError(f"unexpected outbound request: {event}")


def field(value, status="confirmed"):
    return {"value": value, "status": status, "evidence": "課綱明列"}


def seed(semester):
    rows = []
    for i, section in enumerate("ABC"):
        code = "CE3007-" + section
        serial = str(52015 + i)
        name = f"網路概論 {section}（{semester}）"
        raw = ["Wed3/R1", "Fri3/R2", "Tue3/R3"][i]
        rows.append(dict(semester=semester, code=code, serial_no=serial, name=name,
                         name_en="Networks " + section, note="分班備註 " + section,
                         instructor="林老師", sessions_raw=raw, sessions=extract.parse_sessions(raw)))
        url = f"https://cis.ncu.edu.tw/Course/main/query?serialNo={serial}&semester={semester}"
        analysis = {
            "schema_version": "2.0", "analysis_id": f"analysis-{semester}-{serial}",
            "course_key": semester[:3] + "-" + semester[3] + "_" + code,
            "sources": [{"role": "syllabus", "url": url, "raw_text_hash": code}],
            "created_at": instant.isoformat(), "start_date": None, "end_date": None,
            "course": {"code": code, "name": name, "instructor": "林老師", "name_en": "Networks " + section,
                       "sessions_raw": "Thu3/R4", "sessions": extract.parse_sessions("Thu3/R4"),
                       "textbook": {"chapters": [{"id": "Ch1", "title": "封包"}, {"id": "Ch2", "title": "路由"}]}},
            "grading": [{"category": label, "weight": field(weight)} for label, weight in
                        [("期中考", 30), ("期末考", 50), ("作業", None if section == "C" else 20)]],
            "assessments": [
                {"id": f"hw-{n}", "type": "homework", "title": f"作業 {n}", "date": {**field(None, "estimated"), "week": None},
                 "weight": field(8) if n == 1 else field(None, "estimated"), "scope": field(["Ch1"]), "note": None}
                for n in (1, 2)],
            "weekly_schedule": [{"week": n, "topics": [f"封包交換 {n}"], "chapters": ["Ch1"], "date_range": [],
                                 "status": "confirmed" if n == 1 else "estimated"} for n in range(1, 17)],
        }
        if semester == "1152" and section == "B":
            analysis["course_key"] += "_" + serial  # A personal course created before the key change.
        if section == "C":
            analysis["course"]["textbook"]["chapters_meta"] = {"status": "estimated", "evidence": "依授課主題與教材推估"}
        storage.put_analysis(semester, serial, analysis)
    storage.put_semester_catalog(semester, int(instant.timestamp()), rows)
    return rows


sys.addaudithook(offline)
for module in (extract, personal_course, course_preparation, user_state):
    module.datetime = Clock
personal_course.time = instant.timestamp
catalog = seed("1151")
seed("1152")
# The review page's keyword search normally downloads HTML from NCU.
personal_course.fetch = lambda url: "<table>" + "".join(
    f"<tr><td>{r['serial_no']} {r['code']}</td><td>{r['name']}</td><td>林老師</td><td>3</td><td>{r['sessions_raw']}</td></tr>"
    for r in catalog) + "</table>"

with ThreadingHTTPServer(("127.0.0.1", 0), web.Handler) as server:
    print(server.server_port, flush=True)
    server.serve_forever()

