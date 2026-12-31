// Making, moving and editing folders, with a folder's menu and dialog. Methods of the sidebar (main.js).

import { dialogClose } from "./dialog-close.js";
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, panes, terminals, run, openOverlay, closeOverlay, shared, setShared, pickFolder, pickFiles, home } from "herdr";
import { automationNames } from "./agents.js";
import { repoPath } from "./space-focus.js";
import { MARK } from "./look.js";
import { AUTOMATIONS, key, all, folders, localId, readFolders, newSpaceIn, folderOf, saveFolders, where, NEW_FOLDER, lastPart, dialogButton, dialogField } from "./model.js";

export const folderActions = {
  // ---- folders ----

  // Each machine's file, read again; a newer copy here (a save on its way) wins.
  loadFolders(cx) {
    const names = [null, ...this.machines.filter((m) => m.state === "connected").map((m) => m.name)];
    cx.spawn(async (cx) => {
      for (const m of names) {
        const read = await readFolders(m).catch(() => null), now = all()[key(m)];

        if (read && (!now || read.at > now.at)) setShared("space-folders", { ...all(), [key(m)]: read });
      }
      cx.notify();
    });
  },

  // A new folder is only made when its dialog is saved; cancelled, nothing's left.
  newFolder(machine) {
    const id = `f${Date.now().toString(36)}`;
    openOverlay({ mod: "my-space-folders", kind: "dialog", width: 460, props: { edit: id, machine, fresh: true } });
  },

  reorder(machine, from, to) {
    const f = folders(machine), list = [...f.list], i = list.findIndex((x) => x.id === from), j = list.findIndex((x) => x.id === to);

    if (i < 0 || j < 0) return;
    list.splice(j, 0, ...list.splice(i, 1));
    saveFolders(machine, { ...f, list });
  },

  // One of the spaces' avatar colors, or null for grey.
  paint(machine, id, color) {
    const f = folders(machine);
    saveFolders(machine, { ...f, list: f.list.map((x) => x.id === id ? { ...x, color } : x) });
  },

  toggleFolder(machine, id) {
    const f = folders(machine);
    saveFolders(machine, { ...f, list: f.list.map((x) => x.id === id ? { ...x, folded: !x.folded } : x) });
  },

  // A space dropped into a folder (or out of one, with null): only one of its own
  // machine's. Out of a folder its rules would put it in, it stays out ("").
  drop(index, id) {
    const s = spaces()[index], machine = s?.machine ?? null, f = folders(machine);

    if (!s || (id && !f.list.some((x) => x.id === id)) || automationNames(terminals()).has(s.id)) return;
    const of = { ...f.of };

    if (id) of[localId(s)] = id;

    else if (folderOf(s, f, panes())) of[localId(s)] = "";
    else delete of[localId(s)];
    // Its repo goes along: this is how a heading's worktrees are moved (see foldered).
    const repo = this.git[where(s, panes())]?.repo;
    saveFolders(machine, { ...f, of, repos: repo ? { ...f.repos, [repoPath(repo)]: id ?? "" } : f.repos });
  },

  // A space made from a folder (its + or its menu) goes in it: the first new space
  // on that machine, once Herdr has made it. Returns that space's id, also for
  // one made in no folder (a machine's +), so join leaves it alone.
  adopt(sp, now) {
    const want = shared("space-folders.new");

    if (!want) return null;
    // In no folder, Herdr picks the machine (the one in front): any will do.
    const on = (s) => !want.id || (s.machine ?? null) === (want.machine ?? null);
    const before = new Set(want.before), fresh = sp.find((s) => !before.has(s.id) && on(s));

    if (fresh || now > want.until) setShared("space-folders.new", null);

    if (!fresh) return null;
    const f = folders(want.machine);

    if (f.list.some((x) => x.id === want.id)) saveFolders(want.machine, { ...f, of: { ...f.of, [localId(fresh)]: want.id } });
    // Opened from a repo heading: it takes the heading's place and color.
    if (want.color) setShared("space.colors", { ...shared("space.colors"), [fresh.id]: want.color });

    if (want.at !== undefined) run("space.move", { id: fresh.id, index: want.at + 1 });

    return fresh.id;
  },

  // A space made from the one in front (Herdr's new-space keys, the palette)
  // goes right under it (see settle): a new space that comes up in front
  // within a few seconds, on the same machine, the only one that appeared then.
  // Not one a + made (`made`), nor the spaces of a machine coming in.
  join(sp, now, made) {
    const fresh = sp.filter((s) => !this.known.has(s.id));
    for (const s of fresh) {
      this.known.add(s.id);

      if (fresh.length === 1 && s.id !== made && this.front) this.coming[s.id] = { at: now, from: this.front };
    }

    for (const [id, c] of Object.entries(this.coming)) if (now - c.at > 3000) delete this.coming[id];
    const front = sp.find((s) => s.active), c = front && this.coming[front.id];

    if (c) {
      delete this.coming[front.id];

      if ((front.machine ?? null) === c.from.machine) this.settle(sp, front, c.from);
    }
    // A space just made isn't where the next one comes from until it shows.

    if (front && !fresh.some((s) => s.id === front.id)) {
      const machine = front.machine ?? null, shown = this.seen.find((e) => e.id === front.id);
      this.front = { id: front.id, machine, folder: shown ? shown.folder : folderOf(front, folders(machine), panes()), near: this.near(front.id) };
    }
  },

  // A new space `s` under the space it was made from: in that one's folder, and
  // after it in Herdr's order, which the list keeps inside a folder (a checkout's
  // worktrees stay between them). space.move's index is where it ends up, from 1.
  settle(sp, s, from) {
    const f = folders(from.machine);

    if (from.folder && f.of[localId(s)] === undefined && f.list.some((x) => x.id === from.folder)) {
      saveFolders(from.machine, { ...f, of: { ...f.of, [localId(s)]: from.folder } });
    }
    const i = sp.findIndex((w) => w.id === from.id), j = sp.findIndex((w) => w.id === s.id);

    if (i >= 0 && j >= 0 && j !== i + 1) run("space.move", { id: s.id, index: j > i ? i + 2 : i + 1 });
  },

  // Where to go when this space closes: the space shown above it in the list,
  // else the one below. Spaces in folded folders don't count.
  near(id) {
    const list = this.seen.filter((e) => e.shown || e.id === id), i = list.findIndex((e) => e.id === id);

    return i < 0 ? null : (list[i - 1] ?? list[i + 1])?.id ?? null;
  },

  // The space in front is gone (closed): show the one above it in the list,
  // where Herdr picks by its own order, which folders don't change.
  closed(sp) {
    const was = this.front;

    if (!was?.id || sp.some((s) => s.id === was.id)) return;

    // A merge closed it, and one from the button shows where its tabs went (see mergeTwin in
    // tree.js). If none moved, or the merge ran by itself, Herdr's own choice of the next
    // space stays.
    if (this.merging?.has(was.id)) return;
    this.front = null;

    if (was.near && sp.some((s) => s.id === was.near)) run("space.select", { id: was.near });
  },

  saveFolder() {
    const { id, machine, fresh, overlay } = this.editing, f = folders(machine);
    const icon = this.icon.value().trim() || null;
    const name = this.name.value().trim(), path = this.path.value().trim() || null, match = this.match.value().trim() || null;
    // A folder deleted while its dialog was open isn't made again; a new one is made now.
    const list = fresh && !f.list.some((x) => x.id === id) ? [...f.list, { id, name: NEW_FOLDER, folded: false }] : f.list;
    saveFolders(machine, { ...f, list: list.map((x) => x.id === id ? { ...x, name: name || x.name, icon, path, match } : x) });
    closeOverlay(overlay);
  },

  // The system's file picker for an icon picture: home written as "~".
  chooseIcon(cx) {
    cx.spawn(async (cx) => {
      const picked = (await pickFiles({ prompt: "Use as icon" }))?.[0];

      if (!picked) return;
      this.icon.set_value(picked.startsWith(home()) ? `~${picked.slice(home().length)}` : picked);
      cx.notify();
    });
  },

  // The name, while it follows the start folder, set to that folder's last part.
  follow() {
    const part = lastPart(this.path.value());

    if (this.nameMirror && part && part !== this.name.value()) this.name.set_value(part);
  },

  // The system's folder picker, for this computer: home written as "~".
  choose(cx) {
    cx.spawn(async (cx) => {
      const picked = await pickFolder({ prompt: "Start new spaces in" });

      if (!picked) return;
      this.path.set_value(picked.startsWith(home()) ? `~${picked.slice(home().length)}` : picked);

      if (this.mirror) this.match.set_value(this.path.value());
      this.follow();
      cx.notify();
    });
  },

  folderMenuView(t) {
    const { id, machine, overlay } = this.folderMenu;
    const item = (key, label, action) => div().id(key).h(30).px(10).flex().items_center().rounded(6).cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_click(() => { closeOverlay(overlay); action(); }).child(label);
    const current = folders(machine).list.find((x) => x.id === id)?.color ?? null;
    const swatch = (color) => div().id(`folder-color-${color ?? "grey"}`).size(20).flex_none().rounded(10).cursor_pointer()
      .bg(color ? MARK[color] : t.dim).border_2().border_color(color === current ? t.foreground : t.popover)
      .hover((s) => s.border_color(t.muted)).on_click(() => { this.paint(machine, id, color); closeOverlay(overlay); });

    return v_flex().id("folder-menu").size_full().p(5).gap(1).bg(t.popover).text_color(t.foreground).text_size(12.5)
      .child(h_flex().px(8).pt(6).pb(8).gap(6).items_center().children([null, ...Object.keys(MARK)].map(swatch)))
      .when(id === AUTOMATIONS.id, (menu) => menu.child(item("folder-panel", "Open Automations panel", () => { run("layout.select", { stack: "panel-body", child: "automations" }); run("layout.show", { id: "panel" }); })))
      .child(item("folder-space", "New space here", () => newSpaceIn(machine, id)))
      .child(item("folder-edit", "Edit folder…", () => openOverlay({ mod: "my-space-folders", kind: "dialog", width: 460, props: { edit: id, machine } })))
      .when(id !== AUTOMATIONS.id, (menu) => menu.child(item("folder-delete", "Delete folder", () => {
        const f = folders(machine);
        saveFolders(machine, { list: f.list.filter((x) => x.id !== id), of: Object.fromEntries(Object.entries(f.of).filter(([, v]) => v !== id)) });
      })));
  },

  editView(t) {
    const { machine, overlay } = this.editing;
    const button = (...args) => dialogButton(t, ...args), field = (...args) => dialogField(t, ...args);

    return v_flex().id("folder-edit").font_family(".SystemUIFont").w_full().p(18).gap(16).bg(t.popover).text_color(t.foreground)

      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(overlay); cx.stop_propagation(); } })
      .child(h_flex().items_center().gap(8)
        .child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().child("Edit folder"))
        .child(dialogClose(t, "folder-cancel", () => closeOverlay(overlay))))
      .child(h_flex().gap(12)
        .child(div().flex_1().min_w(0).child(field("Name", this.name, null)))
        .child(div().w(210).flex_none().child(field("Icon (emoji or image)", this.icon, null,
          machine ? null : button("icon-choose", "Image…", false, (_e, cx) => this.chooseIcon(cx))))))
      .child(field("Start new spaces in", this.path, "Its + and New space here open a space there.",
        machine ? null : button("folder-choose", "Choose…", false, (_e, cx) => this.choose(cx))))
      .child(field("Collect spaces from", this.match,
        "Spaces working in these folders join this one. Comma-separated: a folder name like my-project, or a path like ~/code/client-*."))
      .child(h_flex().pt(4).gap(8).justify_end()
        .child(button("folder-save", "Save", true, () => this.saveFolder())));
  },
};
