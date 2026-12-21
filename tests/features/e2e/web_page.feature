# Server edition, in a real browser. Run by ./e2e.sh (steps: tests/e2e).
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
    And the tape label of the transcript says "2 speakers"

  @FR-05 @FR-12
  Scenario: The options chosen for an upload reach the job
    When the user sets the language to "de"
    And the user turns speaker identification off
    And the user uploads "interview.mp3" containing:
      | voice | says                     |
      | anna  | Good morning Ben.        |
      | ben   | Morning. Shall we start? |
    Then "interview.mp3" is listed as "queued"
    When the worker processes the queue
    Then "interview.mp3" is listed as "done"
    And the tape of "interview.mp3" shows "DE"
    When the user views "interview.mp3"
    Then the transcript says "Good morning Ben."
    And the transcript names no speaker

  @FR-33 @FR-40
  Scenario: A file that is not audio fails, says why, and is tried again
    When the user uploads "notes.mp3" that is not audio
    And the worker processes the queue
    Then "notes.mp3" is listed as "failed"
    And "notes.mp3" says "does not contain audio"
    When the user presses "Retry" for "notes.mp3"
    Then "notes.mp3" is listed as "queued"

  @FR-40
  Scenario: A finished job is run again
    Given "memo.mp3" has been uploaded and transcribed
    When the user presses "Re-run" for "memo.mp3"
    Then "memo.mp3" is listed as "queued"
    When the worker processes the queue
    Then "memo.mp3" is listed as "done"

  @FR-38
  Scenario: A worker that cannot load its models is reported on the page, and takes no jobs
    Given a second worker cannot load its models because "HF_TOKEN is not set"
    And "memo.mp3" has been uploaded
    When the worker that cannot load its models tries to take a job
    Then the page warns "Worker cannot start: HF_TOKEN is not set"
    And "memo.mp3" is listed as "queued"

  @FR-22 @FR-41
  Scenario: A transcript is downloaded
    Given "call.mp3" has been uploaded and transcribed
    When the user views "call.mp3"
    And the user downloads the ".md" transcript
    Then the saved file is named "call.md"
    And the saved file says "Hello there."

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

  @FR-65
  Scenario: A finished job is archived without being asked, and put back
    Given "memo.mp3" has been uploaded and transcribed
    When the user presses "Archive" for "memo.mp3"
    Then "memo.mp3" is no longer listed
    When the user opens the "Archive" tab
    Then "memo.mp3" is listed as "done"
    When the user presses "Restore" for "memo.mp3"
    Then "memo.mp3" is no longer listed
    When the user opens the "Older" tab
    Then "memo.mp3" is listed as "done"

  @FR-65
  Scenario: A job that is waiting cannot be archived from the page
    Given "memo.mp3" has been uploaded
    Then "Archive" is not offered for "memo.mp3"

  @FR-66
  Scenario: An archived job is only deleted for good after the user has agreed
    Given "memo.mp3" has been uploaded and transcribed
    And "memo.mp3" has been archived
    When the user asks to delete "memo.mp3" permanently
    Then the question says "memo.mp3"
    And the question says "memo.md"
    And the question says "cannot be undone"
    When the user answers "Cancel"
    Then "memo.mp3" is listed as "done"
    And the audio and the transcripts of "memo.mp3" are still there
    When the user asks to delete "memo.mp3" permanently
    And the user answers "Delete permanently"
    Then "memo.mp3" is no longer listed
    And the audio and the transcripts of "memo.mp3" are gone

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

  @QR-14
  Scenario: What happens on the page is written to the browser console
    Then the browser console has the info "worker "
    When the user uploads "interview.mp3" containing:
      | voice | says              |
      | anna  | Good morning Ben. |
    Then the browser console has the info "submitted: interview.mp3"
    When the worker processes the queue
    Then "interview.mp3" is listed as "done"
    And the browser console has the info "done: interview.mp3"
    When the server cannot be reached
    Then the browser console has the warning "The page cannot reach the server."
    When the server can be reached again
    Then the browser console has the info "resolved: The page cannot reach the server."

  @QR-14
  Scenario: A recording's start and end are written to the browser console
    When the user records with the microphone for 2 seconds
    Then the browser console has the info "recording started: Recording "
    And the browser console has the info "recording stopped: Recording "

  @FR-50 @FR-59
  Scenario: A recording is made with the microphone and transcribed
    When the user records with the microphone for 2 seconds
    Then a recording is listed as "queued"
    When the worker processes the queue
    Then a recording is listed as "done"
    When the user views the recording
    Then the transcript shows "Speaker 1" saying "Hello from the microphone."

  @FR-69
  Scenario: A share without audio is explained next to the keys
    Given the browser shares tabs without their audio
    When the user chooses to record a meeting
    And the user tries to test the input
    Then the note next to the keys says "has no audio"
    And the input is no longer being tested

  @FR-60
  Scenario: The deck shows that the microphone is receiving sound
    Then the "Microphone" input says "NO INPUT"
    When the user starts recording with the microphone
    Then the "Microphone" input hears sound
    When the user stops recording
    Then the "Microphone" input says "NO INPUT"

  @FR-61
  Scenario: Jobs are found under the tab of their period
    Given "memo.mp3" has been uploaded
    Then the "Older" tab is selected and holds 1 job
    When the user opens the "Today" tab
    Then "memo.mp3" is no longer listed
    And the page says that nothing is there from today
    When the user opens the "Older" tab
    Then "memo.mp3" is listed as "queued"

  @FR-61
  Scenario: The jobs of a tab are narrowed by state
    Given "call.mp3" has been uploaded and transcribed
    And "memo.mp3" has been uploaded
    When the user filters the jobs by "Done"
    Then "call.mp3" is listed as "done"
    And "memo.mp3" is no longer listed
    When the user filters the jobs by "Active"
    Then "memo.mp3" is listed as "queued"
    And "call.mp3" is no longer listed

  @FR-62
  Scenario: Waiting jobs say their place in the queue
    Given "first.mp3" has been uploaded
    And "second.mp3" has been uploaded
    Then "first.mp3" says "Next in line"
    And "second.mp3" says "1 job ahead of this one"

  @FR-63
  Scenario: The tape of a finished job carries its details
    Given "call.mp3" has been uploaded and transcribed
    Then the tape of "call.mp3" shows "EN"
    And the tape of "call.mp3" shows "1 speaker"

  @FR-64
  Scenario: The microphone is tested without a recording
    When the user starts testing the input
    Then the "Microphone" input hears sound
    And no job is listed
    When the user stops testing the input
    Then the "Microphone" input says "NO INPUT"

  @FR-64
  Scenario: Recording starts from a running test
    When the user starts testing the input
    And the user records with the microphone for 2 seconds
    Then the input is no longer being tested
    And a recording is listed as "queued"

  @FR-59
  Scenario: The option to also record the microphone stays in place and is locked for a microphone
    Given the height of the source controls is noted
    Then the option to also record the microphone is shown, ticked and locked
    When the user chooses to record a meeting
    Then the option to also record the microphone can be changed
    When the user unticks the option to also record the microphone
    And the user chooses to record the microphone
    Then the option to also record the microphone is shown, ticked and locked
    When the user chooses to record a meeting
    Then the option to also record the microphone is shown unticked
    And the source controls have kept their height

  @FR-54
  Scenario: The text so far is shown while the recording goes on
    Given the microphone talks on after saying "Hello from the microphone."
    When the user starts recording with the microphone
    And the server has received a piece of the recording
    And the worker processes the queue
    Then the text so far says "Hello from the microphone."
    When the user stops recording
    Then a recording is listed as "queued"

  @FR-58 @FR-82
  Scenario: A recording that is cancelled stops and accepts no more audio
    When the user starts recording with the microphone
    And the server has received a piece of the recording
    And the user cancels the recording in the list
    Then the recording stops by itself
    And the note next to the keys says "was cancelled"
    And the note next to the keys offers nothing to save
    And a recording is listed as "cancelled"
    And the recording on the server no longer grows

  @FR-59 @FR-60
  Scenario: A meeting is recorded with the shared tab's audio and the microphone
    Given the browser shares tabs with their audio
    When the user chooses to record a meeting
    And the user starts recording with the microphone
    Then the "Shared audio" input hears sound
    And the "Microphone" input hears sound
    When the user stops recording
    And the worker processes the queue
    Then a recording is listed as "done"

  @QR-10
  Scenario: A file is uploaded, read and downloaded with the keyboard only
    When the user chooses "memo.mp3" with the keyboard
    Then "memo.mp3" is listed as "queued"
    When the worker processes the queue
    Then "memo.mp3" is listed as "done"
    When the user tabs to "View memo.mp3" and presses Enter
    Then the transcript says "Hello there."
    When the user tabs to ".md" and presses Enter
    Then the saved file is named "memo.md"
    When the user presses Escape
    Then the transcript is closed
    And the keyboard focus is on "View" for "memo.mp3"
