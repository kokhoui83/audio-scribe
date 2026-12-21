# Web edition. Run by `npm test` in web/ (steps: web/tests/acceptance/steps.ts).
Feature: Transcription and speakers
  What the page shows about a finished job: the transcript in every format,
  the speaker labels, the names, and the language.

  @FR-71 @FR-10
  Scenario: A conversation is transcribed with distinct speakers
    Given a queued recording "meeting.mp3" in which:
      | voice | says                     |
      | anna  | Good morning Ben.        |
      | ben   | Morning. Shall we start? |
      | anna  | Yes.                     |
    When the engine processes the queue
    Then the job for "meeting.mp3" is done
    And the job for "meeting.mp3" reports 2 speakers
    And the transcript of "meeting.mp3" contains:
      """
      **Speaker 1** `[00:00:00]`

      Good morning Ben.

      **Speaker 2** `[00:00:02]`

      Morning. Shall we start?

      **Speaker 1** `[00:00:04]`

      Yes.
      """

  @FR-77
  Scenario: The transcript is downloaded in every format
    Given a finished recording "call.mp3"
    When the transcript of "call.mp3" is downloaded as "srt"
    Then the download starts with "1"
    When the transcript of "call.mp3" is downloaded as "vtt"
    Then the download starts with "WEBVTT"

  @FR-77
  Scenario: The kept original can be downloaded
    Given a finished recording "call.mp3"
    When the original of "call.mp3" is downloaded
    Then the download holds the audio that arrived

  @FR-25
  Scenario: Speakers are given real names
    Given a finished recording "meeting.mp3" in which:
      | voice | says               |
      | anna  | Good morning Ben.  |
      | ben   | Good morning Anna. |
    When the speakers of "meeting.mp3" are named:
      | label     | name |
      | Speaker 1 | Anna |
      | Speaker 2 | Ben  |
    Then the transcript of "meeting.mp3" contains "Anna"
    And the transcript of "meeting.mp3" contains "Ben"
    And the transcript of "meeting.mp3" does not contain "Speaker 1"

  @FR-14
  Scenario: A recording without speech produces an empty transcript
    Given a queued recording "silence.webm" without speech
    When the engine processes the queue
    Then the job for "silence.webm" is done
    And the transcript of "silence.webm" is empty
