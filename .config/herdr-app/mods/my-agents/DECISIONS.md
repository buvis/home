# Decisions in Herdr

Ask your agent to use the Herdr decision inbox when a question needs your judgment. Open **Decisions** in the Agents sidebar or command palette. Choose the request and write a reply. Follow-ups appear in the same thread. **Dismiss** closes a request and records that choice for the agent.

From an agent session on this machine, run these commands. Keep the ID returned by `ask`.

```sh
inbox="${HERDR_APP_HOME:-$HOME/.config/herdr-app}/bin/decision-inbox.mjs"
request_id=$(node "$inbox" ask "Choose rollout window" "The release can start Tuesday or Thursday. Which day works for you?" | jq -er .id)
node "$inbox" append "$request_id" "Tuesday has the smaller traffic peak."
node "$inbox" read "$request_id"
node "$inbox" wait "$request_id" 30
```

`read` returns immediately. `wait` waits up to the requested number of seconds and returns the last known state. The agent can continue when `state` is `answered` or `dismissed`. If it is `pending`, retain the ID and check again when needed. Use a short title and put the options, recommendation, and tradeoffs in the question.

Requests and replies survive app and agent restarts. They are stored in `${XDG_STATE_HOME:-$HOME/.local/state}/herdr-app/decisions.sqlite`. Agents retrieve replies with the request ID. Herdr shows pending requests even if the terminal that opened them has closed. This inbox is for decisions about the work. Use each tool's own approval prompt for permissions.
