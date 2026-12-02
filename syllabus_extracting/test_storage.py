import os
import runpy
import unittest
from pathlib import Path
from unittest.mock import patch

import storage


class StoragePathTests(unittest.TestCase):
    def test_db_path_precedence_from_module_working_directory(self):
        module = Path(storage.__file__).resolve()
        module_dir = module.parent
        shared = {"SYLLABUS_DB_PATH": "custom/shared.db"}
        absolute = module_dir / "absolute.db"
        cases = [
            ({}, module_dir / "data" / "course_scheduler.sqlite3"),
            (shared, module_dir.parent / "custom" / "shared.db"),
            ({"SYLLABUS_DB_PATH": str(absolute)}, absolute),
            ({**shared, "NCU_SYLLABUS_DB": "python.db"}, Path("python.db")),
            ({**shared, "NCU_SYLLABUS_DB": ""}, module_dir.parent / "custom" / "shared.db"),
        ]
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(module_dir)
        for env, expected in cases:
            with self.subTest(env=env), patch.dict(os.environ, env, clear=True):
                self.assertEqual(runpy.run_path(str(module))["DB_PATH"], expected)
