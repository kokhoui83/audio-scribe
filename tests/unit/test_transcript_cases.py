"""The shared transcript cases (tests/cases/transcript.json), run against the Python domain.

The web edition runs the same file against its TypeScript port (web/tests/unit/transcript-cases.test.ts),
so a difference between the two domains fails one of the two suites.
"""

import json
from pathlib import Path
from typing import Any

import pytest

from scribe.domain.transcript import SpeakerTurn, Transcript, Word, build_transcript

CASES = json.loads((Path(__file__).parents[1] / "cases" / "transcript.json").read_text(encoding="utf-8"))[
    "cases"
]


def transcript_of(data: dict[str, Any]) -> Transcript:
    turns = data["turns"]
    return build_transcript(
        [
            Word(start, end, text, segment=segment, probability=probability)
            for start, end, text, segment, probability in data["words"]
        ],
        None if turns is None else [SpeakerTurn(*turn) for turn in turns],
        file=data["file"],
        language=data["language"],
        duration=data["duration"],
        created=data["created"],
    )


@pytest.mark.parametrize("case", CASES, ids=[case["name"] for case in CASES])
def test_a_shared_transcript_case_gives_the_expected_transcript(case: dict[str, Any]) -> None:
    transcript = transcript_of(case["transcript"])
    if "speaker_names" in case:
        transcript = transcript.with_speaker_names(case["speaker_names"])
    assert transcript.to_dict() == case["expected"]
