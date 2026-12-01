import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

const database = join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"),
  "herdr-app", "decisions.sqlite");
const USAGE = `Usage: node decision-inbox.mjs ask <title> <question>
       node decision-inbox.mjs append <request-id> <follow-up>
       node decision-inbox.mjs read <request-id>
       node decision-inbox.mjs wait <request-id> [seconds]`;

function requireText(value, label, limit) {
  const text = value?.trim();
  if (!text || text.length > limit || /[\x00-\x08\x0b-\x1f\x7f]/.test(text)) {
    throw new Error(`${label} must contain 1 to ${limit} characters of plain text.`);
  }
  return text;
}

function openInbox(create, readOnly) {
  if (create) {
    process.umask(0o077);
    mkdirSync(dirname(database), { recursive: true });
  }
  const db = new DatabaseSync(database, { readOnly });
  db.exec("PRAGMA busy_timeout = 5000");
  if (create) db.exec(`CREATE TABLE IF NOT EXISTS requests (
    id TEXT PRIMARY KEY, terminal TEXT, title TEXT NOT NULL, messages TEXT NOT NULL,
    created INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
    state TEXT NOT NULL DEFAULT 'pending', reply TEXT
  )`);
  return db;
}

function parseRequest(row) {
  if (!row) throw new Error("Request not found.");
  return { ...row, messages: JSON.parse(row.messages) };
}

async function run(command, args) {
  const arity = { ask: 2, append: 2, read: 1, pending: 0, reply: 3, dismiss: 2 };
  const valid = command === "wait" ? args.length === 1 || args.length === 2
    : Object.hasOwn(arity, command) && arity[command] === args.length;
  if (!valid) throw new Error(USAGE);
  const [id, value, answer] = args;
  const exists = existsSync(database);
  if (!exists && command === "pending") return [];
  if (!exists && command !== "ask") throw new Error("Request not found.");

  const db = openInbox(command === "ask", ["read", "pending", "wait"].includes(command));
  try {
    const read = (id) => parseRequest(db.prepare("SELECT * FROM requests WHERE id = ?").get(id));
    switch (command) {
      case "ask": {
        const title = requireText(id, "Title", 120);
        if (title.includes("\n")) throw new Error("Title must fit on one line.");
        const requestId = randomUUID();
        const body = requireText(value, "Question", 8000);
        db.prepare("INSERT INTO requests (id, terminal, title, messages, created) VALUES (?, ?, ?, ?, ?)")
          .run(requestId, process.env.HC_TERMINAL_ID || null, title, JSON.stringify([body]), Date.now());
        return { id: requestId, state: "pending" };
      }
      case "pending":
        return db.prepare("SELECT * FROM requests WHERE state = 'pending' ORDER BY created, rowid").all().map(parseRequest);
      case "read":
        return read(id);
      case "wait": {
        const seconds = Number(value ?? 30);
        if (!Number.isInteger(seconds) || seconds < 1 || seconds > 120) throw new Error("Wait must be 1 to 120 seconds.");
        const deadline = Date.now() + seconds * 1000;
        for (;;) {
          const request = read(id);
          if (request.state !== "pending" || Date.now() >= deadline) return request;
          await sleep(500);
        }
      }
      case "append": {
        const body = requireText(value, "Follow-up", 8000);
        const row = db.prepare(`UPDATE requests SET messages = json_insert(messages, '$[#]', ?),
          revision = revision + 1 WHERE id = ? AND state = 'pending' RETURNING *`).get(body, id);
        if (!row) throw new Error("Request is no longer pending.");
        return parseRequest(row);
      }
      case "reply":
      case "dismiss": {
        const revision = Number(value);
        if (!Number.isSafeInteger(revision) || revision < 1) throw new Error("Invalid request revision.");
        const reply = command === "reply" ? requireText(answer, "Reply", 8000) : null;
        const row = db.prepare(`UPDATE requests SET state = ?, reply = ?
          WHERE id = ? AND revision = ? AND state = 'pending' RETURNING *`)
          .get(reply === null ? "dismissed" : "answered", reply, id, revision);
        if (!row) throw new Error("The request changed. Review the latest version before trying again.");
        return parseRequest(row);
      }
    }
  } finally {
    db.close();
  }
}

const [command, ...args] = process.argv.slice(2);
try {
  if (command === "--help") console.log(USAGE);
  else console.log(JSON.stringify(await run(command, args)));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
