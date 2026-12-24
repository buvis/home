// Pure rules of the guide (no herdr imports, so node tests can load it).

export const TOPICS = [
  ["Spaces and worktrees", "spaces"],
  ["Agents", "agent-tools"], // never "agents": macOS reads agents.md as AGENTS.md
  ["Tabs and panes", "tabs-panes"],
  ["Ship it: PRs and issues", "ship"],
  ["Runway", "runway"],
  ["Review changes", "review"],
  ["Plans and notes", "plans"],
  ["Projects", "projects"],
  ["Files and Markdown", "files"],
  ["Search, links, launchers", "links"],
  ["Alerts and notifications", "alerts"],
  ["Automations", "automations"],
  ["Extras", "extras"],
  ["Settings and layouts", "settings"],
];

// The Ctrl-Q table is read from the source text of mods/prefix/main.js, because a
// mod cannot import from another mod. tests/guide.test.mjs keeps the two in step.
const GROUP = /^\s*\["([A-Za-z ]+)", \[\s*$/;
const ITEM = /\[\[((?:\s*(?:"[^"]*"|'[^']*')\s*,?)+)\],\s*"([^"]+)"/;
const NAMES = { space: "Space", left: "←", right: "→", tab: "Tab", "shift-tab": "Shift-Tab" };

export function parsePrefix(source) {
  const groups = [];
  let group = null;
  let mods = false;
  for (const line of source.split("\n")) {
    if (line.startsWith("export const MOD_ITEMS")) {
      mods = true;
      groups.push((group = ["Ctrl-Q m: mods", []]));
    }
    if (line.startsWith("const lookup")) break;
    const head = !mods && GROUP.exec(line);
    if (head) {
      groups.push((group = [`Ctrl-Q: ${head[1]}`, []]));
      continue;
    }
    const item = group && ITEM.exec(line);
    if (!item) continue;
    const keys = [...item[1].matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2]);
    const shown = keys.map((k) => NAMES[k] ?? k).join(" or ");
    group[1].push([`Ctrl-Q ${mods ? "m " : ""}${shown}`, item[2]]);
  }
  return groups;
}

const MODIFIERS = { cmd: "⌘", ctrl: "⌃", alt: "⌥", shift: "⇧" };

export function formatKeys(keys) {
  return keys.split(" ").map((stroke) => {
    const parts = stroke.split("-");
    // "cmd--" is Command and the minus key.
    const key = parts.pop() || "-";
    const held = parts.filter(Boolean).map((p) => MODIFIERS[p] ?? p).join("");
    return held + (key.length > 1 ? key[0].toUpperCase() + key.slice(1) : key.toUpperCase());
  }).join(" then ");
}

function describe(action) {
  if (action.startsWith("send:")) return "type " + JSON.stringify(action.slice(5));
  const [name, arg] = action.split(":");
  const words = name.replace(/[._-]/g, " ");
  return arg ? `${words} ${arg}` : words;
}

// keys() of herdr, grouped by where a key works. Other layouts' keys are left out.
export function groupKeys(list, layoutName) {
  const groups = new Map();
  for (const { keys, action, section } of list) {
    if (section.startsWith("layout:") && section !== `layout:${layoutName}`) continue;
    const title = section === "global" || section.startsWith("layout:") ? "Keys: everywhere"
      : section === "terminal" ? "Keys: in a terminal"
      : `Keys: in ${section.slice(4)}`;
    if (!groups.has(title)) groups.set(title, []);
    groups.get(title).push([formatKeys(keys), describe(action)]);
  }
  return [...groups];
}

export function filterGroups(groups, query) {
  const q = query.toLowerCase();
  if (!q) return groups;
  return groups
    .map(([title, rows]) => [title, rows.filter((r) => `${title} ${r[0]} ${r[1]}`.toLowerCase().includes(q))])
    .filter(([, rows]) => rows.length);
}

export const stripComments = (text) => text.replace(/<!--[\s\S]*?-->\n?/g, "");

// A guide cut at its "## " headings, so that each part can get its own color.
export function splitDoc(text) {
  const [head, ...parts] = text.split(/^## /m);
  const title = /^# (.*)$/m.exec(head)?.[1] ?? "";
  const sections = parts.map((part) => {
    const [heading, ...body] = part.split("\n");
    return { heading, body: body.join("\n").trim() };
  });
  return { title, intro: head.replace(/^# .*$/m, "").trim(), sections };
}

// [start, end] of the text inside `code`, for tinting.
export const codeSpans = (text) => [...text.matchAll(/`([^`\n]+)`/g)].map((m) => [m.index + 1, m.index + 1 + m[1].length]);

// A theme color made see-through. Colors that already carry alpha stay as they are.
export const tint = (color, alpha) => (/^#[0-9a-f]{6}$/i.test(color) ? color + alpha : color);
