<!-- covers: tab-notes -->
# Plans and notes

The Notes panel shows the plan of the current branch as a checklist. Outside a project, it holds a note for the tab. Agents and you edit the same file.

## Open and close

- Click the **Notes** icon at the left of the ship-it strip.

The header says "Plan" in a project, else "Notes".

## Where the plan is

- File: `docs/dev/project-management/plans/next-<branch>.md`. A `/` in the branch name becomes `-`.
- With no branch, the file is `next.md`.
- Outside a project, the note belongs to the tab. It is deleted when the tab is gone.
- Each change in the panel commits the plan file alone.
- For the full format, see `docs/worktree-plan.md`.

## Steps

- Click the **box** to mark a step done or open. The current mark moves to the next step.
- Click the **number** of an open step to make it the current step.
- An arrow and the accent color show the current step.
- The **page icon** shows or hides the details.
- The **copy icon** copies the step with its details.
- The color of an icon says what a click does: green starts work, yellow changes the plan, blue shows, copies or saves, and red deletes.
- The **pencil** opens the editor.

## Run a step

- Click the **green play icon** at the end of an open step. The agent picker opens, the same one as in Runway, Issues and Pull requests.
- Each row shows the model and effort. Click either value to cycle it for this launch. Or highlight a row with the arrow keys, press `m` for model or `e` for effort, then press Enter.
- The picker reads `profile:` or highlights the exact `agent:` choice in the step. Without either line it uses **standard**. A local step highlights Pi and shows light settings for hosted agents. Changing a value leaves the plan and future sessions alone.
- Choose an agent: click it or press its digit. It starts in a new tab named `☰ step-N`, in the space of the checkout. Wicket uses the same name when you run a step from your phone. Herdr closes a tab with ☰ by itself when its work is finished (see Finished sessions). With no space there, a new space opens.
- The agent gets the step and its details as its task. The first line names the plan file and the step.
- Autopilot handoff tabs show the step and phase, such as `☰ step-11 · review 4`. Both build and review tabs can belong to the same plan step.
- **No sandbox** is a switch in the picker (`s`). It is off each time you open it.
- A finished step has no play icon. A tab note has none.

## Run the whole plan

The plan runner works through the open steps in order. You can group independent sessions. It checks the results, ticks the steps and goes on even when you close the window.

The icons in the header steer it. Hover over an icon to read what it does.

- The **play icon** in the header starts the runner in the space that is shown. The start accepts the plan as it is now. Each session gets a tab `☰ step-N`. The runner adds the Autopilot phase and numbers repeats within each step, for example `☰ step-5 · build`, `☰ step-5 · build 2`, then `☰ step-5 · review`.
- While it runs, a bar below the header shows what the runner does. Click the blue **Step** button to go to its session. When the bar says **Its session waits for you**, the button says **Answer in its tab**. The run itself needs nothing then.
- The **pause icon** starts no new session. The **play icon** then goes on, with new limits. The **square** ends the runner and closes its tab. When that is the last tab of the space, a shell takes its place, so the space stays open. In all three cases the session that runs now works on.
- The runner asks for `/close` before the final report. It leaves the tab open even after a tick, retry, usage limit or hand-off. Herdr checks finished sessions separately. See **Agent tools**, **Finished sessions**.
- The **clock with an arrow** shows what the runner decided, with the reason.
- The tab `plan-runner` shows the same decisions in blocks, one for each step, each with its time. The lines at the bottom say what happens now.
- You do not have to check a step that waits: the runner runs its check every 5 minutes, except while a session works. When the check passes, the wait ends, and a question about it closes by itself.
- When only you can make a check, the runner says **Needs you**. Click **Answer**, follow the instructions, and reply `Succeeded` or `Not yet`. You can also click the **refresh icon** of the step and give the answer there. After `Not yet` the runner asks again in an hour.
- **Needs you** means one of these: a question, a check that only you can make, or a step to accept. **Its session waits for you** means a permission prompt or a question in the tab of the session. The text below names the button or the tab, and the last lines of the tab `plan-runner` say the same. Red text means that something is broken, for example a plan file that is gone. When the session waits, click its row in **Needs you**, then **Open session**.
- **Answer** opens the question of the runner. Click an option or type your answer, then click **Answer**. The runner goes on by itself. The same question is in **Decisions** in the sidebar. Do not type in the tab `plan-runner`: it reads no text.
- When Autopilot resumes a paused review, the runner starts a fresh session. This handoff costs no retry.
- For a session step that names `drive-autopilot resume`, the runner checks the saved PRD progress. A handoff to a new phase or review cycle costs no retry.
- At the retry limit, **Decisions** shows a short reason. The next session gets the full repair instructions. A new wait in the plan clears an old retry prompt, even if you dismissed it. Other decisions stay open.
- The runner can update a tracked plan inside an ignored folder. It respects Git exclusions for new files.
- Outside a parallel group, the runner still checks a closed session's work after you dismiss its question. Click **Resume** to continue the plan.
- Sometimes the runner has words for an open session, and it cannot type them there. Then it asks you in **Decisions**: choose **Yes**, and Herdr sends your answer to the session. You copy nothing.
- **Accept N new steps** lets the runner start steps that an agent added or changed. Read them, then click once. The button stays hidden while the runner processes your click.
- The runner asks you before anything that cannot be undone, and before a change of direction. It never answers a permission prompt.
- A usage limit applies across plans, scheduled jobs and restarts. Play keeps the limit until reset. The runner tries another agent at the same level. This costs no try and keeps the work. If no agent is available, the bar shows the first reset.
- For one named PRD, Codex can take over when drive-autopilot confirms the same PRD and phase. Other Claude slash commands wait for Claude.
- Use `bin/agent-off.mjs list` to see limits and manual marks. When you clear a mark, the runner checks waiting steps again on its next turn. Provider limits still apply.
- Pi works with your OpenRouter account: log in once with `pi auth login openrouter --api-key`. Until then the runner leaves Pi out.
- Click the Copilot model for Gemini or Kimi. Click the Kiro model for Grok. Check the effort after changing models. Dredd can prefer Gemini for visual work or Grok for a second opinion on Standard and Deep steps. Required review families stay fixed.
- For ordinary steps, Claude and Codex take turns. When Claude is unavailable, Kiro or Copilot can take its turn with an Anthropic model at the same level. Steps that require native Claude tools wait for Claude.
- A small step (a change in one file) goes to a model of this computer first, in Pi: that costs nothing. Its server must run: type `start_qwen` in a terminal. Without the server the step runs on a hosted model, and the list of decisions says so. Pi with OpenRouter costs money, so it is always the last agent that the runner tries.
- Add `profile: light` for mechanical work, `profile: standard` for normal work, or `profile: deep` for difficult work. Click the model to change it for one launch, for example from Luna to Terra for visual work. Use `profile: local` for a simple edit. Dredd picks a profile for sessions without a plan choice.
- To choose the agent of a step yourself instead, add a line `agent: claude opus high` to its details. The agent is `claude`, `codex`, `copilot`, `kiro` or `pi`. A line `check: <command>` says how to see that the step is finished.
- In `plan-runner.json`, edit a model ID once under `models`. Use `profiles` for interactive effort and `roles` for helpers, loops and reports. The next picker and the next plan run read the change. Local Pi uses the target computer's model. See `docs/plan-runner.md` for all rules.

## Work in other worktrees

Before it starts a step, the runner checks the other Git worktrees of this repository. It looks at their branch plans, sessions, PRDs and changed files. For a folder outside Git, link the child plan under the worktree folder on a separate `Plan:` line.

If another branch owns the same work, the runner names the branch and waits. It can start independent work in the meantime. A merge wait with a child plan checks delivery on the target. Closing a tab or ticking the child plan does not end that wait.

## Run independent steps together

Use the pencil on two adjacent steps in a local Git plan. In the first step's details, put each of these on a separate line.

```text
run: session
parallel: panels tests/list.test.mjs
check: node --test tests/list.test.mjs
```

In the second step, keep `panels` and replace both file names with `tests/tree.test.mjs`. Give each step all its write paths, separated by spaces. Keep shared files, shared services, PRDs and waits outside the group. Commit the plan and start with a clean branch.

The group and step title name each branch. For example, **Test list** in `panels` gets `feature/panels-test-list`. For long titles, the runner uses a code span, link label or file name. It adds a number only when a name is taken. Resume keeps existing names.

The cyan **Parallel** label shows the group. Use **Play** in the header. Each worker gets its own worktree and space. Two can run at once by default. Click a step button in the bar to visit its tab. Hover for the branch and folder. **Checked** means the worker passed its check. The runner tests the combined work before it updates your branch and ticks all steps. It closes clean worktrees and leaves the result local.

Stop leaves workers running. Play takes them over. If the run pauses, read the reason and the history. The runner keeps the worktrees. See `docs/plan-runner.md` for recovery and `limits.parallel` in `plan-runner.json` for the cap.

## Steps that wait

A step can wait for a person, another session, a job or a date. The plan file holds two parts: `(waiting for <who or what>)` at the end of the step line, and a line `Wait check: <command>` in the details.

- A waiting step shows a **clock line**: who or what it waits for, and the command below it. It is yellow on a tinted ground, so that it stands out. It takes the color of a finished agent when the wait is over. A result in red means that the check could not run.
- Click the **refresh icon** to run the command. If the wait is over, it ends: the step loses both parts and stays open. Else the line shows "Still waiting", the reason and the time.
- The command runs only on your click, or while the plan runner works. It runs in the agent sandbox, not with your own rights, and no login token is in its environment. An agent wrote the command: read it before you click.
- A command gets no **refresh icon** if it is longer than 300 characters, or if it holds a character that is not printable ASCII (a tab, a hidden character, a letter with an accent). The line says why, and shows such a character as its code, for example `<U+200B>`. Such a command never runs.
- Herdr does not run a check in a process that has a controlling terminal. If the result is "not run: this command has a terminal", Herdr itself was started in a terminal: start Herdr from the Dock.
- Some checks only you can make. The clock line then shows instructions in place of a command. The file has `Wait check: ask: <instructions>`.
- Click the same **refresh icon**, follow the instructions, then click **Succeeded** or **Not yet**. **Succeeded** ends the wait. **Not yet** shows "Still waiting" and the time, and you can check again.
- "No instructions in the plan" means that the agent wrote none (`Wait check: false`, the older form). The icon and the answers work in the same way.
- **End wait** shows only where the plan has no check, or a command that never runs. Click it when the wait is over.
- **N steps wait** in the header counts them. Hover to read the list. It also counts a sub-step that waits: its wait is in the details of its step.
- A waiting step without a `Wait check:` line is a format problem. **Ask agent** asks the agent to add it.
- To make a step wait yourself, open the pencil. Add `(waiting for ...)` at the end of the title and `Wait check: <command>` or `Wait check: ask: <instructions>` in the details.
- A plan on another machine shows the wait. It has no **refresh icon** and no **End wait**.
- On the phone, **Check the wait** of a manual check opens a screen with the instructions and the same two answers.

## Edit a step

- Change the title and the details.
- **Check** saves. `Enter` in the title or `Cmd-Enter` in the details also saves.
- **x** or `Esc` cancels. After changes, the first `Esc` warns and the second one drops them.
- Arrows move the step up or down.
- The trash icon deletes the step and its details.

## Add and edit all

- Type in **Add a step** at the bottom and press `Enter`.
- The **pencil** in the header (local repositories) edits the whole file. Save with the check icon.

## Warnings in the panel

- **N commits since the plan changed**: the plan may be old.
- **N format problems**: hover to read them. **Fix** repairs them.
- **Ask agent** appears when an idle agent works in this checkout. For an old plan, the prompt asks the agent to check each step against its source and each Runway card against the open steps. The agent adds missing steps within scope and reports how many cards it covered and why it left any out.
- **not committed**: click **Commit**.
- **This tab has an old note**: click **Move into plan**.

## Command line

Agents and you can use `node ~/.config/herdr-app/bin/plan.mjs`:

- `show`: print the plan.
- `done [N]`: mark a step done.
- `point N`: set the current step.
- `add "text" [--before N]`: add a step.
- `wait N "who or what" --check "command"`: make a step wait. `wait N --end` ends the wait.
- `wait N "who or what" --ask "instructions"`: the same, for a check that only you can make.
- `waits`: run the check of each waiting step and print the results. In your own shell it sends each check through `~/bin/run-agent`, so the check runs in the agent sandbox there too.
- `check` and `fix`: test and repair the format.

It does not create a plan.

## Notifications

A completion notification includes the current step. Settings, Look, Plan reminders adds warnings about an old, uncommitted or badly formatted plan.

## Quick reference

- Notes icon: open the plan.
- Box: done. Number: current. Pencil: edit.
- Play icon: run the step in a new agent session. The play icon in the header: run all open steps, one after the other.
- Clock line: the step waits. The refresh icon starts its check, a command or instructions for you, and the wait ends if it is over.
- Add a step: type, then `Enter`.
- One step per line, at most 100 characters.
