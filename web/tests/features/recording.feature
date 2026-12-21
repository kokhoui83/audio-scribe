# Web edition. Run by `npm test` in web/ (steps: web/tests/acceptance/steps.ts).
Feature: Recording in the page
  A recording made in the page is transcribed while it goes on; the pieces
  arrive at their byte offset, as on the server, and the idle rule ends a
  recording that receives no more audio.

  Background:
    Given the newest 1 second of a recording is held back

  @FR-74
  Scenario: Speech is transcribed while the recording is still going on
    When a recording "standup.webm" is started
    And this audio arrives for "standup.webm":
      | voice | says                     |
      | anna  | Good morning Ben.        |
      | ben   | Morning. Shall we start? |
      | anna  | Yes.                     |
    And the engine processes the queue
    Then the job for "standup.webm" is still recording
    And the text so far of "standup.webm" is "Good morning Ben. Morning. Shall we start?"

  @FR-74
  Scenario: Later passes continue where the previous one stopped
    Given a recording "standup.webm" is started
    And this audio arrives for "standup.webm":
      | voice | says              |
      | anna  | Good morning Ben. |
      | ben   | Morning.          |
    And the engine processes the queue
    When this audio arrives for "standup.webm":
      | voice | says            |
      | anna  | Shall we start? |
      | ben   | Yes.            |
    And the engine processes the queue
    Then the text so far of "standup.webm" is "Good morning Ben."
    When 30 seconds pass
    And the engine processes the queue
    Then the text so far of "standup.webm" is "Good morning Ben. Morning. Shall we start?"

  @FR-74
  Scenario: When the recording ends, speakers are identified over the whole recording
    Given a recording "standup.webm" is started
    And this audio arrives for "standup.webm":
      | voice | says                     |
      | anna  | Good morning Ben.        |
      | ben   | Morning. Shall we start? |
      | anna  | Yes.                     |
    And the engine processes the queue
    When the recording "standup.webm" is finished
    And the engine processes the queue
    Then the job for "standup.webm" is done
    And the job for "standup.webm" is no longer recording
    And the job for "standup.webm" reports 2 speakers

  @FR-55
  Scenario: A piece of audio that is sent twice is stored once
    Given a recording "standup.webm" is started
    And this audio arrives for "standup.webm":
      | voice | says              |
      | anna  | Good morning Ben. |
    When the last piece of "standup.webm" is sent again
    And the recording "standup.webm" is finished
    And the engine processes the queue
    Then the transcript of "standup.webm" contains:
      """
      Good morning Ben.
      """
    And the transcript of "standup.webm" does not contain "Ben. Good"

  @FR-55
  Scenario: A piece of audio that would leave a gap is refused
    Given a recording "standup.webm" is started
    When a piece of audio arrives for "standup.webm" that skips ahead
    Then the request is refused because audio is missing before it

  @FR-76
  Scenario: A recording that stops receiving audio is finished automatically
    Given a recording "standup.webm" is started
    And this audio arrives for "standup.webm":
      | voice | says              |
      | anna  | Good morning Ben. |
    And the engine processes the queue
    When 120 seconds pass
    And the engine processes the queue
    Then the job for "standup.webm" is still recording
    When 31 seconds pass
    And the engine processes the queue
    Then the job for "standup.webm" is done
    And the transcript of "standup.webm" contains:
      """
      Good morning Ben.
      """

  @FR-58
  Scenario: A cancelled recording accepts no more audio
    Given a recording "standup.webm" is started
    When the job for "standup.webm" is cancelled
    And a piece of audio arrives for "standup.webm"
    Then the request is refused because the recording is closed

  @FR-58
  Scenario: A recording without any audio leaves nothing behind
    Given a recording "standup.webm" is started
    When the recording "standup.webm" is finished
    Then the request is refused because nothing was recorded
    And no job exists
