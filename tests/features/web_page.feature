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
