# Decisions in Herdr

Open **Decisions** under **Needs you** or from the command palette. Arrows appear when several questions wait. Follow-ups appear on the same page. The dialog closes when no questions remain.

When you open **Needs you**, the arrows also reach live terminal prompts. Type directly in the terminal. It receives Esc too. Click **Close** to leave the session running or **Open session** to go to its tab.

For saved questions, use these buttons:

- **Answer** sends your answer. Click an option, type your own words, or do both. When a plan step asks, the answer goes into the tab of its session.
- **Back to inbox** leaves the question for later. What you chose and typed stays.

The mark and name of the agent that asks stand left of the title. When an answer does not arrive, the dialog says why, and **Answer in its tab** goes to the session. An agent at its own start prompt (Kiro asks to trust a new folder) takes no answer from here.

The line above the title says who asks. Click it to show that session. The copy icon of an option copies its command. The red trash icon deletes a question: the agent sees that you dismissed it.

From an agent session on this machine, run these commands. Keep the ID returned by `ask`.

```sh
inbox="${HERDR_APP_HOME:-$HOME/.config/herdr-app}/bin/decision-inbox.mjs"
request_id=$(node "$inbox" ask "Choose rollout window" "The release can start Tuesday or Thursday. Which day works for you?" | jq -er .id)
node "$inbox" append "$request_id" "Tuesday has the smaller traffic peak."
node "$inbox" read "$request_id"
node "$inbox" wait "$request_id" 30
```

`read` returns immediately. `wait` waits up to the requested number of seconds and returns the last known state. The agent can continue when `state` is `answered` or `dismissed`. If it is `pending`, retain the ID and check again when needed. Use a short title. End the question with the options as one numbered list (`1.`, `2.`), the recommended one first: Herdr draws each as a row to click, and the reply is its number, for example `1` or `1: only on Tuesday`. Put a command in backticks. After the list, write one paragraph or nothing.

Requests and replies survive app and agent restarts. They are stored in `${XDG_STATE_HOME:-$HOME/.local/state}/herdr-app/decisions.sqlite`. Agents retrieve replies with the request ID. Herdr shows pending requests even if the terminal that opened them has closed. This inbox is for decisions about the work. Use each tool's own approval prompt for permissions.
