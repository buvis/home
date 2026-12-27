# hc in the agent sandbox

In the sandbox, `hc` goes through `~/bin/hc-relay` (PRD 00187): you can start helpers, and read, steer and end your own. They run in the sandbox, in a folder that you can write.

Refused: other terminals, `hc exec`, `hc file`, other machines, `--keep`, `env`, and `hc send` to your parent (leave your result on the screen or in a file). `hc ls` and `hc get` show every terminal of this machine. Templates do not work: the name is started as a program.

`herdr-app do|ls|status|shot`, and writing in that folder, works only for a session that starts in `~/.config/herdr-app` itself, not in a folder below it. To open a tab, use `hc run --bg --label herdr.space=<id> --label herdr.tab=<id>`. For a session that works on a step or a PRD of a plan, add `--label buvis.step=step-7` (or the PRD: `00183-review`): Herdr then names the tab `☰ step-7`, and closes it when the work is finished. Never put that label, or ☰, on a session that the user started or asked for outside a plan.

## Start a helper

- Give the program itself: `hc run --bg --name review --cwd <folder> -- claude "<task>"`. The relay puts `~/bin/run-agent` in front of it. Do not start `run-agent` in a script or a line of your own: a second sandbox starts only in the project of the first one, and fails with status 71 in another. In the shell of a helper, `claude` is an alias for `run-agent claude`: use `command claude`.
- A helper ends when your terminal ends, not when you do. End it with `hc kill <name>`. For a session that must go on, add `--outlive-parent`.
- No note about a helper is typed into your terminal. Ask for the result: `hc wait <name>` or `hc wait --children all`, then `hc read <name>`.
- `hc send`, `hc keys` and `hc interrupt` work after the sandbox of the helper has started. When the refusal says "not yet", try again after a second.

## When hc fails

- `forbidden` with `hc-relay:` in the message: the relay refused. Do not look for another way. Do the work without `hc`, or tell the user what you need.
- `unavailable`: herdr-core does not answer. `hc` that waits and then finds no server: the relay is down. launchd starts it again. Its log is `~/.config/herdr-relay/hc-relay.log`.
- "The project is ..., not ..." on the screen of a helper: the folder changed between the check and the start. Start it again with `--cwd <real path>`.
