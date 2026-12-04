"""The visualiser counts one section where the music changes and none in a steady groove, also
where the frames come slower than the spectrum's window is long (static/js/viz-audio.js,
pageHinkley). test/viz_sections.cjs runs the real file on the smoke check's groove in node.
"""

import json
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
AUDIO = ROOT / "static/js/viz-audio.js"
GUARD = "if (dsp.step <= n / rate)"
OFF = "if (true)"


def sections(path):
    run = subprocess.run(["node", str(ROOT / "test/viz_sections.cjs"), str(path)],
                         capture_output=True, text=True, check=True)
    return json.loads(run.stdout)


class Sections(unittest.TestCase):
    def test_one_section_at_the_change_at_any_frame_rate(self):
        said = sections(AUDIO)
        self.assertEqual(said["runs"], 88)
        self.assertLessEqual(said["before"] + said["missed"] + said["after"], 2, said)

    def test_sections_read_from_the_frames_own_windows_are_refused(self):
        source = AUDIO.read_text(encoding="utf-8")
        self.assertEqual(source.count(GUARD), 1)
        with tempfile.TemporaryDirectory() as d:
            old = Path(d) / "viz-audio.js"
            old.write_text(source.replace(GUARD, OFF), encoding="utf-8")
            said = sections(old)
        self.assertGreaterEqual(said["before"] + said["missed"] + said["after"], 10, said)


if __name__ == "__main__":
    unittest.main()
