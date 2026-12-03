import copy
import json
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

import extract
from course_preparation import BOOK_EVIDENCE, UNIT_EVIDENCE, fill_chapters
from test_course_preparation import assessment


class ChapterTests(unittest.TestCase):
    def setUp(self):
        topics = [["樣本空間", "事件"], ["條件機率（1）"], ["條件機率(2)"], ["事件 1/2"], ["期望值"]]
        self.course = {"course_key": "probability", "course": {"textbook": {"title": "Probability", "chapters": []}},
                       "weekly_schedule": [{"week": n, "topics": ts, "chapters": [], "date_range": [],
                                            "status": "confirmed"} for n, ts in enumerate(topics, 1)],
                       "assessments": []}
        self.book = self.course["course"]["textbook"]
        self.weeks = self.course["weekly_schedule"]

    def test_units_and_assessment_windows(self):
        for title, kind, week in [("期末考", "exam", 4), ("期中考", "exam", 2), ("小考", "quiz", 3),
                                  ("作業二", "homework", 5), ("作業一", "homework", 1), ("專題", "project", 2)]:
            item = assessment(title, kind)
            item["date"]["week"] = week
            self.course["assessments"].append(item)
        fill_chapters(self.course)
        self.assertEqual([c["title"] for c in self.book["chapters"]], ["樣本空間", "事件", "條件機率", "期望值"])
        self.assertEqual([r["chapters"] for r in self.weeks], [["U1", "U2"], ["U3"], ["U3"], ["U2"], ["U4"]])
        self.assertEqual([a["scope"]["value"] for a in self.course["assessments"]],
                         [["U2", "U4"], ["U1", "U2", "U3"], ["U3"], ["U3", "U2", "U4"], ["U1", "U2"], ["U1", "U2", "U3"]])
        previous = copy.deepcopy(self.course)
        fill_chapters(self.course)
        self.assertEqual(self.course, previous)

    def test_protected_fields_and_confirmed_book(self):
        meta = {"status": "user_supplied", "evidence": "自行覆核"}
        self.book.update(chapters=[{"id": "Ch9", "title": "條件機率"}], chapters_meta=meta)
        self.weeks[1]["chapters_meta"] = meta
        item = assessment("期末考", "exam")
        item["scope"].update(meta)
        self.course["assessments"].append(item)
        with patch.object(extract, "_groq_json") as client:
            extract.fill_analysis_chapters(self.course, "fake")
            client.assert_not_called()
        self.assertEqual(self.book["chapters_meta"], meta)
        self.assertEqual(self.weeks[1]["chapters"], [])
        self.assertEqual(self.weeks[2]["chapters"], ["Ch9"])
        self.assertEqual(item["scope"], {"value": [], **meta})

    def test_groq_mapping_validated_before_use(self):
        response = {"chapters": [{"id": "Ch3", "title": "Probability (條件機率)"}],
                    "weeks": [{"week": n, "chapters": ["Ch3"]} for n in range(1, 6)]}
        for invalid in [
            {**response, "chapters": response["chapters"] * 2},
            {**response, "weeks": response["weeks"][:-1]},
            {**response, "weeks": [*response["weeks"][:-1], {"week": 5, "chapters": ["Ch4"]}]},
        ]:
            course = copy.deepcopy(self.course)
            with patch.object(extract, "_groq_json", return_value=invalid) as client:
                extract.fill_analysis_chapters(course, "fake")
                self.assertEqual(client.call_count, extract.MAX_REGENERATIONS + 1)
                self.assertEqual(course["course"]["textbook"]["chapters_meta"]["evidence"], UNIT_EVIDENCE)
        def completion(value):
            return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=json.dumps(value)))])

        create = Mock(side_effect=[completion({}), completion(response)])
        groq = SimpleNamespace(Groq=lambda **kwargs: SimpleNamespace(chat=SimpleNamespace(
            completions=SimpleNamespace(create=create))), APIStatusError=RuntimeError, APIConnectionError=OSError)
        with patch.dict(sys.modules, {"groq": groq}):
            extract.fill_analysis_chapters(self.course, "fake")
            extract.fill_analysis_chapters(self.course, "fake")
        self.assertEqual(create.call_count, 2)
        request = create.call_args.kwargs
        self.assertEqual(request["response_format"]["json_schema"]["name"], "chapter_mapping")
        self.assertEqual(request["model"], extract.DEFAULT_MODEL)
        self.assertIn("failed validation", request["messages"][-1]["content"])
        self.assertEqual(self.book["chapters"], response["chapters"])
        self.assertEqual(self.book["chapters_meta"]["evidence"], BOOK_EVIDENCE)
        self.assertTrue(all(r["chapters"] == ["Ch3"] for r in self.weeks))
