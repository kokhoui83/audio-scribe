// Shared helpers for the ported unit tests: the TypeScript counterparts of
// what pytest gives the server's tests (raises/match, approx).

import assert from "node:assert/strict";

// pytest.approx's tolerances: relative by default, or an absolute one.
export const approx = (actual: number, expected: number, abs?: number): void => {
  const tolerance = Math.max(Math.abs(expected) * 1e-6, abs ?? 1e-12);
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected approximately ${expected} (±${tolerance}), got ${actual}`,
  );
};

// pytest.raises(Expected, match=pattern): the call must throw an instance of
// expected whose message matches the pattern.
export const throwsWith = (
  fn: () => unknown,
  expected: new (...args: any[]) => Error,
  message?: RegExp,
): unknown => {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught !== undefined, `expected ${expected.name} to be thrown, nothing was`);
  assert.ok(caught instanceof expected, `expected ${expected.name}, got ${String(caught)}`);
  if (message) {
    assert.ok(
      message.test(String((caught as Error).message)),
      `expected the message to match ${message}, got "${String((caught as Error).message)}"`,
    );
  }
  return caught;
};
