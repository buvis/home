#!/usr/bin/env node
// With no role print the complete resolved role table. Shell callers read two validated words.
import { loadModels } from "../lib/load-models.mjs";

try {
  const { roles } = loadModels();
  const [role] = process.argv.slice(2);
  if (!role) console.log(JSON.stringify(roles));
  else if (Object.hasOwn(roles, role)) console.log(roles[role].join(" "));
  else throw Error("Unknown model role: " + role);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
