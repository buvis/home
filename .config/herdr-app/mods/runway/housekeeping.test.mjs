import assert from "node:assert/strict";
import {test} from "node:test";
import {CLAUDE, LANE, LOCAL, LOOP, NO_CLAUDE, PM, REMOTE, SPECS, WITH_CLAUDE, ZED, ZETA, allRepos, cardOf, choose, clean,
  click, controlsOf, exists, failed, gitCalls, gitWhere, hasSpinner, labelled, mutations, norm, notBubbled, openPanel, popup, rowOf, press, confirmLane,
  reloads, runsOf, settle, started, status, unfoldIdeas, unfoldParked, walk, world} from "./housekeeping-harness.mjs";

// Lane and loop controls; un-park and intake controls are in housekeeping-actions.test.mjs.

test("a card's actions sit last, worktree before the start, each with an icon and a note on what happens", async () => {
  world({...SPECS, agents: WITH_CLAUDE});
  const panel = await openPanel();
  const spec = cardOf(panel.render(), "cross host validation");
  const order = [LANE, "Move to worktree", "Continue"].map((l) => walk(spec).indexOf(labelled(spec, l)));
  assert.ok(order.every((i) => i > 0) && order[0] < order[1] && order[1] < order[2], `all in view, in use order: ${order}`);
  assert.ok(walk(spec).indexOf(labelled(spec, LANE)) > walk(spec).findIndex((n) => norm(n) === "cross host validation"),
    "the actions come after the title");
  const icon = (l) => walk(labelled(spec, l)).find((n) => n.kind === "svg")?.path;
  assert.deepEqual([LANE, "Move to worktree", "Continue"].map(icon),
    ["mods/runway/icons/branch-plus.svg", "mods/runway/icons/move.svg", "mods/runway/icons/play.svg"]);
  const note = (l) => labelled(spec, l).calls.find(([m]) => m === "tooltip")?.[1][0];
  assert.match(note(LANE), /^Create a branch and a worktree/);
  assert.match(note("Move to worktree"), /^Move this item's uncommitted and unpushed work/);
  assert.match(note("Continue"), /^Pick an agent; it starts in a new tab/);
  assert.equal(labelled(spec, "⋯"), undefined, "nothing hides behind ⋯");
  clean();
});

test("every badge says on hover what it is, and progress is a ring of four segments", async () => {
  world({...SPECS, agents: WITH_CLAUDE, branches: ["docs/specflow-00008"]});
  const panel = await openPanel();
  const side = cardOf(panel.render(), "side quest");
  const tip = (n) => n.calls.find(([m]) => m === "tooltip")?.[1][0];
  const branch = labelled(side, "Branch only · docs/specflow-00008");
  assert.ok(branch, "the same card identifies a branch without a checkout");
  assert.equal(walk(branch).find((n) => n.kind === "svg")?.path, "mods/runway/icons/git-branch.svg");
  assert.match(tip(walk(side).find((n) => norm(n).startsWith("Spec") && tip(n))), /^Spec: a specflow item/);
  // The ring: four segments, the reached ones in the stage color, the rest dim.
  const ring = walk(side).find((n) => /^\d of 4 \(requirements, design, tasks, implementation\)$/.test(tip(n) ?? ""));
  const segs = walk(ring).filter((n) => n.kind === "svg");
  assert.deepEqual(segs.map((s) => s.path), [0, 1, 2, 3].map((i) => `mods/runway/icons/ring-${i}.svg`));
  assert.match(tip(ring), /^1 of 4/, "a spec in requirements has reached the first step");
  const colors = segs.map((s) => s.calls.find(([m]) => m === "text_color")[1][0]);
  assert.notEqual(colors[0], colors[1], "the reached segment is lit");
  assert.equal(new Set(colors.slice(1)).size, 1, "the other three are the same dim color");
  assert.equal(walk(side).some((n) => n.calls.some(([m, a]) => m === "id" && String(a[0]).startsWith("bars-"))), false, "no signal bars");
  clean();
});

// The person, 2026-12-28: "worktree chip on Runway card feels redundant" (beside Go to worktree).
test("a card names its own worktree on the button only, and keeps the chip of another worktree", async () => {
  const [main, gamma] = LOCAL.checkouts;
  const checkouts = [main, {...gamma, branch: "feature/00012-gamma", texts: {"00012-gamma.md": "# Gamma work\n\nNeeds feature/dependency first.\n"}},
    {path: "/wt/dep", branch: "feature/dependency"}];
  world({...LOCAL, checkouts});
  const card = cardOf((await openPanel()).render(), "Gamma work");
  const tip = (n) => n.calls.find(([m]) => m === "tooltip")?.[1][0];
  const ways = walk(card).filter((n) => /worktree/i.test(norm(n)) && n.on?.on_click && n !== card).map(norm);
  assert.deepEqual(ways, ["Worktree · feature/dependency", "Go to worktree"]);
  assert.match(tip(labelled(card, "Worktree · feature/dependency")), /^Branch feature\/dependency, checked out in \/wt\/dep\. Click to go to its space$/);
  assert.equal(walk(labelled(card, "Worktree · feature/dependency")).find((n) => n.kind === "svg")?.path, "mods/runway/icons/folder.svg");
  assert.ok(tip(labelled(card, "Go to worktree")).startsWith("Branch feature/00012-gamma. "), "the hover note names the branch");
  world(LOCAL);
  const plain = cardOf((await openPanel()).render(), "Gamma work");
  assert.ok(labelled(plain, "Go to worktree"));
  assert.doesNotMatch(norm(plain), /gamma/, "no gray folder name repeats the button");
  clean();
});

test("long worktree and branch-only names fit the card and stay whole on hover", async () => {
  const suffix = "very-long-branch-name-".repeat(6) + "end";
  const worktree = `feature/00012-${suffix}`;
  const branchOnly = `docs/00012-${suffix}`;
  world({...LOCAL, branches: [branchOnly], checkouts: [LOCAL.checkouts[0], {...LOCAL.checkouts[1], branch: worktree}]});
  const card = cardOf((await openPanel()).render(), "Gamma work");
  const chip = labelled(card, `Branch only · ${branchOnly}`);
  assert.ok(chip, "the chip is rendered");
  assert.ok(chip.calls.some(([method]) => method === "max_w_full"), "the chip is bounded by the card width");
  assert.ok(chip.kids.some((node) => node.calls?.some(([method]) => method === "truncate")), "its text truncates");
  for (const [node, branch] of [[chip, branchOnly], [labelled(card, "Go to worktree"), worktree]]) {
    assert.ok(node.calls.some(([method, [note]]) => method === "tooltip" && note.includes(branch)), "the hover note shows the full name");
  }
  clean();
});

test("? opens a help dialog that explains each badge, chip and button with its own icon", async () => {
  const calls = world({...SPECS, agents: WITH_CLAUDE}).calls;
  const panel = await openPanel();
  await click(walk(panel.render()).find((n) => n.calls.some(([m, a]) => m === "id" && a[0] === "runway-help-button")));
  assert.deepEqual(calls.overlay.at(-1), {mod: "runway", kind: "dialog", width: 900, height: 0.8, props: {help: true}});
  globalThis.__herdr.props = () => ({help: true, overlay: "o1"});
  const closed = [];
  globalThis.__herdr.closeOverlay = (id) => closed.push(id);
  const help = (await openPanel()).render();
  const cross = walk(help).find((n) => n.calls.some(([m, a]) => m === "id" && a[0] === "runway-help-close"));
  assert.equal(walk(cross).find((n) => n.kind === "svg")?.path, "mods/workspace-chrome/x.svg");
  await click(cross);
  assert.deepEqual(closed, ["o1"], "the cross closes this dialog");
  for (const s of ["waits for 00009", "checked at Build", "Branch only · docs/x", "Worktree · feature/x", "Worktree", "Move to worktree", "Un-park", "Build",
    "Implement", "on hold"]) assert.ok(walk(help).some((n) => norm(n) === s), `help shows ${s}`);
  const icons = new Set(walk(help).filter((n) => n.kind === "svg").map((n) => n.path.split("/").pop()));
  for (const f of ["git-branch", "folder", "issue", "pr", "file", "layers", "clock", "branch-plus", "move", "undo", "play", "ring-0"]) {
    assert.ok(icons.has(`${f}.svg`), `help draws ${f}`);
  }
  clean();
});

test("an item that has its own worktree offers Go to worktree in place of making one", async () => {
  const calls = world({...SPECS, agents: WITH_CLAUDE}).calls;
  const panel = await openPanel();
  // side quest's branch feature/specflow-00008 is checked out in /wt/gamma.
  const side = cardOf(panel.render(), "side quest");
  assert.equal(labelled(side, LANE), undefined);
  assert.equal(labelled(side, "Move to worktree"), undefined);
  const go = labelled(side, "Go to worktree");
  assert.equal(walk(go).find((n) => n.kind === "svg")?.path, "mods/runway/icons/go.svg");
  await click(go, side);
  notBubbled(calls);
  // The shared dialog selects the existing space or opens one in this checkout.
  const overlay = calls.overlay.at(-1);
  assert.equal(overlay.mod, "my-worktree");
  assert.equal(overlay.props.target, "/wt/gamma");
  assert.ok(overlay.props.paths.includes("/wt/gamma"));
  // A main-checkout item with no worktree keeps Worktree.
  assert.ok(labelled(cardOf(panel.render(), "cross host validation"), LANE));
  clean();
});

test("Create worktree shows on main-checkout backlog PRDs and main specs only", async () => {
  // 00010-alpha.md carries a heading no fixture table knows, so card titles must come from the PRD's # line.
  const checkouts = [{...SPECS.checkouts[0], texts: {"00010-alpha.md": "# Fresh heading\n\nBody.\n"}},
    SPECS.checkouts[1]];
  world({...SPECS, checkouts, agents: WITH_CLAUDE});
  const panel = await openPanel();
  await unfoldParked(panel);
  await unfoldIdeas(panel);
  const tree = panel.render();
  assert.doesNotMatch(norm(tree), /Queue alpha/, "the PRD's own heading is the title");
  for (const title of ["Fresh heading", "Queue beta", "cross host validation"]) {
    assert.ok(labelled(await controlsOf(panel, title), LANE), `${title} offers ${LANE}`);
  }
  for (const title of ["Gamma work", "side quest", "Paused thing", "Late idea"]) {
    assert.equal(labelled(await controlsOf(panel, title), LANE), undefined, `${title}: no ${LANE}`);
  }
  assert.ok(!norm(tree).includes("Old thing"), "the worktree's wip card already done on main is dropped");
  clean();
});

test("remote cards offer neither Create worktree nor the loop", async () => {
  for (const agents of [WITH_CLAUDE, ...NO_CLAUDE]) {
    const {calls} = world({...REMOTE, agents});
    const panel = await openPanel();
    const tree = panel.render();
    assert.equal(labelled(tree, LOOP), undefined, "no repository loop on a remote machine");
    for (const title of ["Remote thing", "Delta work"]) {
      assert.equal(labelled(cardOf(tree, title), LANE), undefined, `${title}: no ${LANE}`);
      assert.equal(labelled(cardOf(tree, title), LOOP), undefined, `${title}: no loop`);
    }
    await press(panel, "Remote thing", "Build");
    notBubbled(calls);
    if (agents !== WITH_CLAUDE) {
      assert.equal(await choose("Claude"), false, "no Claude row without Claude");
      assert.deepEqual(started(calls), [], "nothing starts without Claude");
      clean();
      continue;
    }
    assert.ok(await choose("Claude"), "the popup offers Claude");
    assert.ok(runsOf(calls, "tab.new").some((a) => JSON.stringify(a.argv) === JSON.stringify(["run-agent", ...CLAUDE.run, "--model", "opus", "--effort", "medium"])),
      `the Claude control starts Claude: ${JSON.stringify(calls.run)}`);
    clean();
  }
});

test("Run loop appears on the repository header and starts autoclaude in the primary checkout", async () => {
  const cases = [
    {fixture: LOCAL, space: "s1", folder: "/work/app", titles: ["Queue alpha", "Queue beta", "Gamma work"]},
    {fixture: ZED, space: "s5", folder: "/work/zed", titles: ["Queue beta"]},
  ];
  for (const c of cases) {
    const {calls} = world({...c.fixture, agents: WITH_CLAUDE});
    const panel = await openPanel();
    const tree = panel.render();
    for (const title of c.titles) assert.equal(labelled(cardOf(tree, title), LOOP), undefined, `${title}: no loop`);
    const header = walk(tree).find((n) => n.calls.some(([method, args]) =>
      method === "id" && args[0].startsWith("repo-")));
    assert.ok(labelled(header, LOOP), "the repository header has the loop");
    await click(labelled(header, LOOP));
    assert.deepEqual(calls.run, [], "Implement first asks which driver drains the queue");
    assert.ok(await choose("Claude"));
    assert.deepEqual(runsOf(calls, "tab.new"),
      [{space: c.space, folder: c.folder, name: "autoclaude", argv: ["autoclaude"]}]);
    assert.ok(calls.run.every(([n]) => n === "space.select" || n === "tab.new"), `only the loop: ${JSON.stringify(calls.run)}`);
    clean();
  }
});

test("Implement offers both queue drivers and warns when the checkout is off the default branch", async () => {
  for (const [branch, warned] of [["master", false], ["feature/side", true]]) {
    const {calls} = world({...LOCAL, checkouts: [{...LOCAL.checkouts[0], branch}, LOCAL.checkouts[1]], agents: WITH_CLAUDE});
    const panel = await openPanel();
    await click(labelled(panel.render(), LOOP));
    const picker = await popup();
    const text = norm(picker);
    assert.match(text, /Claude autoclaude/);
    assert.match(text, /Codex autocodex/);
    assert.equal(text.includes(`builds every backlog PRD on ${branch}, related or not`), warned, `${branch}: ${text}`);
    assert.ok(await click(rowOf(picker, "Codex")));
    assert.deepEqual(runsOf(calls, "tab.new").map((t) => t.argv), [["autocodex"]], "Codex drains the queue with autocodex");
    clean();
  }
});

test("ideas start folded and open from their header", async () => {
  world({...LOCAL, agents: WITH_CLAUDE});
  const panel = await openPanel();
  assert.match(norm(panel.render()), /▸ Ideas \(2\)/);
  assert.doesNotMatch(norm(panel.render()), /Late idea/, "an idea is not work yet: it stays out of view");
  await unfoldIdeas(panel);
  assert.match(norm(panel.render()), /▾ Ideas \(2\).*Late idea/);
  clean();
});

test("Implement is hidden in a checkout without git", async () => {
  // Like ~/.config/herdr-app: git finds no repo, the PM tree is found by walking up from the folder.
  world({...LOCAL, agents: WITH_CLAUDE, intercept: ({command, args}) => {
    if (command === "git" && args.includes("--show-toplevel")) return status(128, "fatal: not a git repository");
    if (command === "sh" && args[1]?.includes("while :")) return {code: 0, stdout: "/work/app", stderr: ""};
    return undefined;
  }});
  const panel = await openPanel();
  const tree = panel.render();
  assert.match(norm(tree), /Queue alpha/, "the backlog still shows");
  assert.equal(labelled(tree, LOOP), undefined);
  clean();
});

test("Run loop is hidden on the pick card of a local lane worktree", async () => {
  const [main, lane] = LOCAL.checkouts;
  world({...LOCAL, checkouts: [main, {...lane, wip: ["00012-gamma.md"]}], agents: WITH_CLAUDE});
  const panel = await openPanel();
  const tree = panel.render();
  assert.ok(labelled(tree, LOOP));
  assert.equal(labelled(cardOf(tree, "Queue alpha"), LOOP), undefined);
  assert.equal(labelled(cardOf(tree, "Gamma work"), LOOP), undefined);
  clean();
});

// /work/app has no space: the focus is in the worktree's space, or (All repos) in a remote space.
const NO_SPACE = [
  {name: "worktree space focused", fixture: {...LOCAL, focusedPane: "p3", spaces: [LOCAL.spaces[0],
    {id: "s3", folder: "/wt/gamma", tabs: [{id: "t3", pane: "p3", cwd: "/wt/gamma"}]}]}},
  {name: "remote space focused", fixture: {...LOCAL, spaces: REMOTE.spaces, focusedPane: REMOTE.focusedPane},
    scope: "/work/app,app\n"},
];

test("Run loop without a space for the checkout opens a new space on this computer running autoclaude", async () => {
  for (const c of NO_SPACE) {
    const {calls} = world({...c.fixture, agents: WITH_CLAUDE});
    const panel = await openPanel();
    if (c.scope) await allRepos(panel, c.scope);
    assert.ok(await click(labelled(panel.render(), LOOP)));
    assert.ok(await choose("Claude"));
    const spaces = runsOf(calls, "space.new");
    assert.equal(spaces.length, 1, `${c.name}: one new space: ${JSON.stringify(calls.run)}`);
    const {folder, machine, argv} = spaces[0];
    assert.deepEqual({folder, machine, argv}, {folder: "/work/app", machine: "", argv: ["autoclaude"]}, c.name);
    assert.ok(!("task" in spaces[0]), `${c.name}: the loop sends no task`);
    assert.ok(spaces[0].tab === undefined || spaces[0].tab === "autoclaude", `${c.name}: tab ${spaces[0].tab}`);
    assert.deepEqual(runsOf(calls, "tab.new"), [], `${c.name}: no tab in another space`);
    assert.deepEqual(runsOf(calls, "space.select"), [], `${c.name}: no other space selected`);
    notBubbled(calls);
    clean();
  }
});

// The one worktree add runs in main and ends with the literal contract tail (global git options may precede it).
function assertWorktreeAdded(calls, {main, branch, path}) {
  const adds = gitCalls(calls, "worktree", "add");
  assert.equal(adds.length, 1, "one worktree added");
  assert.equal(gitWhere(adds[0]), main, "git runs in the main checkout");
  assert.deepEqual(adds[0].args.slice(-6), ["worktree", "add", "-b", branch, path, "HEAD"], `${adds[0].args}`);
}

function assertLaneOpened(calls, {main, file, branch, path}) {
  assertWorktreeAdded(calls, {main, branch, path});
  assert.deepEqual(calls.run, [["space.new", {folder: path, machine: ""}]], "opens a shell and stops the card click");
  const moves = calls.exec.filter((c) => c.command === "mv");
  assert.ok(moves.length, "the PRD is moved with mv");
  for (const c of moves) assert.ok(c.args.includes("-n"), `mv never clobbers: ${c.args}`);
  for (const c of mutations(calls)) assert.ok(c.args.includes("--"), `${c.command} passes paths after --: ${c.args}`);
}

// The PRD's exact text lands in the lane's wip; main's backlog and the lane's stale copy are gone; others stay.
function assertPrdMoved(fs, {main, path, file, other}, text) {
  const prds = `${PM}/prds`;
  assert.equal(fs.get(`${path}/${prds}/wip/${file}`), text.file, "the PRD's text is in the lane's wip");
  assert.ok(!exists(fs, `${main}/${prds}/backlog/${file}`), "main's backlog source is gone");
  assert.ok(!exists(fs, `${path}/${prds}/backlog/${file}`), "the lane has no stale backlog copy");
  assert.equal(fs.get(`${main}/${prds}/backlog/${other}`), text.other, `${other} is unchanged in main`);
}

test("Create worktree on a backlog PRD adds a worktree from main and opens a shell", async () => {
  const cases = [
    {fixture: LOCAL, title: "Queue alpha", main: "/work/app", file: "00010-alpha.md", home: "/home/u",
      other: "00011-beta.md", branch: "feature/00010-alpha", path: "/home/u/git/src/worktrees/app/feature-00010-alpha"},
    {fixture: ZETA, title: "Omega work", main: "/srv/code/zeta", file: "00044-omega.md", home: "/home/zoe",
      other: "00042-zeta.md", branch: "feature/00044-omega",
      path: "/home/zoe/git/src/worktrees/zeta/feature-00044-omega"},
  ];
  for (const c of cases) {
    const {calls, fs} = world({...c.fixture, agents: WITH_CLAUDE});
    const text = {file: fs.get(`${c.main}/${PM}/prds/backlog/${c.file}`),
      other: fs.get(`${c.main}/${PM}/prds/backlog/${c.other}`)};
    assert.ok(text.file && text.other, "both source PRDs are on the fake disk");
    const panel = await openPanel();
    const before = reloads(calls);
    await confirmLane(panel, c.title);
    assertLaneOpened(calls, c);
    assertPrdMoved(fs, c, text);
    const worktreeName = c.path.split("/").pop();
    assert.equal(fs.get(`${c.main}/.git/worktrees/${worktreeName}/autopilot-scope`), `${c.file}\n`);
    const shown = [c.path, c.path.replace(new RegExp(`^${c.home}`), "~")];
    assert.ok(calls.notify.some((n) => String(n.body).includes(c.file) &&
      shown.some((p) => String(n.body).includes(p))), `success names file and path: ${JSON.stringify(calls.notify)}`);
    assert.ok(!calls.notify.some(failed), "no failure toast");
    assert.ok(reloads(calls) > before, "the panel reloads");
    clean();
  }
});

test("Create worktree on a main spec runs git in main and opens a shell", async () => {
  const {calls} = world({...SPECS, agents: WITH_CLAUDE});
  const panel = await openPanel();
  await confirmLane(panel, "cross host validation");
  const path = "/home/u/git/src/worktrees/app/feature-specflow-00009";
  assertWorktreeAdded(calls, {main: "/work/app", branch: "feature/specflow-00009", path});
  assert.deepEqual(calls.run, [["space.new", {folder: path, machine: ""}]]);
  assert.deepEqual(mutations(calls), [], "a spec lane moves, removes and makes nothing");
  clean();
});

// Answers the move's git reads: one unpushed commit and one changed file on master.
const moveGit = ({command, args}) => {
  if (command !== "git") return undefined;
  if (args.includes("symbolic-ref")) return {code: 0, stdout: "master\n", stderr: ""};
  if (args.includes("@{upstream}")) return {code: 0, stdout: "origin/master\n", stderr: ""};
  if (args.includes("log")) return {code: 0, stdout: "abc1234 local only\n", stderr: ""};
  if (args.includes("status")) return {code: 0, stdout: " M src/app.js\n", stderr: ""};
  if (args.includes("stash") || args.includes("reset")) return {code: 0, stdout: "", stderr: ""};
  return undefined;
};

test("Move to worktree shows what moves, and moves it only after Move", async () => {
  const {calls} = world({...SPECS, agents: WITH_CLAUDE, intercept: moveGit});
  const panel = await openPanel();
  const title = "cross host validation";
  await press(panel, title, "Move to worktree");
  const form = norm(cardOf(panel.render(), title));
  assert.match(form, /Moves 1 unpushed commit\(s\) and 1 changed file\(s\) from master/);
  assert.match(form, /commit abc1234 local only/);
  assert.match(form, /M src\/app\.js/);
  assert.deepEqual([...gitCalls(calls, "stash"), ...gitCalls(calls, "reset"), ...gitCalls(calls, "worktree", "add")], [],
    "nothing changes before Move");
  await press(panel, title, "Move");
  const path = "/home/u/git/src/worktrees/app/feature-specflow-00009";
  const steps = calls.exec.filter((c) => c.command === "git" && ["add", "push", "pop", "reset"].some((w) => c.args.includes(w)))
    .map((c) => [gitWhere(c), ...c.args.filter((a) => ["add", "push", "pop", "--keep", "origin/master"].includes(a))]);
  assert.deepEqual(steps, [["/work/app", "add"], ["/work/app", "push"], [path, "pop"], ["/work/app", "--keep", "origin/master"]],
    "worktree from HEAD, changes stashed in main and popped in the worktree, then master back to its upstream");
  assert.deepEqual(calls.run, [["space.new", {folder: path, machine: ""}]]);
  clean();
});

test("the branch form fills only its main action, so Cancel does not look like Create or Move", async () => {
  world({...SPECS, agents: WITH_CLAUDE, intercept: moveGit});
  globalThis.__herdr.theme = () => new Proxy({}, {get: (_t, name) => String(name)});
  const panel = await openPanel();
  const title = "cross host validation";
  for (const [open, main, icon] of [[LANE, "Create", "branch-plus"], ["Move to worktree", "Move", "move"]]) {
    await press(panel, title, open);
    const card = cardOf(panel.render(), title);
    const look = (label, method) => labelled(card, label).calls.filter(([m]) => m === method).at(-1)?.[1][0];
    assert.deepEqual([look(main, "bg"), look(main, "text_color")], ["solid", "solid_foreground"], main);
    assert.notEqual(look("Cancel", "bg"), "solid", `Cancel beside ${main}`);
    assert.ok(walk(card).indexOf(labelled(card, "Cancel")) < walk(card).indexOf(labelled(card, main)), `${main} is last`);
    assert.equal(walk(labelled(card, main)).find((n) => n.kind === "svg")?.path, `mods/runway/icons/${icon}.svg`);
    assert.ok(look(main, "tooltip"), `${main} says what it does`);
    await press(panel, title, "Cancel");
  }
  clean();
});

test("a shell-only lane uses the edited branch and configured directory after confirmation", async () => {
  const {calls} = world({...SPECS, agents: WITH_CLAUDE, worktreeDirectory: "~/checkouts"});
  const panel = await openPanel();
  const title = "cross host validation";
  await press(panel, title, LANE);
  const input = () => walk(cardOf(panel.render(), title))
    .flatMap((node) => node.calls).find(([method]) => method === "input")[1][0];
  assert.equal(input().text, "feature/specflow-00009");
  assert.deepEqual(gitCalls(calls, "worktree", "add"), []);
  await press(panel, title, "Cancel");
  assert.deepEqual(calls.run, []);

  await press(panel, title, LANE);
  input().text = "feature/cross-host";
  await press(panel, title, "Create");
  const path = "/home/u/checkouts/app/feature-cross-host";
  assertWorktreeAdded(calls, {main: "/work/app", branch: "feature/cross-host", path});
  assert.deepEqual(calls.run, [["space.new", {folder: path, machine: ""}]]);
  assert.ok(gitCalls(calls, "config", "branch.feature/cross-host.herdr-spec", "00009-cross-host-validation").length);
  assert.equal(labelled(cardOf(panel.render(), title), LANE), undefined, "the edited lane owns the spec");
  clean();
});

test("without Claude the worktree still opens as a shell space and the toast says so", async () => {
  for (const agents of NO_CLAUDE) {
    const {calls} = world({...LOCAL, agents});
    const panel = await openPanel();
    await confirmLane(panel, "Queue alpha");
    const adds = gitCalls(calls, "worktree", "add");
    assert.equal(adds.length, 1, "the lane still opens");
    const spaces = runsOf(calls, "space.new");
    assert.equal(spaces.length, 1, `one space: ${JSON.stringify(calls.run)}`);
    assert.ok(adds[0].args.includes(spaces[0].folder), "in the added worktree");
    assert.equal(spaces[0].machine, "");
    assert.equal(spaces[0].argv, undefined, "a shell, not an agent");
    assert.equal(spaces[0].task, undefined);
    assert.ok(calls.notify.some((n) => String(n.body).includes("new worktree at")),
      JSON.stringify(calls.notify));
    notBubbled(calls);
    clean();
  }
});

test("a failed mv or rm while opening the lane is a Runway error toast and no space starts", async () => {
  for (const program of ["mv", "rm"]) {
    let hits = 0;
    const {calls} = world({...LOCAL, agents: WITH_CLAUDE, intercept: ({command}) =>
      (command === program && ++hits === 1 ? status(1, `${program}: Permission denied`) : undefined)});
    const panel = await openPanel();
    await confirmLane(panel, "Queue alpha");
    assert.ok(hits >= 1, `${program}: the lane ran ${program}`);
    const errors = calls.notify.filter((n) => n.level === "error");
    assert.ok(errors.length && errors.every((n) => n.title === "Runway"), `${program}: ${JSON.stringify(calls.notify)}`);
    assert.ok(!calls.notify.some((n) => !failed(n) && String(n.body).includes("00010-alpha.md")),
      `${program}: no success toast`);
    assert.deepEqual(runsOf(calls, "space.new"), [], `${program}: no space for a lane whose move failed`);
    assert.ok(!hasSpinner(cardOf(panel.render(), "Queue alpha")), `${program}: busy ring cleared`);
    clean();
  }
});

test("a failed worktree add posts a Runway error toast, clears the ring and frees the next click", async () => {
  let failing = true;
  const isAdd = (command, args) => command === "git" && args.includes("worktree") && args.includes("add");
  const {calls} = world({...LOCAL, agents: WITH_CLAUDE,
    intercept: ({command, args}) => (failing && isAdd(command, args) ? status(128, "fatal: cannot lock ref") : undefined)});
  const panel = await openPanel();
  await confirmLane(panel, "Queue alpha");
  const error = calls.notify.find((n) => n.level === "error");
  assert.ok(error, `error toast: ${JSON.stringify(calls.notify)}`);
  assert.equal(error.title, "Runway");
  assert.ok(String(error.body ?? "").trim(), "the error message is shown");
  assert.deepEqual(runsOf(calls, "space.new"), [], "no space for a failed lane");
  assert.ok(!hasSpinner(cardOf(panel.render(), "Queue alpha")), "busy ring cleared");
  failing = false;
  await confirmLane(panel, "Queue alpha");
  assert.equal(gitCalls(calls, "worktree", "add").length, 2, "the lane flag was released");
  assert.equal(runsOf(calls, "space.new").length, 1, "the retry opens the space");
  clean();
});

// The branch a lane for this card creates, learned from a fake successful open (no real git runs).
async function laneBranch(fixture, title) {
  const {calls} = world({...fixture, agents: WITH_CLAUDE});
  const panel = await openPanel();
  await confirmLane(panel, title);
  const args = gitCalls(calls, "worktree", "add")[0]?.args ?? [];
  const at = args.findIndex((a) => a === "-b" || a === "-B");
  assert.ok(at >= 0 && args[at + 1], `the lane creates a named branch: ${args}`);
  return args[at + 1];
}

test("a planned lane whose branch already exists is an error toast and nothing is added or started", async () => {
  const branch = await laneBranch(LOCAL, "Queue alpha");
  const {calls, fs} = world({...LOCAL, agents: WITH_CLAUDE, branches: [branch]});
  const before = [...fs.keys()];
  const panel = await openPanel();
  await confirmLane(panel, "Queue alpha");
  assert.ok(gitCalls(calls, "for-each-ref").length, "branches were listed");
  const errors = calls.notify.filter((n) => n.level === "error");
  assert.equal(errors.length, 1, `one error toast: ${JSON.stringify(calls.notify)}`);
  assert.ok(String(errors[0].body ?? "").trim(), "the toast says why");
  assert.deepEqual(gitCalls(calls, "worktree", "add"), [], "no worktree added");
  assert.deepEqual(mutations(calls), [], "no file moved, removed or made");
  assert.deepEqual(calls.run, [], "no space, tab or card start");
  assert.deepEqual([...fs.keys()], before, "the disk is untouched");
  assert.ok(!hasSpinner(cardOf(panel.render(), "Queue alpha")), "busy ring cleared");
  clean();
});

test("the clicked card shows the busy ring while its lane opens and another lane click is ignored", async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const {calls} = world({...LOCAL, agents: WITH_CLAUDE, intercept: ({command, args, real}) =>
    (command === "git" && args.includes("worktree") && args.includes("add") ? gate.then(real) : undefined)});
  const panel = await openPanel();
  assert.ok(!hasSpinner(cardOf(panel.render(), "Queue alpha")), "no ring before the click");
  await confirmLane(panel, "Queue alpha");
  const tree = panel.render();
  assert.ok(hasSpinner(cardOf(tree, "Queue alpha")), "ring while the lane opens");
  assert.ok(!hasSpinner(cardOf(tree, "Queue beta")), "busy is per card");
  await press(panel, "Queue beta", LANE);
  assert.equal(gitCalls(calls, "worktree", "add").length, 1, "no second lane while one opens");
  release();
  await settle();
  assert.ok(!hasSpinner(cardOf(panel.render(), "Queue alpha")), "ring gone once settled");
  assert.equal(gitCalls(calls, "worktree", "add").length, 1, "the ignored click was not queued");
  assert.deepEqual(started(calls), [], "no agent starts");
  clean();
});
