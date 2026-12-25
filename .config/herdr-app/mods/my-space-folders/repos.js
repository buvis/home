// Git state, watching and icons of the spaces. Methods of the sidebar (main.js).

import { spaces, machines, panes, exec, hc, watchFolder, window, home, appHome } from "herdr";
import { folders, where, base, FALLBACK, isPicture } from "./model.js";

export const repoState = {
  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    const ps = panes();

    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    this.closed(sp);
    this.join(sp, now, this.adopt(sp, now));
    this.mergeSettled(cx, now);
    // A folder's own icon, independent of git: probe every local folder a space's
    // panes sit in (plus its home fallback), and its git working-tree root.
    for (const s of sp) {

      if ((s.machine ?? null) !== null) continue;
      for (const dir of this.spaceFolders(s, ps)) this.findFolderIcon(dir, cx);
      for (const top of this.spaceTops(s, ps)) this.findFolderIcon(top, cx);
    }
    for (const f of folders(null).list) if (isPicture(f.icon)) this.loadPic(f.icon.trim(), cx);
    const due = this.due(now, sp, ps);

    if (due.size) this.refreshGit(due, cx);

    if (sp.some((s) => !this.shown.has(s.id))) cx.notify();
  },

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    const due = new Set([...keys].filter((k) => !(k in this.git)));

    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {

      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);

      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";

      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }

    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);

        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }

    return due;
  },

  // `key` and the other places in its repo.
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;

    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  },

  refreshMachines(cx) {
    cx.spawn(async cx => {

      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch { }
      cx.notify();
    });
  },

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);

    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {

      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        for (const key of keys) await this.check(key, cx);
      }
      const used = new Set(Object.values(this.git).filter(Boolean).map((g) => JSON.parse(g.repo)).filter(([on]) => !on).map(([, repo]) => repo));

      for (const repo of this.watching) if (!used.has(repo)) this.watching.delete(repo);
      this.refreshing = false;
      cx.notify();
    });
  },

  // One place's git: its branch and repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);

    try {
      // No optional locks: a status that touched the index would wake the watch again.
      // Writes nothing under .git (index lock, fsmonitor cookie): watch() would wake on it.
      const r = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch", "--no-ahead-behind"], { cwd, on });

      if (r.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.

        if (!/not a git repository/i.test(r.stderr)) this.unsure.add(key);
        this.git[key] = null;

        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
      const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on });
      const repo = common.stdout.trim();
      const name = repo.endsWith("/.git") ? base(repo.slice(0, -5)) : base(repo).replace(/\.git$/, "");
      const info = { name, branch: null, repo: JSON.stringify([on, repo]), top: on ? null : top.stdout.trim(), linked: repo !== `${top.stdout.trim()}/.git` };
      for (const line of r.stdout.split("\n")) {
        if (line.startsWith("# branch.head ")) info.branch = line.slice(14);
      }
      this.git[key] = info;

      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  },

  watch(repo, cx) {

    if (this.watching.has(repo)) return;
    this.watching.add(repo);
    cx.spawn(async (cx) => {

      try {

        while (this.watching.has(repo)) {
          await watchFolder(repo);
          const mine = JSON.stringify([null, repo]);

          if (this.watching.has(repo)) this.refreshGit(Object.keys(this.git).filter((k) => this.git[k]?.repo === mine), cx);
        }
      } catch { this.watching.delete(repo); }
    });
  },

  // The distinct local folders a space touches: each pane's live cwd, then its
  // recorded folder as a fallback. Order preserved (panes first) so a terminal's
  // own folder wins over the space's home fallback.
  spaceFolders(s, ps) {
    const tabs = new Set((s.tabs ?? []).map((c) => c.id));
    const dirs = [];

    for (const p of ps) if (tabs.has(p.tab) && p.cwd && !dirs.includes(p.cwd)) dirs.push(p.cwd);

    if (s.folder && !dirs.includes(s.folder)) dirs.push(s.folder);

    return dirs;
  },

  // The git working-tree roots a space is in: for each of its folders, the toplevel
  // git resolved there (see check()). This finds the repo root even when a pane's
  // reported cwd is a parent of it. Keyed through the same where()/git cache.
  spaceTops(s, ps) {
    const tops = [];
    for (const dir of this.spaceFolders(s, ps)) {
      const top = this.git[JSON.stringify([s.machine ?? null, dir])]?.top;

      if (top && !tops.includes(top)) tops.push(top);
    }

    return tops;
  },

  // A space's folder icon: the first of its folders (or its git root) that has one.
  spaceIcon(s, ps) {

    if ((s.machine ?? null) !== null) return null;
    for (const dir of this.spaceFolders(s, ps)) {
      const found = this.folderIcon[dir];

      if (found) return found;
    }
    for (const top of this.spaceTops(s, ps)) {
      const found = this.folderIcon[top];

      if (found) return found;
    }

    return null;
  },

  // or `.herdr/icon.png` (full color), whether or not it is a git repo. svg()/image()
  // only resolve paths under the app's own folder, so a found file is copied there once
  // and rendered from the copy. The copy goes OUTSIDE mods/ (into .icon-cache/): writing
  // under the mod's own folder would trip the mod hot-reload on every copy and flicker.
  // Local folders only; the mtime is part of the copy name, so an edit lands as a new asset.
  // A folder icon given as a picture file: copied (ico and bmp turned into png with sips)
  // into .icon-cache/, because image() only reads under the app's own folder. The mtime is
  // part of the copy's name, so an edited picture shows as a new asset.
  loadPic(src, cx) {
    if (this.picsBusy.has(src)) return;
    const at = (this.picsAt ??= {});
    if (src in this.pics && Date.now() - (at[src] ?? 0) < 10000) return;
    at[src] = Date.now();
    this.picsBusy.add(src);
    cx.spawn(async (cx) => {
      let found = null;

      try {
        const abs = src.startsWith("~") ? home() + src.slice(1) : src;
        let stat = await exec("stat", ["-f", "%m", abs]);

        // GNU stat (coreutils first on PATH) reads -f as filesystem info.
        if (stat.code !== 0 || !/^\d+$/.test(stat.stdout.trim())) stat = await exec("stat", ["-c", "%Y", abs]);

        if (stat.code === 0 && /^\d+$/.test(stat.stdout.trim())) {
          const ext = abs.split(".").pop().toLowerCase();
          const convert = ext === "ico" || ext === "bmp";
          const out = convert ? "png" : ext === "jpeg" ? "jpg" : ext;
          const safe = `${abs}@${stat.stdout.trim()}`.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
          const rel = `.icon-cache/pic-${safe}.${out}`;
          await exec("mkdir", ["-p", `${appHome()}/.icon-cache`]);
          const done = convert
            ? await exec("sips", ["-s", "format", "png", abs, "--out", `${appHome()}/${rel}`])
            : await exec("cp", [abs, `${appHome()}/${rel}`]);

          if (done.code === 0) found = rel;
        }
      } catch { found = null; }
      const changed = this.pics[src] !== found;
      this.pics[src] = found;
      this.picsBusy.delete(src);

      if (changed) cx.notify();
    });
  },

  findFolderIcon(dir, cx) {

    if (!dir) return;

    if (this.folderIconBusy.has(dir)) return;
    // A found icon stays cached (its mtime versions the copy, so an edit is a new file
    // name the copy below would miss anyway — a mod reload re-reads it). A *miss* is
    // re-probed after a cooldown, so dropping a .herdr/icon.svg into a folder the list
    // already showed makes the icon appear without restarting the app.
    const prev = this.folderIcon[dir];

    if (prev) return;
    const RETRY = 10000;

    if (dir in this.folderIcon && Date.now() - (this.folderIconAt?.[dir] ?? 0) < RETRY) return;
    (this.folderIconAt ??= {})[dir] = Date.now();
    this.folderIconBusy.add(dir);
    cx.spawn(async (cx) => {
      let found = null;

      try {
        for (const ext of ["svg", "png"]) {
          const src = `${dir}/.herdr/icon.${ext}`;
          // One stat: mtime proves it exists and versions the copy for live edits.
          // BSD stat uses -f %m; GNU/coreutils stat uses -c %Y. Try both.
          let stat = await exec("stat", ["-f", "%m", src]);

          if (stat.code !== 0 || !/^\d+$/.test(stat.stdout.trim())) stat = await exec("stat", ["-c", "%Y", src]);

          if (stat.code !== 0 || !/^\d+$/.test(stat.stdout.trim())) continue;
          const mtime = stat.stdout.trim();
          const safe = `${dir}@${mtime}`.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "folder";
          const destRel = `.icon-cache/${safe}.${ext}`;
          const destAbs = `${appHome()}/${destRel}`;
          await exec("mkdir", ["-p", `${appHome()}/.icon-cache`]);
          const copy = await exec("cp", [src, destAbs]);

          if (copy.code === 0) { found = { path: destRel, tint: ext === "svg" }; break; }
        }
      } catch { found = null; }
      this.folderIcon[dir] = found;
      this.folderIconAt[dir] = Date.now();
      this.folderIconBusy.delete(dir);
      cx.notify();
    });
  },
};
