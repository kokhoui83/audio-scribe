# The web edition: design

The plan and its decisions are in [plans/web-edition.md](../plans/web-edition.md);
the requirements are the "Web edition" section of
[requirements.md](../requirements.md). This document records the mechanics
that differ from the server system, and the mapping table that keeps the two
domain layers in step.

## The domain mapping table

The domain is ported module for module, names and all, so that a change to
the server's domain changes the port and both test suites in the same change
(plan, decision 9). This table is the contract; it is checked by hand on
every domain change.

| Python (`scribe/domain`) | TypeScript (`web/src/domain`) | Tests (server) | Tests (web edition) |
| --- | --- | --- | --- |
| `job.py` | `job.ts` | `tests/unit/test_job.py` | `web/tests/unit/test_job.test.ts` |
| `draft.py` | `draft.ts` | `tests/unit/test_draft.py` | `web/tests/unit/test_draft.test.ts` |
| `transcript.py` | `transcript.ts` | `tests/unit/test_transcript.py` | `web/tests/unit/test_transcript.test.ts` |
| `rendering.py` | `rendering.ts` | `tests/unit/test_rendering.py` | `web/tests/unit/test_rendering.test.ts` |
| `worker.py` | — (not yet ported; the engine's state is the worker state, QR-13) | — | — |
| `application/ports.py` | `application/ports.ts` (step 6) | — | — |
| `tests/fakes.py` | `application/fakes.ts` (step 6) | — | — |

## Decisions the port made

- **Time is a plain number.** Python's timezone-aware `datetime` and
  `timedelta` become seconds since the epoch (`number`). The domain only adds
  and compares instants, so this loses nothing and keeps the arithmetic
  identical to the Python. The view layer (the page's job objects) still
  sees ISO strings, as before.
- **Names mirror the Python.** Field and method names are the Python's
  (`run_after`, `receive_audio`, `to_dict`), so the two implementations stay
  diffable line for line. That is deliberate, not an oversight.
- **Value objects are classes with `readonly` fields**, the counterpart of
  the frozen dataclasses; equality in tests is `assert.deepStrictEqual`, the
  counterpart of the dataclass `__eq__`. One nuance: Python's `Word.segment`
  is `compare=False` (excluded from equality); `deepStrictEqual` compares it.
  No test depends on the difference — every equality test uses segment 0 on
  both sides — but a future test that compares words differing only in
  segment must compare fields, not objects.
- **`JobStatus` is a const object plus a union type**, not an enum: enums
  are not erasable syntax, and the sources must run under Node's type
  stripping unchanged.
- **`round3` implements Python's `round()`** (banker's rounding to three
  places) for the places the Python rounds (`build_transcript`).

## Tests

- The ported unit tests run with `node --test` (type stripping, no build
  step): `cd web && npm test`. They mirror the server's unit tests; the
  helpers in `web/tests/unit/support.ts` are the counterparts of
  `pytest.raises(match=)` and `pytest.approx`.
- The Gherkin scenarios in `web/tests/features/` are run by a thin node
  runner (plan, decision 11), with the fakes of step 6; no speech model is
  loaded in any automated test.
