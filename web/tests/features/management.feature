Feature: Managing jobs
  What the page lets a user do with the jobs it holds: read, name, re-run,
  archive, restore, delete. The rules are the server's (FR-40, FR-65, FR-66);
  the store is the browser's.

  @FR-75
  Scenario: Jobs and transcripts survive a reload of the page
    Given a finished recording "call.mp3"
    When the page is reloaded
    Then the job for "call.mp3" is done
    And the transcript of "call.mp3" contains "Hello there."

  @FR-76
  Scenario: A job that was processing returns to the queue after a reload
    Given a job is being processed
    When the page is reloaded
    Then the job is queued again
    And the job took 0 attempts

  @FR-78
  Scenario: A finished job can be re-run
    Given a finished recording "call.mp3"
    When the job for "call.mp3" is retried
    And the engine processes the queue
    Then the job for "call.mp3" is done

  @FR-78 @FR-65
  Scenario: An archived job leaves the list and can be put back
    Given a finished recording "call.mp3"
    When the job for "call.mp3" is archived
    Then the job for "call.mp3" is archived
    And the archive holds the job for "call.mp3"
    When the job for "call.mp3" is restored
    Then the list of jobs holds "call.mp3"
    And the archive is empty

  @FR-78 @FR-66
  Scenario: An archived job can be deleted for good
    Given an archived recording "call.mp3"
    When the job for "call.mp3" is deleted
    Then no job exists
    And the archive is empty

  @FR-78
  Scenario: A cancelled job can be run again
    Given a queued recording "call.mp3"
    When the job for "call.mp3" is cancelled
    Then the job for "call.mp3" is cancelled
    When the job for "call.mp3" is retried
    And the engine processes the queue
    Then the job for "call.mp3" is done

  @FR-42
  Scenario: The engine state is shown where the worker state was
    Given the engine cannot load its models
    Then the page reports the reason and takes no jobs
    When the models become available
    Then the worker reports that it is ready
