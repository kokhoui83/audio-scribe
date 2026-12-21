# Server edition. Run by ./t.sh (steps: tests/acceptance/test_features.py).
Feature: The web page
  How the page behaves for someone who uses a keyboard or a screen reader,
  and how it keeps itself up to date. No browser runs in the test suite, so
  these scenarios read the markup, the style sheet and the script the page is
  served with.

  Background:
    Given the web page is served

  @QR-10
  Scenario: Changes are announced
    Then the banners are announced as alerts
    And the state of the recording is announced politely

  @QR-10
  Scenario: Buttons in the job list say which file they act on
    Then every button in the job list is named after its file

  @QR-10
  Scenario: Every column of the job list has a header that can be read aloud
    Then no column header of the job list is empty

  @QR-10
  Scenario Outline: Text, buttons and speaker names are readable in both themes
    Then the colours of the <theme> theme have a contrast of at least 4.5 where they are used together

    Examples:
      | theme |
      | light |
      | dark  |

  @FR-43
  Scenario: A refresh replaces only the jobs that changed
    Then the job list keeps one row per job and replaces only the rows that changed

  @FR-43
  Scenario: A focused button keeps its focus when its row is replaced
    Then the job list gives focus back to the button that had it

  @FR-43
  Scenario: A hidden page is left alone
    Then the page stops refreshing while it is hidden

  @FR-44
  Scenario: Problems are reported on the page, not in pop-ups
    Then problems are reported in a region that is announced as an alert
    And the page opens no pop-up to report a problem

  @FR-44
  Scenario: A server that cannot be reached is reported as such
    Then the page tells the user when it cannot reach the server

  @FR-60
  Scenario: The recorded inputs have a place on the page
    Then the page has a strip for the recorded inputs and a clock for the recording

  @FR-60
  Scenario: A silent or distorting input is announced politely
    Then the signal of the recorded inputs is announced politely

  @FR-61
  Scenario: The job list has a tab for each period
    Then the job list has tabs for today, yesterday, last week, last month, older and the archive
    And the tabs hold a panel that they label

  @FR-68
  Scenario: The transcript is shown under the tape label of its job
    Then the transcript dialog has a tape label, keys for the formats and a place for the speakers

  @FR-67
  Scenario: The page has an icon for the browser tab
    Then the page names an icon that the server provides

  @FR-66
  Scenario: A job is only deleted for good after a question that can be answered no
    Then the page holds a dialog that asks before a job is deleted for good

  @FR-61
  Scenario: The jobs of a tab can be narrowed by state
    Then the job list has filters for all, active, done and failed jobs

  @FR-61
  Scenario: The totals of the job list are announced politely
    Then the totals of the job list are announced politely

  @FR-63
  Scenario: The job list is still a table with headers that can be read aloud
    Then the job list has the roles of a table, its rows and its cells

  @FR-64
  Scenario: The input can be tested without recording
    Then the page has a key that tests the input and says whether a test is running

  @QR-10
  Scenario: What to record is chosen with a labelled group of keys
    Then the source is chosen with a labelled group of radio buttons

