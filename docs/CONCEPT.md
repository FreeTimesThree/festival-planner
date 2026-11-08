# Concepts

## Roles

- Owner - creates the event/conference and can archive and delete it. can also manage the conference
- Manager - can adjust event/conference settings, schedules and stations. can add and remove emails
- Helper - can register hom/herself, can also apply for stations at schedules

## Application

- the owner can self-register (email + passwordless login) and create a conference/event
- the owner can add email addresses of managers that can then login to this event (passwordless)
- an event has a starting datetime and an ending datetime
- an event can also have a preparation phase (before the event) and a dismantling phase (after the event). 
  both periods can also have a start datetime and an ending datetime. the three phases of an event can overlap,
  but preparation can start before or at latest at the time the event starts, the dismantling phase can start 
  during the event but stops earliest at the end of the event possibly later
- the owner is always also a manger
- any manager can add/remove lists of email addresses of helpers, that then can login to this event (passwordless)
- any manager can edit the dates of an event and its phases
- any manager can add/edit/delete schedules and add them to three different phases of an event
- any manager can add/edit/delete stations. a station belongs to one of the three phases
- any manager can add/remove a station to a schedule of the phase it belongs to. a station has a necessary amount 
  of helpers during a certain schedule. the amount of helpers can later be edited by any manager.
- any helper can login with his/her email (passwordless) and can then apply for working at one of the stations
  stations with enough helpers during that phase accept the helper automatically. stations with enough helpers
  can optionally accept fallback helpers if the manager allowed it during setup
- any helper that cannot/does not apply him/herself to a station should be notified he/she is applied a jumper
  status, so he/she can be asked to help out at any station that calls for it. jumpers are applied to a schedule

### Example

- a event called "bikemania fribourg" is created to start at 2024-06-12 9.00am until 2024-06-16 05.00pm
- the owner adds four email addresses of managers, that help him with setting everything up
- the owner adds a preparation phase starting at 2024-06-10 01.00pm until 2024-06-11 05.00pm
- the owner adds a dismantling phase starting at 2024-06-16 03.00pm until 2024-06-17 05.00pm
- the owner adds a schedule to the preparation phase a schedule 
  - "Clearing" 2024-06-10 01.00pm-07.30pm
  - "Setup Stands morning" 2024-06-11 09.00pm-00.00pm
  - "Setup Stands afternoon" 2024-06-11 01.00pm-12.00pm
  - "Event Day1 Morning" 2024-06-12 09.00am-01.00pm
  - "Event Day1 Afternoon" 2024-06-12 01.00pm-05.00pm
  - "Event Day2 Morning" 2024-06-13 09.00am-01.00pm
  - "Event Day2 Afternoon" 2024-06-13 01.00pm-05.00pm
  - "Event Day3 Morning" 2024-06-14 09.00am-01.00pm
  - "Event Day3 Afternoon" 2024-06-14 01.00pm-05.00pm
  - "Event Day4 Morning" 2024-06-15 09.00am-01.00pm
  - "Event Day4 Afternoon" 2024-06-15 01.00pm-05.00pm
  - "Event Day5 Morning" 2024-06-16 09.00am-01.00pm
  - "Event Day5 Afternoon" 2024-06-16 01.00pm-05.00pm
  - "Dismantling a entry + bar" 2024-06-16 03.00pm-08.00pm
  - "Dismantling b bike shed" 2024-06-16 05.00pm-09.00pm
  - "Dismantling stands" 2024-06-17 09.00am-01.00pm 
  - "Dismantling clearing" 2024-06-17 11.00am-05.00pm 
- after that stations can be created and applied to the scedules (a station has a name and an optional geographic place)
  the stations get applied to the scedules, stations for preparation/processing/dismantling can differ, so a station is created 
  in a certain phase and then applied to a schedule, where the amount of helpers is asked (and if there should be surplus helpers)
- after that the event is set into the phase "ready for helpers" where helpers can apply themselves to the open stations
- there is an overview per day for each helper where he/she is needed
- there is a management overview over the schedules and all stations (filtered by day or by schedule or by station or by unfilled 
  helper slots ...)

## messaging

- there should be a messaging system, that informs managers if helpers need soemthing
  - single helper -> managers
  - single helper -> station they ar signed into
- managers can send messages to all persons that are signed into a station, everybody who is signed in for a day or to everyone ...
