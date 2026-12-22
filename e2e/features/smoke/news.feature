@smoke @readonly @mobile
Feature: V2 News surface
  News must render on mobile; all category chips must be visible at 390×844.

  Scenario: News headlines or empty and all category chips visible at 390
    Given NEWS RSS mirrors are stubbed
    And I open the V2 app at viewport 390×844
    When the shell finishes initializing
    And the user opens the News surface
    Then the News surface renders without crash
    And NEWS category chips are all visible at 390 without sideways scroll
    And primary nav chips scroll horizontally so News and Reports are reachable

  Scenario: News editorial reader in Finance chrome
    Given NEWS RSS mirrors are stubbed
    And I open the V2 app at viewport 390×844
    When the shell finishes initializing
    And the user opens the News surface
    Then the News surface renders without crash
    And the News masthead is 0xTERM research not Bloomberg uppercase
    And the News editorial lead supporting and MORE layout is visible
    And News cards open the source in one click without a detail stub
    And the News search field is capped at 320px with an 11px label
