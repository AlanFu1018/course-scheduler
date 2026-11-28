"""Small local web API for reviewing personal courses."""
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from personal_course import analysis_for, analysis_outdated, draft_course, read_course, save_course, search_courses
from user_state import new_state, read_state, save_state

HTML = Path(__file__).with_name("review.html")


class Handler(BaseHTTPRequestHandler):
    def respond(self, status, data):
        content = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self):
        url = urlparse(self.path)
        if url.path == "/":
            content = HTML.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)
            return
        args = {k: v[0] for k, v in parse_qs(url.query).items()}
        try:
            if url.path == "/api/v1/user-state":
                user_id = args["user_id"]
                self.respond(200, {"exists": read_state(user_id) is not None,
                                   "state": read_state(user_id) or new_state(user_id)})
            elif url.path == "/api/v1/courses/search":
                self.respond(200, search_courses(args["semester"], args["keyword"]))
            elif url.path == "/api/v1/analyses":
                self.respond(200, analysis_for(args["semester"], args["serial_no"], os.getenv("GROQ_API_KEY", "")))
            elif url.path == "/api/v1/user-courses":
                user_id = args["user_id"]
                if read_state(user_id) is None:
                    raise ValueError("請先完成使用者狀態設定")
                analysis = analysis_for(args["semester"], args["serial_no"], os.getenv("GROQ_API_KEY", ""))
                self.respond(200, read_course(user_id, analysis) or draft_course(analysis, user_id))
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
        route = urlparse(self.path).path
        if route not in {"/api/v1/user-courses", "/api/v1/user-state"}:
            return self.respond(404, {"error": "找不到 API"})
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if size < 1 or size > 1_000_000:
                raise ValueError("資料大小不合法")
            payload = json.loads(self.rfile.read(size))
            user_id = payload["user_id"]
            if route == "/api/v1/user-state":
                save_state(user_id, payload["state"])
                self.respond(200, {"state": read_state(user_id)})
                return
            if read_state(user_id) is None:
                raise ValueError("請先完成使用者狀態設定")
            if payload["course"]["user_id"] != user_id:
                raise ValueError("使用者 ID 不一致")
            analysis = analysis_for(payload["semester"], payload["serial_no"])
            save_course(payload["course"], analysis, payload.get("study_preferences"),
                        re_review=payload.get("re_review") is True)
            self.respond(200, {"course": read_course(user_id, analysis)})
        except (ValueError, KeyError, TypeError) as exc:
            self.respond(400, {"error": str(exc)})
        except Exception as exc:
            self.respond(502, {"error": str(exc)})


if __name__ == "__main__":
    host, port = "127.0.0.1", 8765
    print(f"開啟 http://{host}:{port}")
    ThreadingHTTPServer((host, port), Handler).serve_forever()
