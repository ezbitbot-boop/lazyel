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
        self.assertEqual(self.run_cli("add", "fee", "-0.3", "--note", "x, y")[:2], (0, "added #2\n"))
        code, out, _ = self.run_cli("list")
        self.assertEqual(code, 0)
        self.assertEqual(out, "1\t2026-12-01T10:00:00Z\tsale\t12.50\n2\t2026-12-01T10:00:00Z\tfee\t-0.30\tx, y\n")

    def test_bad_amount(self):
        code, out, err = self.run_cli("add", "sale", "1.234")
        self.assertEqual(code, 1)
        self.assertIn("error:", err)

    def test_multiline_note_rejected(self):
        code, _, err = self.run_cli("add", "sale", "1", "--note", "a\nb")
        self.assertEqual(code, 1)
        self.assertFalse(os.path.exists(os.path.join("data", "events.dat")))

    def test_list_filters(self):
        os.environ["TALLY_NOW"] = "2026-12-01T23:59:59Z"
        self.run_cli("add", "sale", "1")
        os.environ["TALLY_NOW"] = "2026-12-02T00:00:00Z"
        self.run_cli("add", "fee", "2")
        self.run_cli("add", "sale", "3")
        self.assertEqual(self.run_cli("list", "--since", "2026-12-02")[1].count("\n"), 2)
        self.assertEqual(self.run_cli("list", "--since", "2026-12-01", "--kind", "sale")[1].count("\n"), 2)
        self.assertEqual(self.run_cli("list", "--since", "12/02/2026")[0], 1)

    def test_summary(self):
        self.assertEqual(self.run_cli("summary")[1], "ALL\t0\t0.00\n")
        self.run_cli("add", "sale", "5")
        self.run_cli("add", "fee", "-1")
        self.run_cli("add", "adjust", "5")
        self.assertEqual(self.run_cli("summary")[1], "adjust\t1\t5.00\nsale\t1\t5.00\nfee\t1\t-1.00\nALL\t3\t9.00\n")


if __name__ == "__main__":
    unittest.main()
