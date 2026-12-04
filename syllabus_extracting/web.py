"""Small local web API for reviewing personal courses."""
import json
import mimetypes
import os
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from personal_course import analysis_for, analysis_outdated, courses_by_slot, draft_course, prepare_course, read_course, save_course, search_courses, semester_catalog
from user_state import StateConflict, initialize_planner_state, new_state, read_state, save_state

HTML = Path(__file__).with_name("review.html")
PLANNER = HTML.parent.parent / "frontend" / "dist"


class Handler(BaseHTTPRequestHandler):
    def local_request(self):
        host = self.headers.get("Host", "")
        origin = self.headers.get("Origin")
        return (re.fullmatch(r"(?:localhost|127\.0\.0\.1)(?::[0-9]+)?", host)
                and (origin is None or origin == f"http://{host}"))

    def serve_file(self, path):
        if not path.is_file():
            return self.respond(404, {"error": "找不到檔案"})
        content = path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def respond(self, status, data):
        content = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self):
        if not self.local_request():
            return self.respond(403, {"error": "僅供本機同來源使用"})
        url = urlparse(self.path)
        if url.path == "/":
            return self.serve_file(HTML)
        if url.path == "/planner":
            self.send_response(302)
            self.send_header("Location", "/planner/")
            self.end_headers()
            return
        if url.path.startswith("/planner/"):
            name = url.path.removeprefix("/planner/") or "index.html"
            if name == "setup/timetable.js" or re.fullmatch(r"[a-z0-9][a-z0-9.-]*", name):
                return self.serve_file(PLANNER / name)
            return self.respond(404, {"error": "找不到檔案"})
        args = {k: v[0] for k, v in parse_qs(url.query).items()}
        try:
            if url.path == "/api/v1/user-state":
                user_id = args["user_id"]
                self.respond(200, {"exists": read_state(user_id) is not None,
                                   "state": read_state(user_id) or new_state(user_id)})
            elif url.path == "/api/v1/courses/search":
                self.respond(200, search_courses(args["semester"], args["keyword"]))
            elif url.path == "/api/v1/courses/catalog":
                self.respond(200, semester_catalog(args["semester"]))
            elif url.path == "/api/v1/courses/by-slot":
                self.respond(200, courses_by_slot(args["semester"], args["weekday"], args["period"]))
            elif url.path == "/api/v1/analyses":
                self.respond(200, analysis_for(args["semester"], args["serial_no"], os.getenv("GROQ_API_KEY", "")))
            elif url.path == "/api/v1/user-courses":
                user_id = args["user_id"]
                state = read_state(user_id)
                if state is None:
                    raise ValueError("請先完成使用者狀態設定")
                analysis = analysis_for(args["semester"], args["serial_no"], os.getenv("GROQ_API_KEY", ""))
                saved = read_course(user_id, analysis)
                self.respond(200, prepare_course(saved, state) if saved else draft_course(analysis, user_id))
            elif url.path == "/api/v1/user-courses/status":
                analysis = analysis_for(args["semester"], args["serial_no"])
                course = read_course(args["user_id"], analysis)
                self.respond(200, {"exists": course is not None,
                                   "analysis_outdated": analysis_outdated(course, analysis)})
            elif url.path == "/api/v1/user-courses/draft":
                analysis = analysis_for(args["semester"], args["serial_no"])
                self.respond(200, draft_course(analysis, args["user_id"]))
            else:
                self.respond(404, {"error": "找不到 API"})
        except (KeyError, ValueError) as exc:
            self.respond(400, {"error": str(exc)})
        except Exception as exc:
            self.respond(502, {"error": str(exc)})

    def do_PUT(self):
        if not self.local_request() or self.headers.get_content_type() != "application/json":
            return self.respond(403, {"error": "僅接受本機同來源的 JSON 請求"})
        route = urlparse(self.path).path
        if route not in {"/api/v1/user-courses", "/api/v1/user-state", "/api/v1/planner-user-state"}:
            return self.respond(404, {"error": "找不到 API"})
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if size < 1 or size > 1_000_000:
                raise ValueError("資料大小不合法")
            payload = json.loads(self.rfile.read(size))
            user_id = payload["user_id"]
            if route == "/api/v1/planner-user-state":
                return self.respond(200, {"state": initialize_planner_state(user_id, payload["settings"])})
            if route == "/api/v1/user-state":
                save_state(user_id, payload["state"], payload.get("expected_updated_at"))
                self.respond(200, {"state": read_state(user_id)})
                return
            if read_state(user_id) is None:
                raise ValueError("請先完成使用者狀態設定")
            if payload["course"]["user_id"] != user_id:
                raise ValueError("使用者 ID 不一致")
            analysis = analysis_for(payload["semester"], payload["serial_no"])
            save_course(payload["course"], analysis, payload.get("study_preferences"),
                        re_review=payload.get("re_review") is True, replaced_activities=payload.get("replaced_activities"))
            self.respond(200, {"course": read_course(user_id, analysis)})
        except StateConflict as exc:
            self.respond(409, {"error": str(exc)})
        except (ValueError, KeyError, TypeError) as exc:
            self.respond(400, {"error": str(exc)})
        except Exception as exc:
            self.respond(502, {"error": str(exc)})


if __name__ == "__main__":
    host, port = "127.0.0.1", int(os.getenv("NCU_PLANNER_PORT", "8765"))
    with ThreadingHTTPServer((host, port), Handler) as server:
        print(f"課綱服務監聽 http://{host}:{port}", flush=True)
        server.serve_forever()
