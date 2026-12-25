// A stand-in for Herdr's spaces, for the tests of two spaces that show one name
// (sidebar-twins.test.mjs, sidebar-twins-view.test.mjs).

// A stand-in for Herdr's spaces. `terminal.park` takes a terminal's pane away, and an empty
// tab and an empty space close. A label on a terminal without a pane gives it a new pane
// where the label says; a tab or a space that is not there is made, without a name.
// With `lag`, a pane goes and comes that many waits later, as in the app.
export function herdr(spaces, { refuse = () => null, lag = 0 } = {}) {
  const model = structuredClone(spaces), parked = new Set(), ended = new Set(), log = [], due = [];
  const known = model.flatMap((s) => s.tabs.flatMap((t) => t.panes.map((p) => p.terminal))).filter(Boolean);
  // A space without a name is called after its first terminal: made again, it shows that name again.
  const unnamed = new Map(model.filter((s) => !s.named).map((s) => [s.id, s.name]));
  let made = 0;
  const later = (apply) => (lag ? due.push({ left: lag, apply }) : apply());
  const drop = (terminal) => {
    const had = model.some((s) => s.tabs.some((t) => t.panes.some((p) => p.terminal === terminal)));
    for (const s of model) for (const t of s.tabs) t.panes = t.panes.filter((p) => p.terminal !== terminal);
    for (const s of model) s.tabs = s.tabs.filter((t) => t.panes.length);
    model.splice(0, model.length, ...model.filter((s) => s.tabs.length));

    return had;
  };
  const host = {
    spaces: () => model.map((s) => ({ id: s.id, name: s.name, named: Boolean(s.named), machine: s.machine ?? null, folder: "/work", active: Boolean(s.active),
      tabs: s.tabs.map((t, i) => ({ id: t.id, name: t.name ?? String(i + 1), named: Boolean(t.name), active: Boolean(t.active), panes: t.panes.length })) })),
    // Each pane is in the folder of the stand-in's spaces, unless it says another one.
    panes: () => model.flatMap((s) => s.tabs.flatMap((t) => t.panes.map((p) => ({ terminal: null, name: null, cwd: "/work", ...p, tab: t.id })))),
    // A parked terminal stays in the list; one that ended is no longer in it, as in herdr-core.
    terminals: () => known.filter((address) => !ended.has(address)).map((address) => ({ address, state: "live" })),
    run(name, args) {
      log.push([name, args]);

      if (name === "terminal.park") later(() => { if (drop(args.terminal)) parked.add(args.terminal); });

      if (name === "space.rename") model.find((s) => s.id === args.id).name = args.name;

      if (name === "tab.rename") model.flatMap((s) => s.tabs).find((t) => t.id === args.id).name = args.name;

      if (name === "pane.rename") model.flatMap((s) => s.tabs).flatMap((t) => t.panes).find((p) => p.pane === args.pane).name = args.name;

      return null;
    },
    async hc([command, terminal, space, tab]) {
      const to = { space: space.split("=")[1], tab: tab.split("=")[1] };
      log.push([`hc ${command}`, terminal, to.space, to.tab]);
      const error = ended.has(terminal) ? `no terminal ${terminal}` : refuse(terminal, to);

      if (error) return { code: 1, stdout: "", stderr: error };

      later(() => {
        if (!parked.delete(terminal)) return;
        let s = model.find((x) => x.id === to.space);

        if (!s) model.push(s = { id: to.space, name: unnamed.get(to.space) ?? "new", tabs: [] });
        let t = s.tabs.find((x) => x.id === to.tab);

        if (!t) s.tabs.push(t = { id: to.tab, panes: [] });
        t.panes.push({ pane: `made-${++made}`, terminal });
      });

      return { code: 0, stdout: "", stderr: "" };
    },
    sleep: async () => { for (const wait of due.splice(0)) { if (--wait.left) due.push(wait); else wait.apply(); } },
  };
  // The program of a terminal ends: its pane goes with it.
  const exit = (terminal) => { ended.add(terminal); parked.delete(terminal); drop(terminal); };
  // The person goes to a space: it is the one in view.
  const show = (id) => { for (const s of model) s.active = s.id === id; };
  // Somebody opens spaces: they come last.
  const open = (...more) => {
    for (const s of structuredClone(more)) {
      model.push(s);
      known.push(...s.tabs.flatMap((t) => t.panes.map((p) => p.terminal)).filter(Boolean));

      if (!s.named) unnamed.set(s.id, s.name);
    }
  };
  // What a person sees: each space, its tabs by name, and each tab's panes by name or content.
  const look = () => Object.fromEntries(model.map((s) => [s.id, s.tabs.map((t) => [t.name ?? null, t.panes.map((p) => p.name ?? p.terminal ?? p.mod)])]));

  return { host, log, look, exit, show, open, ran: (name) => log.filter(([n]) => n === name).map(([, args]) => args) };
}

export const pair = () => [
  { id: "first", name: "notes", tabs: [{ id: "f1", active: true, panes: [{ pane: "p0", terminal: "t0" }] }] },
  { id: "second", name: "notes", tabs: [
    { id: "s1", name: "review", panes: [{ pane: "p1", terminal: "t1" }, { pane: "p2", terminal: "t2", name: "logs" }] },
    { id: "s2", active: true, panes: [{ pane: "p3", terminal: "t3" }] },
  ] },
];
export const others = () => [{ id: "other", name: "gems", tabs: [{ id: "o1", panes: [{ pane: "p9", terminal: "t9" }] }] }];
// The first space takes nothing, or not the one terminal.
export const full = (only) => (terminal, to) => (to.space === "first" && (!only || terminal === only) ? "no such space" : null);
