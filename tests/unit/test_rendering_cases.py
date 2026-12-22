"""The shared rendering cases (tests/cases/rendering.json), run against the Python domain.

The web edition runs the same file against its TypeScript port (web/tests/unit/rendering-cases.test.ts),
so a difference between the two domains fails one of the two suites.
"""

import json
from pathlib import Path
from typing import Any

import pytest

from scribe.domain.rendering import render
from scribe.domain.transcript import SpeakerTurn, Transcript, Word, build_transcript

CASES = json.loads((Path(__file__).parents[1] / "cases" / "rendering.json").read_text(encoding="utf-8"))[
    "cases"
]


def transcript_of(data: dict[str, Any]) -> Transcript:
    turns = data["turns"]
    return build_transcript(
        [Word(*word) for word in data["words"]],
        None if turns is None else [SpeakerTurn(*turn) for turn in turns],
        file=data["file"],
        language=data["language"],
        duration=data["duration"],
        created=data.get("created"),
    )


@pytest.mark.parametrize("case", CASES, ids=[case["name"] for case in CASES])
def test_a_shared_rendering_case_gives_the_expected_output(case: dict[str, Any]) -> None:
    transcript = transcript_of(case["transcript"])
    if "error" in case:
        with pytest.raises(ValueError, match=case["error"]):
            render(transcript, case["format"], case.get("speaker_names"))
    elif case["format"] == "json":
        # By value: the two languages write a whole float differently (1.0 and 1).
        assert json.loads(render(transcript, "json", case.get("speaker_names"))) == json.loads(
            case["expected"]
        )
    else:
        assert render(transcript, case["format"], case.get("speaker_names")) == case["expected"]
