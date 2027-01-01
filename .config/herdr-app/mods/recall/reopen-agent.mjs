import { command, readRecord } from "../revive/lib/core.js";

const labels = JSON.parse(process.argv[2]);
if (labels["revive.agent"] === "kiro") {
  const session = labels["revive.session"];
  const valid = /^sess_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(session ?? "");
  process.stdout.write(JSON.stringify(valid ? ["kiro-cli", "chat", "--resume-id", session] : null));
  process.exit(0);
}
const record = readRecord(labels);
const argv = record && !record.needs.length ? command(record, "resume", { unattended: true }) : null;
process.stdout.write(JSON.stringify(argv));
