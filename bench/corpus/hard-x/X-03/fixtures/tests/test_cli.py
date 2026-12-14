import contextlib
import io
import os
import tempfile
import unittest

from tally.cli import main


class CliTest(unittest.TestCase):
    def setUp(self):
        self._old = os.getcwd()
        self._tmp = tempfile.TemporaryDirectory()
        os.chdir(self._tmp.name)
        os.environ["TALLY_NOW"] = "2026-12-01T10:00:00Z"

    def tearDown(self):
        os.chdir(self._old)
        self._tmp.cleanup()
        os.environ.pop("TALLY_NOW", None)

    def run_cli(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = main(list(argv))
        return code, out.getvalue(), err.getvalue()

    def test_add_then_list(self):
        self.assertEqual(self.run_cli("add", "sale", "12.5")[:2], (0, "added #1\n"))
        self.assertEqual(self.run_cli("add", "fee", "-0.3")[:2], (0, "added #2\n"))
        code, out, _ = self.run_cli("list")
        self.assertEqual(code, 0)
        self.assertEqual(out, "1\t2026-12-01T10:00:00Z\tsale\t12.50\n2\t2026-12-01T10:00:00Z\tfee\t-0.30\n")

    def test_bad_amount(self):
        code, out, err = self.run_cli("add", "sale", "1.234")
        self.assertEqual(code, 1)
        self.assertIn("error:", err)


if __name__ == "__main__":
    unittest.main()
