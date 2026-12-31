// What each agent did since the last summary. Opens as a dialog
// (mod.open:agent-summary); every open reads all agents and asks one LLM call
// about the ones whose terminal changed since the summary before.

import { dialogClose } from "./dialog-close.js";
import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, exec, hc, appHome, run, theme, props, closeOverlay } from "herdr";
import { resolveModels } from "./agent-models.js";
import * as fs from "fs/promises";
import { SYSTEM, SCHEMA, digest, isNew, cards, readBaseline, buildPrompt, readResults, nextBaseline } from "./summary.js";

const pad = (n) => String(n).padStart(2, "0");
const hhmm = (ms) => `${pad(new Date(ms).getHours())}:${pad(new Date(ms).getMinutes())}`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const when = (ms) => {
  const d = new Date(ms);
  return d.toDateString() === new Date().toDateString() ? hhmm(ms) : `${MONTHS[d.getMonth()]} ${d.getDate()} ${hhmm(ms)}`;
};

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

async function snapshot(a) {
  const [got, read] = await Promise.all([hc(["get", a.address, "--json"]), hc(["read", a.address, "--json", "--lines", "150"])]);
  // It ended after agents() listed it.
  if (got.code !== 0 || read.code !== 0) return null;
  const g = JSON.parse(got.stdout);
  const text = JSON.parse(read.stdout).text ?? "";
  return {
    address: a.address,
    where: `${a.space_name} / ${a.tab_name}`,
    title: g.title ?? a.title,
    app: g.status?.app ?? a.app,
    program: a.program,
    state: g.status?.state ?? a.status,
    msg: g.status?.msg ?? null,
    turn: g.turn,
    status_ms: g.status_ms,
    text,
    digest: digest(text),
  };
}

export default class AgentSummary extends View {
  init(_props, cx) {
    this.dir = `${appHome()}/data/agent-summary`;
    this.view = { phase: "reading", items: [], pending: 0, since: null, error: null };
    cx.spawn(async (cx) => {
      try {
        await this.summarize(cx);
      } catch (e) {
        this.view = { ...this.view, phase: "error", error: String(e?.message ?? e) };
      }
      cx.notify();
    });
  }

  close() {
    this.closed = true;
  }

  async summarize(cx) {
    const file = `${this.dir}/last.json`;
    const baseline = readBaseline((await fs.exists(file)) ? await fs.readFile(file, "utf8") : "");
    const since = baseline.at;
    const subAgents = new Set(terminals().filter((t) => t.parent).map((t) => t.address));
    const snaps = (await Promise.all(agents().filter((a) => !subAgents.has(a.address)).map(snapshot))).filter(Boolean);
    const changed = snaps.filter((s) => isNew(baseline.agents[s.address], s));
    if (!changed.length) {
      this.view = { phase: "ready", items: cards(snaps, baseline.agents, null), pending: 0, since, error: null };
      return;
    }
    const waiting = new Set(changed.map((s) => s.address));
    const old = cards(snaps.filter((s) => !waiting.has(s.address)), baseline.agents, null);
    this.view = { phase: "summarizing", items: old, pending: changed.length, since, error: null };
    cx.notify();

    await fs.mkdir(this.dir, { recursive: true });
    const config = JSON.parse(await fs.readFile(appHome() + "/plan-runner.json", "utf8"));
    const [model, effort] = resolveModels(config).roles["helper.haiku"];
    const args = ["-p", "--model", model, "--effort", effort, "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence",
      "--output-format", "json", "--system-prompt", SYSTEM, "--json-schema", JSON.stringify(SCHEMA), buildPrompt(changed, baseline)];
    // Local edit: bin/run-claude-pat gives claude the setup token; a bare claude started by Herdr has none.
    const results = readResults(await exec(`${appHome()}/bin/run-claude-pat`, args, { cwd: this.dir, timeout: 120000 }), changed);
    // Closed while it ran: the person never saw these, so the next open asks again.
    if (this.closed) return;
    const now = Date.now();
    const next = nextBaseline(baseline, snaps, results, now);
    await fs.writeFile(file, JSON.stringify(next));
    this.view = { phase: "ready", items: cards(snaps, next.agents, now), pending: 0, since, error: null };
  }

  badge(t, item) {
    const b = div().flex_none().px(6).py(1).rounded(4).text_size(10.5).font_medium();
    return item.fresh
      ? b.bg(t.accent).text_color(t.accent_foreground).child("New")
      : b.border_1().border_color(t.border).text_color(t.dim).child(item.at ? `Old · ${when(item.at)}` : "Old");
  }

  card(t, item, status) {
    const pic = icon(item.program, 16, t.foreground);
    return h_flex()
      .id(`as-${item.address}`)
      .flex_none()
      .items_start()
      .gap(10)
      .p(12)
      .rounded(8)
      .bg(t.background)
      .border_1()
      .border_color(t.border)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => {
        run("agent.focus", { terminal: item.address });
        closeOverlay(props().overlay);
      })
      .child(div().w(16).pt(1).flex_none().when(Boolean(pic), (el) => el.child(pic)))
      .child(
        v_flex().flex_1().min_w(0).gap(5)
          .child(
            h_flex().gap(6).items_center()
              .child(div().flex_none().text_size(11.5).text_color(t.dim).child(item.where))
              .child(div().flex_1().min_w(0).truncate().font_medium().text_color(t.foreground).child(item.title || item.program?.name || item.address))
              .child(this.badge(t, item))
              .child(div().size(8).flex_none().rounded(4).bg(t[status] ?? t.dim)),
          )
          .child(div().text_color(item.fresh ? t.foreground : t.muted).child(item.summary))
          .when(Boolean(item.needs_you), (el) => el.child(div().text_color(t.blocked).child(`Needs you: ${item.needs_you}`))),
      );
  }

  list(t, items) {
    const live = new Map(agents().map((a) => [a.address, a.status]));
    // overflow_y_scrollbar() wraps the list and hides its height from the panel.
    return v_flex().id("as-list").min_h(0).flex_shrink(1).gap(8).overflow_y_scroll()
      .children(items.map((item) => this.card(t, item, live.get(item.address) ?? item.state)));
  }

  note(t, v) {
    const line = (text, color = t.muted) => div().flex_none().py(4).text_color(color).child(text);
    switch (v.phase) {
      case "reading":
      case "summarizing":
        return h_flex().flex_none().py(4).gap(8).items_center().text_color(t.muted)
          .child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900))
          .child(v.phase === "reading" ? "Reading agents…" : `Summarizing ${v.pending} with something new…`);
      case "error":
        return line(v.error, t.blocked);
      case "ready":
        if (v.items.some((i) => i.fresh)) return null;
        return line(v.since ? `Nothing new since ${when(v.since)}` : "No agents to summarize");
    }
  }

  render() {
    const t = theme();
    const v = this.view;
    const fresh = v.items.filter((i) => i.fresh).length;
    const since = v.phase === "reading" ? null : [v.since ? `since ${when(v.since)}` : "first summary", fresh ? `${fresh} new` : null].filter(Boolean).join(" · ");
    const note = this.note(t, v);
    // The overlay is a fixed 0.8 of the window with no frame; the panel inside
    // sizes to its content up to that, and clicks beside it close it like a dialog.
    const panel = v_flex()
      .id("agent-summary").font_family(".SystemUIFont")
      .w_full()
      .max_h_full()
      .min_h(0)
      .p(18)
      .gap(12)
      .bg(t.popover)
      .border_1()
      .border_color(t.border)
      .rounded(10)
      .shadow_lg()
      .text_size(13)
      .text_color(t.foreground)
      .on_click((_e, cx) => cx.stop_propagation())
      .child(
        h_flex().flex_none().gap(8).items_center()
          .child(div().text_size(15).font_semibold().child("Agents"))
          .when(Boolean(since), (el) => el.child(div().text_size(12).text_color(t.dim).child(since)))
          .child(div().flex_1())
          .child(dialogClose(t, "summary-close", () => closeOverlay(props().overlay))),
      )
      .when(Boolean(note), (el) => el.child(note))
      .when(v.items.length > 0, (el) => el.child(this.list(t, v.items)));
    return v_flex().id("as-backdrop").size_full().justify_center().on_click(() => closeOverlay(props().overlay)).child(panel);
  }
}
