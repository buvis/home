// The sidebar's constants and helpers: folder files, folder rules, places, the status glyph and tone, dialog controls.

import { div } from "gpui-kit";
import { v_flex, h_flex, Input } from "gpui-base";
import { spaces, run, openOverlay, exec, shared, setShared, layout } from "herdr";
import { STEP, size } from "./look.js";

// A machine's folders live in a file in its home, so every screen showing its
// spaces shows the same folders: { list: [{ id, name, folded, icon }], of: { spaceId:
// folderId }, at }, with space ids as that machine knows them. While this runs,
// shared state holds them per machine ("" is this computer), so the sidebar, a
// folder's menu and its edit dialog see a change at once.
const FILE = "~/.config/herdr-space-folders.json";
export const AUTOMATIONS = { id: "automations", name: "Automations" };
export const key = (machine) => machine ?? "";
export const all = () => shared("space-folders") ?? {};
export function folders(machine) {
  const saved = all()[key(machine)] ?? { list: [], of: {} };
  if (machine || saved.list.some((folder) => folder.id === AUTOMATIONS.id)) return saved;
  // Use the previous fold state until the folder is first saved in the list.
  const automatic = { ...AUTOMATIONS, folded: localStorage.getItem("automations.folded") !== "0" };
  return { ...saved, list: [automatic, ...saved.list] };
}
export const localId = (s) => (s.machine ? s.id.slice(s.machine.length + 1) : s.id);
// Left padding of a row: 8 at the top, a step of 10 under a folder; a machine
// in a folder has its header at 18 and what's under it a step further, at 28.
export const indent = (folder, nested) => 8 + (nested ? 2 * STEP : 0) + (folder ? STEP : 0);

export async function readFolders(machine) {
  const r = await exec("sh", ["-c", `cat ${FILE} 2>/dev/null`], { on: machine });

  try {
    const d = JSON.parse(r.stdout);

    return { list: d.list ?? [], of: d.of ?? {}, repos: d.repos ?? {}, at: d.at ?? 0 };

  } catch { return null; }
}

// A machine's home, asked once, for a start folder written with "~".
const homes = {};
async function expand(machine, path) {


  if (!path?.startsWith("~")) return path;
  homes[key(machine)] ??= (await exec("sh", ["-c", 'printf %s "$HOME"'], { on: machine })).stdout.trim();

  return homes[key(machine)] + path.slice(1);
}

// A new space for a folder, in its start folder; with no folder (id null), one
// in none, whichever space is in front. Herdr names no id back, so the sidebar
// gives the first space that appears (on that machine, for a folder) its place
// (see adopt).
export async function newSpaceIn(machine, id) {
  setShared("space-folders.new", { machine, id, before: spaces().map((s) => s.id), until: Date.now() + 60000 });
  const path = id && folders(machine).list.find((f) => f.id === id)?.path;
  const folder = path ? await expand(machine, path).catch(() => null) : null;
  run("space.new", { ...(machine ? { machine } : {}), ...(folder ? { folder } : {}) });
}

// A rule of "Collect spaces from" takes a folder and everything in it. "~" is
// any home, "*" any one folder name, and a rule starting with neither "/" nor
// "~" is a folder name at any depth ("my-project").
export function rule(pattern) {
  const p = pattern.trim().replace(/\/+$/, "");


  if (!p) return null;
  const body = p.replace(/^~/, "\u0000").split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")
    .replace("\u0000", "(?:/home/[^/]+|/Users/[^/]+|/root)");

  return new RegExp(`${/^[/~]/.test(p) ? "^" : "(?:^|/)"}${body}(?:/|$)`);
}

const collects = (f, path) => Boolean(path) && (f.match ?? "").split(",").some((p) => rule(p)?.test(path));

// How deep into the path a folder's rules reach: 0 when none match. A rule
// that takes ~/code/client wins over one that takes ~/code; a bare "*" reaches
// least (it matches the first slash) but still counts.
const reach = (f, path) => !path ? 0 : Math.max(0, ...(f.match ?? "").split(",").map((p) => {
  const m = rule(p)?.exec(path);

  return m ? 1 + m.index + m[0].replace(/\/$/, "").length : 0;
}));

// The folder whose rules reach deepest; the first one on a tie.
function deepest(list, score) {
  let best = null, most = 0;

  for (const f of list) { const n = score(f); if (n > most) { best = f; most = n; } }

  return best?.id ?? null;
}

// Where a space goes: where it was dragged (or "" for out of every folder), else
// the folder whose rules reach deepest into the folder it works in.
export function folderOf(s, { list, of }, ps) {
  const id = of[localId(s)];


  if (id !== undefined) return list.some((f) => f.id === id) ? id : null;

  return deepest(list, (f) => reach(f, place(s, ps)));
}

// The folder on this computer that takes in another machine: the first whose
// rules match its name ("vm-*") or the folder one of its spaces works in. Not
// the deepest: a machine's name is no path, so its depth says nothing.
export function machineFolder(m, rows, ps) {

  return folders(null).list.find((f) => collects(f, m) || rows.some((r) => collects(f, place(r.w, ps))))?.id ?? null;
}

export function saveFolders(machine, data) {
  const next = { list: data.list, of: data.of, repos: data.repos ?? all()[key(machine)]?.repos ?? {}, at: Date.now() };
  setShared("space-folders", { ...all(), [key(machine)]: next });
  exec("sh", ["-c", `mkdir -p ~/.config && printf '%s\\n' "$1" > ${FILE}.tmp && mv ${FILE}.tmp ${FILE}`, "sh", JSON.stringify(next)], { on: machine })
    .catch(() => null);
}

function find(node, id) {


  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);


    if (found) return found;
  }

  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
export const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));

  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
export const rowHeight = ({ tree }) => (tree ? 28 : 30) + size().row;
export const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
export const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
export const FALLBACK = 60000;

// A space speaks up only when something in it needs you.
export function glyph(status) {

  return status === "blocked" || status === "done" ? "●" : "·";
}

export function tone(t, status) {

  return t[status] ?? t.unknown;
}

export const NEW_FOLDER = "New folder";

// A folder's icon is an emoji, or the path of a picture (png, svg, ico, jpg, gif, webp, bmp).
const PICTURE = /^[~/].*\.(png|svg|ico|jpe?g|gif|webp|bmp)$/i;
export const isPicture = (icon) => typeof icon === "string" && PICTURE.test(icon.trim());

// A path's last folder name: "~/Projects/herdr/" gives "herdr"; "~" or "/" give "".
export const lastPart = (p) => {
  const part = p.trim().replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";

  return part === "~" ? "" : part;
};

// Each agent's own choice to fold its helpers, kept across restarts.
export function helperChoices() {
  try {
    const saved = JSON.parse(localStorage.getItem("helpers.folded") ?? "{}");

    if (saved && typeof saved === "object" && !Array.isArray(saved)) return saved;
  } catch { }

  return {};
}

// The decision inbox's dialog is my-agents'; its poller (the layout's unseen
// "agents" block) keeps the count in shared "decisions.pending".
export const openDecisions = (request, sessions = [], session) => {
  if (session && !shared("decisions.pending") && !shared("decisions.list")?.length) {
    return openOverlay({ mod: "my-agents", kind: "dialog", width: 580, height: 224,
      props: { decisions: true, sessions, session, terminalOnly: true } });
  }
  return openOverlay({ mod: "my-agents", kind: "dialog", width: 920, height: 0.8, props: { decisions: true,
    ...(typeof request === "string" ? { request } : {}), ...(Array.isArray(sessions) && sessions.length ? { sessions } : {}),
    ...(session ? { session } : {}) } });
};

// A dialog's button and its labelled input: the folder's dialog and the wait's.
export const dialogButton = (t, key, label, primary, action) => h_flex().id(key).h(32).px(14).flex_none().items_center().rounded(8).border_1()
  .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
  .text_size(12.5).font_medium().cursor_pointer().hover((s) => s.opacity(0.88)).on_click(action).child(label);
export const dialogField = (t, label, input, hint, extra = null) => v_flex().gap(6)
  .child(div().text_size(12).font_medium().text_color(t.muted).child(label))
  .child(h_flex().gap(8)
    .child(div().flex_1().min_w(0).h(34).px(10).flex().items_center().rounded(8).border_1().border_color(t.input).bg(t.background)
      .child(Input.new(input).w_full().text_size(13).text_color(t.foreground)))
    .when(Boolean(extra), (el) => el.child(extra)))
  .when(Boolean(hint), (el) => el.child(div().text_size(11.5).text_color(t.dim).child(hint)));
