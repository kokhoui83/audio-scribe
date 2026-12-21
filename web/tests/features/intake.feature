# Web edition. Run by `npm test` in web/ (steps: web/tests/acceptance/steps.ts).
Feature: Taking audio in
  The web edition takes audio files through the page and transcribes them on
  the device. There is no inbox to watch (FR-01 to FR-03): a file is taken in
  when the page is given it.

  @FR-70 @FR-71
  Scenario: A chosen file is queued and transcribed on the device
    When "interview.m4a" is chosen through the page
    Then the job for "interview.m4a" is queued
    When the engine processes the queue
    Then the job for "interview.m4a" is done
    And the job for "interview.m4a" reports 1 speaker
    And the transcript of "interview.m4a" contains:
      """
      Hello there.
      """

  @FR-71
  Scenario: A dropped folder is taken in file by file
    When the folder "meetings" is dropped on the page, holding:
      | name         |
      | monday.mp3   |
      | tuesday.m4a  |
    Then the job for "monday.mp3" is queued
    And the job for "tuesday.m4a" is queued
    When the engine processes the queue
    Then the job for "monday.mp3" is done
    And the job for "tuesday.m4a" is done

  @FR-71
  Scenario: A file that is not audio is refused with a reason
    When "notes.txt" is chosen through the page
    Then the request is refused because the file is not audio
    And no job exists

  @FR-72
  Scenario: The model and precision are the user's choice
    Given the page offers the model "small" at fp32 and "small" at uint8
    When the user chooses the model "small" at uint8
    Then the engine is told to use the model "small" at uint8
    And the choice is remembered for the next visit

  @FR-79
  Scenario: A model that cannot be loaded takes no jobs
    Given the speech models cannot be loaded because "the download failed"
    And a queued recording "call.mp3"
    When the engine starts
    Then the worker reports the error "the download failed"
    And the job for "call.mp3" is queued
    And the job for "call.mp3" took 0 attempts
