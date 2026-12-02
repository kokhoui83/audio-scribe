@e2e
Feature: The web page in a browser
  The main journeys through the page, run in Chromium against the real API
  and the real page, with the fake speech models of the other scenarios and a
  fake microphone. A worker takes a job only when a scenario says so.

  Background:
    Given a worker is running
    And the user opens the web page

  @FR-05 @FR-41
  Scenario: A file is uploaded, transcribed and read
    When the user uploads "interview.mp3" containing:
      | voice | says                     |
      | anna  | Good morning Ben.        |
      | ben   | Morning. Shall we start? |
    Then "interview.mp3" is listed as "queued"
    When the worker processes the queue
    Then "interview.mp3" is listed as "done"
    When the user views "interview.mp3"
    Then the transcript shows "Speaker 1" saying "Good morning Ben."
    And the transcript shows "Speaker 2" saying "Morning. Shall we start?"

  @FR-25 @FR-41
  Scenario: Speakers are given names
    Given "call.mp3" has been uploaded and transcribed
    When the user views "call.mp3"
    And the user names "Speaker 1" as "Anna" and saves
    Then the transcript shows "Anna" saying "Hello there."

  @FR-40
  Scenario: A queued job is cancelled and run again
    Given "memo.mp3" has been uploaded
    When the user presses "Cancel" for "memo.mp3"
    Then "memo.mp3" is listed as "cancelled"
    When the user presses "Retry" for "memo.mp3"
    Then "memo.mp3" is listed as "queued"

  @FR-40
  Scenario: A job is only deleted after the user has agreed
    Given "memo.mp3" has been uploaded
    When the user presses "Delete" for "memo.mp3" and says no
    Then "memo.mp3" is listed as "queued"
    When the user presses "Delete" for "memo.mp3" and says yes
    Then "memo.mp3" is no longer listed

  @FR-43
  Scenario: A refresh does not take the keyboard focus away
    Given "first.mp3" has been uploaded
    And "second.mp3" has been uploaded
    And the keyboard focus is on "Delete" for "first.mp3"
    When the worker processes the queue
    Then "second.mp3" is listed as "done"
    And the keyboard focus is on "Delete" for "first.mp3"

  @FR-44
  Scenario: A problem is shown on the page and can be dismissed
    When the user uploads an empty file "empty.mp3"
    Then the page shows a problem mentioning "empty.mp3"
    And no pop-up was opened
    When the user dismisses the problem
    Then the page shows no problem

  @FR-44
  Scenario: A server that cannot be reached is reported, and the report goes away
    When the server cannot be reached
    Then the page says that it cannot reach the server
    When the server can be reached again
    Then the page says that nothing is wrong

  @FR-50 @FR-59
  Scenario: A recording is made with the microphone and transcribed
    When the user records with the microphone for 2 seconds
    Then a recording is listed as "queued"
    When the worker processes the queue
    Then a recording is listed as "done"
    When the user views the recording
    Then the transcript shows "Speaker 1" saying "Hello from the microphone."
