# Show Jira workstream queues in Herdr

Status: processed, specced as PRD 00008. Recorded 2026-11-24.

The employer's Jira project key spans multiple workstreams. A Jira project key alone cannot decide which Herdr space should show a ticket or which repository should receive it.

On revisit, identify a reliable workstream filter, such as a saved JQL query backed by a component or custom field. Map each queue to the Herdr spaces where it applies. Decide checkout routing separately, since a queue can span repositories and some tickets may have no local checkout. Check the existing BIM Jira adapter and confirm the tenant and approved access method before choosing an integration. Pilot browsing and opening tickets before adding agent launch.

[Mission Control Jira recipe](https://github.com/CiprianSpiridon/herdr-mission-control/blob/main/mission-control-jira/RECIPE.md)
