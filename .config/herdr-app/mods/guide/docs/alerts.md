<!-- covers: my-status, my-toast, pager, jig-keep-awake -->
# Alerts and status

These features tell you when something needs you, and keep the computer awake while work runs. `Ctrl-Q` means: press `Ctrl-Q`, release it, then press the next key.

## Status row

The row at the bottom shows:

- The machine of the current space.
- The git branch.
- The number of agents, and how many need you.
- The number of errors, warnings, successes and info messages.

Click a count to open the notification history. Click the "commands" hint on the right to open the command palette.

## Notifications

All notifications go into the history.

- Errors and warnings do not pop up. An agent that needs you does pop up.
- Click a popup to run its action or to go to the pane that sent it.
- A login popup has a Copy button.
- The history keeps the newest 50 info and success messages. It keeps errors and warnings until you remove them.
- Old "needs you" errors are removed when the agent is no longer blocked.

## Notification history

Open it from a status row count, or run "Notification log" in the command palette.

- Newer and Older change the page. There are 10 entries on each page. Scrolling past an edge also changes the page.
- Copy all copies the entries.
- The list-check icon removes all info and success entries.
- The trash icon clears all entries.
- `X` closes.

On each entry:

- The link icon runs the action of the notification.
- The terminal icon goes to the source pane. It is off if the pane is gone.
- The copy icon copies the text. You can also select the text.
- `x` removes the entry.

## Sounds

Herdr plays a sound when an agent needs you or finishes. Change this in Settings, section Alerts.

## Desktop and phone alerts

Alerts work while this layout is open.

- An agent that is blocked or has an error sends "Herdr: agent needs you".
- A finished top-level agent sends "Herdr: agent finished". Helper agents do not send it.
- If you are at the computer, you get a desktop notification.
- You get a phone push instead if you are away: more than 5 minutes idle, screensaver on, or the lid almost closed.
- A finished alert includes the current step of the worktree plan.
- With "Plan reminders" on in Settings, it also reports an out-of-date or broken plan.
- A failed send is tried again after 30 seconds, up to 3 times.

The status row normally shows nothing for alerts. It shows "Alerts · sending…" or "Alerts · delivery failed · click to retry". Click the second message to try again.

Phone pushes need a credentials file on this computer. Ask an agent to help you set it up. To test the presence check without sending an alert, run `python3 -B mods/pager/sender.py --presence` in the Herdr config folder.

## Keep awake

Press `Ctrl-Q K`. A popup shows the state: "holding off sleep" or "not holding".

- Off: nothing is held.
- On: the computer stays awake until you turn it off or close Herdr.
- While agents work: awake while an agent is working or blocked, and 5 minutes after.
- "Keep screen on" also keeps the display on. It is off here. Leave it off if the screen must sleep.
- A closed lid or the power button still sleeps the computer.

## Quick reference

- Status row counts: notification history
- `Ctrl-Q a`: attention
- `Ctrl-Q A`: agent summary
- `Ctrl-Q K`: keep awake
